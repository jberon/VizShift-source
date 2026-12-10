import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import BetterSqlite3 from "better-sqlite3";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";
import request from "supertest";
import { isSqliteReadOnlyCutoverBoot } from "../scripts/migration-recovery";
import { inspectSqliteReadOnlyCutover, assertSqliteBootCompatible } from "./db/sqliteBootCompatibility";
import { __resetDbProviderCacheForTests } from "./db/provider";
import { registerSqliteReadOnlyRoutes } from "./sqliteReadOnlyRuntime";

vi.mock("./routes", () => { throw new Error("Read-only mode imported writable routes"); });
vi.mock("./storage", () => { throw new Error("Read-only mode imported writable storage"); });
vi.mock("./db/sqliteBoot", () => { throw new Error("Read-only mode imported migration startup"); });

let dir: string;
let file: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "vizshift-readonly-test-"));
  file = join(dir, "old.db");
  const migrations = join(process.cwd(), "migrations/sqlite");
  const initial = readdirSync(migrations).filter((name) => /^\d+.*\.sql$/.test(name) && !name.endsWith(".down.sql")).sort()[0];
  const sql = readFileSync(join(migrations, initial), "utf8");
  // A disposable baseline-only test fixture, not recovery evidence or app data.
  const db = new BetterSqlite3(file);
  db.exec(sql);
  db.exec("CREATE TABLE __schema_migrations(filename TEXT PRIMARY KEY, sha256 TEXT NOT NULL)");
  db.prepare("INSERT INTO __schema_migrations VALUES (?, ?)").run(initial, createHash("sha256").update(sql).digest("hex"));
  db.close();
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("REPLIT_DEPLOYMENT", "1");
  vi.stubEnv("PORTAL_ONLY", "false");
  vi.stubEnv("PORTAL_STATELESS_BOOT", "false");
  vi.stubEnv("SKIP_MIGRATIONS_ON_BOOT", "true");
  vi.stubEnv("DB_PROVIDER", "sqlite");
  vi.stubEnv("SQLITE_DB_PATH", file);
  __resetDbProviderCacheForTests();
});
afterEach(() => {
  vi.unstubAllEnvs();
  __resetDbProviderCacheForTests();
  rmSync(dir, { recursive: true, force: true });
});

describe("existing SQLite read-only cutover", () => {
  it("accepts pending migrations without altering the database or ledger", () => {
    const before = readFileSync(file);
    const files = readdirSync(dir);
    expect(() => assertSqliteBootCompatible(file)).toThrow("unapplied migrations");
    const result = inspectSqliteReadOnlyCutover(file);
    expect(result.appliedMigrations).toBe(1);
    expect(result.pendingMigrations.some((name) => name.startsWith("0002_"))).toBe(true);
    expect(readFileSync(file)).toEqual(before);
    expect(readdirSync(dir)).toEqual(files);
  });
  it("does not create missing databases", () => {
    const missing = join(dir, "missing", "new.db");
    expect(() => inspectSqliteReadOnlyCutover(missing)).toThrow();
    expect(existsSync(join(dir, "missing"))).toBe(false);
    expect(() => inspectSqliteReadOnlyCutover(":memory:")).toThrow("existing database file");
  });
  it("does not excuse hash drift or fabricate ledger repairs", () => {
    const db = new BetterSqlite3(file);
    db.exec("UPDATE __schema_migrations SET sha256='invalid'");
    db.close();
    const before = readFileSync(file);
    expect(() => inspectSqliteReadOnlyCutover(file)).toThrow("hash mismatch");
    expect(readFileSync(file)).toEqual(before);
  });
  it("works with the stateless portal flag absent as well as false", () => {
    expect(isSqliteReadOnlyCutoverBoot(process.env, () => "sqlite")).toBe(true);
    vi.stubEnv("PORTAL_STATELESS_BOOT", undefined);
    expect(isSqliteReadOnlyCutoverBoot(process.env, () => "sqlite")).toBe(true);
  });
  it("never exempts enterprise MSSQL", () => {
    expect(isSqliteReadOnlyCutoverBoot(process.env, () => "mssql")).toBe(false);
  });
  it.each([
    ["NODE_ENV", "development"], ["REPLIT_DEPLOYMENT", ""],
    ["PORTAL_ONLY", "true"], ["PORTAL_STATELESS_BOOT", "true"],
    ["SKIP_MIGRATIONS_ON_BOOT", "false"],
  ])("requires the exact cutover scope: %s=%s is excluded", (key, value) => {
    vi.stubEnv(key, value);
    expect(isSqliteReadOnlyCutoverBoot(process.env, () => "sqlite")).toBe(false);
  });
  it("serves Peek and health while rejecting database-backed access and writes", async () => {
    const before = readFileSync(file);
    const app = express();
    app.use(express.json());
    registerSqliteReadOnlyRoutes(app);
    const page = await request(app).get("/").expect(200);
    expect(page.text).toContain("Read-only SQLite");
    expect(page.text).not.toContain("Restricted portal");
    const health = await request(app).get("/api/health").expect(200);
    expect(health.body.mode).toBe("sqlite_read_only");
    expect(health.body.database.pendingMigrations.length).toBeGreaterThan(0);
    const status = await request(app).get("/api/portal-status").expect(200);
    expect(status.body.portalOnly).toBe(false);
    expect(status.body.stateless).toBe(false);
    const converted = await request(app).post("/api/expressions/convert")
      .set("X-Requested-With", "XMLHttpRequest").send({ expression: "Peek(Amount)", tableName: "EdVisits" }).expect(200);
    expect(converted.body.mustRewrite).toBe(true);
    expect(JSON.stringify(converted.body)).toContain("peek_previous");
    expect(JSON.stringify(converted.body)).toContain("MANUAL_REWRITE");
    expect(converted.headers["set-cookie"]).toBeUndefined();
    for (const path of ["/api/jobs", "/api/expressions", "/api/admin/readiness", "/api/auth/login"]) {
      for (const method of ["get", "post", "patch", "delete"] as const) {
        await request(app)[method](path).expect(503);
      }
    }
    expect(readFileSync(file)).toEqual(before);
  });
});