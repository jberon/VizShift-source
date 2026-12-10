/**
 * Admin routes for Task #135 — QVD lineage discovery, NPrinting bulk
 * import, and the QVD-to-Parquet sidecar opt-in.
 *
 * Reuses the `qvd_registry_changed` audit action (with op tags) so we
 * don't need a new check-constraint migration. All endpoints are
 * admin-only and write-audited.
 */
import type { Express, Request, Response } from "express";
import { z } from "zod";
import { requireAuth, requireMinRole } from "../middleware/auth";
import { asyncHandler } from "../middleware/errorHandler";
import { storage } from "../storage";
import { logSafeError } from "../services/logSafeError";
import { safeReqIp, safeReqHeader } from "../lib/reqContext";
import { appendAuditLog } from "../audit/chain";
import { encryptSecret, decryptSecret } from "../services/secretCrypto";
import {
  buildProducerMap,
  walkAllLineages,
  lineageWalkToSuggestions,
  type WalkResult,
} from "../services/qvdLineageWalker";
import {
  fetchNprintingScripts,
  type QlikNprintingCredentials,
} from "../services/qlikNprintingClient";
import {
  isMaterializeAsParquetEnabled,
  setMaterializeAsParquetEnabled,
  loadMaterializedQvdMap,
  upsertMaterializedQvd,
  deleteMaterializedQvd,
} from "../services/qvdMaterializedRegistry";
import { QvdParquetSidecar } from "../services/qvdParquetSidecar";

const NPRINTING_CRED_KEY = "qlikNprinting.credentials";
const SIDECAR_CFG_KEY = "qvdParquetSidecar.config";

interface SidecarConfig {
  baseUrl: string;
  apiKey?: string;
  /** Storage adapter prefix where the sidecar should write Parquet outputs. */
  parquetPrefix?: string;
}

async function loadNprintingCreds(): Promise<QlikNprintingCredentials | null> {
  const stored = await storage.getAppSetting(NPRINTING_CRED_KEY);
  if (!stored) return null;
  try {
    return JSON.parse(decryptSecret(stored.value)) as QlikNprintingCredentials;
  } catch {
    return null;
  }
}

async function loadSidecarConfig(): Promise<SidecarConfig | null> {
  const stored = await storage.getAppSetting(SIDECAR_CFG_KEY);
  if (!stored) return null;
  try {
    return JSON.parse(decryptSecret(stored.value)) as SidecarConfig;
  } catch {
    return null;
  }
}

function reject(res: Response, status: number, message: string, code?: string) {
  return res.status(status).json({ error: { message, ...(code ? { code } : {}) } });
}

