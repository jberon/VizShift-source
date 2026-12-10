/**
 * Per-job analyst confirmations for storage-mode (Import / DirectQuery /
 * Composite-Dual) recommendations (Task #133).
 *
 *   PUT /api/jobs/:id/storage-mode-decisions
 *
 * Decisions semantics: **replace, not merge.** The PUT body's
 * `decisions` map fully replaces any prior
 * `conversionReport.storageModeDecisions`. The UI always submits the
 * full per-table map, so partial submissions from scripted clients
 * will silently drop unmentioned tables — by design. Callers that
 * need a true merge must read-modify-write client-side.
 *
 * Decisions are constrained to detected recommendations: every key
 * MUST match a `storageModeRecommendations[].tableName`, and a chosen
 * `direct_query` / `dual` mode is rejected unless the recommender
 * deemed the source DQ-eligible (`recommendedMode !== "import"` OR
 * the table appeared with a non-`source_not_foldable` reason). This
 * prevents a malicious or buggy client from stamping DirectQuery onto
 * a table whose source kind cannot fold.
 */
import type { Express, Request, Response } from "express";
import { z } from "zod";
import { asyncHandler } from "../middleware/errorHandler";
import { requireAuth, requireMinRole } from "../middleware/auth";
import { appendAuditLog } from "../audit/chain";
import { safeReqIp, safeReqHeader } from "../lib/reqContext";
import { storage } from "../storage";
import type { ConversionReport } from "@shared/schema";

const decisionSchema = z.object({
  mode: z.enum(["import", "direct_query", "dual"]),
});

const decisionsBodySchema = z.object({
  decisions: z.record(z.string().min(1).max(200), decisionSchema),
  /**
   * Per-table override map. When `true` for a table, the route allows
   * a `direct_query` / `dual` decision EVEN IF the recommender raised
   * foldability warnings (e.g. computed projections, Qlik-specific
   * WHERE functions). Default behavior refuses such decisions — the
   * analyst must explicitly acknowledge that the published model may
   * not fold and they accept the perf risk. Acknowledgements are
   * mirrored into the audit row so the forensic trail is complete.
   */
  acknowledgeFoldingWarnings: z
    .record(z.string().min(1).max(200), z.boolean())
    .optional(),
});

function actor(req: Request): { userId: string | null; username: string | null } {
  const u = req.user as { id?: string; username?: string } | undefined;
  return { userId: u?.id ?? null, username: u?.username ?? null };
}

export function registerStorageModeRoutes(app: Express): void {
  app.put(
    "/api/jobs/:id/storage-mode-decisions",
    requireAuth,
    requireMinRole("analyst"),
    asyncHandler(async (req: Request, res: Response) => {
      const id = String(req.params.id);
      const job = await storage.getConversionJob(id);
      if (!job) return res.status(404).json({ error: "Job not found" });

      const parsed = decisionsBodySchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: parsed.error.issues[0]?.message ?? "Invalid decisions",
          code: "INVALID_DECISIONS",
        });
      }

      const allEntries = Object.entries(parsed.data.decisions);
      if (allEntries.length > 200) {
        return res.status(400).json({
          error: `Too many decisions (${allEntries.length}); maximum is 200 per request`,
          code: "TOO_MANY_DECISIONS",
        });
      }

      const report = (job.conversionReport ?? {}) as ConversionReport;
      const recommendations = report.storageModeRecommendations ?? [];
      const recByTable = new Map(recommendations.map((r) => [r.tableName, r]));

      const acks = parsed.data.acknowledgeFoldingWarnings ?? {};
      const cleaned: Record<string, z.infer<typeof decisionSchema>> = {};
      const acknowledged: string[] = [];
      const rejected: string[] = [];
      for (const [tableName, dec] of allEntries) {
        const rec = recByTable.get(tableName);
        if (!rec) {
          rejected.push(tableName);
          continue;
        }
        // DirectQuery / Composite are only legal when the recommender
        // judged the source DQ-eligible (i.e. didn't tag it
        // `source_not_foldable`). Import is always legal.
        if (
          dec.mode !== "import" &&
          rec.reasonCode === "source_not_foldable"
        ) {
          rejected.push(`${tableName}#source_not_foldable`);
          continue;
        }
        // Foldability enforcement: the recommender's `foldingWarnings`
        // pre-flight surfaces transformations that won't fold to the
        // source (computed projections, Qlik-specific WHERE functions).
        // For DirectQuery / Composite the published model would suffer
        // a query-time perf regression as Power BI pulls the entire
        // table back to fold the unsupported step in memory. Refuse
        // the decision unless the analyst explicitly acknowledged the
        // warning via `acknowledgeFoldingWarnings[tableName] = true`.
        if (
          dec.mode !== "import" &&
          rec.foldingWarnings.length > 0 &&
          !acks[tableName]
        ) {
          rejected.push(`${tableName}#folding_warnings_unacknowledged`);
          continue;
        }
        if (
          dec.mode !== "import" &&
          rec.foldingWarnings.length > 0 &&
          acks[tableName]
        ) {
          acknowledged.push(tableName);
        }
        cleaned[tableName] = dec;
      }
      if (rejected.length > 0 && Object.keys(cleaned).length === 0) {
        return res.status(400).json({
          error: "No decisions matched detected storage-mode recommendations",
          code: "NO_VALID_RECOMMENDATIONS",
          rejected,
        });
      }

      const nextReport: ConversionReport = {
        ...report,
        storageModeDecisions: cleaned,
      };
      await storage.updateConversionJob(id, { conversionReport: nextReport });

      const who = actor(req);
      await appendAuditLog({
        jobId: id,
        userId: who.userId,
        username: who.username,
        action: "storage_mode_decisions_updated",
        details: {
          count: Object.keys(cleaned).length,
          ...(rejected.length > 0 ? { rejected } : {}),
          ...(acknowledged.length > 0
            ? { acknowledgedFoldingWarnings: acknowledged }
            : {}),
          modes: Object.fromEntries(
            Object.entries(cleaned).map(([k, v]) => [k, v.mode]),
          ),
        },
        ipAddress: safeReqIp(req),
        userAgent: safeReqHeader(req, "user-agent"),
      });

      return res.json({
        ok: true,
        count: Object.keys(cleaned).length,
        ...(rejected.length > 0 ? { rejected } : {}),
      });
    }),
  );
}
