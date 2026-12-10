import { describe, it, expect, vi, beforeEach } from "vitest";
import type { LineageProvider } from "./provider";
import { LineageEmitError } from "./provider";
import { detectNamespaceConflicts } from "./facets";
import type { RunEvent } from "./facets";

vi.mock("../../index", () => ({ log: vi.fn() }));
vi.mock("../../audit/chain", () => ({ appendAuditLog: vi.fn(async () => {}) }));
vi.mock("../../db.mssql", () => ({ db: {} }));
vi.mock("../../storage", () => ({
  storage: {
    getConversionJob: vi.fn(),
    getDependenciesByJob: vi.fn(async () => []),
    getDataSource: vi.fn(),
    getDataLineage: vi.fn(async () => []),
  },
}));
vi.mock("./outbox", () => ({
  insertOutboxRow: vi.fn(async () => ({
    id: "outbox-1",
    runId: "job-1",
    jobId: "job-1",
    provider: "marquez",
    payload: "{}",
    status: "pending",
    attempts: 0,
    lastError: null,
    createdAt: new Date(),
    dispatchedAt: null,
  })),
  markDispatched: vi.fn(async () => {}),
  markFailed: vi.fn(async () => {}),
  bumpAttempt: vi.fn(async () => {}),
  alreadyDispatched: vi.fn(async () => false),
}));

import { emitConversionLineage } from "./index";
import { storage } from "../../storage";
import * as outbox from "./outbox";
import { appendAuditLog } from "../../audit/chain";

const sampleJob = {
  id: "job-1",
  name: "MonthlyRevenue",
  status: "completed" as const,
  workspaceTarget: "Finance",
  outputFileName: "MonthlyRevenue.pbix",
  completedAt: new Date("2026-05-09T12:00:00Z"),
  createdAt: new Date("2026-05-09T11:55:00Z"),
};

beforeEach(() => {
  vi.clearAllMocks();
  (storage.getConversionJob as ReturnType<typeof vi.fn>).mockResolvedValue(sampleJob);
  (storage.getDependenciesByJob as ReturnType<typeof vi.fn>).mockResolvedValue([]);
  (storage.getDataLineage as ReturnType<typeof vi.fn>).mockResolvedValue([]);
  (outbox.alreadyDispatched as ReturnType<typeof vi.fn>).mockResolvedValue(false);
});

function makeProvider(emit: (e: RunEvent) => Promise<void>): LineageProvider {
  return { name: "marquez", emit };
}

