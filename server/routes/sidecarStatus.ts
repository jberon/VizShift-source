/**
 * Task #79 — Sidecar liveness probe.
 *
 *   GET /api/sidecar-status      — analyst+ — JSON snapshot for the UI banner.
 *
 * The Conversion Report banner polls this every 60s; do NOT make
 * the response heavy. The aggregate is two `SUM(CASE WHEN …)`
 * queries against the queue tables — cheap.
 */
import type { Express, Request, Response } from "express";
import { storage } from "../storage";
import { requireMinRole } from "../middleware/auth";
import { asyncHandler } from "../middleware/errorHandler";

export function registerSidecarStatusRoutes(app: Express): void {
  app.get(
    "/api/sidecar-status",
    // analyst+ — matches /api/workers/health. Viewers don't see the
    // Conversion Report dialog where this banner renders, so there's
    // no UX cost to the floor.
    requireMinRole("analyst"),
    asyncHandler(async (_req: Request, res: Response) => {
      const snapshot = await storage.getSidecarStatus();
      // Short, polite cache header so a tab refresh isn't free
      // floor-mashing the DB.
      res.setHeader("Cache-Control", "private, max-age=15");
      res.json(snapshot);
    }),
  );
}
