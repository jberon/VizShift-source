/**
 * Task #400 — QVD supply-chain map endpoint.
 *
 * GET /api/qvd-supply-chain
 *   ?limit=&offset=   — pagination over the per-file list (default 25, max 100)
 *   ?file=<basename>  — exact-file drill-in (report placeholder guidance links here)
 *   ?pattern=<glob>   — registry-pattern drill-in (registry rows link here)
 *
 * Read-only rollup of the derived job_qvd_index — no report JSON parsed, no
 * writes. Coverage + impact queue are estate-wide regardless of filters.
 */

import type { Express } from "express";
import { requireAuth } from "../middleware/auth";
import { asyncHandler } from "../middleware/errorHandler";
import { parsePageParams } from "./pagination";
import { buildQvdSupplyChain } from "../services/qvdSupplyChain";

/** Bound filter inputs — a runaway query string must not reach the matcher. */
const MAX_FILTER_LENGTH = 512;

function filterParam(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const trimmed = v.trim().slice(0, MAX_FILTER_LENGTH);
  return trimmed.length > 0 ? trimmed : null;
}

export function registerQvdSupplyChainRoutes(app: Express): void {
  app.get(
    "/api/qvd-supply-chain",
    requireAuth,
    asyncHandler(async (req, res) => {
      const { limit, offset } = parsePageParams(req.query, {
        defaultLimit: 25,
        maxLimit: 100,
      });
      const result = await buildQvdSupplyChain({
        limit,
        offset,
        file: filterParam(req.query.file),
        pattern: filterParam(req.query.pattern),
      });
      res.json(result);
    }),
  );
}
