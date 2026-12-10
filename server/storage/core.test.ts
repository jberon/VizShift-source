/**
 * SQL Server / Kysely-shape unit tests for `createCoreMethods`.
 * Re-platformed from Drizzle mocks — see `server/storage/__test__/kyselyMock.ts`.
 *
 * `createAuditLog` writes through `appendAuditLog()` (the tamper-evident
 * hash chain helper that runs `EXEC sp_getapplock` + INSERT inside its
 * own transaction); we mock that helper here so this unit test does not
 * need a live MSSQL endpoint. The audit-chain integrity itself is
 * exercised end-to-end in `server/audit/chain.test.ts`.
 *
 * `getDashboardStats` issues several raw `sql\`SELECT COUNT(...)\`` calls
 * which resolve through the `queueRawSql` FIFO.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  createKyselyMockDb,
  buildSqlMock,
  queueRawSql,
} from "./__test__/kyselyMock";

vi.mock("kysely", async (importOriginal) => {
  const actual = (await importOriginal()) as typeof import("kysely");
  return buildSqlMock(actual);
});

vi.mock("../audit/chain", () => ({
  appendAuditLog: vi.fn(async () => "row_hash_abc"),
  verifyChain: vi.fn(() => ({ ok: true, total: 0, mismatches: [] })),
}));

import { createCoreMethods } from "./core";
import { appendAuditLog } from "../audit/chain";

describe("createCoreMethods", () => {
  let db: ReturnType<typeof createKyselyMockDb>;
  let methods: ReturnType<typeof createCoreMethods>;

  beforeEach(() => {
    db = createKyselyMockDb();
    methods = createCoreMethods(db as any);
    (appendAuditLog as any).mockClear();
  });

  describe("getUser", () => {
    it("returns a user when found", async () => {
      db.queueTakeFirst({ id: "1", username: "test" });
      const result = await methods.getUser("1");
      expect(result?.id).toBe("1");
      expect(db.selectFrom).toHaveBeenCalledWith("users");
    });

    it("returns undefined when user not found", async () => {
      db.queueTakeFirst(undefined);
      expect(await methods.getUser("nope")).toBeUndefined();
    });
  });

  describe("getUserByUsername", () => {
    it("returns a user by username", async () => {
      db.queueTakeFirst({ id: "1", username: "testuser" });
      const result = await methods.getUserByUsername("testuser");
      expect(result?.username).toBe("testuser");
    });

    it("returns undefined when username not found", async () => {
      db.queueTakeFirst(undefined);
      expect(await methods.getUserByUsername("nope")).toBeUndefined();
    });
  });

  describe("getUsers", () => {
    it("returns all users", async () => {
      db.queueExecute([{ id: "1" }, { id: "2" }]);
      const result = await methods.getUsers();
      expect(result).toHaveLength(2);
    });
  });

  describe("createUser", () => {
    it("creates and returns a user", async () => {
      db.queueTakeFirstOrThrow({ id: "1", username: "new" });
      const result = await methods.createUser({ username: "new" } as any);
      expect(result.id).toBe("1");
      expect(db.insertInto).toHaveBeenCalledWith("users");
    });
  });

  describe("getAuditLogs", () => {
    it("returns audit logs ordered by createdAt desc", async () => {
      db.queueExecute([{ id: "1" }, { id: "2" }]);
      const result = await methods.getAuditLogs();
      expect(result).toHaveLength(2);
      expect(db.selectFrom).toHaveBeenCalledWith("audit_logs");
    });

    it("redacts an unsupported provider value shape without throwing", async () => {
      db.queueExecute([{
        id: "safe-row",
        details: { unsafe: "unsafe-secret" },
        created_at: new Date(),
      }]);
      const [result] = await methods.getAuditLogs();
      expect(result.details).toBe("[CORRUPT AUDIT DETAILS REDACTED]");
      expect(result.detailsDiagnostic).toEqual({
        rowId: "safe-row",
        provider: "mssql",
        reason: "unsupported_provider_shape",
      });
      expect(JSON.stringify(result)).not.toContain("unsafe-secret");
    });
  });

  describe("createAuditLog", () => {
    it("delegates to appendAuditLog and re-selects the canonical row by row_hash", async () => {
      db.queueTakeFirstOrThrow({ id: "1", action: "test", row_hash: "row_hash_abc" });
      const result = await methods.createAuditLog({ action: "test" } as any);
      expect(appendAuditLog).toHaveBeenCalledWith(expect.objectContaining({ action: "test" }));
      expect(result.id).toBe("1");
      expect(result.action).toBe("test");
    });
  });

  describe("getDataMappings", () => {
    it("returns data mappings for a job", async () => {
      db.queueExecute([{ id: "1", job_id: "job1" }]);
      const result = await methods.getDataMappings("job1");
      expect(result[0].jobId).toBe("job1");
    });
  });

  describe("createDataMapping", () => {
    it("creates and returns a data mapping", async () => {
      db.queueTakeFirstOrThrow({ id: "1", job_id: "job1" });
      const result = await methods.createDataMapping({ jobId: "job1" } as any);
      expect(result.id).toBe("1");
    });
  });

  describe("createDataMappings", () => {
    it("returns empty array for empty input", async () => {
      const result = await methods.createDataMappings([]);
      expect(result).toEqual([]);
    });

    it("creates multiple mappings", async () => {
      db.queueExecute([{ id: "1" }, { id: "2" }]);
      const result = await methods.createDataMappings([
        { jobId: "j1" } as any,
        { jobId: "j2" } as any,
      ]);
      expect(result).toHaveLength(2);
    });
  });

  describe("getDashboardStats", () => {
    it("returns dashboard statistics aggregated from raw COUNT queries", async () => {
      // total / completed / failed / pending / records / priority / activity / etc.
      // The mock raw-sql FIFO returns `{ rows: [] }` by default for any extras.
      queueRawSql({ rows: [{ count: 10 }] });   // total
      queueRawSql({ rows: [{ count: 5 }] });    // completed
      queueRawSql({ rows: [{ count: 2 }] });    // failed
      queueRawSql({ rows: [{ count: 3 }] });    // pending
      queueRawSql({ rows: [{ total: 1000 }] }); // records SUM
      queueRawSql({ rows: [] });                // by priority
      queueRawSql({ rows: [] });                // recent activity / extras

      const result = await methods.getDashboardStats();
      expect(result).toHaveProperty("totalJobs");
      expect(result).toHaveProperty("completedJobs");
      expect(result).toHaveProperty("failedJobs");
      expect(result).toHaveProperty("pendingJobs");
      expect(result).toHaveProperty("successRate");
      expect(result).toHaveProperty("jobsByPriority");
      expect(result).toHaveProperty("recentActivity");
    });
  });
});
