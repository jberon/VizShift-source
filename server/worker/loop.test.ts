import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../storage", () => ({
  storage: {
    claimNextPendingJob: vi.fn(),
    claimNextPendingJobs: vi.fn(async () => []),
    reapStalledJobs: vi.fn(async () => ({ reapedJobIds: [], requeuedCount: 0, failedCount: 0 })),
    recoverOrphanedJobs: vi.fn(async () => ({ recoveredJobIds: [] })),
    heartbeatJob: vi.fn(async () => true),
    getConversionJob: vi.fn(),
    updateConversionJob: vi.fn(),
    createAuditLog: vi.fn(),
    createDataMappings: vi.fn(),
    replaceDataMappingsForJob: vi.fn(async (_jobId: any, m: any) => m ?? []),
  },
}));
vi.mock("./processor", () => ({
  runConversion: vi.fn(),
  isFatalConversionAttemptError: vi.fn((error: any) => error?.fatalAttempt === true),
}));
vi.mock("../index", () => ({ log: vi.fn() }));
vi.mock("./notifier", () => ({
  subscribeToJobs: vi.fn(async () => ({
    waitForJob: vi.fn(async () => "timeout"),
    close: vi.fn(async () => {}),
  })),
}));

import { runWorkerLoop, runWithConcurrency } from "./loop";
import { storage } from "../storage";
import { runConversion } from "./processor";
import { subscribeToJobs } from "./notifier";

