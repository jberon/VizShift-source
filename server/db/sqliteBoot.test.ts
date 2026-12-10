import { describe, it, expect, beforeEach, afterEach, afterAll } from "vitest";
import { mkdtempSync, rmSync, statSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ensureSqliteReady,
  isLocalFirstLaunch,
  loadOrCreateLocalSessionSecret,
  primeLocalSessionSecretEnv,
  __resetSqliteBootForTests,
} from "./sqliteBoot";
import { __resetDbProviderCacheForTests } from "./provider";
import {
  getSecretSync,
  _clearSyncCacheForTest,
} from "../services/secrets/provider";

let dataDir: string;
let savedSessionSecret: string | undefined;

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), "qs-boot-test-"));
  process.env.VIZSHIFT_DATA_DIR = dataDir;
  savedSessionSecret = process.env.SESSION_SECRET;
  Reflect.deleteProperty(process.env, "SESSION_SECRET");
  _clearSyncCacheForTest();
});

afterEach(() => {
  Reflect.deleteProperty(process.env, "VIZSHIFT_DATA_DIR");
  Reflect.deleteProperty(process.env, "SQLITE_DB_PATH");
  __resetSqliteBootForTests();
  if (savedSessionSecret === undefined) Reflect.deleteProperty(process.env, "SESSION_SECRET");
  else process.env.SESSION_SECRET = savedSessionSecret;
  _clearSyncCacheForTest();
  process.env.DB_PROVIDER = "mssql"; // restore the suite-wide pin
  __resetDbProviderCacheForTests();
  rmSync(dataDir, { recursive: true, force: true });
});

afterAll(() => {
  process.env.DB_PROVIDER = "mssql";
  __resetDbProviderCacheForTests();
});

describe("loadOrCreateLocalSessionSecret", () => {
  it("mints a 64-hex secret with 0600 perms on first call and reuses it after", () => {
    const first = loadOrCreateLocalSessionSecret();
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    const file = join(dataDir, "session-secret");
    expect(readFileSync(file, "utf8").trim()).toBe(first);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(loadOrCreateLocalSessionSecret()).toBe(first);
  });

  it("re-mints when the stored file is corrupt/truncated", () => {
    const file = join(dataDir, "session-secret");
    writeFileSync(file, "too-short\n");
    const minted = loadOrCreateLocalSessionSecret();
    expect(minted).toMatch(/^[0-9a-f]{64}$/);
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });
});

describe("first-launch detection", () => {
  it("is true only for the boot that created the database file", async () => {
    process.env.DB_PROVIDER = "sqlite";
    process.env.SQLITE_DB_PATH = join(dataDir, "fresh.db");
    __resetDbProviderCacheForTests();
    __resetSqliteBootForTests();
    const { __closeSqliteForTests } = await import("../db.sqlite");
    await __closeSqliteForTests();

    expect(isLocalFirstLaunch()).toBe(false);
    await ensureSqliteReady(); // creates + migrates the fresh file
    expect(isLocalFirstLaunch()).toBe(true);

    // A second boot against the SAME file is not a first launch.
    __resetSqliteBootForTests();
    await __closeSqliteForTests();
    expect(isLocalFirstLaunch()).toBe(false);
    await ensureSqliteReady();
    expect(isLocalFirstLaunch()).toBe(false);

    await __closeSqliteForTests();
  }, 60_000);
});

describe("primeLocalSessionSecretEnv", () => {
  it("is a no-op on the mssql provider", () => {
    process.env.DB_PROVIDER = "mssql";
    __resetDbProviderCacheForTests();
    primeLocalSessionSecretEnv();
    expect(getSecretSync("SESSION_SECRET")).toBeNull();
  });

  it("publishes the minted secret through getSecretSync under sqlite", () => {
    process.env.DB_PROVIDER = "sqlite";
    __resetDbProviderCacheForTests();
    primeLocalSessionSecretEnv();
    const secret = getSecretSync("SESSION_SECRET");
    expect(secret).toMatch(/^[0-9a-f]{64}$/);
    // Idempotent: a second prime keeps the same value.
    primeLocalSessionSecretEnv();
    expect(getSecretSync("SESSION_SECRET")).toBe(secret);
  });

  it("never overwrites an operator-provided secret", () => {
    process.env.DB_PROVIDER = "sqlite";
    __resetDbProviderCacheForTests();
    process.env.SESSION_SECRET = "operator-provided-value-1234567890abcdef";
    primeLocalSessionSecretEnv();
    expect(getSecretSync("SESSION_SECRET")).toBe("operator-provided-value-1234567890abcdef");
  });
});
