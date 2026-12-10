/**
 * Task #180 — "Finish in Power BI" punch-list endpoint.
 *
 *   GET /api/jobs/:id/punch-list             → per-dashboard JSON
 *   GET /api/jobs/:id/punch-list?format=csv  → per-dashboard CSV (formula-safe)
 *   GET /api/jobs/:id/punch-list?format=md   → per-dashboard Markdown checklist
 *
 * Auth (threat-model G1/G2): requireAuth + item-level ABAC scope (default
 * resolver on `req.params.id`) — identical to `/api/jobs/:id` and the sibling
 * fidelity-report route. The pure aggregation lives in `./punchList-pure` so it
 * unit-tests without booting the server.
 */
import type { Express, Request, Response } from "express";
import { storage } from "../storage";
import { asyncHandler } from "../middleware/errorHandler";
import { requireAuth } from "../middleware/auth";
import { requireScope } from "../middleware/scope";
import { getClientInfo } from "./clientInfo";
import { buildPunchList, punchListToCsv, punchListToMarkdown } from "./punchList-pure";

function csvFilename(name: string, suffix: string, ext: string): string {
  return `${name.replace(/[^a-zA-Z0-9._-]/g, "_")}_${suffix}.${ext}`;
}

export function registerPunchListRoutes(app: Express): void {
  app.get(
    "/api/jobs/:id/punch-list",
    requireAuth,
    requireScope({ action: "abac_scope_denied" }),
    asyncHandler(async (req: Request, res: Response) => {
      const job = await storage.getConversionJob(String(req.params.id));
      if (!job) {
        return res.status(404).json({ error: "Job not found" });
      }

      const punchList = buildPunchList(job);
      const format = (req.query.format as string | undefined)?.toLowerCase();

      if (format === "csv") {
        // Task #416: file egress is audited; the JSON branch below is a
        // page-view read and stays deliberately unaudited (see
        // docs/audit-integrity.md § Deliberately unaudited surfaces).
        await storage.createAuditLog({
          jobId: job.id,
          action: "file_downloaded",
          details: { op: "punch_list_csv" },
          ...getClientInfo(req),
        });
        res.setHeader("Content-Type", "text/csv; charset=utf-8");
        res.setHeader(
          "Content-Disposition",
          `attachment; filename="${csvFilename(job.name, "finish_in_powerbi", "csv")}"`,
        );
        return res.send(punchListToCsv(punchList));
      }

      if (format === "md" || format === "markdown") {
        await storage.createAuditLog({
          jobId: job.id,
          action: "file_downloaded",
          details: { op: "punch_list_md" },
          ...getClientInfo(req),
        });
        res.setHeader("Content-Type", "text/markdown; charset=utf-8");
        res.setHeader(
          "Content-Disposition",
          `attachment; filename="${csvFilename(job.name, "finish_in_powerbi", "md")}"`,
        );
        return res.send(punchListToMarkdown(punchList));
      }

      res.json(punchList);
    }),
  );
}
