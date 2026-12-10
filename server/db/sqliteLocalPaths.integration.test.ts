import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { __resetDbProviderCacheForTests } from "./provider";
import { ensureSqliteReady, __resetSqliteBootForTests } from "./sqliteBoot";

/**
 * Edge-case coverage for the four newly ported local-database (SQLite)
 * paths, on a REAL better-sqlite3 file through the provider barrel — no
 * mocks (pattern of sqlite.integration.test.ts):
 *
 *   1. getDashboardStats — julianday()-based avg seconds (NULL completed_at,
 *      empty table, sub-second completions) + date() activity bucketing at
 *      UTC midnight.
 *   2. claimWatchFolderIngestSlot — duplicate claim returns inserted:false
 *      with the canonical row (two-PROCESS variant lives in
 *      sqliteMultiprocess.integration.test.ts).
 *   3. bootstrapFirstAdmin — concurrent in-process bootstraps: exactly one
 *      wins (two-process variant also in the multiprocess suite).
 *   4. acceptUserInvitation — sqlite path (no sp_getapplock): double accept
 *      of one link mints exactly one account; revoked links stay dead.
 */
let tmp: string;

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), "qs-sqlite-paths-"));
  process.env.SQLITE_DB_PATH = join(tmp, "paths.db");
  process.env.DB_PROVIDER = "sqlite";
  __resetDbProviderCacheForTests();
  __resetSqliteBootForTests();
  const { __closeSqliteForTests } = await import("../db.sqlite");
  await __closeSqliteForTests();
  await ensureSqliteReady();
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

async function getStorage() {
  const { storage } = await import("../storage");
  return storage;
}

let jobSeq = 0;
async function insertJob(overrides: Record<string, unknown>) {
  const db = await barrelDb();
  jobSeq++;
  await db
    .insertInto("conversion_jobs")
    .values({
      name: `paths job ${jobSeq}`,
      source_file_name: `j${jobSeq}.qvf`,
      source_file_size: 100,
      source_file_type: "qvf",
      source_file_path: `/tmp/j${jobSeq}.qvf`,
      is_sample_data: false,
      ...overrides,
    } as never)
    .execute();
}

async function clearJobs() {
  const db = await barrelDb();
  await db.deleteFrom("conversion_jobs").execute();
}

describe("getDashboardStats sqlite branch", () => {
  it("returns all-zero stats over an empty table (COALESCE guards)", async () => {
    const storage = await getStorage();
    const stats = await storage.getDashboardStats();
    expect(stats.totalJobs).toBe(0);
    expect(stats.completedJobs).toBe(0);
    expect(stats.failedJobs).toBe(0);
    expect(stats.pendingJobs).toBe(0);
    expect(stats.totalRecordsConverted).toBe(0);
    expect(stats.avgConversionTime).toBe(0);
    expect(stats.successRate).toBe(0);
    expect(stats.jobsByPriority).toEqual({ critical: 0, high: 0, normal: 0, low: 0 });
    expect(stats.recentActivity).toEqual([]);
  });

  it("avg excludes completed rows with NULL completed_at (no ELSE-0 fold)", async () => {
    const t0 = new Date("2026-08-01T10:00:00.000Z");
    await insertJob({
      status: "completed",
      created_at: t0,
      completed_at: new Date(t0.getTime() + 60_000), // 60s
      record_count: 10,
    });
    await insertJob({
      status: "completed",
      created_at: t0,
      completed_at: new Date(t0.getTime() + 120_000), // 120s
      record_count: 20,
    });
    // completed but completed_at NULL — must not drag the average toward 0.
    await insertJob({ status: "completed", created_at: t0, completed_at: null, record_count: 5 });

    const storage = await getStorage();
    const stats = await storage.getDashboardStats();
    expect(stats.totalJobs).toBe(3);
    expect(stats.completedJobs).toBe(3);
    // (60 + 120) / 2 — NOT (60 + 120 + 0) / 3 = 60.
    expect(stats.avgConversionTime).toBe(90);
    // record_count sums over ALL completed rows, including the NULL-completed_at one.
    expect(stats.totalRecordsConverted).toBe(35);
    await clearJobs();
  });

  it("julianday math keeps sub-second fractions (integer DATEDIFF would truncate)", async () => {
    const t0 = new Date("2026-08-01T10:00:00.000Z");
    // 1.4s and 1.8s → true avg 1.6 → rounds to 2. An integer-seconds
    // DATEDIFF port would compute (1 + 1) / 2 = 1.
    await insertJob({
      status: "completed",
      created_at: t0,
      completed_at: new Date(t0.getTime() + 1_400),
    });
    await insertJob({
      status: "completed",
      created_at: t0,
      completed_at: new Date(t0.getTime() + 1_800),
    });
    const storage = await getStorage();
    expect((await storage.getDashboardStats()).avgConversionTime).toBe(2);

    // A single sub-second completion neither crashes nor rounds up.
    await clearJobs();
    await insertJob({
      status: "completed",
      created_at: t0,
      completed_at: new Date(t0.getTime() + 400),
    });
    expect((await storage.getDashboardStats()).avgConversionTime).toBe(0);
    await clearJobs();
  });

  it("activity bucketing splits exactly at UTC midnight", async () => {
    const now = new Date();
    // Yesterday 00:00:00.000Z and one millisecond before it — both inside
    // the 7-day window, straddling a UTC midnight boundary.
    const midnight = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1),
    );
    const justBefore = new Date(midnight.getTime() - 1);
    const dayOf = midnight.toISOString().slice(0, 10);
    const dayBefore = justBefore.toISOString().slice(0, 10);
    expect(dayOf).not.toBe(dayBefore);

    await insertJob({ status: "completed", created_at: midnight, completed_at: midnight });
    await insertJob({ status: "failed", created_at: justBefore });

    const storage = await getStorage();
    const stats = await storage.getDashboardStats();
    const byDate = Object.fromEntries(stats.recentActivity.map((r) => [r.date, r]));
    expect(byDate[dayOf]).toEqual({ date: dayOf, completed: 1, failed: 0 });
    expect(byDate[dayBefore]).toEqual({ date: dayBefore, completed: 0, failed: 1 });
    await clearJobs();
  });
});

