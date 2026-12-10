/**
 * Task #388 — producer-aware placeholder guidance.
 *
 * Locks the resolution ladder for placeholder QVD rows:
 *   1. pending registry suggestion  → suggestion_pending
 *   2. producing job found          → re-mine its script (idempotent);
 *                                     fresh insert → suggestion_pending,
 *                                     otherwise    → produced_by_job
 *   3. creator stamp (bare QVDs)    → produced_by_app
 * and the honesty edges: a dedup-suppressed insert (e.g. previously
 * dismissed suggestion) must NOT claim a suggestion is pending, and an
 * "Unknown" creator stamp must produce no guidance at all.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("./qvdSuggestionMiner", () => ({
  mineQvdSuggestions: vi.fn(() => []),
}));

import { enrichQvdPlaceholderGuidance, type QvdGuidanceStorage } from "./qvdProvenance";
import { mineQvdSuggestions } from "./qvdSuggestionMiner";

const minedMock = vi.mocked(mineQvdSuggestions);

type Tables = Parameters<typeof enrichQvdPlaceholderGuidance>[0]["tables"];

function placeholderRow(tableName: string, basename: string): Tables[number] {
  return {
    tableName,
    fidelity: "placeholder",
    sourceKind: "qvd" as any,
    qvdBasename: basename,
    reason: "qvd_requires_upstream_conversion",
  };
}

function fakeStorage(overrides: Partial<QvdGuidanceStorage> = {}): QvdGuidanceStorage & {
  calls: Record<string, number>;
} {
  const calls: Record<string, number> = { list: 0, producers: 0, insert: 0 };
  return {
    calls,
    async listQvdRegistrySuggestions() {
      calls.list++;
      return [];
    },
    async findJobsStoringQvds() {
      calls.producers++;
      return [];
    },
    async bulkInsertQvdRegistrySuggestions(candidates) {
      calls.insert++;
      return candidates;
    },
    ...overrides,
  };
}

beforeEach(() => {
  minedMock.mockReset();
  minedMock.mockReturnValue([]);
});

describe("enrichQvdPlaceholderGuidance", () => {
  it("does nothing (and hits no storage) when there are no placeholder QVD rows", async () => {
    const storage = fakeStorage();
    const tables: Tables = [
      { tableName: "Real", fidelity: "real", sourceKind: "sql_server" as any },
      { tableName: "NoBase", fidelity: "placeholder", sourceKind: "qvd" as any },
      { tableName: "Csv", fidelity: "placeholder", sourceKind: "csv" as any },
    ];
    const n = await enrichQvdPlaceholderGuidance({ tables }, { storage });
    expect(n).toBe(0);
    expect(storage.calls.list).toBe(0);
    expect(storage.calls.producers).toBe(0);
    expect(tables.every((t) => !t.guidance)).toBe(true);
  });

  it("stamps suggestion_pending (with confidence) when a pending suggestion matches, case-insensitively", async () => {
    const storage = fakeStorage({
      async listQvdRegistrySuggestions() {
        return [{ filenamePattern: "Sales_Facts.qvd", confidence: "high" }];
      },
    });
    const row = placeholderRow("Sales", "sales_facts.qvd");
    const n = await enrichQvdPlaceholderGuidance({ tables: [row] }, { storage });
    expect(n).toBe(1);
    expect(row.guidance).toEqual({
      kind: "suggestion_pending",
      suggestionConfidence: "high",
    });
  });

  it("re-mines a found producer and stamps suggestion_pending when the insert is fresh", async () => {
    const candidate = {
      filenamePattern: "sales_facts.qvd",
      upstreamKind: "sql_server",
      upstreamConfig: { table: "fact_sales" },
      sourceJobId: "job-producer",
      sourceLine: 3,
      confidence: "high",
      signature: "sig",
    } as any;
    minedMock.mockReturnValue([candidate]);
    const storage = fakeStorage({
      async findJobsStoringQvds(basenames) {
        expect(basenames).toEqual(["sales_facts.qvd"]);
        return [
          {
            basename: "sales_facts.qvd",
            jobId: "job-producer",
            jobName: "Sales ETL App",
            loadScript: "STORE SalesFacts INTO [sales_facts.qvd] (qvd);",
          },
        ];
      },
    });
    const row = placeholderRow("Sales", "sales_facts.qvd");
    const n = await enrichQvdPlaceholderGuidance(
      { tables: [row] },
      { storage, currentJobId: "job-current" },
    );
    expect(n).toBe(1);
    expect(row.guidance).toEqual({
      kind: "suggestion_pending",
      producerJobId: "job-producer",
      producerJobName: "Sales ETL App",
      suggestionConfidence: "high",
    });
    expect(minedMock).toHaveBeenCalledWith(expect.any(String), {
      sourceJobId: "job-producer",
    });
  });

  it("falls back to produced_by_job when the re-mine insert is dedup-suppressed (e.g. dismissed earlier)", async () => {
    minedMock.mockReturnValue([
      {
        filenamePattern: "sales_facts.qvd",
        upstreamKind: "sql_server",
        upstreamConfig: { table: "fact_sales" },
        sourceJobId: "job-producer",
        sourceLine: 3,
        confidence: "high",
        signature: "sig",
      } as any,
    ]);
    const storage = fakeStorage({
      async findJobsStoringQvds() {
        return [
          {
            basename: "sales_facts.qvd",
            jobId: "job-producer",
            jobName: "Sales ETL App",
            loadScript: "STORE ...",
          },
        ];
      },
      async bulkInsertQvdRegistrySuggestions() {
        return []; // signature already known → nothing newly pending
      },
    });
    const row = placeholderRow("Sales", "sales_facts.qvd");
    await enrichQvdPlaceholderGuidance({ tables: [row] }, { storage });
    expect(row.guidance).toEqual({
      kind: "produced_by_job",
      producerJobId: "job-producer",
      producerJobName: "Sales ETL App",
    });
  });

  it("stamps produced_by_job when the producer has no re-minable script", async () => {
    const storage = fakeStorage({
      async findJobsStoringQvds() {
        return [
          {
            basename: "sales_facts.qvd",
            jobId: "job-producer",
            jobName: "Sales ETL App",
            loadScript: null,
          },
        ];
      },
    });
    const row = placeholderRow("Sales", "sales_facts.qvd");
    await enrichQvdPlaceholderGuidance({ tables: [row] }, { storage });
    expect(row.guidance?.kind).toBe("produced_by_job");
    expect(minedMock).not.toHaveBeenCalled();
  });

  it("stamps produced_by_app from the creator stamp when nothing else is known", async () => {
    const storage = fakeStorage();
    const row = placeholderRow("Enc", "encounter_facts.qvd");
    const n = await enrichQvdPlaceholderGuidance(
      { tables: [row] },
      { storage, creatorApp: "Cardiology KPI Dashboard.qvf" },
    );
    expect(n).toBe(1);
    expect(row.guidance).toEqual({
      kind: "produced_by_app",
      producerApp: "Cardiology KPI Dashboard.qvf",
    });
  });

  it('ignores an "Unknown" or blank creator stamp — generic placeholder stays generic', async () => {
    const storage = fakeStorage();
    const a = placeholderRow("A", "a.qvd");
    const b = placeholderRow("B", "b.qvd");
    expect(
      await enrichQvdPlaceholderGuidance({ tables: [a] }, { storage, creatorApp: "Unknown" }),
    ).toBe(0);
    expect(
      await enrichQvdPlaceholderGuidance({ tables: [b] }, { storage, creatorApp: "  " }),
    ).toBe(0);
    expect(a.guidance).toBeUndefined();
    expect(b.guidance).toBeUndefined();
  });

  it("suggestion beats producer beats creator, and every row sharing a basename is enriched", async () => {
    const storage = fakeStorage({
      async listQvdRegistrySuggestions() {
        return [{ filenamePattern: "covered.qvd", confidence: "medium" }];
      },
      async findJobsStoringQvds(basenames) {
        // Only the not-yet-covered basename reaches the producer scan.
        expect(basenames).toEqual(["produced.qvd"]);
        return [
          { basename: "produced.qvd", jobId: "j2", jobName: "Producer", loadScript: null },
        ];
      },
    });
    const covered1 = placeholderRow("C1", "covered.qvd");
    const covered2 = placeholderRow("C2", "COVERED.QVD");
    const produced = placeholderRow("P", "produced.qvd");
    const n = await enrichQvdPlaceholderGuidance(
      { tables: [covered1, covered2, produced] },
      { storage, creatorApp: "SomeApp.qvw" },
    );
    expect(n).toBe(3);
    expect(covered1.guidance?.kind).toBe("suggestion_pending");
    expect(covered2.guidance?.kind).toBe("suggestion_pending");
    expect(produced.guidance?.kind).toBe("produced_by_job");
  });

  it("survives a storage failure in the suggestion lookup and still resolves producers", async () => {
    const storage = fakeStorage({
      async listQvdRegistrySuggestions(): Promise<never> {
        throw new Error("db down");
      },
      async findJobsStoringQvds() {
        return [
          { basename: "x.qvd", jobId: "j", jobName: "X Producer", loadScript: null },
        ];
      },
    });
    const row = placeholderRow("X", "x.qvd");
    await enrichQvdPlaceholderGuidance({ tables: [row] }, { storage });
    expect(row.guidance?.kind).toBe("produced_by_job");
  });
});
