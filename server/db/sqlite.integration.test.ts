import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { __resetDbProviderCacheForTests } from "./provider";
import { ensureSqliteReady, __resetSqliteBootForTests } from "./sqliteBoot";
import { takeTop, pageOffsetLimit, returnAll, sqlNowUtc } from "./sqlCompat";

/**
 * The money test for the SQLite provider: REAL baseline migration into a
 * scratch file, REAL queries through the provider-dispatching barrel and
 * the type-conversion plugin — no mocks. This is the suite that catches
 * the "compiles clean, passes mocked tests, dies on a real database"
 * class of bug for the sqlite branch, exactly like the Docker-gated
 * suites do for MSSQL.
 */
let tmp: string;

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), "qs-sqlite-it-"));
  process.env.SQLITE_DB_PATH = join(tmp, "it.db");
  process.env.DB_PROVIDER = "sqlite";
  __resetDbProviderCacheForTests();
  __resetSqliteBootForTests();
  const { __closeSqliteForTests } = await import("../db.sqlite");
  await __closeSqliteForTests();
  await ensureSqliteReady(); // applies migrations/sqlite/0001_initial.sql
}, 60_000);

afterAll(async () => {
  const { __closeSqliteForTests } = await import("../db.sqlite");
  await __closeSqliteForTests();
  Reflect.deleteProperty(process.env, "SQLITE_DB_PATH");
  process.env.DB_PROVIDER = "mssql"; // restore the suite-wide pin
  __resetDbProviderCacheForTests();
  __resetSqliteBootForTests();
  rmSync(tmp, { recursive: true, force: true });
});

async function barrelDb() {
  const { db } = await import("../db");
  return db;
}

