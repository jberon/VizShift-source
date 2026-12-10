/**
 * Task #439 — Cloud-landing requirements workbook endpoints.
 *
 *   GET /api/landing-requirements               → estate JSON (page view)
 *   GET /api/landing-requirements?format=csv    → flat CSV export
 *   GET /api/landing-requirements?format=xlsx   → multi-sheet workbook
 *
 * Auth: session required; the ABAC scope predicate is pushed into the jobs
 * query (same as `/api/fidelity/estate`) so a scoped user can never roll up
 * apps they couldn't individually read. Exports are audited as
 * `file_downloaded` with `details.op` variants (see docs/audit-integrity.md);
 * the JSON branch is the page-view read and stays unaudited.
 */
import type { Express, Request, Response } from "express";
import { storage } from "../storage";
import { asyncHandler } from "../middleware/errorHandler";
import { requireAuth } from "../middleware/auth";
import { scopeFromRequest } from "../middleware/scope";
import { getClientInfo } from "./clientInfo";
import {
  buildLandingRequirements,
  landingRequirementsToCsv,
  landingRequirementsToXlsx,
} from "./landingRequirements-pure";

export function registerLandingRequirementsRoutes(app: Express): void {
  app.get(
    "/api/landing-requirements",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const scope = scopeFromRequest(req);
      const jobs = await storage.getConversionJobs({ scope });
      // Task #449 — stored confirmations flip "unconfirmed" → "confirmed"
      // per app. Keyed by the scope-filtered job list, so a scoped user's
      // rollup can never leak another department's review facts.
      const reviews = await storage.listQvdInventoryReviewFacts(jobs.map((j) => j.id));
      const lr = buildLandingRequirements(jobs, {
        inventoryReviews: new Map(
          reviews.map((r) => [r.jobId, { scriptSha256: r.scriptSha256 }]),
        ),
      });

      const format = String(req.query.format ?? "").toLowerCase();
      if (format === "csv") {
        const clientInfo = getClientInfo(req);
        await storage.createAuditLog({
          jobId: null,
          action: "file_downloaded",
          details: { op: "landing_requirements_csv", jobCount: jobs.length },
          ...clientInfo,
        });
        res.setHeader("Content-Type", "text/csv; charset=utf-8");
        res.setHeader(
          "Content-Disposition",
          `attachment; filename="cloud_landing_requirements.csv"`,
        );
        return res.send(landingRequirementsToCsv(lr));
      }
      if (format === "xlsx") {
        const clientInfo = getClientInfo(req);
        await storage.createAuditLog({
          jobId: null,
          action: "file_downloaded",
          details: { op: "landing_requirements_xlsx", jobCount: jobs.length },
          ...clientInfo,
        });
        res.setHeader(
          "Content-Type",
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        );
        res.setHeader(
          "Content-Disposition",
          `attachment; filename="cloud_landing_requirements.xlsx"`,
        );
        return res.send(await landingRequirementsToXlsx(lr));
      }
      res.json(lr);
    }),
  );
}
