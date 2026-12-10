// SQLite database client (better-sqlite3 + Kysely SqliteDialect) — the
// DEFAULT, zero-configuration provider for local-first installs.
//
// Storage model:
//   * Single file at `<data dir>/vizshift.db` (see server/db/dataDir.ts),
//     overridable via SQLITE_DB_PATH (':memory:' supported for tests).
//   * WAL journal mode — web server, in-process worker, and any CLI process
//     can read/write concurrently; busy_timeout absorbs write contention.
//   * foreign_keys=ON — FK enforcement matches SQL Server semantics.
//
// Type semantics match the MSSQL provider at the Kysely boundary (Date and
// boolean conversion — see server/db/sqliteConversion.ts), so the shared
// `Database` interface in shared/schema.mssql.ts stays truthful for both.
//
// Mirrors the lazy-Proxy construction of server/db.mssql.ts: nothing touches
// the filesystem until the first query, so importing this module is free.

import BetterSqlite3 from "better-sqlite3";
import { Kysely, SqliteDialect } from "kysely";
import { mkdirSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import type { Database } from "@shared/schema.mssql";
import { resolveDataDir } from "./db/dataDir";
import {
  SqliteTypeConversionPlugin,
  sqliteDriverFacade,
} from "./db/sqliteConversion";

export function resolveSqlitePath(): string {
  const explicit = process.env.SQLITE_DB_PATH;
  if (explicit && explicit.trim()) {
    const p = explicit.trim();
    if (p === ":memory:") return p;
    return isAbsolute(p) ? p : join(process.cwd(), p);
  }
  return join(resolveDataDir(), "vizshift.db");
}

let _raw: BetterSqlite3.Database | null = null;
let _db: Kysely<Database> | null = null;

function openRaw(): BetterSqlite3.Database {
  if (_raw) return _raw;
  const path = resolveSqlitePath();
  if (path !== ":memory:") {
    mkdirSync(dirname(path), { recursive: true });
  }
  const raw = new BetterSqlite3(path);
  // WAL enables concurrent readers during writes and survives process
  // crashes without corruption. NORMAL sync is the standard WAL pairing —
  // durable across app crashes; an OS-level power loss can lose the final
  // transactions but never corrupts the file.
  raw.pragma("journal_mode = WAL");
  raw.pragma("synchronous = NORMAL");
  raw.pragma("foreign_keys = ON");
  raw.pragma("busy_timeout = 5000");
  _raw = raw;
  return raw;
}

function realDb(): Kysely<Database> {
  if (_db) return _db;
  _db = new Kysely<Database>({
    dialect: new SqliteDialect({
      database: sqliteDriverFacade(openRaw()) as never,
    }),
    plugins: [new SqliteTypeConversionPlugin()],
  });
  return _db;
}

export const db: Kysely<Database> = new Proxy({} as Kysely<Database>, {
  get(_t, prop) {
    // Same private-field-safe forwarding as server/db.mssql.ts — see the
    // comment there for why receiver binding matters on Kysely 0.28.
    const real = realDb();
    const value = Reflect.get(real, prop, real);
    return typeof value === "function" ? value.bind(real) : value;
  },
});

export async function withTx<T>(
  fn: (trx: Kysely<Database>) => Promise<T>,
): Promise<T> {
  return db.transaction().execute(fn);
}

export async function ping(): Promise<void> {
  await db.executeQuery({
    sql: "SELECT 1 AS ok",
    parameters: [],
    query: { kind: "RawNode" } as never,
  } as never);
}

/** Direct handle for maintenance paths that need raw pragmas (backup,
 *  integrity_check). Opens the database if not yet open. */
export function rawSqliteHandle(): BetterSqlite3.Database {
  return openRaw();
}

/** Test seam — closes and forgets the singleton so the next query reopens
 *  (used by tests that point SQLITE_DB_PATH at fresh temp files). */
export async function __closeSqliteForTests(): Promise<void> {
  if (_db) {
    await _db.destroy(); // destroys the Kysely instance AND closes the driver
    _db = null;
    _raw = null;
  } else if (_raw) {
    _raw.close();
    _raw = null;
  }
}
