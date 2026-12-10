import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { __resetDbProviderCacheForTests } from "./provider";
import {
  ensureSqliteReady,
  isLocalFirstLaunch,
  __resetSqliteBootForTests,
} from "./sqliteBoot";
import { __resetLegacyCarryForwardForTests } from "./legacyDataMigration";
import { __resetDataDirWarningsForTests } from "./dataDir";

/**
 * Upgrade smoke for the 2026-08-20 rename (Task #357): seed a REAL
 * pre-rename data directory — an actual better-sqlite3 database named
 * qlikshift.db, created through the app's own migration runner and barrel,
 * holding a conversion job — then perform the post-rename boot with no
 * explicit overrides and assert the data is visible through the app.
 *
 * Phase 1 fabricates the pre-rename install by pinning SQLITE_DB_PATH at
 * <tmp>/qlikshift/qlikshift.db (the rename shipped no schema change, so the
 * current migrations produce the pre-rename schema). Phase 2 unpins, points
 * per-OS resolution at <tmp> (XDG_DATA_HOME + NODE_ENV=production), and
 * boots exactly like server/index.ts / server/worker.ts do:
 * ensureSqliteReady().
 */

const JOB_NAME = "Pilot dashboard";

let tmp: string;
let legacyDir: string;
let infoSpy: ReturnType<typeof vi.spyOn>;

async function closeSqlite(): Promise<void> {
  const { __closeSqliteForTests } = await import("../db.sqlite");
  await __closeSqliteForTests();
}

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), "qs-upgrade-smoke-"));
  legacyDir = join(tmp, "qlikshift");
  mkdirSync(legacyDir, { recursive: true });

  // ---- Phase 1: the "pre-rename install" ---------------------------------
  process.env.SQLITE_DB_PATH = join(legacyDir, "qlikshift.db");
  process.env.DB_PROVIDER = "sqlite";
  __resetDbProviderCacheForTests();
  __resetSqliteBootForTests();
  __resetLegacyCarryForwardForTests();
  await closeSqlite();
  await ensureSqliteReady();
  const { db } = await import("../db");
  await db
    .insertInto("conversion_jobs")
    .values({
      name: JOB_NAME,
      source_file_name: "pilot.qvf",
      source_file_size: 1234,
      source_file_type: "qvf",
      source_file_path: "/tmp/pilot.qvf",
      is_sample_data: false,
    } as never)
    .execute();
  await closeSqlite();
  writeFileSync(join(legacyDir, "session-secret"), "feedfacefeedfacefeedfacefeedface\n");

  // ---- Phase 2: the post-rename upgrade boot -----------------------------
  Reflect.deleteProperty(process.env, "SQLITE_DB_PATH");
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("XDG_DATA_HOME", tmp);
  vi.stubEnv("VIZSHIFT_DATA_DIR", "");
  vi.stubEnv("QLIKSHIFT_DATA_DIR", "");
  __resetDbProviderCacheForTests();
  __resetSqliteBootForTests();
  __resetLegacyCarryForwardForTests();
  __resetDataDirWarningsForTests();
  infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
  await ensureSqliteReady(); // the boot under test
}, 60_000);

afterAll(async () => {
  await closeSqlite();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  Reflect.deleteProperty(process.env, "SQLITE_DB_PATH");
  process.env.DB_PROVIDER = "mssql"; // restore the suite-wide pin
  __resetDbProviderCacheForTests();
  __resetSqliteBootForTests();
  __resetLegacyCarryForwardForTests();
  __resetDataDirWarningsForTests();
  rmSync(tmp, { recursive: true, force: true });
});

describe("upgrade smoke: pre-rename install boots with its data intact", () => {
  it("moved the data directory and renamed the database file", () => {
    expect(existsSync(legacyDir)).toBe(false);
    expect(existsSync(join(tmp, "vizshift", "vizshift.db"))).toBe(true);
    expect(existsSync(join(tmp, "vizshift", "qlikshift.db"))).toBe(false);
  });

  it("the pre-rename conversion job is visible through the app's database", async () => {
    const { db } = await import("../db");
    const rows = await db
      .selectFrom("conversion_jobs")
      .select(["name", "source_file_name"])
      .execute();
    expect(rows).toHaveLength(1);
    expect(rows[0].name).toBe(JOB_NAME);
    expect(rows[0].source_file_name).toBe("pilot.qvf");
  });

  it("does NOT greet as a first launch — the database was carried, not created", () => {
    expect(isLocalFirstLaunch()).toBe(false);
  });

  it("carried the session secret with the directory (sessions survive the upgrade)", () => {
    expect(readFileSync(join(tmp, "vizshift", "session-secret"), "utf8")).toBe(
      "feedfacefeedfacefeedfacefeedface\n",
    );
  });

  it("told the operator exactly what it did", () => {
    const box = infoSpy.mock.calls.map((c) => String(c[0])).join("\n");
    expect(box).toContain("pre-rename (QlikShift) data carried forward");
    expect(box).toContain("vizshift");
  });
});