describe("runWorkerLoop", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("processes a claimed job and then exits when shouldContinue returns false", async () => {
    const job = { id: "job-1", name: "test", attemptGeneration: 7 } as any;
    let calls = 0;
    (storage.claimNextPendingJob as any).mockImplementation(async () => (calls++ === 0 ? job : null));
    (runConversion as any).mockResolvedValue(undefined);

    let iteration = 0;
    await runWorkerLoop({
      workerId: "test-worker",
      pollIntervalMs: 1,
      reapIntervalMs: 0,
      shouldContinue: () => iteration++ < 1,
    });

    expect(storage.claimNextPendingJob).toHaveBeenCalledWith("test-worker");
    expect(runConversion).toHaveBeenCalledWith("job-1", null, expect.objectContaining({
      workerId: "test-worker",
      attemptGeneration: 7,
    }));
  });

  it("propagates fatal attempt errors to the worker process hook", async () => {
    const fatal = Object.assign(new Error("lease lost"), { fatalAttempt: true });
    (storage.claimNextPendingJob as any).mockResolvedValueOnce({
      id: "job-1",
      name: "test",
      attemptGeneration: 4,
    });
    (runConversion as any).mockRejectedValueOnce(fatal);
    const onFatalAttemptError = vi.fn();

    await expect(
      runWorkerLoop({
        workerId: "test-worker",
        pollIntervalMs: 1,
        reapIntervalMs: 0,
        shouldContinue: () => true,
        onFatalAttemptError,
      }),
    ).rejects.toBe(fatal);
    expect(onFatalAttemptError).toHaveBeenCalledWith(fatal);
  });

  it("calls recoverOrphanedJobs once at startup", async () => {
    (storage.claimNextPendingJob as any).mockResolvedValue(null);
    await runWorkerLoop({
      workerId: "test-worker", pollIntervalMs: 1, reapIntervalMs: 0,
      shouldContinue: () => false,
    });
    expect(storage.recoverOrphanedJobs).toHaveBeenCalledTimes(1);
  });

  it("survives an error from claimNextPendingJob and continues looping", async () => {
    let n = 0;
    (storage.claimNextPendingJob as any).mockImplementation(async () => {
      if (n++ === 0) throw new Error("db blip");
      return null;
    });

    let iter = 0;
    await runWorkerLoop({
      workerId: "test-worker",
      pollIntervalMs: 1,
      reapIntervalMs: 0,
      shouldContinue: () => iter++ < 2,
    });

    expect(storage.claimNextPendingJob).toHaveBeenCalledTimes(2);
    expect(runConversion).not.toHaveBeenCalled();
  });

  it("exits cleanly when no jobs and shouldContinue returns false on first check", async () => {
    (storage.claimNextPendingJob as any).mockResolvedValue(null);
    await runWorkerLoop({
      workerId: "test-worker", pollIntervalMs: 1, reapIntervalMs: 0,
      shouldContinue: () => false,
    });
    expect(storage.claimNextPendingJob).not.toHaveBeenCalled();
  });

  it("invokes the reaper on the configured interval", async () => {
    (storage.claimNextPendingJob as any).mockResolvedValue(null);
    let iter = 0;
    await runWorkerLoop({
      workerId: "test-worker",
      pollIntervalMs: 1,
      reapIntervalMs: 1, // every tick
      staleMs: 60_000,
      shouldContinue: () => iter++ < 2,
    });
    expect(storage.reapStalledJobs).toHaveBeenCalled();
    const call = (storage.reapStalledJobs as any).mock.calls[0][0];
    expect(call.staleMs).toBe(60_000);
    expect(call.action).toBe("requeue");
  });

  it("waits via notifier.waitForJob when there is no work", async () => {
    const waitForJob = vi.fn(async () => "timeout" as const);
    (subscribeToJobs as any).mockResolvedValueOnce({
      waitForJob,
      close: vi.fn(async () => {}),
    });
    (storage.claimNextPendingJob as any).mockResolvedValue(null);
    let iter = 0;
    await runWorkerLoop({
      workerId: "w", pollIntervalMs: 12345, reapIntervalMs: 0,
      shouldContinue: () => iter++ < 1,
    });
    expect(waitForJob).toHaveBeenCalledWith(12345);
  });

  it("closes the notifier subscription when the loop exits", async () => {
    const close = vi.fn(async () => {});
    (subscribeToJobs as any).mockResolvedValueOnce({
      waitForJob: vi.fn(async () => "timeout"),
      close,
    });
    (storage.claimNextPendingJob as any).mockResolvedValue(null);
    await runWorkerLoop({
      workerId: "w", pollIntervalMs: 1, reapIntervalMs: 0,
      shouldContinue: () => false,
    });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("falls back to pure polling when subscribeToJobs throws", async () => {
    (subscribeToJobs as any).mockRejectedValueOnce(new Error("pool exhausted"));
    (storage.claimNextPendingJob as any).mockResolvedValue(null);
    let iter = 0;
    // Should not throw despite subscribe failure.
    await runWorkerLoop({
      workerId: "w", pollIntervalMs: 1, reapIntervalMs: 0,
      shouldContinue: () => iter++ < 1,
    });
    expect(storage.claimNextPendingJob).toHaveBeenCalled();
  });

  it("does not invoke the reaper when reapIntervalMs is 0", async () => {
    (storage.claimNextPendingJob as any).mockResolvedValue(null);
    let iter = 0;
    await runWorkerLoop({
      workerId: "test-worker",
      pollIntervalMs: 1,
      reapIntervalMs: 0,
      shouldContinue: () => iter++ < 3,
    });
    expect(storage.reapStalledJobs).not.toHaveBeenCalled();
  });

  describe("Task #8 batch claim", () => {
    it("uses claimNextPendingJobs(N) when batchSize > 1 and skips the singular path", async () => {
      const batch = [
        { id: "j1", name: "a" }, { id: "j2", name: "b" }, { id: "j3", name: "c" },
      ] as any[];
      let calls = 0;
      (storage.claimNextPendingJobs as any).mockImplementation(async () =>
        calls++ === 0 ? batch : [],
      );
      (runConversion as any).mockResolvedValue(undefined);

      let iter = 0;
      await runWorkerLoop({
        workerId: "w",
        pollIntervalMs: 1,
        reapIntervalMs: 0,
        batchSize: 8,
        shouldContinue: () => iter++ < 1,
      });

      expect(storage.claimNextPendingJob).not.toHaveBeenCalled();
      expect(storage.claimNextPendingJobs).toHaveBeenCalledWith("w", 8);
      expect(runConversion).toHaveBeenCalledTimes(3);
      const ids = (runConversion as any).mock.calls.map((c: any[]) => c[0]).sort();
      expect(ids).toEqual(["j1", "j2", "j3"]);
    });

    it("respects maxConcurrency by capping in-flight conversions", async () => {
      const batch = Array.from({ length: 6 }, (_, i) => ({ id: `j${i}`, name: `n${i}` })) as any[];
      (storage.claimNextPendingJobs as any).mockImplementationOnce(async () => batch);
      (storage.claimNextPendingJobs as any).mockResolvedValue([]);

      let inFlight = 0;
      let peak = 0;
      (runConversion as any).mockImplementation(async () => {
        inFlight++;
        peak = Math.max(peak, inFlight);
        await new Promise((r) => setTimeout(r, 5));
        inFlight--;
      });

      let iter = 0;
      await runWorkerLoop({
        workerId: "w",
        pollIntervalMs: 1,
        reapIntervalMs: 0,
        batchSize: 6,
        maxConcurrency: 2,
        shouldContinue: () => iter++ < 1,
      });

      expect(runConversion).toHaveBeenCalledTimes(6);
      expect(peak).toBeLessThanOrEqual(2);
    });

    it("isolates per-job failures — one throwing job does not abort the batch", async () => {
      const batch = [
        { id: "ok1", name: "a" }, { id: "boom", name: "b" }, { id: "ok2", name: "c" },
      ] as any[];
      (storage.claimNextPendingJobs as any).mockImplementationOnce(async () => batch);
      (storage.claimNextPendingJobs as any).mockResolvedValue([]);
      (runConversion as any).mockImplementation(async (id: string) => {
        if (id === "boom") throw new Error("simulated");
      });

      let iter = 0;
      await runWorkerLoop({
        workerId: "w",
        pollIntervalMs: 1,
        reapIntervalMs: 0,
        batchSize: 8,
        shouldContinue: () => iter++ < 1,
      });

      expect(runConversion).toHaveBeenCalledTimes(3);
    });

    it("clamps effective batch size to maxConcurrency to keep leases fresh (batchSize > maxConcurrency)", async () => {
      // Regression guard: when batchSize > maxConcurrency, the loop must
      // claim only maxConcurrency rows per tick — otherwise queued-but-
      // not-running rows hold leases that can go stale before the
      // bounded fan-out gets to them, triggering the reaper to requeue
      // them and a sibling worker to double-claim.
      (storage.claimNextPendingJobs as any).mockResolvedValue([]);

      let iter = 0;
      await runWorkerLoop({
        workerId: "w",
        pollIntervalMs: 1,
        reapIntervalMs: 0,
        batchSize: 16,
        maxConcurrency: 4,
        shouldContinue: () => iter++ < 1,
      });

      // Effective batch must be Math.min(batchSize, maxConcurrency) = 4,
      // NOT 16. The singular path must NOT be taken (batchSize > 1).
      expect(storage.claimNextPendingJob).not.toHaveBeenCalled();
      expect(storage.claimNextPendingJobs).toHaveBeenCalledWith("w", 4);
    });

    it("falls back to notifier wait when batch returns empty", async () => {
      const waitForJob = vi.fn(async () => "timeout" as const);
      (subscribeToJobs as any).mockResolvedValueOnce({
        waitForJob,
        close: vi.fn(async () => {}),
      });
      (storage.claimNextPendingJobs as any).mockResolvedValue([]);

      let iter = 0;
      await runWorkerLoop({
        workerId: "w",
        pollIntervalMs: 4242,
        reapIntervalMs: 0,
        batchSize: 8,
        shouldContinue: () => iter++ < 1,
      });

      expect(waitForJob).toHaveBeenCalledWith(4242);
      expect(runConversion).not.toHaveBeenCalled();
    });
  });
});

describe("runWithConcurrency", () => {
  it("returns no errors and never invokes the task for an empty item list", async () => {
    const task = vi.fn(async () => {});
    const { errors } = await runWithConcurrency([], 4, task);
    expect(errors).toEqual([]);
    expect(task).not.toHaveBeenCalled();
  });

  it("processes every item exactly once", async () => {
    const seen: number[] = [];
    const items = [1, 2, 3, 4, 5];
    const { errors } = await runWithConcurrency(items, 2, async (n) => {
      seen.push(n);
    });
    expect(errors).toEqual([]);
    expect(seen.sort((a, b) => a - b)).toEqual(items);
  });

  it("collects thrown errors without rejecting and still processes the rest", async () => {
    const processed: number[] = [];
    const items = [1, 2, 3, 4];
    const { errors } = await runWithConcurrency(items, 2, async (n) => {
      if (n % 2 === 0) throw new Error(`boom-${n}`);
      processed.push(n);
    });
    expect(processed.sort((a, b) => a - b)).toEqual([1, 3]);
    expect(errors).toHaveLength(2);
    expect((errors as Error[]).map((e) => e.message).sort()).toEqual(["boom-2", "boom-4"]);
  });

  it("a throwing task never starves the pool — every other item still drains", async () => {
    const items = Array.from({ length: 10 }, (_, i) => i);
    const done: number[] = [];
    const { errors } = await runWithConcurrency(items, 3, async (n) => {
      if (n === 0) throw new Error("first-blows-up");
      done.push(n);
    });
    expect(errors).toHaveLength(1);
    expect(done).toHaveLength(9);
  });

  it("never runs more than `limit` tasks concurrently", async () => {
    let active = 0;
    let maxActive = 0;
    const items = Array.from({ length: 12 }, (_, i) => i);
    await runWithConcurrency(items, 3, async () => {
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
    });
    expect(maxActive).toBeLessThanOrEqual(3);
    expect(maxActive).toBeGreaterThan(1);
  });
});
