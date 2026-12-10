/**
 * Sprint #11 — Per-job translation report.
 *
 * Surfaces the conversion engine's expression-by-expression output so an
 * analyst can quickly see which expressions translated cleanly, which
 * need a second look, and which require a manual DAX rewrite.
 *
 * Two response shapes:
 *   GET /api/jobs/:id/translation-report                  → JSON
 *   GET /api/jobs/:id/translation-report?format=csv       → CSV (Excel-friendly)
 *
 * The endpoint *re-translates* each original expression through the live
 * `translateQlikToDAX` so confidence + warnings reflect the current
 * translator (including Sprint #11 Set Analysis edge cases). The stored
 * `report.expressionConversions` may have been written by an older
 * translator version; this avoids stale guidance.
 *
 * Sprint #12: pure helpers (`buildTranslationReport`, `reportToCsv`,
 * shared types) live in `./translationReport-pure` so unit tests can
 * import them without dragging in `asyncHandler` → `server/index.ts`.
 */
import type { Express, Request, Response } from "express";
import { storage } from "../storage";
import { asyncHandler } from "../middleware/errorHandler";
import { requireAuth } from "../middleware/auth";
import { requireScope } from "../middleware/scope";
import { getClientInfo } from "./clientInfo";
import { buildTranslationReport, reportToCsv } from "./translationReport-pure";

// Re-export the pure types/helpers so existing call sites (and tests)
// that import from this module continue to work.
export {
  buildTranslationReport,
  reportToCsv,
} from "./translationReport-pure";
export type {
  TranslationReportRow,
  TranslationReportResponse,
} from "./translationReport-pure";

export function registerTranslationReportRoutes(app: Express): void {
  app.get(
    "/api/jobs/:id/translation-report",
    requireAuth,
    requireScope({ action: "abac_scope_denied" }),
    asyncHandler(async (req: Request, res: Response) => {
      const job = await storage.getConversionJob(String(req.params.id));
      if (!job) {
        return res.status(404).json({ error: "Job not found" });
      }

      const report = buildTranslationReport(job);

      if ((req.query.format as string | undefined)?.toLowerCase() === "csv") {
        // Task #416: CSV is a deliberate EXPORT (the JSON branch is the
        // page-view read and stays unaudited — see docs/audit-integrity.md).
        const clientInfo = getClientInfo(req);
        await storage.createAuditLog({
          jobId: job.id,
          action: "file_downloaded",
          details: { op: "translation_report_csv" },
          ...clientInfo,
        });
        res.setHeader("Content-Type", "text/csv; charset=utf-8");
        res.setHeader(
          "Content-Disposition",
          `attachment; filename="${job.name.replace(/[^a-zA-Z0-9._-]/g, "_")}_translation_report.csv"`,
        );
        return res.send(reportToCsv(report));
      }

      res.json(report);
    }),
  );
}