describe("emitConversionLineage — dispatcher orchestration", () => {
  it("propagates fatal generation loss without writing an unguarded audit", async () => {
    const leaseLost = Object.assign(new Error("lease lost"), {
      name: "ConversionLeaseLostError",
    });
    await expect(
      emitConversionLineage("job-1", {
        provider: makeProvider(vi.fn(async () => {})),
        baseBackoffMs: 0,
        commitPublished: vi.fn(async () => {
          throw leaseLost;
        }),
        isFatalAttemptError: (error) => error === leaseLost,
      }),
    ).rejects.toBe(leaseLost);
    expect(appendAuditLog).not.toHaveBeenCalled();
  });

  it("short-circuits when alreadyDispatched=true", async () => {
    (outbox.alreadyDispatched as ReturnType<typeof vi.fn>).mockResolvedValueOnce(true);
    const emit = vi.fn(async () => {});
    const r = await emitConversionLineage("job-1", { provider: makeProvider(emit), baseBackoffMs: 0 });
    expect(r.status).toBe("skipped");
    expect(emit).not.toHaveBeenCalled();
    expect(outbox.insertOutboxRow).not.toHaveBeenCalled();
  });

  it("returns dispatched on first-attempt success and writes lineage_emitted audit", async () => {
    const emit = vi.fn(async () => {});
    const r = await emitConversionLineage("job-1", { provider: makeProvider(emit), baseBackoffMs: 0 });
    expect(r.status).toBe("dispatched");
    expect(r.attempts).toBe(1);
    expect(outbox.markDispatched).toHaveBeenCalledWith("outbox-1", 1);
    // audit is best-effort void; allow microtask flush
    await new Promise((res) => setImmediate(res));
    expect(appendAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "lineage_emitted" }),
    );
  });

  it("retries on retriable error and succeeds within maxAttempts", async () => {
    let calls = 0;
    const emit = vi.fn(async () => {
      calls += 1;
      if (calls < 3) {
        throw new LineageEmitError("transient", true, 503);
      }
    });
    const r = await emitConversionLineage("job-1", {
      provider: makeProvider(emit),
      baseBackoffMs: 0,
      maxAttempts: 3,
    });
    expect(r.status).toBe("dispatched");
    expect(r.attempts).toBe(3);
    expect(emit).toHaveBeenCalledTimes(3);
    expect(outbox.bumpAttempt).toHaveBeenCalledTimes(2);
  });

  it("does NOT retry on non-retriable error and writes lineage_dispatch_failed audit", async () => {
    const emit = vi.fn(async () => {
      throw new LineageEmitError("bad payload", false, 400);
    });
    const r = await emitConversionLineage("job-1", {
      provider: makeProvider(emit),
      baseBackoffMs: 0,
      maxAttempts: 5,
    });
    expect(r.status).toBe("failed");
    expect(r.attempts).toBe(1);
    expect(emit).toHaveBeenCalledTimes(1);
    expect(outbox.markFailed).toHaveBeenCalled();
    await new Promise((res) => setImmediate(res));
    expect(appendAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "lineage_dispatch_failed" }),
    );
  });

  it("exhausts maxAttempts on persistent retriable failures and marks failed", async () => {
    const emit = vi.fn(async () => {
      throw new LineageEmitError("still down", true, 502);
    });
    const r = await emitConversionLineage("job-1", {
      provider: makeProvider(emit),
      baseBackoffMs: 0,
      maxAttempts: 3,
    });
    expect(r.status).toBe("failed");
    expect(r.attempts).toBe(3);
    expect(emit).toHaveBeenCalledTimes(3);
    expect(outbox.markFailed).toHaveBeenCalledWith(
      "outbox-1",
      expect.stringContaining("still down"),
      3,
    );
  });

  it("returns skipped when provider is null (LINEAGE_PROVIDER=none)", async () => {
    const r = await emitConversionLineage("job-1", { provider: null, baseBackoffMs: 0 });
    expect(r.status).toBe("skipped");
    expect(r.provider).toBe("none");
  });

  it("returns skipped when job is missing (buildRunEventForJob → null)", async () => {
    (storage.getConversionJob as ReturnType<typeof vi.fn>).mockResolvedValueOnce(null);
    const emit = vi.fn(async () => {});
    const r = await emitConversionLineage("missing-job", {
      provider: makeProvider(emit),
      baseBackoffMs: 0,
    });
    expect(r.status).toBe("skipped");
    expect(emit).not.toHaveBeenCalled();
  });
});

describe("detectNamespaceConflicts", () => {
  it("returns empty array when all (namespace,name) pairs are unique", () => {
    expect(
      detectNamespaceConflicts([
        { namespace: "qvd://share/finance", name: "FACT_BILLING.qvd" },
        { namespace: "sqlserver://crm:1433/CRM", name: "dbo.Customer" },
      ]),
    ).toEqual([]);
  });

  it("flags exact (namespace,name) duplicates with count", () => {
    const conflicts = detectNamespaceConflicts([
      { namespace: "qvd://share/finance", name: "FACT_BILLING.qvd" },
      { namespace: "qvd://share/finance", name: "FACT_BILLING.qvd" },
      { namespace: "qvd://share/finance", name: "FACT_BILLING.qvd" },
    ]);
    expect(conflicts).toEqual([
      { namespace: "qvd://share/finance", name: "FACT_BILLING.qvd", count: 3 },
    ]);
  });

  it("treats different namespaces as distinct even if names match", () => {
    expect(
      detectNamespaceConflicts([
        { namespace: "qvd://shareA/finance", name: "FACT.qvd" },
        { namespace: "qvd://shareB/finance", name: "FACT.qvd" },
      ]),
    ).toEqual([]);
  });

  it("treats different names as distinct even if namespaces match", () => {
    expect(
      detectNamespaceConflicts([
        { namespace: "sqlserver://crm:1433/CRM", name: "dbo.Customer" },
        { namespace: "sqlserver://crm:1433/CRM", name: "dbo.Order" },
      ]),
    ).toEqual([]);
  });

  it("reports multiple distinct conflicts independently", () => {
    const conflicts = detectNamespaceConflicts([
      { namespace: "ns1", name: "a" },
      { namespace: "ns1", name: "a" },
      { namespace: "ns2", name: "b" },
      { namespace: "ns2", name: "b" },
      { namespace: "ns3", name: "c" },
    ]);
    expect(conflicts).toHaveLength(2);
    expect(conflicts).toEqual(
      expect.arrayContaining([
        { namespace: "ns1", name: "a", count: 2 },
        { namespace: "ns2", name: "b", count: 2 },
      ]),
    );
  });
});
