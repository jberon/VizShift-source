import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import BetterSqlite3 from "better-sqlite3";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertSqliteBootCompatible, skipMigrationsOnBoot } from "./sqliteBootCompatibility";
import { ensureSqliteReady, __resetSqliteBootForTests, isLocalFirstLaunch } from "./sqliteBoot";
import { __resetDbProviderCacheForTests } from "./provider";
import { runSqliteMigrations } from "../../scripts/sqlite-migrate";

let baseline: Buffer;
const dirs: string[] = [];

beforeAll(() => {
  // Real migrations only on a disposable in-memory fixture, never an app DB.
  const reference = new BetterSqlite3(":memory:");
  try {
    reference.pragma("foreign_keys = ON");
    runSqliteMigrations(reference, { log: () => {} });
    baseline = reference.serialize();
  } finally {
    reference.close();
  }
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  __resetSqliteBootForTests();
  __resetDbProviderCacheForTests();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function fixture(mutate?: (db: BetterSqlite3.Database) => void): string {
  const dir = mkdtempSync(join(tmpdir(), "vizshift-skip-boot-"));
  dirs.push(dir);
  const file = join(dir, "fixture.db");
  writeFileSync(file, baseline);
  if (mutate) {
    const db = new BetterSqlite3(file);
    try { mutate(db); } finally { db.close(); }
  }
  return file;
}

function expectUnchanged(file: string, run: () => void): void {
  const before = readFileSync(file);
  run();
  expect(readFileSync(file)).toEqual(before);
}

describe("explicit no-migration startup", () => {
  it("defaults off, accepts only true/false, and rejects ambiguous values", () => {
    expect(skipMigrationsOnBoot("")).toBe(false);
    expect(skipMigrationsOnBoot("false")).toBe(false);
    expect(skipMigrationsOnBoot("true")).toBe(true);
    for (const value of ["1", "TRUE", " true ", "yes"]) {
      expect(() => skipMigrationsOnBoot(value)).toThrow("exactly true or false");
    }
  });

  it("accepts a fully migrated database without changing its bytes", () => {
    const file = fixture();
    expectUnchanged(file, () => expect(() => assertSqliteBootCompatible(file)).not.toThrow());
  });

  it("refuses missing files without creating a directory or database", () => {
    const file = join(fixture(), "missing", "new.db");
    expect(() => assertSqliteBootCompatible(file)).toThrow("cannot be opened read-only");
    expect(existsSync(file)).toBe(false);
    expect(() => assertSqliteBootCompatible(":memory:")).toThrow("existing database file");
  });

  it.each([
    ["missing ledger", "DROP TABLE __schema_migrations", "ledger is missing"],
    ["pending data migration despite matching schema", "DELETE FROM __schema_migrations WHERE filename LIKE '0011_%'", "unapplied migrations"],
    ["hash drift", "UPDATE __schema_migrations SET sha256 = 'changed'", "hashes do not match"],
    ["unknown history", "INSERT INTO __schema_migrations(filename,sha256) VALUES ('9999_unknown.sql','unknown')", "unknown migrations"],
    ["missing trigger", "DROP TRIGGER retention_guard_purged_conversion_update", "trigger:retention_guard_purged_conversion_update"],
    ["changed trigger", "DROP TRIGGER retention_guard_purged_conversion_update; CREATE TRIGGER retention_guard_purged_conversion_update BEFORE UPDATE ON conversion_jobs BEGIN SELECT 1; END", "trigger:retention_guard_purged_conversion_update"],
    ["missing table", "DROP TABLE retention_purge_sweeps", "table:retention_purge_sweeps"],
    ["missing column", "ALTER TABLE conversion_jobs DROP COLUMN attempt_generation", "table:conversion_jobs"],
  ])("rejects %s without writes", (_name, sql, message) => {
    const file = fixture((db) => db.exec(sql));
    expectUnchanged(file, () => expect(() => assertSqliteBootCompatible(file)).toThrow(message));
  });

  it("boot uses the read-only path and is not a first launch", async () => {
    const file = fixture();
    const before = readFileSync(file);
    vi.stubEnv("DB_PROVIDER", "sqlite");
    vi.stubEnv("SQLITE_DB_PATH", file);
    vi.stubEnv("SKIP_MIGRATIONS_ON_BOOT", "true");
    __resetDbProviderCacheForTests();
    const log = vi.spyOn(console, "warn").mockImplementation(() => {});
    await ensureSqliteReady();
    await ensureSqliteReady();
    expect(log).toHaveBeenCalledTimes(1);
    expect(isLocalFirstLaunch()).toBe(false);
    expect(readFileSync(file)).toEqual(before);
  });

  it("boot failure never falls back to migration or creates a data directory", async () => {
    const file = fixture((db) => db.exec("DELETE FROM __schema_migrations WHERE filename LIKE '0011_%'"));
    const before = readFileSync(file);
    const unused = join(file + "-unused", "data");
    vi.stubEnv("DB_PROVIDER", "sqlite");
    vi.stubEnv("SQLITE_DB_PATH", file);
    vi.stubEnv("VIZSHIFT_DATA_DIR", unused);
    vi.stubEnv("SKIP_MIGRATIONS_ON_BOOT", "true");
    __resetDbProviderCacheForTests();
    await expect(ensureSqliteReady()).rejects.toThrow("unapplied migrations");
    expect(readFileSync(file)).toEqual(before);
    expect(existsSync(unused)).toBe(false);
  });

  it("leaves the MSSQL boot path untouched", async () => {
    vi.stubEnv("DB_PROVIDER", "mssql");
    vi.stubEnv("SKIP_MIGRATIONS_ON_BOOT", "true");
    __resetDbProviderCacheForTests();
    await expect(ensureSqliteReady()).resolves.toBeUndefined();
  });
});