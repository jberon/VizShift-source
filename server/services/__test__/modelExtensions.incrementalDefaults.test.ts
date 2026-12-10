import { describe, it, expect, vi, beforeEach } from "vitest";

const store = new Map<string, { value: string; updatedAt: Date; updatedBy: string | null }>();

vi.mock("../../storage", () => ({
  storage: {
    getAppSetting: async (k: string) => store.get(k) ?? null,
    setAppSetting: async (k: string, v: string, by: string | null) => {
      store.set(k, { value: v, updatedAt: new Date(), updatedBy: by });
    },
    deleteAppSetting: async (k: string) => store.delete(k),
  },
}));

import {
  analyzeModelExtensions,
  detectIncrementalRefreshCandidates,
} from "../modelExtensions";
import {
  loadIncrementalRefreshDefaults,
  saveIncrementalRefreshDefaults,
} from "../incrementalRefreshSettings";
import type { ParsedLoadStatement } from "../loadStatementParser";

const stmt: ParsedLoadStatement = {
  isParseable: true,
  tableName: "Sales",
  source: { kind: "sql_server", connectionName: "DSN", sourceTable: "dbo.Sales" } as any,
  fields: [
    { alias: "Id", sourceColumn: "Id", asType: undefined, qlikType: "INT" } as any,
    { alias: "OrderDate", sourceColumn: "OrderDate", asType: undefined, qlikType: "DATE" } as any,
  ],
  whereClause: undefined,
  rawText: "",
};

describe("Task #132 — admin defaults flow into candidate recommendedWindow", () => {
  beforeEach(() => store.clear());

  it("uses built-in 5y/30d when no defaults provided", () => {
    const out = detectIncrementalRefreshCandidates([stmt]);
    expect(out[0].recommendedWindow).toEqual({ historyYears: 5, incrementalDays: 30 });
  });

  it("uses provided defaults when supplied directly", () => {
    const out = detectIncrementalRefreshCandidates([stmt], {
      historyYears: 10,
      incrementalDays: 60,
    });
    expect(out[0].recommendedWindow).toEqual({ historyYears: 10, incrementalDays: 60 });
    expect(out[0].rationale).toContain("10y rolling window");
  });

  it("analyzeModelExtensions threads incrementalRefreshDefaults through", () => {
    const summary = analyzeModelExtensions([stmt], [], {
      incrementalRefreshDefaults: { historyYears: 7, incrementalDays: 14 },
    });
    expect(summary.incrementalRefresh[0].recommendedWindow).toEqual({
      historyYears: 7,
      incrementalDays: 14,
    });
  });

  it("integration: admin saves defaults → loadIncrementalRefreshDefaults → detector picks them up", async () => {
    await saveIncrementalRefreshDefaults({ historyYears: 8, incrementalDays: 21 }, "admin-1");
    const meta = await loadIncrementalRefreshDefaults();
    expect(meta.policy).toEqual({ historyYears: 8, incrementalDays: 21 });
    const summary = analyzeModelExtensions([stmt], [], {
      incrementalRefreshDefaults: meta.policy,
    });
    expect(summary.incrementalRefresh[0].recommendedWindow).toEqual({
      historyYears: 8,
      incrementalDays: 21,
    });
  });
});
