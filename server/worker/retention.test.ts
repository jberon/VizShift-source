import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  retentionConfig: {
    purgeAfterDays: 30,
    sweepIntervalMs: 1000,
    batchSize: 5,
    leaseMs: 10_000,
    deleteTimeoutMs: 1_000,
    retryBaseMs: 60_000,
    retryCapMs: 21_600_000,
    maxAttempts: 8,
    reconciliationBatchSize: 10,
  },
  storage: {
    startRetentionPurgeSweep: vi.fn(),
    finishRetentionPurgeSweep: vi.fn(),
    discoverRetentionPurgeJobs: vi.fn(),
    claimRetentionPurgeJobs: vi.fn(),
    renewRetentionPurgeJobLease: vi.fn(),
    startRetentionPurgeObject: vi.fn(),
    ackRetentionPurgeObjectSuccess: vi.fn(),
    ackRetentionPurgeObjectFailure: vi.fn(),
    finishRetentionPurgeJob: vi.fn(),
    listRetentionPurgeReconciliation: vi.fn(),
    recordRetentionPurgeReconciliation: vi.fn(),
  },
  getStorageAdapter: vi.fn(),
  deleteObject: vi.fn(),
  inspectPurgeObject: vi.fn(),
}));

vi.mock("../storage", () => ({ storage: mocks.storage }));
vi.mock("../storage-adapter", () => ({
  getStorageAdapter: mocks.getStorageAdapter,
}));
vi.mock("../config", async (importOriginal) => ({
  ...await importOriginal<typeof import("../config")>(),
  retentionConfig: mocks.retentionConfig,
}));
vi.mock("../middleware/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
import { runRetentionSweep } from "./retention";

const NOW = new Date("2026-07-09T00:00:00.000Z");
const object = (overrides: Record<string, unknown> = {}) => ({
  id: "object-1",
  purgeJobId: "purge-1",
  objectKey: "/objects/uploads/00000000-0000-0000-0000-000000000001",
  objectKind: "source",
  state: "pending",
  attemptCount: 0,
  ...overrides,
});
const job = (objects = [object()]) => ({
  id: "purge-1",
  conversionJobId: "aaaaaaaa-0000-0000-0000-000000000001",
  jobName: "safe name",
  eligibleAt: NOW,
  state: "running",
  attemptCount: 1,
  leaseOwner: "w1",
  leaseGeneration: 4,
  leaseExpiresAt: new Date(NOW.getTime() + 10_000),
  nextAttemptAt: null,
  lastError: null,
  reconciliationState: "unchecked",
  reconciledAt: null,
  completedAt: null,
  objects,
});

describe("durable retention executor", () => {
  beforeEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
    mocks.retentionConfig.purgeAfterDays = 30;
    mocks.retentionConfig.maxAttempts = 8;
    mocks.storage.startRetentionPurgeSweep.mockResolvedValue({ id: "sweep-1" });
    mocks.storage.finishRetentionPurgeSweep.mockResolvedValue({ id: "sweep-1" });
    mocks.storage.discoverRetentionPurgeJobs.mockResolvedValue([]);
    mocks.storage.claimRetentionPurgeJobs.mockResolvedValue([]);
    mocks.storage.renewRetentionPurgeJobLease.mockResolvedValue(new Date(NOW.getTime() + 10_000));
    mocks.storage.startRetentionPurgeObject.mockResolvedValue(true);
    mocks.storage.ackRetentionPurgeObjectSuccess.mockResolvedValue(true);
    mocks.storage.ackRetentionPurgeObjectFailure.mockResolvedValue(true);
    mocks.storage.finishRetentionPurgeJob.mockResolvedValue("succeeded");
    mocks.storage.listRetentionPurgeReconciliation.mockResolvedValue([]);
    mocks.storage.recordRetentionPurgeReconciliation.mockResolvedValue(true);
    mocks.deleteObject.mockResolvedValue(undefined);
    mocks.inspectPurgeObject.mockResolvedValue("absent");
    mocks.getStorageAdapter.mockReturnValue({
      deleteObject: mocks.deleteObject,
      inspectPurgeObject: mocks.inspectPurgeObject,
    });
  });

  it("disabled is a no-op and does not create a sweep", async () => {
    mocks.retentionConfig.purgeAfterDays = 0;
    expect(await runRetentionSweep()).toMatchObject({ enabled: false, scanned: 0 });
    expect(mocks.storage.startRetentionPurgeSweep).not.toHaveBeenCalled();
  });

  it("starts, discovers, claims, deletes, acknowledges, and durably succeeds", async () => {
    mocks.storage.discoverRetentionPurgeJobs.mockResolvedValue([job()]);
    mocks.storage.claimRetentionPurgeJobs.mockResolvedValue([job()]);
    const result = await runRetentionSweep({ workerId: "w1", now: NOW });
    expect(mocks.storage.startRetentionPurgeSweep).toHaveBeenCalledBefore(
      mocks.storage.discoverRetentionPurgeJobs,
    );
    expect(mocks.storage.startRetentionPurgeObject).toHaveBeenCalledTimes(1);
    expect(mocks.storage.ackRetentionPurgeObjectSuccess).toHaveBeenCalledTimes(1);
    expect(mocks.storage.finishRetentionPurgeJob).toHaveBeenCalledWith(expect.objectContaining({
      audit: expect.objectContaining({ jobId: job().conversionJobId, action: "retention_purged" }),
    }));
    expect(mocks.storage.finishRetentionPurgeSweep).toHaveBeenCalledWith(expect.objectContaining({
      status: "succeeded", discoveredJobs: 1, claimedJobs: 1, deletedObjects: 1,
    }));
    expect(mocks.storage).not.toHaveProperty("setAppSetting");
    expect(mocks.storage).not.toHaveProperty("getAppSetting");
    expect(result).toMatchObject({ purgedJobs: 1, deletedObjects: 1 });
  });

  it("preserves partial multi-object success and schedules bounded retry", async () => {
    mocks.storage.claimRetentionPurgeJobs.mockResolvedValue([
      job([object(), object({ id: "object-2", objectKey: "/objects/uploads/00000000-0000-0000-0000-000000000002" })]),
    ]);
    mocks.deleteObject.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("secret"));
    mocks.storage.finishRetentionPurgeJob.mockResolvedValue("retryable_failed");
    await runRetentionSweep({ workerId: "w1", now: NOW });
    expect(mocks.storage.ackRetentionPurgeObjectSuccess).toHaveBeenCalledTimes(1);
    expect(mocks.storage.ackRetentionPurgeObjectFailure).toHaveBeenCalledWith(expect.objectContaining({
      state: "retryable_failed",
      error: "Storage provider rejected deletion",
      nextAttemptAt: new Date(NOW.getTime() + 60_000),
    }));
  });

  it("never finalizes after success acknowledgment is lost", async () => {
    mocks.storage.claimRetentionPurgeJobs.mockResolvedValue([job()]);
    mocks.storage.ackRetentionPurgeObjectSuccess.mockResolvedValue(false);
    await runRetentionSweep({ workerId: "w1", now: NOW });
    expect(mocks.storage.finishRetentionPurgeJob).not.toHaveBeenCalled();
    expect(mocks.storage.ackRetentionPurgeObjectFailure).not.toHaveBeenCalled();
  });

  it("stops a parent when lease renewal fails", async () => {
    mocks.storage.claimRetentionPurgeJobs.mockResolvedValue([job()]);
    mocks.storage.renewRetentionPurgeJobLease.mockResolvedValue(null);
    await runRetentionSweep({ workerId: "w1", now: NOW });
    expect(mocks.deleteObject).not.toHaveBeenCalled();
    expect(mocks.storage.finishRetentionPurgeJob).not.toHaveBeenCalled();
  });

  it("aborts a timed-out provider operation and persists a generic retry", async () => {
    vi.useFakeTimers();
    mocks.storage.claimRetentionPurgeJobs.mockResolvedValue([job()]);
    mocks.deleteObject.mockImplementation((_path, opts) => new Promise((_resolve, reject) => {
      opts.signal.addEventListener("abort", () => reject(new Error("provider URL and key")));
    }));
    const running = runRetentionSweep({ workerId: "w1", now: NOW });
    await vi.advanceTimersByTimeAsync(1_000);
    await running;
    expect(mocks.storage.ackRetentionPurgeObjectFailure).toHaveBeenCalledWith(expect.objectContaining({
      error: "Storage deletion timed out",
    }));
  });

  it("uses capped exponential backoff and terminalizes the maximum attempt", async () => {
    mocks.storage.claimRetentionPurgeJobs.mockResolvedValue([job([object({ attemptCount: 7 })])]);
    mocks.deleteObject.mockRejectedValue(new Error("denied"));
    await runRetentionSweep({ workerId: "w1", now: NOW });
    expect(mocks.storage.ackRetentionPurgeObjectFailure).toHaveBeenCalledWith(expect.objectContaining({
      state: "terminal_failed", nextAttemptAt: null,
    }));
  });

  it("records present, absent, unmanaged, and failures without fabricating deletion success", async () => {
    const rows = [
      { ...object(), id: "present", state: "succeeded" },
      { ...object(), id: "absent", state: "retryable_failed" },
      { ...object(), id: "unmanaged", state: "pending" },
      { ...object(), id: "unknown", state: "pending" },
    ];
    mocks.storage.listRetentionPurgeReconciliation.mockResolvedValue(rows);
    mocks.inspectPurgeObject
      .mockResolvedValueOnce("present")
      .mockResolvedValueOnce("absent")
      .mockResolvedValueOnce("unmanaged")
      .mockRejectedValueOnce(new Error("credential details"));
    await runRetentionSweep({ workerId: "w1", now: NOW });
    expect(mocks.storage.recordRetentionPurgeReconciliation).toHaveBeenNthCalledWith(
      1, expect.objectContaining({ result: "drift_present", expectedState: "succeeded" }),
    );
    expect(mocks.storage.recordRetentionPurgeReconciliation).toHaveBeenNthCalledWith(
      2, expect.objectContaining({ result: "confirmed_absent", expectedState: "retryable_failed" }),
    );
    expect(mocks.storage.recordRetentionPurgeReconciliation).toHaveBeenNthCalledWith(
      3, expect.objectContaining({ result: "unknown", error: "Storage inspection unavailable" }),
    );
    expect(mocks.storage.recordRetentionPurgeReconciliation).toHaveBeenNthCalledWith(
      4, expect.objectContaining({ result: "unknown", error: "Storage inspection unavailable" }),
    );
    expect(mocks.storage.ackRetentionPurgeObjectSuccess).not.toHaveBeenCalled();
  });

  it("best-effort records a failed sweep and rethrows executor failures", async () => {
    mocks.storage.discoverRetentionPurgeJobs.mockRejectedValue(new Error("database unavailable"));
    await expect(runRetentionSweep({ workerId: "w1", now: NOW })).rejects.toThrow();
    expect(mocks.storage.finishRetentionPurgeSweep).toHaveBeenCalledWith(expect.objectContaining({
      status: "failed", error: "Retention sweep failed",
    }));
  });

  it("durably fails the sweep when storage adapter initialization throws", async () => {
    mocks.getStorageAdapter.mockImplementationOnce(() => {
      throw new Error("s3://private-bucket?token=secret");
    });
    await expect(runRetentionSweep({ workerId: "w1", now: NOW }))
      .rejects.toThrow("s3://private-bucket?token=secret");
    expect(mocks.storage.finishRetentionPurgeSweep).toHaveBeenCalledWith(expect.objectContaining({
      sweepId: "sweep-1",
      workerId: "w1",
      status: "failed",
      error: "Retention sweep failed",
    }));
    expect(mocks.storage.discoverRetentionPurgeJobs).not.toHaveBeenCalled();
  });
});