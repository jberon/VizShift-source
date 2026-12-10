/**
 * Tests for Task #58 — rebind suggester.
 */
import { describe, it, expect, vi } from "vitest";
import {
  levenshtein,
  scoreCandidate,
  scoreAndRank,
  rebindSignature,
  generateRebindCandidatesForEntry,
} from "./rebindSuggester";
import type { QvdRegistryEntry } from "@shared/schema";

describe("levenshtein", () => {
  it("handles identical strings", () => {
    expect(levenshtein("Sales", "Sales")).toBe(0);
  });
  it("handles single edits", () => {
    expect(levenshtein("Sales", "Sale")).toBe(1);
    expect(levenshtein("Sales", "Saless")).toBe(1);
    expect(levenshtein("Sales", "Salez")).toBe(1);
  });
  it("handles empty strings", () => {
    expect(levenshtein("", "abc")).toBe(3);
    expect(levenshtein("abc", "")).toBe(3);
    expect(levenshtein("", "")).toBe(0);
  });
});

describe("scoreCandidate", () => {
  it("ignores exact-name candidates (caller would have detected ok)", () => {
    expect(scoreCandidate("Sales", { schema: null, table: "sales" })).toBeNull();
  });
  it("rewards versioned rename pattern with high confidence", () => {
    const s = scoreCandidate("Sales", { schema: "dbo", table: "Sales_v2" });
    expect(s).not.toBeNull();
    expect(s!.confidence).toBe("high");
    expect(s!.reason).toBe("rename_pattern_versioned");
    expect(s!.score).toBeGreaterThanOrEqual(90);
  });
  it("rewards _new suffix", () => {
    const s = scoreCandidate("Sales", { schema: null, table: "Sales_new" });
    expect(s!.reason).toBe("rename_pattern_new");
  });
  it("rewards _archive suffix", () => {
    const s = scoreCandidate("Sales", { schema: null, table: "Sales_archive" });
    expect(s!.reason).toBe("rename_pattern_archive");
  });
  it("rewards year-suffix rename", () => {
    const s = scoreCandidate("Sales", { schema: null, table: "Sales_2024" });
    expect(s!.reason).toBe("rename_pattern_year_suffix");
  });
  it("scores close levenshtein matches as medium", () => {
    const s = scoreCandidate("Customer", { schema: null, table: "Customers" });
    expect(s).not.toBeNull();
    expect(["medium", "low"]).toContain(s!.confidence);
    expect(s!.reason).toMatch(/^levenshtein_/);
  });
  it("rejects candidates that are too dissimilar", () => {
    expect(
      scoreCandidate("Sales", { schema: null, table: "ProductCategoryHierarchy" }),
    ).toBeNull();
  });
});

describe("scoreAndRank", () => {
  it("returns top N sorted desc by score", () => {
    const ranked = scoreAndRank(
      "Sales",
      [
        { schema: null, table: "Sales_v2" },
        { schema: null, table: "Sales_old" },
        { schema: null, table: "Sales_2024" },
        { schema: null, table: "TotallyUnrelated" },
      ],
      3,
    );
    expect(ranked.length).toBeLessThanOrEqual(3);
    expect(ranked[0].score).toBeGreaterThanOrEqual(ranked[ranked.length - 1].score);
    expect(ranked.find((c) => c.table === "TotallyUnrelated")).toBeUndefined();
  });
});

describe("rebindSignature", () => {
  it("is stable and case-insensitive on schema/table", () => {
    const a = rebindSignature("reg-1", "DBO", "Sales");
    const b = rebindSignature("reg-1", "dbo", "sales");
    expect(a).toBe(b);
    expect(a).not.toBe(rebindSignature("reg-2", "dbo", "sales"));
  });
});

describe("generateRebindCandidatesForEntry", () => {
  const entry = {
    id: "reg-1",
    upstreamKind: "sql_server",
    upstreamConfig: { server: "h", database: "d", schema: "dbo", table: "Sales" },
    filenamePattern: "Sales.qvd",
    notes: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    createdBy: null,
    lastStatus: "table_missing",
    lastMessage: null,
    lastCheckedAt: null,
    lastDurationMs: null,
  } as unknown as QvdRegistryEntry;

  it("returns scored candidates when listSimilar succeeds", async () => {
    const result = await generateRebindCandidatesForEntry({
      entry,
      listSimilar: async () => [
        { schema: "dbo", table: "Sales_v2" },
        { schema: "dbo", table: "Sales" }, // ignored — same name.
      ],
    });
    expect(result.skipped).toBe(false);
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0].table).toBe("Sales_v2");
  });

  it("returns skipped:no_candidates when upstream has none", async () => {
    const result = await generateRebindCandidatesForEntry({
      entry,
      listSimilar: async () => [],
    });
    expect(result.skipped).toBe(true);
    expect(result.reason).toBe("no_candidates");
  });

  it("returns skipped:no_table_name when entry has no table", async () => {
    const noTableEntry = { ...entry, upstreamConfig: { ...entry.upstreamConfig, table: "" } } as QvdRegistryEntry;
    const list = vi.fn();
    const result = await generateRebindCandidatesForEntry({
      entry: noTableEntry,
      listSimilar: list,
    });
    expect(result.skipped).toBe(true);
    expect(result.reason).toBe("no_table_name");
    expect(list).not.toHaveBeenCalled();
  });

  it("swallows listSimilar errors as skipped:list_failed", async () => {
    const result = await generateRebindCandidatesForEntry({
      entry,
      listSimilar: async () => {
        throw new Error("boom");
      },
    });
    expect(result.skipped).toBe(true);
    expect(result.reason).toMatch(/^list_failed:boom/);
  });
});
