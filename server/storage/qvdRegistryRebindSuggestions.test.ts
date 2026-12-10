/**
 * Tests for Task #58 — rebind-suggestion storage layer.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { createKyselyMockDb, buildSqlMock } from "./__test__/kyselyMock";

vi.mock("kysely", async (importOriginal) => {
  const actual = (await importOriginal()) as typeof import("kysely");
  return buildSqlMock(actual);
});

import { createQvdRegistryRebindSuggestionsMethods } from "./qvdRegistryRebindSuggestions";

describe("storage / qvdRegistryRebindSuggestions", () => {
  let db: ReturnType<typeof createKyselyMockDb>;
  let methods: ReturnType<typeof createQvdRegistryRebindSuggestionsMethods>;

  beforeEach(() => {
    db = createKyselyMockDb();
    methods = createQvdRegistryRebindSuggestionsMethods(db as any);
  });

  it("listRebindSuggestions filters by pending status by default", async () => {
    db.queueExecute([
      {
        id: "r1",
        registry_id: "reg1",
        candidate_schema: "dbo",
        candidate_table: "Sales_v2",
        confidence: "high",
        score: 95,
        reason: "rename_pattern_versioned",
        signature: "abcd",
        status: "pending",
        reviewed_by: null,
        reviewed_at: null,
        created_at: new Date(),
      },
    ]);
    const out = await methods.listRebindSuggestions();
    expect(out).toHaveLength(1);
    expect(out[0].candidateTable).toBe("Sales_v2");
    expect(out[0].score).toBe(95);
    expect(db.lastCapture()?.wheres[0]).toEqual(["status", "=", "pending"]);
  });

  it("bulkInsertRebindSuggestions skips duplicate signatures", async () => {
    db.queueExecute([{ signature: "sig1" }]);
    const inserted = await methods.bulkInsertRebindSuggestions([
      {
        registryId: "reg1",
        candidateTable: "Sales_v2",
        confidence: "high",
        score: 95,
        signature: "sig1",
      },
    ]);
    expect(inserted).toHaveLength(0);
  });

  it("bulkInsertRebindSuggestions inserts fresh candidates", async () => {
    db.queueExecute([]); // dedup query
    db.queueTakeFirstOrThrow({
      id: "new1",
      registry_id: "reg1",
      candidate_schema: null,
      candidate_table: "Sales_v2",
      confidence: "medium",
      score: 80,
      reason: "rename_pattern_versioned",
      signature: "freshsig",
      status: "pending",
      reviewed_by: null,
      reviewed_at: null,
      created_at: new Date(),
    });
    const inserted = await methods.bulkInsertRebindSuggestions([
      {
        registryId: "reg1",
        candidateTable: "Sales_v2",
        confidence: "medium",
        score: 80,
        signature: "freshsig",
      },
    ]);
    expect(inserted).toHaveLength(1);
    expect(inserted[0].id).toBe("new1");
  });

  it("markRebindSuggestion CAS returns row when status was pending", async () => {
    db.queueTakeFirst({
      id: "r1",
      registry_id: "reg1",
      candidate_schema: null,
      candidate_table: "Sales_v2",
      confidence: "high",
      score: 95,
      reason: "rename_pattern_versioned",
      signature: "sig",
      status: "accepted",
      reviewed_by: "alice",
      reviewed_at: new Date(),
      created_at: new Date(),
    });
    const out = await methods.markRebindSuggestion("r1", "accepted", "alice");
    expect(out?.status).toBe("accepted");
    const wheres = db.lastCapture()?.wheres ?? [];
    expect(wheres).toContainEqual(["id", "=", "r1"]);
    expect(wheres).toContainEqual(["status", "=", "pending"]);
  });

  it("markRebindSuggestion returns undefined when CAS misses", async () => {
    db.queueTakeFirst(undefined);
    const out = await methods.markRebindSuggestion("r1", "accepted", "alice");
    expect(out).toBeUndefined();
  });
});
