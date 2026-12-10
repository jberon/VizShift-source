/**
 * Targeted tests for Task #58 — drift detector ↔ rebind hook.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { runRegistryDriftCheck } from "./qvdRegistryDriftDetector";
import type { QvdRegistryEntry } from "@shared/schema";

function entry(over: Partial<QvdRegistryEntry> = {}): QvdRegistryEntry {
  return {
    id: over.id ?? "id-1",
    filenamePattern: over.filenamePattern ?? "Sales_*.qvd",
    upstreamKind: over.upstreamKind ?? "sql_server",
    upstreamConfig:
      over.upstreamConfig ?? { server: "h,1433", database: "db", schema: "dbo", table: "Sales" },
    notes: null,
    createdBy: null,
    createdAt: new Date("2026-01-01"),
    updatedAt: new Date("2026-01-01"),
    lastStatus: over.lastStatus ?? null,
    lastMessage: over.lastMessage ?? null,
    lastCheckedAt: over.lastCheckedAt ?? null,
    lastDurationMs: over.lastDurationMs ?? null,
  };
}

describe("runRegistryDriftCheck — Task #58 rebind hook", () => {
  let listEntries: ReturnType<typeof vi.fn>;
  let probe: ReturnType<typeof vi.fn>;
  let recordResults: ReturnType<typeof vi.fn>;
  let appendHistory: ReturnType<typeof vi.fn>;
  let appendAudit: ReturnType<typeof vi.fn>;
  let commitResultsAndAudits: ReturnType<typeof vi.fn>;
  let listSimilarTables: ReturnType<typeof vi.fn>;
  let insertRebindSuggestions: ReturnType<typeof vi.fn>;
  let dismissRebindSuggestionsForRegistry: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    listEntries = vi.fn();
    probe = vi.fn();
    recordResults = vi.fn().mockResolvedValue(undefined);
    appendHistory = vi.fn().mockResolvedValue(undefined);
    appendAudit = vi.fn().mockResolvedValue("hash");
    commitResultsAndAudits = vi.fn(async (rows, audits) => {
      await recordResults(rows);
      for (const audit of audits) await appendAudit(audit);
    });
    listSimilarTables = vi.fn();
    insertRebindSuggestions = vi.fn().mockResolvedValue([]);
    dismissRebindSuggestionsForRegistry = vi.fn().mockResolvedValue(0);
  });

  const makeDeps = () => ({
    listEntries,
    probe,
    commitResultsAndAudits,
    appendHistory,
    now: () => new Date("2026-05-09T00:00:00Z"),
    listSimilarTables,
    insertRebindSuggestions,
    dismissRebindSuggestionsForRegistry,
  });

  it("calls listSimilarTables and inserts suggestions for table_missing rows", async () => {
    listEntries.mockResolvedValue([entry({ id: "a", lastStatus: "ok" })]);
    probe.mockResolvedValue([
      { id: "a", status: "table_missing", message: "table not found", durationMs: 5 },
    ]);
    listSimilarTables.mockResolvedValue([
      { schema: "dbo", table: "Sales_v2" },
    ]);
    insertRebindSuggestions.mockResolvedValue([{ id: "new-1" }]);

    const r = await runRegistryDriftCheck({ trigger: "scheduled", deps: makeDeps() });

    expect(listSimilarTables).toHaveBeenCalledTimes(1);
    expect(insertRebindSuggestions).toHaveBeenCalledTimes(1);
    const inserted = insertRebindSuggestions.mock.calls[0][0];
    expect(inserted).toHaveLength(1);
    expect(inserted[0]).toMatchObject({
      registryId: "a",
      candidateTable: "Sales_v2",
      confidence: "high",
    });
    expect(r.suggestionsProposed).toBe(1);
    expect(r.suggestionsAutoDismissed).toBe(0);
  });

  it("auto-dismisses pending suggestions when drift clears (table_missing → ok)", async () => {
    listEntries.mockResolvedValue([entry({ id: "a", lastStatus: "table_missing" })]);
    probe.mockResolvedValue([
      { id: "a", status: "ok", message: "ok", durationMs: 5 },
    ]);
    dismissRebindSuggestionsForRegistry.mockResolvedValue(2);

    const r = await runRegistryDriftCheck({ trigger: "scheduled", deps: makeDeps() });

    expect(dismissRebindSuggestionsForRegistry).toHaveBeenCalledWith("a", null);
    expect(insertRebindSuggestions).not.toHaveBeenCalled();
    expect(r.suggestionsAutoDismissed).toBe(2);
  });

  it("does not call rebind hooks for unreachable / error / not_supported rows", async () => {
    listEntries.mockResolvedValue([
      entry({ id: "a" }),
      entry({ id: "b" }),
      entry({ id: "c" }),
    ]);
    probe.mockResolvedValue([
      { id: "a", status: "unreachable", message: "x", durationMs: 1 },
      { id: "b", status: "error", message: "x", durationMs: 1 },
      { id: "c", status: "not_supported", message: "x", durationMs: 1 },
    ]);

    await runRegistryDriftCheck({ trigger: "scheduled", deps: makeDeps() });

    expect(listSimilarTables).not.toHaveBeenCalled();
    expect(insertRebindSuggestions).not.toHaveBeenCalled();
    expect(dismissRebindSuggestionsForRegistry).not.toHaveBeenCalled();
  });

  it("swallows listSimilarTables errors without failing the run", async () => {
    listEntries.mockResolvedValue([entry({ id: "a" })]);
    probe.mockResolvedValue([
      { id: "a", status: "table_missing", message: "x", durationMs: 1 },
    ]);
    listSimilarTables.mockRejectedValue(new Error("upstream down"));

    const r = await runRegistryDriftCheck({ trigger: "scheduled", deps: makeDeps() });

    expect(r.count).toBe(1);
    expect(insertRebindSuggestions).not.toHaveBeenCalled();
  });
});
