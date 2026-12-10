import type { Express, Request, Response } from "express";
import multer from "multer";
import { z } from "zod";
import type { QvdUpstreamKind } from "@shared/schema";
import { appendAuditLog } from "../../audit/chain";
import { requireAuth, requireMinRole } from "../../middleware/auth";
import { asyncHandler } from "../../middleware/errorHandler";
import { safeReqHeader, safeReqIp } from "../../lib/reqContext";
import { storage } from "../../storage";
import { logSafeError, summarizeErrorForLog } from "../../services/logSafeError";
import type { QvdUpstreamConfig } from "../../services/qvdRegistry";
import { buildImportPlan, templateCsv, type ImportPlan } from "../../services/csvImport";
import { fetchCatalog, mapCatalogToCandidates, type QlikCatalogCredentials } from "../../services/qlikCatalogClient";
import { BulkImportRowError } from "../../services/bulkImportError";
import { fingerprintFor, hasProbeCredential } from "../../services/qvdProbeCredentials";
import { encryptSecret, decryptSecret, maskSecret } from "../../services/secretCrypto";
import {
  auditedRegistryMutation,
  currentActor,
  reject,
  type ProbeCredentialImpact,
} from "./shared";

// 5 MB cap — registry CSVs are tiny (a few KB per thousand rows).
const csvUpload = multer({
  storage: multer.memoryStorage(),
  // A CSV import has no metadata fields. Bound even ignored multipart parts
  // so a client cannot make the parser consume unbounded field headers.
  limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 16, parts: 18 },
});
type CsvUploadRequest = Request & { file?: Express.Multer.File };

const QLIK_CRED_KEY = "qlikCatalog.credentials";
const catalogCredsSchema = z.object({
  baseUrl: z.string().url("baseUrl must be a valid URL").max(500),
  apiKey: z.string().min(8, "apiKey looks too short").max(2000),
  path: z.string().max(500).optional(),
  xrfKey: z.string().max(64).optional(),
});