export function registerQvdLineageRoutes(app: Express) {
  // ─── Lineage discovery — walks every completed job's load script ──────────
  app.post(
    "/api/admin/qvd-registry/discover-lineage",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const dryRun = String(req.query.confirm ?? "") !== "true";
      // Pull every completed job's load script. Walking only completed
      // jobs keeps the producer map deterministic — in-flight jobs
      // would re-shuffle as they finish.
      const completedJobs = await storage.getConversionJobs({ limit: 5_000 });
      const scripts = completedJobs
        .map((j) => ({
          jobId: j.id,
          loadScript:
            (j.conversionReport as any)?.qvdMetadata?.loadScript as string | undefined,
        }))
        .filter((s) => s.loadScript);
      const producers = buildProducerMap(scripts);
      const walks: WalkResult[] = walkAllLineages(producers);
      const suggestions = lineageWalkToSuggestions(walks);
      const summary = {
        scannedJobs: scripts.length,
        producersDiscovered: producers.size,
        leafsResolved: walks.filter((w) => w.terminalReason === "leaf_resolved").length,
        cyclesDetected: walks.filter((w) => w.terminalReason === "cycle_detected").length,
        unresolvedHops: walks.filter((w) => w.terminalReason === "no_producer").length,
        suggestionsProposed: suggestions.length,
      };
      if (dryRun) {
        return res.json({
          dryRun: true,
          ...summary,
          walks: walks.map((w) => ({
            qvdBasename: w.qvdBasename,
            chain: w.chain,
            terminalReason: w.terminalReason,
            leaf: w.leaf,
          })),
        });
      }
      const inserted = await storage.bulkInsertQvdRegistrySuggestions(suggestions);
      await appendAuditLog({
        jobId: null,
        userId: (req.user as any)?.id ?? null,
        username: (req.user as any)?.username ?? null,
        action: "qvd_registry_changed",
        details: {
          op: "lineage_discovery_committed",
          ...summary,
          inserted: inserted.length,
        },
        ipAddress: safeReqIp(req),
        userAgent: safeReqHeader(req, "user-agent"),
      });
      res.json({ dryRun: false, ...summary, inserted: inserted.length });
    }),
  );

  // ─── NPrinting credentials (encrypted) + bulk-import endpoint ────────────
  const nprintingCredsSchema = z.object({
    baseUrl: z.string().url("baseUrl must be a valid URL"),
    apiKey: z.string().min(8, "apiKey too short"),
  });

  app.put(
    "/api/admin/qvd-registry/nprinting-credentials",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = nprintingCredsSchema.safeParse(req.body);
      if (!parsed.success) {
        return reject(res, 400, parsed.error.issues[0]?.message ?? "invalid body");
      }
      await storage.setAppSetting(
        NPRINTING_CRED_KEY,
        encryptSecret(JSON.stringify(parsed.data)),
        (req.user as any)?.username ?? null,
      );
      await appendAuditLog({
        jobId: null,
        userId: (req.user as any)?.id ?? null,
        username: (req.user as any)?.username ?? null,
        action: "qvd_registry_changed",
        details: { op: "nprinting_credentials_updated", baseUrl: parsed.data.baseUrl },
        ipAddress: safeReqIp(req),
        userAgent: safeReqHeader(req, "user-agent"),
      });
      res.json({ ok: true });
    }),
  );

  app.delete(
    "/api/admin/qvd-registry/nprinting-credentials",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      await storage.deleteAppSetting(NPRINTING_CRED_KEY);
      await appendAuditLog({
        jobId: null,
        userId: (req.user as any)?.id ?? null,
        username: (req.user as any)?.username ?? null,
        action: "qvd_registry_changed",
        details: { op: "nprinting_credentials_cleared" },
        ipAddress: safeReqIp(req),
        userAgent: safeReqHeader(req, "user-agent"),
      });
      res.json({ ok: true });
    }),
  );

  app.post(
    "/api/admin/qvd-registry/import-from-nprinting",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const creds = await loadNprintingCreds();
      if (!creds) {
        return reject(
          res,
          400,
          "NPrinting credentials are not configured. PUT /api/admin/qvd-registry/nprinting-credentials first.",
          "NPRINTING_NOT_CONFIGURED",
        );
      }
      let scripts;
      try {
        scripts = await fetchNprintingScripts(creds);
      } catch (err) {
        return reject(
          res,
          502,
          `NPrinting fetch failed: ${(err as Error).message}`,
          "NPRINTING_FETCH_FAILED",
        );
      }
      // Feed the scripts straight into the lineage walker — same
      // producer-map / walk / suggestion path the discover-lineage
      // route uses, but seeded from NPrinting metadata instead of
      // local conversion jobs. NPrinting `appId` is an external Qlik
      // identifier, NOT a `conversion_jobs(id)` UUID, so we MUST NOT
      // propagate it to `qvd_registry_suggestions.source_job_id` —
      // that column is FK-constrained against `conversion_jobs` and
      // an external id would fail referential integrity at insert.
      // Instead the NPrinting provenance lives in the audit-log row
      // (`op: bulk_import_nprinting` + `baseUrl`), and the suggestion's
      // `sourceJobId` is set to null on the walker side by passing
      // `jobId: null` here.
      const producers = buildProducerMap(
        scripts.map((_s) => ({ jobId: null, loadScript: _s.loadScript })),
      );
      const walks = walkAllLineages(producers);
      const suggestions = lineageWalkToSuggestions(walks);
      const summary = {
        appsScanned: scripts.length,
        producersDiscovered: producers.size,
        leafsResolved: walks.filter((w) => w.terminalReason === "leaf_resolved").length,
        suggestionsProposed: suggestions.length,
      };
      const dryRun = String(req.query.confirm ?? "") !== "true";
      if (dryRun) {
        return res.json({ dryRun: true, source: "qlik_nprinting", ...summary });
      }
      const inserted = await storage.bulkInsertQvdRegistrySuggestions(suggestions);
      await appendAuditLog({
        jobId: null,
        userId: (req.user as any)?.id ?? null,
        username: (req.user as any)?.username ?? null,
        action: "qvd_registry_changed",
        details: {
          op: "bulk_import_nprinting",
          ...summary,
          inserted: inserted.length,
          baseUrl: creds.baseUrl,
        },
        ipAddress: safeReqIp(req),
        userAgent: safeReqHeader(req, "user-agent"),
      });
      res.json({ dryRun: false, source: "qlik_nprinting", ...summary, inserted: inserted.length });
    }),
  );

  // ─── Materialize-as-Parquet opt-in toggle ───────────────────────────────
  app.get(
    "/api/admin/qvd-registry/materialize-opt-in",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (_req: Request, res: Response) => {
      res.json({ enabled: await isMaterializeAsParquetEnabled() });
    }),
  );

  app.put(
    "/api/admin/qvd-registry/materialize-opt-in",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = z.object({ enabled: z.boolean() }).safeParse(req.body);
      if (!parsed.success) return reject(res, 400, "enabled (boolean) is required");
      await setMaterializeAsParquetEnabled(parsed.data.enabled, (req.user as any)?.username ?? null);
      await appendAuditLog({
        jobId: null,
        userId: (req.user as any)?.id ?? null,
        username: (req.user as any)?.username ?? null,
        action: "qvd_registry_changed",
        details: { op: "materialize_opt_in_updated", enabled: parsed.data.enabled },
        ipAddress: safeReqIp(req),
        userAgent: safeReqHeader(req, "user-agent"),
      });
      res.json({ ok: true, enabled: parsed.data.enabled });
    }),
  );

  // ─── Materialized parquet path map (admin-managed, audit-stamped) ───────
  app.get(
    "/api/admin/qvd-registry/materialized",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (_req: Request, res: Response) => {
      const map = await loadMaterializedQvdMap();
      res.json({ entries: Object.entries(map).map(([k, v]) => ({ qvdBasename: k, ...v })) });
    }),
  );

  const materializedUpsertSchema = z.object({
    qvdBasename: z.string().min(1).max(512),
    parquetPath: z.string().min(1).max(2048),
    sha256: z.string().min(1).max(128),
    materializedAt: z.string().min(1).max(64),
    sourceJobId: z.string().nullable().optional(),
    rowCount: z.number().int().nonnegative().optional(),
    sizeBytes: z.number().int().nonnegative().optional(),
  });

  app.put(
    "/api/admin/qvd-registry/materialized",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = materializedUpsertSchema.safeParse(req.body);
      if (!parsed.success) {
        return reject(res, 400, parsed.error.issues[0]?.message ?? "invalid body");
      }
      const { qvdBasename, ...rest } = parsed.data;
      await upsertMaterializedQvd(
        qvdBasename,
        {
          parquetPath: rest.parquetPath,
          sha256: rest.sha256,
          materializedAt: rest.materializedAt,
          sourceJobId: rest.sourceJobId ?? null,
          ...(rest.rowCount !== undefined ? { rowCount: rest.rowCount } : {}),
          ...(rest.sizeBytes !== undefined ? { sizeBytes: rest.sizeBytes } : {}),
        },
        (req.user as any)?.username ?? null,
      );
      await appendAuditLog({
        jobId: null,
        userId: (req.user as any)?.id ?? null,
        username: (req.user as any)?.username ?? null,
        action: "qvd_registry_changed",
        details: {
          op: "materialized_upserted",
          qvdBasename: qvdBasename.toLowerCase(),
          parquetPath: rest.parquetPath,
          sha256: rest.sha256,
        },
        ipAddress: safeReqIp(req),
        userAgent: safeReqHeader(req, "user-agent"),
      });
      res.json({ ok: true });
    }),
  );

  app.delete(
    "/api/admin/qvd-registry/materialized/:qvdBasename",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const basename = String(req.params.qvdBasename ?? "");
      if (!basename) return reject(res, 400, "qvdBasename is required");
      await deleteMaterializedQvd(basename, (req.user as any)?.username ?? null);
      await appendAuditLog({
        jobId: null,
        userId: (req.user as any)?.id ?? null,
        username: (req.user as any)?.username ?? null,
        action: "qvd_registry_changed",
        details: { op: "materialized_deleted", qvdBasename: basename.toLowerCase() },
        ipAddress: safeReqIp(req),
        userAgent: safeReqHeader(req, "user-agent"),
      });
      res.json({ ok: true });
    }),
  );

  // ─── Sidecar config (where the .NET QVD-to-Parquet service lives) ──────
  const sidecarCfgSchema = z.object({
    baseUrl: z.string().url(),
    apiKey: z.string().min(8).optional(),
    parquetPrefix: z.string().min(1).max(2048).optional(),
  });

  app.get(
    "/api/admin/qvd-registry/parquet-sidecar-config",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (_req: Request, res: Response) => {
      const cfg = await loadSidecarConfig();
      // Never echo the apiKey back.
      res.json({
        configured: !!cfg,
        baseUrl: cfg?.baseUrl ?? null,
        parquetPrefix: cfg?.parquetPrefix ?? null,
        hasApiKey: !!cfg?.apiKey,
      });
    }),
  );

  app.put(
    "/api/admin/qvd-registry/parquet-sidecar-config",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = sidecarCfgSchema.safeParse(req.body);
      if (!parsed.success) {
        return reject(res, 400, parsed.error.issues[0]?.message ?? "invalid body");
      }
      await storage.setAppSetting(
        SIDECAR_CFG_KEY,
        encryptSecret(JSON.stringify(parsed.data)),
        (req.user as any)?.username ?? null,
      );
      await appendAuditLog({
        jobId: null,
        userId: (req.user as any)?.id ?? null,
        username: (req.user as any)?.username ?? null,
        action: "qvd_registry_changed",
        details: { op: "parquet_sidecar_config_updated", baseUrl: parsed.data.baseUrl },
        ipAddress: safeReqIp(req),
        userAgent: safeReqHeader(req, "user-agent"),
      });
      res.json({ ok: true });
    }),
  );

  app.delete(
    "/api/admin/qvd-registry/parquet-sidecar-config",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      await storage.deleteAppSetting(SIDECAR_CFG_KEY);
      await appendAuditLog({
        jobId: null,
        userId: (req.user as any)?.id ?? null,
        username: (req.user as any)?.username ?? null,
        action: "qvd_registry_changed",
        details: { op: "parquet_sidecar_config_cleared" },
        ipAddress: safeReqIp(req),
        userAgent: safeReqHeader(req, "user-agent"),
      });
      res.json({ ok: true });
    }),
  );

  // ─── Trigger materialization for one QVD basename ──────────────────────
  app.post(
    "/api/admin/qvd-registry/materialize/:qvdBasename",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const basename = String(req.params.qvdBasename ?? "").toLowerCase();
      if (!basename) return reject(res, 400, "qvdBasename is required");
      const cfg = await loadSidecarConfig();
      if (!cfg) {
        return reject(
          res,
          400,
          "QVD-to-Parquet sidecar is not configured. PUT /api/admin/qvd-registry/parquet-sidecar-config first.",
          "SIDECAR_NOT_CONFIGURED",
        );
      }
      const body = z
        .object({
          qvdUrl: z.string().min(1),
          parquetTargetUrl: z.string().min(1),
          jobId: z.string().nullable().optional(),
        })
        .safeParse(req.body);
      if (!body.success) {
        return reject(res, 400, body.error.issues[0]?.message ?? "invalid body");
      }
      // Task #136 — sidecar_minutes quota gate. We can't know the
      // call's duration in advance; enforce a 1-minute lower bound so
      // a quota set to 0 (or already-met) refuses pre-call. Real
      // wall-clock minutes are recorded after the call returns.
      let dept: string | null = null;
      if (body.data.jobId) {
        const { storage } = await import("../storage");
        dept = (await storage.getConversionJob(body.data.jobId))?.department ?? null;
      }
      try {
        const { enforceQuotaOrAudit } = await import("../services/metering");
        await enforceQuotaOrAudit({
          orgId: dept,
          kind: "sidecar_minutes",
          amount: 1,
          jobId: body.data.jobId ?? null,
          userId: (req.user as { id?: string } | undefined)?.id ?? null,
          username: (req.user as { username?: string } | undefined)?.username ?? null,
          ipAddress: req.ip ?? null,
          userAgent: req.get("user-agent") ?? null,
          caller: "sidecar_materialize",
        });
      } catch (err) {
        if ((err as { code?: string })?.code === "QUOTA_EXCEEDED") {
          return res.status(429).json({
            error: "Sidecar quota exceeded for this department.",
            code: "QUOTA_EXCEEDED",
          });
        }
        console.error("[qvdLineage] sidecar quota enforce failed (passing):", logSafeError(err));
      }
      const sidecar = new QvdParquetSidecar({
        baseUrl: cfg.baseUrl,
        ...(cfg.apiKey ? { apiKey: cfg.apiKey } : {}),
      });
      let result;
      const sidecarStart = Date.now();
      try {
        result = await sidecar.materialize({
          qvdUrl: body.data.qvdUrl,
          parquetTargetUrl: body.data.parquetTargetUrl,
          jobId: body.data.jobId ?? null,
          qvdBasename: basename,
        });
      } catch (err) {
        return reject(res, 502, `Sidecar call failed: ${(err as Error).message}`, "SIDECAR_FAILED");
      }
      // Task #136 — record sidecar_minutes for chargeback. The sidecar
      // call duration is the operator-visible cost; we attribute to
      // the job's department when known, "unassigned" otherwise.
      try {
        const { recordMeteringEvent } = await import("../services/metering");
        // Task #136 (review-fix #3) — monotonic minute floor: any
        // non-zero runtime records at least 1 minute so a stream of
        // sub-30s sidecar calls cannot bypass `sidecar_minutes` caps.
        const minutes = Math.max(1, Math.ceil((Date.now() - sidecarStart) / 60_000));
        await recordMeteringEvent({
          orgId: dept,
          kind: "sidecar_minutes",
          amount: minutes,
          jobId: body.data.jobId ?? null,
        });
      } catch {
        /* metering best-effort */
      }
      if (!result.ok) {
        await appendAuditLog({
          jobId: null,
          userId: (req.user as any)?.id ?? null,
          username: (req.user as any)?.username ?? null,
          action: "qvd_registry_changed",
          details: { op: "materialize_failed", qvdBasename: basename, error: result.error },
          ipAddress: safeReqIp(req),
          userAgent: safeReqHeader(req, "user-agent"),
        });
        return reject(res, 422, `Materialization rejected: ${result.error}`, result.error);
      }
      await upsertMaterializedQvd(
        basename,
        {
          parquetPath: result.parquetUrl,
          sha256: result.sha256,
          materializedAt: new Date().toISOString(),
          sourceJobId: body.data.jobId ?? null,
          rowCount: result.rowCount,
          sizeBytes: result.sizeBytes,
        },
        (req.user as any)?.username ?? null,
      );
      await appendAuditLog({
        jobId: null,
        userId: (req.user as any)?.id ?? null,
        username: (req.user as any)?.username ?? null,
        action: "qvd_registry_changed",
        details: {
          op: "materialize_succeeded",
          qvdBasename: basename,
          parquetUrl: result.parquetUrl,
          sha256: result.sha256,
          rowCount: result.rowCount,
          sizeBytes: result.sizeBytes,
        },
        ipAddress: safeReqIp(req),
        userAgent: safeReqHeader(req, "user-agent"),
      });
      res.json({ ...result, ok: true });
    }),
  );
}