describe("claimWatchFolderIngestSlot sqlite branch", () => {
  it("duplicate claim returns inserted:false with the canonical (first) row", async () => {
    const storage = await getStorage();
    const sha = "b".repeat(64);
    const first = await storage.claimWatchFolderIngestSlot({
      folderPath: "/watch/dup",
      filePath: "/watch/dup/first.qvf",
      fileName: "first.qvf",
      sha256: sha,
      sizeBytes: 111,
      host: "host-a",
    } as never);
    expect(first.inserted).toBe(true);
    expect(first.ingest.fileName).toBe("first.qvf");

    const second = await storage.claimWatchFolderIngestSlot({
      folderPath: "/watch/dup",
      filePath: "/watch/dup/second.qvf",
      fileName: "second.qvf",
      sha256: sha,
      sizeBytes: 222,
      host: "host-b",
    } as never);
    expect(second.inserted).toBe(false);
    // Canonical row: the WINNER's data, not the loser's input.
    expect(second.ingest.id).toBe(first.ingest.id);
    expect(second.ingest.fileName).toBe("first.qvf");
    expect(second.ingest.host).toBe("host-a");

    const db = await barrelDb();
    const rows = await db
      .selectFrom("watch_folder_ingests")
      .select(["id"])
      .where("folder_path", "=", "/watch/dup")
      .where("sha256", "=", sha)
      .execute();
    expect(rows).toHaveLength(1);

    // Same sha in a DIFFERENT folder is a fresh slot, not a duplicate.
    const otherFolder = await storage.claimWatchFolderIngestSlot({
      folderPath: "/watch/other",
      filePath: "/watch/other/first.qvf",
      fileName: "first.qvf",
      sha256: sha,
      sizeBytes: 111,
      host: "host-a",
    } as never);
    expect(otherFolder.inserted).toBe(true);
    expect(otherFolder.ingest.id).not.toBe(first.ingest.id);
  });
});

describe("bootstrapFirstAdmin sqlite branch", () => {
  it("concurrent bootstraps: exactly one wins, loser gets null", async () => {
    const storage = await getStorage();
    const [a, b] = await Promise.all([
      storage.bootstrapFirstAdmin({
        username: "boot-a",
        password: "hash-a",
        role: "admin",
      } as never),
      storage.bootstrapFirstAdmin({
        username: "boot-b",
        password: "hash-b",
        role: "admin",
      } as never),
    ]);
    const winners = [a, b].filter((u) => u !== null);
    expect(winners).toHaveLength(1);
    expect(winners[0]!.role).toBe("admin");

    const db = await barrelDb();
    const users = await db.selectFrom("users").select(["id"]).execute();
    expect(users).toHaveLength(1);
    expect(users[0].id).toBe(winners[0]!.id);

    // Once ANY user exists, bootstrap is permanently closed.
    const third = await storage.bootstrapFirstAdmin({
      username: "boot-c",
      password: "hash-c",
      role: "admin",
    } as never);
    expect(third).toBeNull();
  });
});

describe("acceptUserInvitation sqlite branch (no applock)", () => {
  it("double accept of one link mints exactly one account", async () => {
    const storage = await getStorage();
    const tokenHash = "c".repeat(64);
    await storage.createUserInvitation({
      tokenHash,
      role: "analyst",
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    } as never);

    const [r1, r2] = await Promise.all([
      storage.acceptUserInvitation({
        tokenHash,
        username: "invitee-one",
        hashedPassword: "hash-1",
      }),
      storage.acceptUserInvitation({
        tokenHash,
        username: "invitee-two",
        hashedPassword: "hash-2",
      }),
    ]);
    const oks = [r1, r2].filter((r) => r.ok);
    const fails = [r1, r2].filter((r) => !r.ok) as Array<{ ok: false; reason: string }>;
    expect(oks).toHaveLength(1);
    expect(fails).toHaveLength(1);
    expect(fails[0].reason).toBe("accepted");

    const db = await barrelDb();
    const invitees = await db
      .selectFrom("users")
      .select(["username", "role"])
      .where("username", "in", ["invitee-one", "invitee-two"])
      .execute();
    expect(invitees).toHaveLength(1); // one link, one account — ever
    expect(invitees[0].role).toBe("analyst");
  });

  it("a revoked link can never mint an account", async () => {
    const storage = await getStorage();
    const tokenHash = "d".repeat(64);
    const invite = await storage.createUserInvitation({
      tokenHash,
      role: "viewer",
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    } as never);
    const revoked = await storage.revokeUserInvitation(invite.id);
    expect(revoked?.status).toBe("revoked");

    const res = await storage.acceptUserInvitation({
      tokenHash,
      username: "invitee-revoked",
      hashedPassword: "hash-r",
    });
    expect(res).toEqual({ ok: false, reason: "revoked" });

    const db = await barrelDb();
    const ghost = await db
      .selectFrom("users")
      .select(["id"])
      .where("username", "=", "invitee-revoked")
      .executeTakeFirst();
    expect(ghost).toBeUndefined();
  });
});
