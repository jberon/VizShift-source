/**
 * Task #293 — GET /api/admin/retention route tests.
 *
 * Locks in: (1) the route is registered behind requireRole("admin") —
 * read-only retention visibility is an admin surface; (2) the response
 * shape {policy, counts, purge, lastRun}; (3) the cutoff handed to
 * getRetentionCounts is null when the policy is disabled and
 * now - purgeAfterDays days when enabled.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Request, Response, NextFunction } from "express";
import { readFileSync } from "node:fs";

const mocks = vi.hoisted(() => ({
  retentionConfig: {
    purgeAfterDays: 0,
    sweepIntervalMs: 21_600_000,
    batchSize: 100,
    leaseMs: 60_000,
    deleteTimeoutMs: 30_000,
    retryBaseMs: 60_000,
    retryCapMs: 21_600_000,
    maxAttempts: 8,
    reconciliationBatchSize: 100,
  },
  storage: { getRetentionCounts: vi.fn(), getRetentionPurgeStatus: vi.fn() },
  requireRoleCalls: [] as string[],
}));

vi.mock("../storage", () => ({ storage: mocks.storage }));
vi.mock("../config", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../config")>();
  return { ...actual, retentionConfig: mocks.retentionConfig };
});
vi.mock("../middleware/auth", () => ({
  requireRole: (role: string) => {
    mocks.requireRoleCalls.push(role);
    return (_req: Request, _res: Response, next: NextFunction) => next();
  },
}));
vi.mock("../middleware/errorHandler", () => ({
  asyncHandler: (fn: Function) => fn,
}));

import { registerRetentionRoutes } from "./retention";

function makeRes() {
  const res: any = {};
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  return res as Response & { json: ReturnType<typeof vi.fn> };
}

function collect() {
  const routes: Record<string, Function> = {};
  const app: any = {};
  for (const m of ["get", "post", "put", "patch", "delete"]) {
    app[m] = vi.fn((...args: any[]) => {
      routes[`${m.toUpperCase()} ${args[0]}`] = args[args.length - 1];
    });
  }
  registerRetentionRoutes(app);
  return routes;
}

describe("GET /api/admin/retention", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireRoleCalls.length = 0;
    mocks.retentionConfig.purgeAfterDays = 0;
    mocks.storage.getRetentionCounts.mockResolvedValue({
      terminalJobs: 10,
      purgedJobs: 4,
      eligibleJobs: 0,
    });
    mocks.storage.getRetentionPurgeStatus.mockResolvedValue({
      parentsByState: { pending: 0, running: 0, succeeded: 0, retryable_failed: 0, terminal_failed: 0 },
      objectsByState: { pending: 0, running: 0, succeeded: 0, retryable_failed: 0, terminal_failed: 0 },
      oldestUnfinishedEligibleAt: null,
      nextAttemptAt: null,
      lastSuccessfulAt: null,
      driftCount: 0,
      unknownCount: 0,
      latestSweepAt: null,
      latestSuccessfulSweepAt: null,
      latestSweep: null,
      operatorItems: [],
    });
  });

  it("registers exactly one read-only admin route (no write endpoint)", () => {
    const routes = collect();
    expect(Object.keys(routes)).toEqual(["GET /api/admin/retention"]);
    expect(mocks.requireRoleCalls).toEqual(["admin"]);
  });

  it("does not read the legacy app_settings last-run helper", () => {
    const source = readFileSync(new URL("./retention.ts", import.meta.url), "utf8");
    expect(source).not.toContain("readRetentionLastRun");
    expect(source).not.toContain("retention:last_run");
  });

  it("disabled policy: enabled=false and a null cutoff for counts", async () => {
    const routes = collect();
    const res = makeRes();
    await routes["GET /api/admin/retention"]({} as Request, res);

    expect(mocks.storage.getRetentionCounts).toHaveBeenCalledWith({ cutoff: null });
    expect(mocks.storage.getRetentionPurgeStatus).toHaveBeenCalledWith({
      cutoff: new Date(0),
      operatorLimit: 50,
    });
    const body = (res.json as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(body.policy).toEqual({
      enabled: false,
      purgeAfterDays: 0,
      sweepIntervalMs: 21_600_000,
      batchSize: 100,
      leaseMs: 60_000,
      deleteTimeoutMs: 30_000,
      retryBaseMs: 60_000,
      retryCapMs: 21_600_000,
      maxAttempts: 8,
      reconciliationBatchSize: 100,
    });
    expect(body.counts).toEqual({ terminalJobs: 10, purgedJobs: 4, eligibleJobs: 0 });
    expect(body.purge.latestSweep).toBeNull();
    expect(body.lastRun).toBeNull();
  });

  it("enabled policy returns durable sweep, state counts, failures, and drift", async () => {
    mocks.retentionConfig.purgeAfterDays = 30;
    const latestSweep = {
      id: "sweep-1",
      workerId: "w1",
      startedAt: new Date("2026-07-09T00:00:00.000Z"),
      completedAt: new Date("2026-07-09T00:00:00.012Z"),
      status: "succeeded",
      discoveredJobs: 2,
      claimedJobs: 2,
      deletedObjects: 5,
      retryableFailures: 1,
      terminalFailures: 1,
      reconciliationDrift: 1,
      reconciliationUnknown: 2,
      lastError: null,
    };
    mocks.storage.getRetentionPurgeStatus.mockResolvedValue({
      parentsByState: { pending: 3, running: 1, succeeded: 8, retryable_failed: 2, terminal_failed: 1 },
      objectsByState: { pending: 4, running: 1, succeeded: 20, retryable_failed: 2, terminal_failed: 1 },
      oldestUnfinishedEligibleAt: new Date("2026-07-01T00:00:00Z"),
      nextAttemptAt: new Date("2026-07-10T00:00:00Z"),
      lastSuccessfulAt: new Date("2026-07-08T00:00:00Z"),
      driftCount: 1,
      unknownCount: 2,
      latestSweepAt: latestSweep.startedAt,
      latestSuccessfulSweepAt: latestSweep.completedAt,
      latestSweep,
      operatorItems: [{
        jobId: "job-1", jobName: "Claims", objectKind: "source",
        state: "retryable_failed", reconciliationState: "drift_present",
        attempts: 2, leaseOwner: "must-not-return",
        leaseExpiresAt: null, nextAttemptAt: new Date("2026-07-10T00:00:00Z"),
        lastError: "sanitized failure", objectKey: "/secret/object/path",
      }],
    });

    const routes = collect();
    const res = makeRes();
    const before = Date.now();
    await routes["GET /api/admin/retention"]({} as Request, res);
    const after = Date.now();

    const { cutoff } = mocks.storage.getRetentionCounts.mock.calls[0][0] as { cutoff: Date };
    expect(cutoff.getTime()).toBeGreaterThanOrEqual(before - 30 * 86_400_000);
    expect(cutoff.getTime()).toBeLessThanOrEqual(after - 30 * 86_400_000);
    expect(mocks.storage.getRetentionPurgeStatus).toHaveBeenCalledWith({
      cutoff,
      operatorLimit: 50,
    });

    const body = (res.json as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(body.policy).toEqual({
      enabled: true,
      purgeAfterDays: 30,
      sweepIntervalMs: 21_600_000,
      batchSize: 100,
      leaseMs: 60_000,
      deleteTimeoutMs: 30_000,
      retryBaseMs: 60_000,
      retryCapMs: 21_600_000,
      maxAttempts: 8,
      reconciliationBatchSize: 100,
    });
    expect(body.purge.parentsByState.retryable_failed).toBe(2);
    expect(body.purge.objectsByState.terminal_failed).toBe(1);
    expect(body.purge.driftCount).toBe(1);
    expect(body.purge.unknownCount).toBe(2);
    expect(body.purge.latestSweep).toEqual(latestSweep);
    expect(body.lastRun).toEqual(latestSweep);
    expect(body.purge.operatorItems[0]).toEqual({
      jobId: "job-1", jobName: "Claims", objectKind: "source",
      state: "retryable_failed", reconciliationState: "drift_present",
      attempts: 2, leaseExpiresAt: null,
      nextAttemptAt: new Date("2026-07-10T00:00:00Z"),
      lastError: "sanitized failure",
    });
    expect(JSON.stringify(body)).not.toContain("objectKey");
    expect(JSON.stringify(body)).not.toContain("must-not-return");
  });
});