describe("sqlite provider integration", () => {
  it("boot migration creates the full schema and is idempotent", async () => {
    const { rawSqliteHandle } = await import("../db.sqlite");
    const tables = rawSqliteHandle()
      .prepare("SELECT name FROM sqlite_master WHERE type='table'")
      .all() as Array<{ name: string }>;
    const names = tables.map((t) => t.name);
    expect(names).toContain("conversion_jobs");
    expect(names).toContain("audit_logs");
    expect(names).toContain("sessions");
    expect(names.length).toBeGreaterThan(80);
    await expect(ensureSqliteReady()).resolves.toBeUndefined(); // second call no-ops
  });

  it("INSERT .$call(returnAll) returns the row with converted types", async () => {
    const db = await barrelDb();
    const row = await db
      .insertInto("conversion_jobs")
      .values({
        name: "IT job A",
        source_file_name: "a.qvf",
        source_file_size: 1234,
        source_file_type: "qvf",
        source_file_path: "/tmp/a.qvf",
        is_sample_data: false,
      } as never)
      .$call(returnAll)
      .executeTakeFirstOrThrow();
    expect(typeof row.id).toBe("string");
    expect((row.id as string).length).toBeGreaterThanOrEqual(32); // uuid-v4 DB default
    expect(row.status).toBe("pending");
    expect(row.created_at).toBeInstanceOf(Date);
    expect(Math.abs((row.created_at as Date).getTime() - Date.now())).toBeLessThan(10_000);
    expect(row.is_sample_data).toBe(false);
  });

  it("boolean and Date params roundtrip losslessly", async () => {
    const db = await barrelDb();
    const when = new Date("2026-08-04T12:34:56.789Z");
    const inserted = await db
      .insertInto("conversion_jobs")
      .values({
        name: "IT job B",
        source_file_name: "b.qvf",
        source_file_size: 1,
        source_file_type: "qvf",
        source_file_path: "/tmp/b.qvf",
        is_sample_data: true,
        completed_at: when,
      } as never)
      .$call(returnAll)
      .executeTakeFirstOrThrow();
    expect(inserted.is_sample_data).toBe(true);
    expect(inserted.completed_at).toBeInstanceOf(Date);
    expect((inserted.completed_at as Date).getTime()).toBe(when.getTime());
  });

  it("takeTop and pageOffsetLimit paginate on real SQL", async () => {
    const db = await barrelDb();
    const top1 = await db
      .selectFrom("conversion_jobs")
      .select(["id"])
      .orderBy("created_at", "desc")
      .$call((q) => takeTop(q, 1))
      .execute();
    expect(top1).toHaveLength(1);
    const page = await db
      .selectFrom("conversion_jobs")
      .select(["id"])
      .orderBy("created_at", "desc")
      .$call((q) => pageOffsetLimit(q, 1, 1))
      .execute();
    expect(page).toHaveLength(1);
    expect(page[0].id).not.toBe(top1[0].id);
  });

  it("sqlNowUtc() renders and comes back as a Date", async () => {
    const db = await barrelDb();
    const target = await db
      .selectFrom("conversion_jobs")
      .select(["id"])
      .orderBy("created_at", "asc")
      .$call((q) => takeTop(q, 1))
      .executeTakeFirstOrThrow();
    const updated = await db
      .updateTable("conversion_jobs")
      .set({ updated_at: sqlNowUtc() } as never)
      .where("id", "=", target.id)
      .$call(returnAll)
      .executeTakeFirstOrThrow();
    expect(updated.updated_at).toBeInstanceOf(Date);
    expect(Math.abs((updated.updated_at as Date).getTime() - Date.now())).toBeLessThan(10_000);
  });

  it("withTx rolls back on throw and commits on success", async () => {
    const { withTx } = await import("../db");
    const db = await barrelDb();
    await expect(
      withTx(async (trx) => {
        await trx
          .insertInto("app_settings")
          .values({ key: "it-rollback", value: "x" } as never)
          .execute();
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    const gone = await db
      .selectFrom("app_settings")
      .selectAll()
      .where("key", "=", "it-rollback")
      .executeTakeFirst();
    expect(gone).toBeUndefined();

    await withTx(async (trx) => {
      await trx
        .insertInto("app_settings")
        .values({ key: "it-commit", value: "y" } as never)
        .execute();
    });
    const kept = await db
      .selectFrom("app_settings")
      .selectAll()
      .where("key", "=", "it-commit")
      .executeTakeFirst();
    expect(kept?.value).toBe("y");
  });

  it("audit chain appends, links, and verifies on sqlite", async () => {
    const { appendAuditLog, appendAuditLogsInTrx } = await import("../audit/chain");
    const { withTx } = await import("../db");
    const base = {
      jobId: null,
      details: { it: true },
      ipAddress: "127.0.0.1",
      userAgent: "sqlite-it",
      userId: null,
      username: "local-admin",
    };
    const h1 = await appendAuditLog({ ...base, action: "file_uploaded" });
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
    const batch = await withTx((trx) =>
      appendAuditLogsInTrx(trx, [
        { ...base, action: "conversion_started" },
        { ...base, action: "conversion_completed" },
      ]),
    );
    expect(batch).toHaveLength(2);

    const db = await barrelDb();
    const rows = await db
      .selectFrom("audit_logs")
      .selectAll()
      .orderBy("created_at", "asc")
      .orderBy("id", "asc")
      .execute();
    expect(rows).toHaveLength(3);
    expect(rows[0].row_hash).toBe(h1);
    expect(rows[1].prev_hash).toBe(rows[0].row_hash); // chain linkage
    expect(rows[2].prev_hash).toBe(rows[1].row_hash);
    expect(rows[0].created_at).toBeInstanceOf(Date);
    // Strict monotonicity survives the TEXT roundtrip.
    expect((rows[1].created_at as Date).getTime()).toBeGreaterThan(
      (rows[0].created_at as Date).getTime(),
    );

    const { storage } = await import("../storage");
    const verdict = await storage.verifyAuditChain();
    expect(verdict.ok).toBe(true);
    expect(verdict.totalRows).toBe(3);
  });

  it("storage.setAppSetting exercises the sqlite upsert branch (insert then update)", async () => {
    const { storage } = await import("../storage");
    await storage.setAppSetting("it-upsert", "enc-1", "local-admin");
    await storage.setAppSetting("it-upsert", "enc-2", "local-admin");
    const db = await barrelDb();
    const row = await db
      .selectFrom("app_settings")
      .selectAll()
      .where("key", "=", "it-upsert")
      .executeTakeFirstOrThrow();
    expect(row.value).toBe("enc-2");
    expect(row.updated_at).toBeInstanceOf(Date);
  });
});