async function loadQlikCredentials(): Promise<QlikCatalogCredentials | null> {
  const stored = await storage.getAppSetting(QLIK_CRED_KEY);
  if (!stored) return null;
  try {
    const parsed = catalogCredsSchema.safeParse(JSON.parse(decryptSecret(stored.value)));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Strip secret-side fields from a plan summary so the route can JSON it back safely. */
function summarizePlan(plan: ImportPlan) {
  return {
    create: plan.create.map((r) => ({
      rowNumber: r.rowNumber,
      filenamePattern: r.payload.filenamePattern,
      upstreamKind: r.payload.upstreamKind,
      upstreamConfig: r.payload.upstreamConfig,
      notes: r.payload.notes ?? null,
    })),
    update: plan.update.map((r) => ({
      rowNumber: r.rowNumber,
      existingId: r.existingId,
      filenamePattern: r.payload.filenamePattern,
      upstreamKind: r.payload.upstreamKind,
      upstreamConfig: r.payload.upstreamConfig,
      notes: r.payload.notes ?? null,
    })),
    skip: plan.skip,
    counts: {
      create: plan.create.length,
      update: plan.update.length,
      skip: plan.skip.length,
    },
  };
}

/**
 * Task #370 — one entry of the plan-level impact list a bulk import
 * response carries: a (previous → new) fingerprint move that strands a
 * stored sign-in, plus the imported rows that make the move. Same field
 * semantics as `ProbeCredentialImpact` (only ever emitted with
 * `credentialLost: true`).
 */
interface BulkProbeCredentialLoss extends ProbeCredentialImpact {
  entries: Array<{ rowNumber: number; filenamePattern: string }>;
}

/**
 * Task #370 — probe-credential impact of a bulk import plan.
 *
 * A CSV/catalog upsert can rewrite an entry's kind/config wholesale,
 * which is a retarget in disguise: every update row that moves an entry
 * off a credentialed fingerprint silently downgrades its validation
 * from "ok (signed in)" to "reachable (sign-in not verified)" — the
 * failure mode Task #361 removed from PUT edits and the Retarget
 * dialog. Applies the same lost-coverage rule as
 * `probeCredentialImpactFor` (old endpoint had a stored sign-in, new
 * endpoint is probeable but has none) to every update row, grouped by
 * fingerprint move so one stranded host shows up once, not per row.
 *
 * Reporting only: errors are logged and swallowed, and the result never
 * blocks or alters the upsert itself.
 */
async function probeCredentialLossesForPlan(
  plan: ImportPlan,
  existing: Array<{ id: string; upstreamKind: string; upstreamConfig: unknown }>,
): Promise<BulkProbeCredentialLoss[]> {
  try {
    const byId = new Map(existing.map((e) => [e.id, e]));
    // Imports repeat a handful of hosts across many rows — resolve each
    // distinct fingerprint's stored-credential lookup once.
    const credCache = new Map<string, Promise<boolean>>();
    const cachedHasCred = (fp: string): Promise<boolean> => {
      let hit = credCache.get(fp);
      if (!hit) {
        hit = hasProbeCredential(fp);
        credCache.set(fp, hit);
      }
      return hit;
    };
    const groups = new Map<string, BulkProbeCredentialLoss>();
    for (const row of plan.update) {
      const before = row.existingId ? byId.get(row.existingId) : undefined;
      if (!before) continue;
      const fromKind = before.upstreamKind as QvdUpstreamKind;
      const toKind = row.payload.upstreamKind as QvdUpstreamKind;
      const previousFingerprint = fingerprintFor(
        fromKind,
        (before.upstreamConfig ?? {}) as QvdUpstreamConfig,
      );
      const newFingerprint = fingerprintFor(
        toKind,
        (row.payload.upstreamConfig ?? {}) as QvdUpstreamConfig,
      );
      // A move to a non-probeable kind has no sign-in concept on the new
      // endpoint — nothing to prompt for (matches probeCredentialImpactFor's
      // `newFingerprint !== null` requirement for credentialLost).
      if (!previousFingerprint || !newFingerprint) continue;
      if (previousFingerprint === newFingerprint) continue;
      const [previousHadCredential, newHasCredential] = await Promise.all([
        cachedHasCred(previousFingerprint),
        cachedHasCred(newFingerprint),
      ]);
      if (!previousHadCredential || newHasCredential) continue;
      const key = `${previousFingerprint}\u0000${newFingerprint}`;
      let group = groups.get(key);
      if (!group) {
        group = {
          previousFingerprint,
          newFingerprint,
          previousHadCredential: true,
          newHasCredential: false,
          credentialLost: true,
          carryEligible: fromKind === toKind,
          entries: [],
        };
        groups.set(key, group);
      }
      group.entries.push({
        rowNumber: row.rowNumber,
        filenamePattern: row.payload.filenamePattern,
      });
    }
    return Array.from(groups.values());
  } catch (err) {
    console.error("[qvdRegistry] bulk probe-credential impact check failed:", logSafeError(err));
    return [];
  }
}
/**
 * Run `bulkUpsertQvdRegistry` against a plan and translate any thrown
 * `BulkImportRowError` into a 400 response carrying `{rowNumber, reason,
 * pattern, sqlNumber}` so the admin sees which row caused the rollback.
 *
 * Returns `null` if it already responded with an error; the caller must
 * stop processing on `null`. On success returns `{created, updated}`.
 */
async function runBulkUpsertWithRowAttribution(
  req: Request,
  res: Response,
  plan: ImportPlan,
  createdBy?: string | null,
  auditDetails?: (result: { created: number; updated: number }) => Record<string, unknown>,
): Promise<{ created: number; updated: number } | null> {
  try {
    return await auditedRegistryMutation(
      req,
      (s) => s.bulkUpsertQvdRegistry({
        create: plan.create.map((r) => ({ ...r.payload, rowNumber: r.rowNumber })),
        update: plan.update.map((r) => ({
          id: r.existingId!,
          payload: r.payload,
          rowNumber: r.rowNumber,
        })),
        createdBy: createdBy ?? null,
      }),
      (result) =>
        result.created > 0 || result.updated > 0
          ? (auditDetails?.(result) ?? null)
          : null,
    );
  } catch (err) {
    if (err instanceof BulkImportRowError) {
      res.status(400).json({
        error: err.message,
        code: "BULK_IMPORT_ROW_REJECTED",
        rowError: {
          rowNumber: err.details.rowNumber,
          phase: err.details.phase,
          pattern: err.details.pattern,
          reason: err.details.reason,
          sqlNumber: err.details.sqlNumber,
        },
      });
      return null;
    }
    throw err;
  }
}

// ─── Bulk import (Task #28) ───────────────────────────────────────────
// Registered separately so the literal paths can be wired before the
// `:id` PUT/DELETE handlers in `registerQvdRegistryRoutes`.
export function registerCatalogImportRoutes(app: Express): void {
  // Download the canonical CSV template (header row + one example row).
  app.get(
    "/api/admin/qvd-registry/template.csv",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      // Task #416: static template (header + example row, no instance
      // data), but audited anyway — cheaper than defending an exception.
      await appendAuditLog({
        jobId: null,
        userId: currentActor(req).id,
        username: currentActor(req).username,
        action: "file_downloaded",
        details: { op: "registry_csv_template" },
        ipAddress: safeReqIp(req),
        userAgent: safeReqHeader(req, "user-agent"),
      });
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        'attachment; filename="qvd-registry-template.csv"',
      );
      res.send(templateCsv());
    }),
  );

  // CSV bulk import. Always runs the dry-run analyzer; commits only when
  // `?confirm=true`. Same code path both calls so the preview the admin
  // approved is bit-identical to what gets written.
  app.post(
    "/api/admin/qvd-registry/import",
    requireAuth,
    requireMinRole("admin"),
    csvUpload.single("file"),
    asyncHandler(async (req: Request, res: Response) => {
      const file = (req as CsvUploadRequest).file;
      if (!file) return reject(res, 400, "CSV file is required (field name: file)");
      const csvText = file.buffer.toString("utf8");
      const existing = await storage.listQvdRegistry();
      const plan = buildImportPlan(csvText, existing);
      const confirm = String(req.query.confirm ?? "") === "true";
      if (!confirm) {
        // Task #370: warn at preview time when an update row would move
        // an entry off a credentialed endpoint (reporting only).
        const probeCredentials = await probeCredentialLossesForPlan(plan, existing);
        return res.json({
          dryRun: true,
          ...summarizePlan(plan),
          ...(probeCredentials.length > 0 ? { probeCredentials } : {}),
        });
      }
      if (plan.create.length === 0 && plan.update.length === 0) {
        return res.json({ dryRun: false, ...summarizePlan(plan), applied: { created: 0, updated: 0 } });
      }
      // Re-fetch existing entries immediately before commit and rebuild
      // the plan. Catches the TOCTOU window where another admin (or
      // another import) added/changed a row between dry-run and confirm,
      // so an entry the dry-run classified as CREATE becomes UPDATE
      // (or vice-versa) instead of hitting the unique-index at commit
      // time. Same code path the dry-run used, so the audit summary
      // still matches what we actually wrote.
      const freshExisting = await storage.listQvdRegistry();
      const commitPlan = buildImportPlan(csvText, freshExisting);
      const username = currentActor(req).username;
      // Reporting-only secret-store lookup, based on the exact pre-write
      // snapshot used to build the commit plan.
      const probeCredentials = await probeCredentialLossesForPlan(
        commitPlan,
        freshExisting,
      );
      const strandedRows = probeCredentials.reduce((n, g) => n + g.entries.length, 0);
      const applied = await runBulkUpsertWithRowAttribution(
        req,
        res,
        commitPlan,
        username,
        (result) => ({
          op: "bulk_import_csv",
          created: result.created,
          updated: result.updated,
          skipped: commitPlan.skip.length,
          fileName: file.originalname ?? null,
          fileSize: file.size,
          ...(strandedRows > 0 ? { probeCredentialLost: strandedRows } : {}),
        }),
      );
      if (applied === null) return; // Error already responded.
      res.json({
        dryRun: false,
        ...summarizePlan(commitPlan),
        applied,
        ...(probeCredentials.length > 0 ? { probeCredentials } : {}),
      });
    }),
  );

  // Set / clear stored Qlik catalog credentials. Stored encrypted in
  // `app_settings` and never echoed back; GET returns a status snapshot
  // (configured? + masked key preview only).
  app.get(
    "/api/admin/qvd-registry/catalog-credentials",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (_req: Request, res: Response) => {
      const stored = await storage.getAppSetting(QLIK_CRED_KEY);
      if (!stored) return res.json({ configured: false });
      let creds: QlikCatalogCredentials | null = null;
      try {
        const parsed = catalogCredsSchema.safeParse(
          JSON.parse(decryptSecret(stored.value)),
        );
        if (!parsed.success) throw new Error("invalid stored catalog credentials");
        creds = parsed.data;
      } catch {
        return res.json({ configured: false, error: "Stored credentials could not be decrypted — re-save." });
      }
      res.json({
        configured: true,
        baseUrl: creds!.baseUrl,
        path: creds!.path ?? "/qrs/dataconnection/full",
        keyPreview: maskSecret(creds!.apiKey),
        updatedAt: stored.updatedAt?.toISOString() ?? null,
        updatedBy: stored.updatedBy ?? null,
      });
    }),
  );

  app.put(
    "/api/admin/qvd-registry/catalog-credentials",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = catalogCredsSchema.safeParse(req.body);
      if (!parsed.success) {
        return reject(res, 400, parsed.error.issues[0]?.message ?? "invalid body");
      }
      const userId = currentActor(req).id;
      await auditedRegistryMutation(
        req,
        async (s) => {
          await s.setAppSetting(
            QLIK_CRED_KEY,
            encryptSecret(JSON.stringify(parsed.data)),
            userId,
          );
          return true;
        },
        () => ({ op: "catalog_credentials_updated", baseUrl: parsed.data.baseUrl }),
      );
      res.json({ ok: true });
    }),
  );

  app.delete(
    "/api/admin/qvd-registry/catalog-credentials",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      await auditedRegistryMutation(
        req,
        async (s) => {
          return await s.deleteAppSetting(QLIK_CRED_KEY);
        },
        (deleted) => deleted ? { op: "catalog_credentials_cleared" } : null,
      );
      res.json({ ok: true });
    }),
  );

  // Pull from the configured Qlik catalog → produce the same dry-run
  // envelope as the CSV importer; commit on `?confirm=true`. Routes
  // through `bulkUpsertQvdRegistry` for atomicity.
  app.post(
    "/api/admin/qvd-registry/import-from-catalog",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const creds = await loadQlikCredentials();
      if (!creds) {
        return reject(
          res,
          400,
          "Qlik catalog credentials are not configured. PUT /api/admin/qvd-registry/catalog-credentials first.",
          "CATALOG_NOT_CONFIGURED",
        );
      }
      let rows;
      try {
        rows = await fetchCatalog(creds);
      } catch (err) {
        console.error(
          "[qvdRegistry] catalog fetch failed:",
          summarizeErrorForLog(err),
        );
        return reject(
          res,
          502,
          "Qlik catalog fetch failed. Verify the saved catalog connection and try again.",
          "CATALOG_FETCH_FAILED",
        );
      }
      const candidates = mapCatalogToCandidates(rows);
      const existing = await storage.listQvdRegistry();
      // Task #417 — unpinned entries only (CSV-import parity): a catalog
      // row carries no pins and must never overwrite a pinned mapping.
      const byPattern = new Map(
        existing
          .filter((e) => !e.sourceDirPath && !e.contentSha256)
          .map((e) => [e.filenamePattern.toLowerCase(), e]),
      );

      // Re-use the CSV plan shape so the UI is shared.
      const plan: ImportPlan = { create: [], update: [], skip: [] };
      const seen = new Map<string, number>();
      candidates.forEach((cand, i) => {
        const rowNumber = i + 1;
        if (cand.skipReason) {
          plan.skip.push({
            rowNumber,
            pattern: cand.payload.filenamePattern || null,
            reason: cand.skipReason,
          });
          return;
        }
        const key = cand.payload.filenamePattern.toLowerCase();
        if (seen.has(key)) {
          plan.skip.push({
            rowNumber,
            pattern: cand.payload.filenamePattern,
            reason: `Duplicate of catalog row ${seen.get(key)} — same pattern`,
          });
          return;
        }
        seen.set(key, rowNumber);
        const existingEntry = byPattern.get(key);
        if (existingEntry) {
          plan.update.push({
            rowNumber,
            payload: cand.payload,
            existingId: existingEntry.id,
          });
        } else {
          plan.create.push({ rowNumber, payload: cand.payload });
        }
      });

      const confirm = String(req.query.confirm ?? "") === "true";
      // Task #370: same stranded-sign-in report as the CSV path — a
      // catalog pull can retarget entries wholesale too. Reporting only.
      const probeCredentials = await probeCredentialLossesForPlan(plan, existing);
      if (!confirm) {
        return res.json({
          dryRun: true,
          source: "qlik_catalog",
          ...summarizePlan(plan),
          ...(probeCredentials.length > 0 ? { probeCredentials } : {}),
        });
      }
      const username = currentActor(req).username;
      const strandedRows = probeCredentials.reduce((n, g) => n + g.entries.length, 0);
      const applied = await runBulkUpsertWithRowAttribution(
        req,
        res,
        plan,
        username,
        (result) => ({
          op: "bulk_import_catalog",
          created: result.created,
          updated: result.updated,
          skipped: plan.skip.length,
          baseUrl: creds.baseUrl,
          ...(strandedRows > 0 ? { probeCredentialLost: strandedRows } : {}),
        }),
      );
      if (applied === null) return; // Error already responded.
      res.json({
        dryRun: false,
        source: "qlik_catalog",
        ...summarizePlan(plan),
        applied,
        ...(probeCredentials.length > 0 ? { probeCredentials } : {}),
      });
    }),
  );
}
