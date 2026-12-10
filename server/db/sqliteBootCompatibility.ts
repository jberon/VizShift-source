import BetterSqlite3 from "better-sqlite3";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

/** Explicit opt-in; a typo must not accidentally enable automatic migrations. */
export function skipMigrationsOnBoot(value = process.env.SKIP_MIGRATIONS_ON_BOOT): boolean {
  if (value === undefined || value === "" || value === "false") return false;
  if (value === "true") return true;
  throw new Error("SKIP_MIGRATIONS_ON_BOOT must be exactly true or false");
}

interface SchemaObject {
  type: string;
  name: string;
  sql: string;
}

/**
 * Inspect an older database for the read-only cutover, NOT full-app
 * compatibility. Pending migrations remain pending; no ledger is repaired.
 * Callers must keep all database-backed routes and background writers off.
 */
export function inspectSqliteReadOnlyCutover(
  dbPath: string,
  migrationsDir = join(process.cwd(), "migrations", "sqlite"),
): { appliedMigrations: number; pendingMigrations: string[] } {
  if (dbPath === ":memory:") throw new Error("SQLite read-only cutover requires an existing database file");
  const target = new BetterSqlite3(dbPath, { readonly: true, fileMustExist: true });
  try {
    target.pragma("query_only = ON");
    return target.transaction(() => {
      if (target.pragma("quick_check(1)", { simple: true }) !== "ok") {
        throw new Error("SQLite read-only cutover refused: integrity check failed");
      }
      const ledger = target.prepare("SELECT filename, sha256 FROM __schema_migrations").all() as
        { filename: string; sha256: string }[];
      const inventory = readdirSync(migrationsDir)
        .filter((name) => /^\d+.*\.sql$/.test(name) && !name.endsWith(".down.sql")).sort();
      if (!inventory.length || !ledger.length) {
        throw new Error("SQLite read-only cutover refused: migration history is empty");
      }
      const applied = new Set<string>();
      for (const row of ledger) {
        if (!inventory.includes(row.filename) || applied.has(row.filename)) {
          throw new Error("SQLite read-only cutover refused: unknown or duplicate migration history");
        }
        const hash = createHash("sha256").update(readFileSync(join(migrationsDir, row.filename))).digest("hex");
        if (hash !== row.sha256) throw new Error("SQLite read-only cutover refused: applied migration hash mismatch");
        applied.add(row.filename);
      }
      return { appliedMigrations: ledger.length, pendingMigrations: inventory.filter((name) => !applied.has(name)) };
    })();
  } finally {
    target.close();
  }
}

function schemaObjects(db: BetterSqlite3.Database): SchemaObject[] {
  return db.prepare(
    "SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY type, name",
  ).all() as SchemaObject[];
}

/**
 * No application DB writes, migrations, directory creation, or ledger repair.
 * Complete, hash-matching history is required as evidence of data migrations;
 * matching DDL alone cannot prove that a backfill or cleanup ran.
 *
 * Replay SQL ONLY in an isolated in-memory reference to check the existing
 * tables (including CHECK/FK definitions), indexes, views, and trigger bodies.
 * Strict DDL comparison deliberately rejects uncertain compatibility.
 */
export function assertSqliteBootCompatible(
  dbPath: string,
  migrationsDir = join(process.cwd(), "migrations", "sqlite"),
): void {
  const refuse = (detail: string): never => {
    throw new Error(
      `SQLite no-migration startup refused: ${detail}. No migrations were applied; ` +
      "the existing database must already be compatible with this build.",
    );
  };
  if (dbPath === ":memory:") refuse("an existing database file is required");

  const migrations = readdirSync(migrationsDir)
    .filter((name) => /^\d+.*\.sql$/.test(name) && !name.endsWith(".down.sql"))
    .sort()
    .map((filename) => {
      const body = readFileSync(join(migrationsDir, filename), "utf8");
      return { filename, body, sha256: createHash("sha256").update(body, "utf8").digest("hex") };
    });
  if (migrations.length === 0) refuse("the migration inventory is empty");

  let target: BetterSqlite3.Database;
  try {
    target = new BetterSqlite3(dbPath, { readonly: true, fileMustExist: true });
  } catch {
    return refuse("the existing database file cannot be opened read-only");
  }
  try {
    // One consistent read snapshot for history and schema checks.
    target.transaction(() => {
      let ledger: { filename: string; sha256: string }[];
      try {
        ledger = target.prepare("SELECT filename, sha256 FROM __schema_migrations").all() as typeof ledger;
      } catch {
        return refuse("the migration ledger is missing or unreadable");
      }
      const applied = new Map(ledger.map((row) => [row.filename, row.sha256]));
      const pending = migrations.filter((m) => !applied.has(m.filename));
      if (pending.length) refuse(`unapplied migrations: ${pending.map((m) => m.filename).join(", ")}`);
      if (migrations.some((m) => applied.get(m.filename) !== m.sha256)) {
        refuse("applied migration hashes do not match this build");
      }
      if (ledger.length !== migrations.length) refuse("the ledger contains unknown migrations");

      const reference = new BetterSqlite3(":memory:");
      try {
        reference.pragma("foreign_keys = ON");
        for (const migration of migrations) {
          reference.transaction(() => reference.exec(migration.body))();
        }
        const actual = new Map(schemaObjects(target).map((o) => [`${o.type}:${o.name}`, o.sql]));
        const incompatible = schemaObjects(reference).filter(
          (o) => actual.get(`${o.type}:${o.name}`) !== o.sql,
        );
        if (incompatible.length) {
          refuse(`missing or changed schema objects: ${incompatible.map((o) => `${o.type}:${o.name}`).join(", ")}`);
        }
      } finally {
        reference.close();
      }
    })();
  } finally {
    target.close();
  }
}