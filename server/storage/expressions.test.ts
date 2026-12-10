/**
 * SQL Server / Kysely-shape unit tests for `createExpressionMethods`.
 * Re-platformed from Drizzle mocks — see `server/storage/__test__/kyselyMock.ts`.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createKyselyMockDb, buildSqlMock } from "./__test__/kyselyMock";

vi.mock("kysely", async (importOriginal) => {
  const actual = (await importOriginal()) as typeof import("kysely");
  return buildSqlMock(actual);
});

import { createExpressionMethods } from "./expressions";

describe("createExpressionMethods", () => {
  let db: ReturnType<typeof createKyselyMockDb>;
  let methods: ReturnType<typeof createExpressionMethods>;

  beforeEach(() => {
    db = createKyselyMockDb();
    methods = createExpressionMethods(db as any);
  });

  describe("getExpressions", () => {
    it("returns all expressions", async () => {
      db.queueExecute([{ id: "1", name: "Expr1" }]);
      const result = await methods.getExpressions();
      expect(result).toHaveLength(1);
      expect(result[0].id).toBe("1");
      expect(db.selectFrom).toHaveBeenCalledWith("expressions");
    });
  });

  describe("getExpression", () => {
    it("returns an expression by id", async () => {
      db.queueTakeFirst({ id: "1", name: "Expr1" });
      const result = await methods.getExpression("1");
      expect(result?.id).toBe("1");
    });

    it("returns undefined when not found", async () => {
      db.queueTakeFirst(undefined);
      expect(await methods.getExpression("nope")).toBeUndefined();
    });
  });

  describe("getExpressionsByJob", () => {
    it("returns expressions for a job", async () => {
      db.queueExecute([{ id: "1", job_id: "job1" }]);
      const result = await methods.getExpressionsByJob("job1");
      expect(result[0].jobId).toBe("job1");
    });
  });

  describe("createExpression", () => {
    it("creates and returns an expression", async () => {
      db.queueTakeFirstOrThrow({ id: "1", name: "New Expr" });
      const result = await methods.createExpression({ name: "New Expr" } as any);
      expect(result.id).toBe("1");
      expect(db.insertInto).toHaveBeenCalledWith("expressions");
    });
  });

  describe("updateExpression", () => {
    it("updates and returns an expression", async () => {
      db.queueTakeFirst({ id: "1", name: "Updated" });
      const result = await methods.updateExpression("1", { name: "Updated" } as any);
      expect(result?.name).toBe("Updated");
      expect(db.updateTable).toHaveBeenCalledWith("expressions");
    });

    it("returns undefined when not found", async () => {
      db.queueTakeFirst(undefined);
      expect(await methods.updateExpression("x", {} as any)).toBeUndefined();
    });
  });

  describe("deleteExpression", () => {
    it("deletes an expression", async () => {
      await methods.deleteExpression("1");
      expect(db.deleteFrom).toHaveBeenCalledWith("expressions");
    });
  });
});
