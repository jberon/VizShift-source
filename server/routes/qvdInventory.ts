/**
 * Task #449 — QVD-inventory review endpoints.
 *
 * GET    /api/jobs/:id/qvd-inventory          — status + evidence for one job:
 *        the indirection caveats (variables/loops/includes), the statically
 *        scanned QVD references, any reviewer-added references, and the
 *        stored confirmation (with staleness). Same auth as reading the job.
 * POST   /api/jobs/:id/qvd-inventory/confirm  — analyst+ confirms the list
 *        for the CURRENT script text (sha256 concurrency token — a
 *        re-conversion between read and confirm yields 409, never a
 *        confirmation attached to a script the reviewer never saw), with
 *        optional hand-added QVD paths that were missed by the scan.
 * DELETE /api/jobs/:id/qvd-inventory/confirm  — analyst+ revokes; the app
 *        returns to "unconfirmed" and the index to scan-only rows.
 *
 * Both mutations append to the tamper-evident audit chain as
 * `qvd_registry_changed` with details.op inventory_confirmed /
 * inventory_confirmation_revoked (details.op variant per the audit-action
 * convention — the action list is CHECK-constrained in the sqlite baseline).
 */

import type { Express, Request, Response } from "express";
import { z } from "zod";
import { requireMinRole, requireAuth } from "../middleware/auth";
import { requireScope } from "../middleware/scope";
import { asyncHandler } from "../middleware/errorHandler";
import { appendAuditLog } from "../audit/chain";
import { safeReqIp, safeReqHeader } from "../lib/reqContext";
import { storage } from "../storage";
import {
  deriveQvdInventoryStatus,
  parseManualQvdPath,
  qvdInventoryCaveats,
  type QvdManualRef,
} from "../services/qvdInventoryStatus";
import { extractQvdReferences } from "../services/qvdReferenceExtractor";

const confirmSchema = z.object({
  /** sha256 of the script text the reviewer saw (from the GET). */
  scriptSha256: z.string().regex(/^[0-9a-f]{64}$/i, "scriptSha256 must be a sha256 hex string"),
  note: z.string().trim().max(2000).optional(),
  /** QVD paths the scan missed; each becomes an index row like a scanned ref. */
  addedRefs: z
    .array(z.object({ path: z.string().trim().min(1).max(600) }))
    .max(200)
    .optional(),
});

