import { describe, it, expect, vi, beforeEach } from "vitest";

// Task #553 — admission-wait ceiling, end to end through runConversion.
// When every parse-memory budget-holder is wedged in a way the
// post-admission watchdog can't see, a queued job must fail LOUDLY and
// DISTINCTLY (naming ADMISSION_WAIT_CEILING_MS) instead of waiting
// forever — and it must take the PERMANENT failure path, never the
// transient auto-retry that would re-enter the same starved queue.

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
// Swap the process-wide singleton for a tiny-budget semaphore so the test
// can hold 100% of the budget deterministically, independent of the
// WORKER_MEMORY_BUDGET_BYTES the suite environment happens to use.
vi.mock("./admission", async (importOriginal) => {
  const orig = await importOriginal<typeof import("./admission")>();
  return { ...orig, parseAdmission: new orig.ByteBudgetSemaphore(100) };
});

import { runConversion } from "./processor";
import { parseAdmission } from "./admission";
import { storage } from "../storage";

describe("runConversion admission-wait ceiling (Task #553)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (storage.getConversionJob as any).mockResolvedValue({
      id: "job-1", name: "n",
      sourceFilePath: "/objects/uploads/00000000-0000-0000-0000-000000000000",
    });
    (storage.updateOwnedJob as any).mockResolvedValue({ id: "job-1" });
    (storage.heartbeatJob as any).mockResolvedValue(true);
  });

  it("fails a starved waiter distinctly and permanently; the queue is usable after", async () => {
    const holdEntireBudget = await parseAdmission.acquire(100);
    try {
      await runConversion("job-1", Buffer.from("data"), {
        workerId: "w-test",
        admissionWaitCeilingMs: 60,
      });

      const failWrite = (storage.updateOwnedJob as any).mock.calls
        .map((c: any[]) => c[2] ?? c[1])
        .find((u: any) => u?.status === "failed");
      expect(failWrite).toBeTruthy();
      // PERMANENT path — terminalReason "error", never a requeue to pending.
      expect(failWrite.terminalReason).toBe("error");
      expect(failWrite.errorMessage).toMatch(/Memory-admission ceiling/i);
      expect(failWrite.errorMessage).toMatch(/ADMISSION_WAIT_CEILING_MS/);
      const pendingWrites = (storage.updateOwnedJob as any).mock.calls
        .map((c: any[]) => c[2] ?? c[1])
        .filter((u: any) => u?.status === "pending");
      expect(pendingWrites).toHaveLength(0);

      const auditActions = (storage.createAuditLog as any).mock.calls.map(
        (c: any[]) => c[0].action,
      );
      expect(auditActions).toContain("conversion_failed");
      expect(storage.completeConversionJobWithSuite).not.toHaveBeenCalled();
    } finally {
      holdEntireBudget();
    }
    // The ceilinged waiter left the FIFO — the freed budget is immediately
    // acquirable (nothing leaked, nobody wedged behind a ghost waiter).
    const reacquire = await parseAdmission.acquire(100);
    reacquire();
    expect(parseAdmission.queueDepth).toBe(0);
    expect(parseAdmission.inFlightBytes).toBe(0);
  });

  it("ceiling 0 disables the wait bound and a healthy job completes", async () => {
    await runConversion("job-1", Buffer.from("data"), {
      workerId: "w-test",
      admissionWaitCeilingMs: 0,
    });
    expect(storage.completeConversionJobWithSuite).toHaveBeenCalledTimes(1);
  });
});
