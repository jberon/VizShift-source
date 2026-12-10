/**
 * Task #55 — storage tests for `createAiSuggestionsMethods`.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createKyselyMockDb, buildSqlMock } from "./__test__/kyselyMock";

vi.mock("kysely", async (importOriginal) => {
  const actual = (await importOriginal()) as typeof import("kysely");
  return buildSqlMock(actual);
});

import { createAiSuggestionsMethods } from "./aiSuggestions";

describe("createAiSuggestionsMethods", () => {
  let db: ReturnType<typeof createKyselyMockDb>;
  let methods: ReturnType<typeof createAiSuggestionsMethods>;

  beforeEach(() => {
    db = createKyselyMockDb();
    methods = createAiSuggestionsMethods(db as any);
  });

  describe("listAiDaxSuggestionsForJob", () => {
    it("returns rows mapped to camelCase", async () => {
      db.queueExecute([
        {
          id: "s1",
          job_id: "job-1",
          expression_name: "Total Sales",
          qlik_expression: "Sum(Sales)",
          proposed_dax: "SUM('T'[Sales])",
          confidence: "high",
          reasoning: "trivial",
          context_snapshot: '{"table":"T"}',
          status: "proposed",
          decided_by: null,
          decided_at: null,
          model: "gpt-4.1-mini",
          created_at: new Date("2026-05-09"),
        },
      ]);
      const out = await methods.listAiDaxSuggestionsForJob("job-1");
      expect(out).toHaveLength(1);
      expect(out[0].jobId).toBe("job-1");
      expect(out[0].expressionName).toBe("Total Sales");
      expect(out[0].contextSnapshot).toEqual({ table: "T" });
      expect(db.selectFrom).toHaveBeenCalledWith("ai_dax_suggestions");
    });
  });

  describe("getAiDaxSuggestion", () => {
    it("returns undefined when not found", async () => {
      db.queueTakeFirst(undefined);
      expect(await methods.getAiDaxSuggestion("nope")).toBeUndefined();
    });
  });

  describe("bulkInsertAiDaxSuggestions", () => {
    it("returns [] for empty input", async () => {
      const out = await methods.bulkInsertAiDaxSuggestions([]);
      expect(out).toEqual([]);
      expect(db.selectFrom).not.toHaveBeenCalled();
    });

    it("skips already-existing (job, name) pairs", async () => {
      db.queueExecute([{ job_id: "j1", expression_name: "Dup" }]);
      db.queueTakeFirstOrThrow({
        id: "new", job_id: "j1", expression_name: "Fresh",
        qlik_expression: "x", proposed_dax: "y",
        confidence: "medium", reasoning: null, context_snapshot: null,
        status: "proposed", decided_by: null, decided_at: null,
        model: null, created_at: new Date(),
      });
      const out = await methods.bulkInsertAiDaxSuggestions([
        { jobId: "j1", expressionName: "Dup", qlikExpression: "x",
          proposedDax: "y", confidence: "high" },
        { jobId: "j1", expressionName: "Fresh", qlikExpression: "x",
          proposedDax: "y", confidence: "medium" },
      ]);
      expect(out).toHaveLength(1);
      expect(out[0].expressionName).toBe("Fresh");
    });

    function makeInsertChainThatThrows(err: Error) {
      const chain: any = {};
      const passthrough = ["values", "outputAll", "output", "returningAll", "returning"];
      for (const k of passthrough) chain[k] = vi.fn(() => chain);
      // $call executes its fn with the chain (Kysely semantics) so the
      // provider-compat helpers (returnAll etc.) flow through the stub.
      chain.$call = vi.fn((fn: any) => fn(chain));
      chain.executeTakeFirstOrThrow = vi.fn(async () => { throw err; });
      chain.executeTakeFirst = vi.fn(async () => { throw err; });
      return chain;
    }

    it("swallows unique-violation race errors", async () => {
      db.queueExecute([]);
      const err = new Error("Violation of UNIQUE constraint (2627)");
      db.insertInto.mockImplementationOnce(() => makeInsertChainThatThrows(err));
      const out = await methods.bulkInsertAiDaxSuggestions([
        { jobId: "j1", expressionName: "Race", qlikExpression: "x",
          proposedDax: "y", confidence: "high" },
      ]);
      expect(out).toEqual([]);
    });

    it("rethrows non-unique errors", async () => {
      db.queueExecute([]);
      const err = new Error("connection lost");
      db.insertInto.mockImplementationOnce(() => makeInsertChainThatThrows(err));
      await expect(
        methods.bulkInsertAiDaxSuggestions([
          { jobId: "j1", expressionName: "x", qlikExpression: "q",
            proposedDax: "d", confidence: "high" },
        ]),
      ).rejects.toThrow(/connection lost/);
    });
  });

  describe("decideAiDaxSuggestion", () => {
    it("returns the updated row when CAS succeeds", async () => {
      db.queueTakeFirst({
        id: "s1", job_id: "j1", expression_name: "x",
        qlik_expression: "q", proposed_dax: "d",
        confidence: "high", reasoning: null, context_snapshot: null,
        status: "accepted", decided_by: "alice",
        decided_at: new Date(), model: null, created_at: new Date(),
      });
      const out = await methods.decideAiDaxSuggestion({
        id: "s1", status: "accepted", decidedBy: "alice",
      });
      expect(out?.status).toBe("accepted");
      expect(out?.decidedBy).toBe("alice");
      // CAS guard: where status='proposed'
      const cap = db.lastCapture();
      expect(cap?.op).toBe("update");
      expect(cap?.wheres.some((w) => w.includes("status"))).toBe(true);
    });

    it("returns undefined when CAS lost", async () => {
      db.queueTakeFirst(undefined);
      const out = await methods.decideAiDaxSuggestion({
        id: "s1", status: "rejected", decidedBy: null,
      });
      expect(out).toBeUndefined();
    });
  });
});
