/**
 * Task #179 — Conversion Fidelity Report endpoints.
 *
 *   GET /api/jobs/:id/fidelity-report            → per-dashboard JSON
 *   GET /api/jobs/:id/fidelity-report?format=csv → per-dashboard CSV
 *   GET /api/fidelity/estate                      → estate roll-up JSON
 *   GET /api/fidelity/estate?format=csv           → estate roll-up CSV
 *
 * Auth (threat-model G1/G2): the per-job route requires a session AND the
 * item-level ABAC scope check (same as `/api/jobs/:id`); the estate route
 * requires a session and pushes the scope predicate into the query (same as
 * `/api/jobs/triage-summary`) so a scoped user can never roll up jobs they
 * couldn't individually read.
 *
 * The `/api/fidelity/*` prefix deliberately dodges the `/api/jobs/:id`
 * dynamic-segment trap (a `/api/jobs/fidelity-summary` would be captured as an
 * `:id`). Pure aggregation lives in `./fidelityReport-pure` so it can be unit
 * tested without booting the server.
 */
import type { Express, Request, Response } from "express";
import { storage } from "../storage";
import { asyncHandler } from "../middleware/errorHandler";
import { requireAuth } from "../middleware/auth";
import { requireScope, scopeFromRequest } from "../middleware/scope";
import { getClientInfo } from "./clientInfo";
import {
  buildFidelityReport,
  summarizeEstate,
  fidelityReportToCsv,
  estateFidelityToCsv,
} from "./fidelityReport-pure";

function wantsCsv(req: Request): boolean {
  return (req.query.format as string | undefined)?.toLowerCase() === "csv";
}

function csvFilename(name: string, suffix: string): string {
  return `${name.replace(/[^a-zA-Z0-9._-]/g, "_")}_${suffix}.csv`;
}

export function registerFidelityReportRoutes(app: Express): void {
  // Estate roll-up. Scope-filtered like triage-summary; only completed jobs
  // are credited inside summarizeEstate.
  app.get(
    "/api/fidelity/estate",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const scope = scopeFromRequest(req);
      const jobs = await storage.getConversionJobs({ scope });
      const estate = summarizeEstate(jobs);

      if (wantsCsv(req)) {
        // Task #416: CSV is a deliberate EXPORT (the JSON branch is the
        // page-view read and stays unaudited — see docs/audit-integrity.md).
        const clientInfo = getClientInfo(req);
        await storage.createAuditLog({
          jobId: null,
          action: "file_downloaded",
          details: { op: "fidelity_estate_csv", jobCount: jobs.length },
          ...clientInfo,
        });
        res.setHeader("Content-Type", "text/csv; charset=utf-8");
        res.setHeader("Content-Disposition", `attachment; filename="estate_fidelity_report.csv"`);
        return res.send(estateFidelityToCsv(estate));
      }
      res.json(estate);
    }),
  );

  // Per-dashboard report. requireAuth + item-level ABAC (default resolver on
  // req.params.id) mirrors `/api/jobs/:id`.
  app.get(
    "/api/jobs/:id/fidelity-report",
    requireAuth,
    requireScope({ action: "abac_scope_denied" }),
    asyncHandler(async (req: Request, res: Response) => {
      const job = await storage.getConversionJob(String(req.params.id));
      if (!job) {
        return res.status(404).json({ error: "Job not found" });
      }

      const report = buildFidelityReport(job);

      if (wantsCsv(req)) {
        // Task #416: CSV is a deliberate EXPORT (the JSON branch is the
        // page-view read and stays unaudited — see docs/audit-integrity.md).
        const clientInfo = getClientInfo(req);
        await storage.createAuditLog({
          jobId: job.id,
          action: "file_downloaded",
          details: { op: "fidelity_report_csv" },
          ...clientInfo,
        });
        res.setHeader("Content-Type", "text/csv; charset=utf-8");
        res.setHeader(
          "Content-Disposition",
          `attachment; filename="${csvFilename(job.name, "fidelity_report")}"`,
        );
        return res.send(fidelityReportToCsv(report));
      }
      res.json(report);
    }),
  );
}