export function registerQvdInventoryRoutes(app: Express): void {
  app.get(
    "/api/jobs/:id/qvd-inventory",
    requireAuth,
    requireScope({ action: "abac_scope_denied" }),
    asyncHandler(async (req: Request, res: Response) => {
      const jobId = String(req.params.id);
      const job = await storage.getConversionJob(jobId);
      if (!job) return res.status(404).json({ error: "Job not found" });

      const loadScript = job.conversionReport?.qvdMetadata?.loadScript ?? null;
      const review = await storage.getQvdInventoryReview(jobId);
      const info = deriveQvdInventoryStatus(
        loadScript,
        review ? { scriptSha256: review.scriptSha256 } : null,
      );
      const scanRefs =
        loadScript && loadScript.trim() ? extractQvdReferences(loadScript) : [];
      res.json({
        jobId,
        status: info.status,
        staleConfirmation: info.staleConfirmation,
        caveats: info.caveats,
        scriptSha256: info.scriptSha256,
        scanRefs,
        manualRefs: review?.addedRefs ?? [],
        confirmation: review
          ? {
              scriptSha256: review.scriptSha256,
              confirmedBy: review.confirmedBy,
              confirmedByUsername: review.confirmedByUsername,
              confirmedAt: review.confirmedAt,
              note: review.note,
            }
          : null,
      });
    }),
  );

  app.post(
    "/api/jobs/:id/qvd-inventory/confirm",
    requireMinRole("analyst"),
    requireScope({ action: "abac_scope_denied" }),
    asyncHandler(async (req: Request, res: Response) => {
      const jobId = String(req.params.id);
      const parsed = confirmSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return res.status(400).json({
          error: parsed.error.issues[0]?.message ?? "Invalid confirmation request",
        });
      }

      const job = await storage.getConversionJob(jobId);
      if (!job) return res.status(404).json({ error: "Job not found" });
      const loadScript = job.conversionReport?.qvdMetadata?.loadScript ?? null;
      if (!loadScript || !loadScript.trim()) {
        return res.status(400).json({
          error:
            "This job has no load script — there is no QVD inventory to confirm.",
        });
      }
      const caveats = qvdInventoryCaveats(loadScript);
      if (caveats.length === 0) {
        return res.status(400).json({
          error:
            "Nothing to confirm — static analysis already enumerates this script's QVD references (no variables, loops, or unfetched includes).",
        });
      }

      const addedRefs: QvdManualRef[] = [];
      for (const entry of parsed.data.addedRefs ?? []) {
        const result = parseManualQvdPath(entry.path);
        if (!result.ok) {
          return res.status(400).json({ error: result.error });
        }
        addedRefs.push(result.ref);
      }

      const note = parsed.data.note?.trim() ? parsed.data.note.trim() : null;
      const saved = await storage.saveQvdInventoryReview({
        jobId,
        expectedScriptSha256: parsed.data.scriptSha256.toLowerCase(),
        addedRefs,
        note,
        confirmedBy: (req.user as any)?.id ?? null,
      });
      if (!saved.ok) {
        if (saved.reason === "job_not_found") {
          return res.status(404).json({ error: "Job not found" });
        }
        if (saved.reason === "no_script") {
          return res.status(400).json({
            error:
              "This job has no load script — there is no QVD inventory to confirm.",
          });
        }
        // script_changed: the conversion was re-run between the reviewer's
        // read and their confirm — they must review the NEW script.
        return res.status(409).json({
          error:
            "The load script changed since this inventory was loaded — review the current script before confirming.",
          currentScriptSha256: saved.currentScriptSha256,
        });
      }

      await appendAuditLog({
        jobId,
        userId: (req.user as any)?.id ?? null,
        username: (req.user as any)?.username ?? null,
        action: "qvd_registry_changed",
        details: {
          op: "inventory_confirmed",
          scriptSha256: saved.review.scriptSha256,
          caveats: caveats.map((c) => ({ code: c.code, count: c.count })),
          addedRefCount: saved.review.addedRefs.length,
          ...(saved.review.addedRefs.length > 0
            ? { addedRefs: saved.review.addedRefs.map((r) => r.basename) }
            : {}),
          ...(note ? { note } : {}),
        },
        ipAddress: safeReqIp(req),
        userAgent: safeReqHeader(req, "user-agent"),
      });

      res.json({ ok: true, review: saved.review, indexRows: saved.indexRows });
    }),
  );

  app.delete(
    "/api/jobs/:id/qvd-inventory/confirm",
    requireMinRole("analyst"),
    requireScope({ action: "abac_scope_denied" }),
    asyncHandler(async (req: Request, res: Response) => {
      const jobId = String(req.params.id);
      const existing = await storage.getQvdInventoryReview(jobId);
      if (!existing) {
        return res.status(404).json({ error: "No confirmation to revoke" });
      }
      const deleted = await storage.deleteQvdInventoryReview(jobId);
      if (!deleted) {
        return res.status(404).json({ error: "No confirmation to revoke" });
      }

      await appendAuditLog({
        jobId,
        userId: (req.user as any)?.id ?? null,
        username: (req.user as any)?.username ?? null,
        action: "qvd_registry_changed",
        details: {
          op: "inventory_confirmation_revoked",
          scriptSha256: existing.scriptSha256,
          addedRefCount: existing.addedRefs.length,
        },
        ipAddress: safeReqIp(req),
        userAgent: safeReqHeader(req, "user-agent"),
      });

      res.json({ ok: true });
    }),
  );
}
