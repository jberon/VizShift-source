import { describe, it, expect, vi, beforeEach } from "vitest";

// Task #302 — post-admission watchdog. A conversion phase that hangs
// forever (while its heartbeat keeps the lease fresh) must be failed
// loudly after the budget so the worker loop can claim again, instead of
// silently stalling every queued job behind the loop's batch barrier.

vi.mock("../storage", () => {
  const storage: any = {
    getConversionJob: vi.fn(),
    updateConversionJob: vi.fn(),
    updateOwnedJob: vi.fn(),
    heartbeatJob: vi.fn(),
    createAuditLog: vi.fn(),
    createDataMappings: vi.fn(),
    replaceDataMappingsForJob: vi.fn(async (_jobId: any, m: any) => m ?? []),
    getDataMappings: vi.fn(async () => []),
    getExpressionsByJob: vi.fn(async () => []),
    completeConversionJobWithSuite: vi.fn(async (args: any) => ({
      job: { id: args.jobId },
      deletedAutoRules: 0,
      createdAutoRules: args.autoRules?.length ?? 0,
    })),
  };
  storage.runConversionAttemptMutation = vi.fn(async (args: any) => {
    const result = await args.mutate(storage);
    for (const audit of args.buildAudits?.(result) ?? []) {
      await storage.createAuditLog(audit);
    }
    return result;
  });
  storage.runCompletedConversionMutation = vi.fn(async (args: any) => {
    const result = await args.mutate(storage);
    for (const audit of args.buildAudits?.(result) ?? []) {
      await storage.createAuditLog(audit);
    }
    return result;
  });
  storage.updateOwnedJobWithAudit = vi.fn(async (args: any) => {
    const updated = await storage.updateOwnedJob(
      args.jobId,
      args.workerId,
      args.updates,
      args.expectedGeneration,
    );
    if (updated) await storage.createAuditLog(args.audit);
    return updated;
  });
  return { storage };
});
vi.mock("../conversion", () => ({
  parseQVDFile: vi.fn(async () => ({
    tableName: "t", creator: "c", creationTime: "2026-01-01",
    recordCount: 10, fieldCount: 2,
    fields: [{ name: "a", type: "TEXT", offset: 0, length: 0 }],
    expressions: [],
  })),
  generatePBIXFile: vi.fn(async () => Buffer.alloc(0)),
  analyzeLoadScriptFidelity: vi.fn(() => null),
  linkDiscoveredDataSourcesToJob: vi.fn(async () => undefined),
  QvdParseError: class QvdParseError extends Error {
    constructor(public reason: string, message: string) {
      super(message);
      this.name = "QvdParseError";
    }
  },
}));
vi.mock("../expressionTranslator", () => ({
  translateQlikToDAX: vi.fn(() => ({ translated: "", confidence: "high", warnings: [], type: "measure" })),
  extractReasonKeys: vi.fn(() => []),
  MANUAL_REVIEW_REASON_KEYS: new Set(["set_p_e_function", "set_alternate_state", "set_algebra", "set_wildcard"]),
}));
vi.mock("../storage-adapter", () => {
  const sharedAdapter = {
    readObject: vi.fn(async () => Buffer.from("hello")),
    readObjectStream: vi.fn(),
    putBuffer: vi.fn(async () => ({ objectPath: "/objects/uploads/generated-pbix" })),
    deleteObject: vi.fn(async () => undefined),
    getEnvelopeMetadata: vi.fn(async () => null),
  };
  return { getStorageAdapter: vi.fn(() => sharedAdapter) };
});
vi.mock("../index", () => ({ log: vi.fn() }));

import { runConversion, ConversionJobTimeoutError } from "./processor";
import { isTransientError } from "./transientErrors";
import { storage } from "../storage";
import { parseQVDFile } from "../conversion";

describe("runConversion watchdog (Task #302)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (storage.getConversionJob as any).mockResolvedValue({
      id: "job-1", name: "n",
      sourceFilePath: "/objects/uploads/00000000-0000-0000-0000-000000000000",
    });
    // Worker-mode phase writes are ownership-guarded; a truthy row means
    // "still the owner" so the phases proceed to the hang seam.
    (storage.updateOwnedJob as any).mockResolvedValue({ id: "job-1" });
    (storage.heartbeatJob as any).mockResolvedValue(true);
  });

  it("classifies the watchdog error as PERMANENT (never auto-retried)", () => {
    expect(isTransientError(new ConversionJobTimeoutError(60_000))).toBe(false);
  });

  it("fails a job whose post-admission phase hangs, so the worker can move on", async () => {
    // Hang the parse phase forever — a promise that never settles while
    // the heartbeat (started before it) would keep the lease alive.
    (parseQVDFile as any).mockImplementationOnce(() => new Promise(() => {}));

    await expect(
      runConversion("job-1", Buffer.from("data"), {
        workerId: "w-test",
        attemptGeneration: 3,
        watchdogMs: 60,
      }),
    ).rejects.toBeInstanceOf(ConversionJobTimeoutError);

    // Permanent-failure write through the ownership-guarded path.
    const failWrite = (storage.updateOwnedJob as any).mock.calls
      .map((c: any[]) => c[2] ?? c[1])
      .find((u: any) => u?.status === "failed");
    expect(failWrite).toBeTruthy();
    expect(failWrite.terminalReason).toBe("error");
    expect(failWrite.errorMessage).toMatch(/watchdog/i);
    expect(failWrite.errorMessage).toMatch(/JOB_WATCHDOG_MS/);

    // Loud, auditable failure — and definitely no completion.
    const auditActions = (storage.createAuditLog as any).mock.calls.map(
      (c: any[]) => c[0].action,
    );
    expect(auditActions).toContain("conversion_failed");
    expect(storage.completeConversionJobWithSuite).not.toHaveBeenCalled();
  });

  it("watchdogMs=0 disables the race and a healthy job still completes", async () => {
    await runConversion("job-1", Buffer.from("data"), {
      workerId: "w-test",
      watchdogMs: 0,
    });
    expect(storage.completeConversionJobWithSuite).toHaveBeenCalledTimes(1);
  });

  it("default budget (30 min) never fires for a healthy job", async () => {
    await runConversion("job-1", Buffer.from("data"), { workerId: "w-test" });
    expect(storage.completeConversionJobWithSuite).toHaveBeenCalledTimes(1);
    const failWrites = (storage.updateOwnedJob as any).mock.calls
      .map((c: any[]) => c[2] ?? c[1])
      .filter((u: any) => u?.status === "failed");
    expect(failWrites).toHaveLength(0);
  });
});
