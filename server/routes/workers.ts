/**
 * Sprint #8 routes: worker observability + admin actions + Prometheus metrics
 * + frontend config surface.
 *
 *   GET  /api/config            — public worker config (consumed by UI)
 *   GET  /api/workers/health    — per-worker leases + oldest claim age
 *   GET  /metrics               — Prometheus text exposition (no auth — typically
 *                                 firewalled to scraper subnet on-prem)
 *   POST /api/jobs/:id/force-requeue   — admin: clear lease, requeue immediately
 *   POST /api/jobs/:id/force-fail      — admin: terminal-fail with reason='cancelled'
 */
import type { Express, Request, Response } from "express";
import { storage } from "../storage";
import { workerConfig } from "../config";
import { renderMetrics, renderOrgMetering, sidecarSnapshotToMetrics } from "../metrics";
import { listOrgUsageForPeriod, periodYm } from "../services/metering";
import { requireMinRole } from "../middleware/auth";
import { asyncHandler } from "../middleware/errorHandler";
import { getClientInfo } from "./clientInfo";

export function registerWorkerRoutes(app: Express): void {
  // Public read-only config so the queue UI can surface the same staleMs +
  // maxAttempts numbers the server enforces (no more drifting hardcodes).
  app.get("/api/config", (_req: Request, res: Response) => {
    res.json({
      staleMs: workerConfig.staleMs,
      maxClaimAttempts: workerConfig.maxClaimAttempts,
      retryBaseMs: workerConfig.retryBaseMs,
      reapIntervalMs: workerConfig.reapIntervalMs,
      pollIntervalMs: workerConfig.pollIntervalMs,
    });
  });

  app.get("/api/workers/health", requireMinRole("analyst"), asyncHandler(async (_req: Request, res: Response) => {
    const [workers, stats] = await Promise.all([
      storage.getWorkerHealth(),
      storage.getJobStats({ staleMs: workerConfig.staleMs }),
    ]);
    res.json({ workers, stats, staleMs: workerConfig.staleMs });
  }));

  // Prometheus scrape endpoint. Intentionally unauthenticated so a sidecar
  // scraper doesn't need a session cookie; on-prem deployments should restrict
  // network access to the metrics port at the reverse-proxy layer.
  app.get("/metrics", asyncHandler(async (_req: Request, res: Response) => {
    const period = periodYm();
    const [stats, sidecarSnapshot, orgUsage] = await Promise.all([
      storage.getJobStats({ staleMs: workerConfig.staleMs }),
      storage.getSidecarStatus(),
      // Task #136 — per-org gauges. Best effort: a metering query
      // failure must not break the scrape.
      listOrgUsageForPeriod(period).catch(() => []),
    ]);
    res.setHeader("Content-Type", "text/plain; version=0.0.4");
    const base = renderMetrics(stats, sidecarSnapshotToMetrics(sidecarSnapshot));
    res.send(base + renderOrgMetering(orgUsage));
  }));

  app.post("/api/jobs/:id/force-requeue", requireMinRole("admin"), asyncHandler(async (req: Request, res: Response) => {
    const id = String(req.params.id);
    const before = await storage.getConversionJob(id);
    if (!before) return res.status(404).json({ error: "Job not found" });
    const overrideLifetimeCap = req.body?.overrideLifetimeCap === true;
    const ci = getClientInfo(req);
    const updated = await storage.forceRequeueJobWithAudit({
      id,
      overrideLifetimeCap,
      audit: {
        jobId: id,
        action: "conversion_requeued",
        details: {
          overrideLifetimeCap,
          previousAttemptCount: before.attemptCount,
          previousAttemptGeneration: before.attemptGeneration,
          previousStatus: before.status,
          previousWorker: before.workerId,
        },
        ...ci,
      },
    });
    if (!updated) {
      if (before.blobsPurgedAt) {
        return res.status(409).json({ error: "Purged jobs cannot be requeued" });
      }
      return res.status(409).json({
        error: "Job has exhausted its lifetime attempt cap; set overrideLifetimeCap=true to requeue it",
      });
    }
    res.json({ success: true, job: updated });
  }));

  app.post("/api/jobs/:id/force-fail", requireMinRole("admin"), asyncHandler(async (req: Request, res: Response) => {
    const id = String(req.params.id);
    const reason = typeof req.body?.reason === "string" ? req.body.reason.slice(0, 500) : "Cancelled by administrator";
    const before = await storage.getConversionJob(id);
    if (!before) return res.status(404).json({ error: "Job not found" });
    const updated = await storage.forceFailJob(id, reason);
    if (!updated) return res.status(404).json({ error: "Job not found" });
    const ci = getClientInfo(req);
    await storage.createAuditLog({
      jobId: id,
      action: "conversion_failed",
      details: { adminAction: "force-fail", reason, previousStatus: before.status, previousWorker: before.workerId },
      ...ci,
    });
    res.json({ success: true, job: updated });
  }));
}
