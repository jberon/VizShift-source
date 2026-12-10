/**
 * Sprint #8 route tests: /api/config, /api/workers/health, /metrics,
 * force-requeue, force-fail. Mirrors the handler-extraction pattern used by
 * jobs.test.ts so we exercise the same code path Express uses without
 * actually booting the server.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Request, Response, NextFunction } from "express";

vi.mock("../storage", () => ({
  storage: {
    getWorkerHealth: vi.fn(),
    getJobStats: vi.fn(),
    getSidecarStatus: vi.fn(),
    getConversionJob: vi.fn(),
    forceRequeueJob: vi.fn(),
    forceRequeueJobWithAudit: vi.fn(),
    forceFailJob: vi.fn(),
    createAuditLog: vi.fn(),
  },
}));

vi.mock("../middleware/auth", () => ({
  requireAuth: (_req: Request, _res: Response, next: NextFunction) => next(),
  requireMinRole: () => (_req: Request, _res: Response, next: NextFunction) => next(),
}));

vi.mock("../middleware/errorHandler", () => ({
  asyncHandler: (fn: Function) => fn,
}));

import { storage } from "../storage";
import { registerWorkerRoutes } from "./workers";
import { _resetCounters } from "../metrics";

function createMockRes() {
  const res: any = {};
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  res.send = vi.fn().mockReturnValue(res);
  res.setHeader = vi.fn().mockReturnValue(res);
  return res as Response;
}

function extractHandlers() {
  const routes: Record<string, Function> = {};
  const app: any = {};
  for (const m of ["get", "post", "put", "patch", "delete"]) {
    app[m] = vi.fn((...args: any[]) => {
      const path = args[0];
      const handler = args[args.length - 1];
      routes[`${m.toUpperCase()} ${path}`] = handler;
    });
  }
  registerWorkerRoutes(app);
  return routes;
}

describe("Worker Routes (Sprint #8)", () => {
  let handlers: Record<string, Function>;

  beforeEach(() => {
    vi.clearAllMocks();
    _resetCounters();
    handlers = extractHandlers();
  });

  describe("GET /api/config", () => {
    it("returns worker config snapshot for the UI", async () => {
      const res = createMockRes();
      await handlers["GET /api/config"]({} as Request, res);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          staleMs: expect.any(Number),
          maxClaimAttempts: expect.any(Number),
          retryBaseMs: expect.any(Number),
          reapIntervalMs: expect.any(Number),
          pollIntervalMs: expect.any(Number),
        }),
      );
    });
  });

  describe("GET /api/workers/health", () => {
    it("aggregates getWorkerHealth + getJobStats", async () => {
      (storage.getWorkerHealth as any).mockResolvedValue([
        { workerId: "w-1", jobCount: 2, oldestClaimAgeMs: 1234, oldestJobId: "j-1" },
      ]);
      (storage.getJobStats as any).mockResolvedValue({
        pending: 5, inFlight: 2, failed: 1, completed: 10, stalled: 0, activeWorkers: 1,
      });
      const res = createMockRes();
      await handlers["GET /api/workers/health"]({} as Request, res);
      expect(res.json).toHaveBeenCalledWith({
        workers: [{ workerId: "w-1", jobCount: 2, oldestClaimAgeMs: 1234, oldestJobId: "j-1" }],
        stats: expect.objectContaining({ pending: 5, inFlight: 2, activeWorkers: 1 }),
        staleMs: expect.any(Number),
      });
    });
  });

  describe("GET /metrics", () => {
    it("renders Prometheus text exposition with counters + gauges", async () => {
      (storage.getJobStats as any).mockResolvedValue({
        pending: 3, inFlight: 1, failed: 0, completed: 7, stalled: 0, activeWorkers: 1,
      });
      (storage.getSidecarStatus as any).mockResolvedValue({
        pbixPostprocess: { enabled: true, queueDepth: 4, inFlight: 1, activeWorkers: 1, lastClaimAt: new Date(), oldestPendingAgeMs: null, stale: false },
        visualFidelity: { enabled: false, queueDepth: 0, inFlight: 0, activeWorkers: 0, lastClaimAt: null, oldestPendingAgeMs: null, stale: false },
        thresholds: { warnMs: 1800000, pageMs: 7200000 },
      });
      const res = createMockRes();
      await handlers["GET /metrics"]({} as Request, res);
      expect(res.setHeader).toHaveBeenCalledWith("Content-Type", "text/plain; version=0.0.4");
      const body = (res.send as any).mock.calls[0][0] as string;
      expect(body).toContain("# TYPE vizshift_jobs_claimed_total counter");
      expect(body).toContain("vizshift_jobs_pending 3");
      expect(body).toContain("vizshift_jobs_in_flight 1");
      expect(body).toContain("vizshift_jobs_completed 7");
      expect(body).toContain("vizshift_workers_active 1");
      expect(body).toContain("vizshift_pbix_postprocess_enabled 1");
      expect(body).toContain("vizshift_pbix_postprocess_queue_depth 4");
      expect(body).toContain("vizshift_visual_fidelity_enabled 0");
    });
  });

  describe("POST /api/jobs/:id/force-requeue", () => {
    it("404s when job missing", async () => {
      (storage.getConversionJob as any).mockResolvedValue(undefined);
      const res = createMockRes();
      await handlers["POST /api/jobs/:id/force-requeue"](
        { params: { id: "missing" }, headers: {}, socket: {} } as any,
        res,
      );
      expect(res.status).toHaveBeenCalledWith(404);
      expect(storage.forceRequeueJob).not.toHaveBeenCalled();
    });

    it("requeues, audit-logs with previous worker, and returns updated job", async () => {
      (storage.getConversionJob as any).mockResolvedValue({ id: "j-1", status: "claimed", workerId: "w-9" });
      (storage.forceRequeueJobWithAudit as any).mockResolvedValue({ id: "j-1", status: "pending" });
      const res = createMockRes();
      await handlers["POST /api/jobs/:id/force-requeue"](
        { params: { id: "j-1" }, headers: { "user-agent": "test" }, socket: { remoteAddress: "1.2.3.4" } } as any,
        res,
      );
      expect(storage.forceRequeueJobWithAudit).toHaveBeenCalledWith(expect.objectContaining({
        id: "j-1",
        audit: expect.objectContaining({
          jobId: "j-1",
          action: "conversion_requeued",
          details: expect.objectContaining({
            previousStatus: "claimed",
            previousWorker: "w-9",
          }),
        }),
      }));
      expect(res.json).toHaveBeenCalledWith({ success: true, job: { id: "j-1", status: "pending" } });
    });

    it("requires an explicit body override to requeue an exhausted job", async () => {
      (storage.getConversionJob as any).mockResolvedValue({ id: "j-1", status: "failed", workerId: null });
      (storage.forceRequeueJobWithAudit as any).mockResolvedValue({ id: "j-1", status: "pending" });
      const res = createMockRes();
      await handlers["POST /api/jobs/:id/force-requeue"](
        { params: { id: "j-1" }, body: { overrideLifetimeCap: true }, headers: {}, socket: {} } as any,
        res,
      );
      expect(storage.forceRequeueJobWithAudit).toHaveBeenCalledWith(expect.objectContaining({
        id: "j-1",
        overrideLifetimeCap: true,
      }));
      expect(storage.forceRequeueJobWithAudit).toHaveBeenCalledWith(
        expect.objectContaining({
          audit: expect.objectContaining({
            details: expect.objectContaining({ overrideLifetimeCap: true }),
          }),
        }),
      );
    });

    it("returns 409 and writes no audit when the lifetime cap rejects requeue", async () => {
      (storage.getConversionJob as any).mockResolvedValue({
        id: "j-1",
        status: "failed",
        workerId: null,
      });
      (storage.forceRequeueJobWithAudit as any).mockResolvedValue(undefined);
      const res = createMockRes();
      await handlers["POST /api/jobs/:id/force-requeue"](
        { params: { id: "j-1" }, body: {}, headers: {}, socket: {} } as any,
        res,
      );
      expect(res.status).toHaveBeenCalledWith(409);
      expect(storage.createAuditLog).not.toHaveBeenCalled();
    });
  });

  describe("POST /api/jobs/:id/force-fail", () => {
    it("uses provided reason (truncated to 500 chars) and audit-logs", async () => {
      (storage.getConversionJob as any).mockResolvedValue({ id: "j-2", status: "converting", workerId: "w-7" });
      (storage.forceFailJob as any).mockResolvedValue({ id: "j-2", status: "failed", terminalReason: "cancelled" });
      const res = createMockRes();
      const longReason = "x".repeat(700);
      await handlers["POST /api/jobs/:id/force-fail"](
        { params: { id: "j-2" }, body: { reason: longReason }, headers: {}, socket: {} } as any,
        res,
      );
      const callArg = (storage.forceFailJob as any).mock.calls[0];
      expect(callArg[0]).toBe("j-2");
      expect(callArg[1].length).toBe(500);
      expect(storage.createAuditLog).toHaveBeenCalledWith(
        expect.objectContaining({
          action: "conversion_failed",
          details: expect.objectContaining({ adminAction: "force-fail", previousStatus: "converting" }),
        }),
      );
    });

    it("falls back to default reason when none provided", async () => {
      (storage.getConversionJob as any).mockResolvedValue({ id: "j-3", status: "pending", workerId: null });
      (storage.forceFailJob as any).mockResolvedValue({ id: "j-3", status: "failed" });
      const res = createMockRes();
      await handlers["POST /api/jobs/:id/force-fail"](
        { params: { id: "j-3" }, body: {}, headers: {}, socket: {} } as any,
        res,
      );
      expect(storage.forceFailJob).toHaveBeenCalledWith("j-3", "Cancelled by administrator");
    });

    it("404s when job missing", async () => {
      (storage.getConversionJob as any).mockResolvedValue(undefined);
      const res = createMockRes();
      await handlers["POST /api/jobs/:id/force-fail"](
        { params: { id: "nope" }, body: {}, headers: {}, socket: {} } as any,
        res,
      );
      expect(res.status).toHaveBeenCalledWith(404);
      expect(storage.forceFailJob).not.toHaveBeenCalled();
    });
  });
});
