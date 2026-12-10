import type { Express, Request, Response } from "express";
import { z } from "zod";
import { asyncHandler } from "../middleware/errorHandler";
import { requireMinRole } from "../middleware/auth";
import { storage } from "../storage";
import { getClientInfo } from "./clientInfo";
import { MAX_PAGE_SIZE } from "./pagination";

/**
 * Sprint #9: audit-chain administration.
 *
 *   GET /api/admin/audit/verify?since=ISO&until=ISO
 *     Walk the audit chain and report tampering. Admin-only.
 *     `since`/`until` are optional ISO timestamps; when both omitted, the
 *     full chain is verified (acceptable up to ~10M rows; for larger
 *     installations operators should slice with `since`).
 *
 *   GET /api/admin/audit/tail?limit=20
 *     Return the most recent rows including their hash chain fields, so
 *     an external WORM-anchor process (S3 Object Lock, signed timestamp)
 *     can capture the latest row_hash on a regular cadence.
 */
const verifyQuery = z.object({
  since: z.string().datetime().optional(),
  until: z.string().datetime().optional(),
});

const tailQuery = z.object({
  // Task #251 — align the tail ceiling with the shared MAX_PAGE_SIZE. The only
  // shipped caller (the WORM-anchor job) uses limit=1, so this is a hardening
  // change, not a behavior change for real callers.
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(20),
});

export function registerAuditRoutes(app: Express) {
  app.get(
    "/api/admin/audit/verify",
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = verifyQuery.safeParse(req.query);
      if (!parsed.success) {
        return res.status(400).json({ error: "Invalid query", details: parsed.error.flatten() });
      }
      const opts = {
        since: parsed.data.since ? new Date(parsed.data.since) : undefined,
        until: parsed.data.until ? new Date(parsed.data.until) : undefined,
      };
      const result = await storage.verifyAuditChain(opts);
      // Audit the verification itself — operators should be able to prove
      // that compliance scans occurred and what they returned.
      await storage.createAuditLog({
        jobId: null,
        action: "file_downloaded", // reusing existing enum; real "audit_verified" enum lands in a follow-up MINOR
        details: {
          op: "audit_chain_verify",
          ok: result.ok,
          totalRows: result.totalRows,
          brokenCount: result.brokenRowIds.length,
          since: opts.since?.toISOString() ?? null,
          until: opts.until?.toISOString() ?? null,
        },
        ...getClientInfo(req),
      });
      res.json(result);
    }),
  );

  app.get(
    "/api/admin/audit/tail",
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = tailQuery.safeParse(req.query);
      if (!parsed.success) {
        return res.status(400).json({ error: "Invalid query", details: parsed.error.flatten() });
      }
      const rows = await storage.getAuditLogs({ limit: parsed.data.limit, offset: 0 });
      res.json({
        rows: rows.map((r) => ({
          id: r.id,
          createdAt: r.createdAt,
          action: r.action,
          username: r.username,
          rowHash: r.rowHash,
          prevHash: r.prevHash,
        })),
      });
    }),
  );
}
