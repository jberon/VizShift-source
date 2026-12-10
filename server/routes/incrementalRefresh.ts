/**
 * Admin defaults + per-job confirmations for incremental refresh
 * (Task #132).
 *
 *   GET    /api/admin/incremental-refresh-defaults
 *   PUT    /api/admin/incremental-refresh-defaults
 *   DELETE /api/admin/incremental-refresh-defaults
 *   PUT    /api/jobs/:id/incremental-refresh-decisions
 *
 * Admin endpoints are tamper-evident-audited. Per-job decision edits
 * are previewed-only state that takes effect on the next regenerate
 * (download path) — the regenerate is itself audited.
 *
 * Decisions semantics: **replace, not merge.** The PUT body's
 * `decisions` map fully replaces any prior
 * `conversionReport.incrementalRefreshDecisions`. The UI always
 * submits the full per-candidate map, so partial submissions from
 * scripted clients will silently drop unmentioned tables — by design.
 * Callers that need a true merge must read-modify-write client-side.
 */
import type { Express, Request, Response } from "express";
import { z } from "zod";
import { asyncHandler } from "../middleware/errorHandler";
import { requireAuth, requireMinRole } from "../middleware/auth";
import { appendAuditLog } from "../audit/chain";
import { safeReqIp, safeReqHeader } from "../lib/reqContext";
import { storage } from "../storage";
import {
  loadIncrementalRefreshDefaults,
  saveIncrementalRefreshDefaults,
  clearIncrementalRefreshDefaults,
  incrementalRefreshDefaultsSchema,
} from "../services/incrementalRefreshSettings";
import type { ConversionReport } from "@shared/schema";

const decisionSchema = z.object({
  confirmed: z.boolean(),
  dateColumn: z.string().min(1).max(200),
  historyYears: z.number().int().min(1).max(50),
  incrementalDays: z.number().int().min(1).max(3650),
});

const decisionsBodySchema = z.object({
  decisions: z.record(z.string().min(1).max(200), decisionSchema),
});

function actor(req: Request): { userId: string | null; username: string | null } {
  const u = req.user as { id?: string; username?: string } | undefined;
  return { userId: u?.id ?? null, username: u?.username ?? null };
}

export function registerIncrementalRefreshRoutes(app: Express): void {
  app.get(
    "/api/admin/incremental-refresh-defaults",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (_req: Request, res: Response) => {
      res.json(await loadIncrementalRefreshDefaults());
    }),
  );

  app.put(
    "/api/admin/incremental-refresh-defaults",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = incrementalRefreshDefaultsSchema.safeParse(req.body);
      if (!parsed.success) {
        return res
          .status(400)
          .json({ error: parsed.error.issues[0]?.message ?? "Invalid policy", code: "INVALID_POLICY" });
      }
      const who = actor(req);
      await saveIncrementalRefreshDefaults(parsed.data, who.userId);
      await appendAuditLog({
        jobId: null,
        userId: who.userId,
        username: who.username,
        action: "incremental_refresh_defaults_updated",
        details: { ...parsed.data },
        ipAddress: safeReqIp(req),
        userAgent: safeReqHeader(req, "user-agent"),
      });
      return res.json({ ok: true, ...(await loadIncrementalRefreshDefaults()) });
    }),
  );

  app.delete(
    "/api/admin/incremental-refresh-defaults",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      await clearIncrementalRefreshDefaults();
      const who = actor(req);
      await appendAuditLog({
        jobId: null,
        userId: who.userId,
        username: who.username,
        action: "incremental_refresh_defaults_cleared",
        details: {},
        ipAddress: safeReqIp(req),
        userAgent: safeReqHeader(req, "user-agent"),
      });
      return res.json({ ok: true, ...(await loadIncrementalRefreshDefaults()) });
    }),
  );

  app.put(
    "/api/jobs/:id/incremental-refresh-decisions",
    requireAuth,
    requireMinRole("analyst"),
    asyncHandler(async (req: Request, res: Response) => {
      const id = String(req.params.id);
      const job = await storage.getConversionJob(id);
      if (!job) return res.status(404).json({ error: "Job not found" });

      const parsed = decisionsBodySchema.safeParse(req.body);
      if (!parsed.success) {
        return res
          .status(400)
          .json({ error: parsed.error.issues[0]?.message ?? "Invalid decisions", code: "INVALID_DECISIONS" });
      }
      // Hard-cap object size so a runaway client can't blow up the
      // conversionReport JSON column. Reject explicitly instead of
      // silently truncating so scripted clients get a loud failure.
      const allEntries = Object.entries(parsed.data.decisions);
      if (allEntries.length > 200) {
        return res.status(400).json({
          error: `Too many decisions (${allEntries.length}); maximum is 200 per request`,
          code: "TOO_MANY_DECISIONS",
        });
      }
      const entries = allEntries;
      const report = (job.conversionReport ?? {}) as ConversionReport;
      // Constrain decisions to detected candidates: every key must
      // match a `modelExtensions.incrementalRefresh[].tableName` and
      // (when supplied) `dateColumn` must match the candidate's
      // detected date column. Prevents a malicious or buggy client
      // from stamping a refresh policy onto a table the detector
      // never flagged as IR-eligible.
      const candidates = ((report as {
        modelExtensions?: { incrementalRefresh?: Array<{ tableName: string; dateColumn: string }> };
      }).modelExtensions?.incrementalRefresh ?? []);
      const candidateByTable = new Map(candidates.map((c) => [c.tableName, c]));
      const cleaned: Record<string, z.infer<typeof decisionSchema>> = {};
      const rejected: string[] = [];
      for (const [tableName, dec] of entries) {
        const cand = candidateByTable.get(tableName);
        if (!cand) {
          rejected.push(tableName);
          continue;
        }
        if (dec.dateColumn !== cand.dateColumn) {
          rejected.push(`${tableName}#dateColumn`);
          continue;
        }
        cleaned[tableName] = dec;
      }
      if (rejected.length > 0 && Object.keys(cleaned).length === 0) {
        return res.status(400).json({
          error: "No decisions matched detected incremental-refresh candidates",
          code: "NO_VALID_CANDIDATES",
          rejected,
        });
      }

      const nextReport: ConversionReport = {
        ...report,
        incrementalRefreshDecisions: cleaned,
      };
      await storage.updateConversionJob(id, { conversionReport: nextReport });
      return res.json({
        ok: true,
        count: Object.keys(cleaned).length,
        ...(rejected.length > 0 ? { rejected } : {}),
      });
    }),
  );
}
