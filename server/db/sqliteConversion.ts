// Type conversion at the SQLite boundary.
//
// tedious (SQL Server) returns JS Date objects for DATETIME2 columns and
// booleans for BIT columns; better-sqlite3 returns raw strings/numbers.
// The entire storage layer was written against tedious semantics, so the
// SQLite provider restores them at the Kysely boundary:
//
//   WRITE (driver facade, sqliteDriverFacade):
//     Date    → ISO-8601 UTC string (`toISOString()`)
//     boolean → 1 / 0
//
//   READ (Kysely plugin, SqliteTypeConversionPlugin):
//     columns listed in shared/sqliteColumnMeta.generated.ts:
//       timestamp columns: ISO string → Date (only when the value matches a
//         strict ISO shape — anything else is left untouched so a genuine
//         type mismatch fails visibly downstream instead of being coerced)
//       boolean columns:   0/1 → false/true
//
// Conversion is BY COLUMN NAME. That is safe because the baseline generator
// fails the build if a listed name has conflicting types across tables.
// Known limit: SQL expressions aliased to new names (e.g. `max(created_at)
// as latest`) are not converted — such call sites must handle strings, and
// the portability sweep covers them.

import type {
  KyselyPlugin,
  PluginTransformQueryArgs,
  PluginTransformResultArgs,
  QueryResult,
  RootOperationNode,
  UnknownRow,
} from "kysely";
import {
  SQLITE_BOOLEAN_COLUMNS,
  SQLITE_TIMESTAMP_COLUMNS,
} from "@shared/sqliteColumnMeta.generated";

/** Strict ISO-8601 UTC shape: `YYYY-MM-DDTHH:MM:SS[.fff]Z`. Both write paths
 *  produce exactly this (toISOString → 3 fraction digits; strftime('%f') →
 *  3 fraction digits), so the regex is deliberately narrow. */
const ISO_UTC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,7})?Z$/;

export function convertRowFromSqlite(row: UnknownRow): UnknownRow {
  let out: Record<string, unknown> | null = null;
  for (const key of Object.keys(row)) {
    const v = row[key];
    if (
      typeof v === "string" &&
      SQLITE_TIMESTAMP_COLUMNS.has(key) &&
      ISO_UTC_RE.test(v)
    ) {
      (out ??= { ...row })[key] = new Date(v);
    } else if (
      typeof v === "number" &&
      (v === 0 || v === 1) &&
      SQLITE_BOOLEAN_COLUMNS.has(key)
    ) {
      (out ??= { ...row })[key] = v === 1;
    }
  }
  return (out as UnknownRow) ?? row;
}

export class SqliteTypeConversionPlugin implements KyselyPlugin {
  transformQuery(args: PluginTransformQueryArgs): RootOperationNode {
    return args.node;
  }

  async transformResult(
    args: PluginTransformResultArgs,
  ): Promise<QueryResult<UnknownRow>> {
    const { result } = args;
    if (!Array.isArray(result.rows) || result.rows.length === 0) return result;
    return { ...result, rows: result.rows.map(convertRowFromSqlite) };
  }
}

export function mapParamToSqlite(p: unknown): unknown {
  if (p instanceof Date) return p.toISOString();
  if (typeof p === "boolean") return p ? 1 : 0;
  return p;
}

/** Minimal structural interface Kysely's SqliteDialect drives. Declared
 *  locally (kysely does not export it) and kept in sync with
 *  `SqliteDialectConfig['database']`. */
export interface KyselySqliteStatement {
  readonly reader: boolean;
  all(parameters: ReadonlyArray<unknown>): unknown[];
  run(parameters: ReadonlyArray<unknown>): {
    changes: number | bigint;
    lastInsertRowid: number | bigint;
  };
  iterate(parameters: ReadonlyArray<unknown>): IterableIterator<unknown>;
}

export interface KyselySqliteDatabase {
  close(): void;
  prepare(sql: string): KyselySqliteStatement;
}

/** Wraps a better-sqlite3 Database so every bound parameter passes through
 *  `mapParamToSqlite` — better-sqlite3 itself throws on Date/boolean binds.
 *
 *  It also rewrites Kysely's transaction opener `begin` → `begin immediate`.
 *  Why: WAL allows multiple OS processes (server + external worker + CLI)
 *  on one file. A DEFERRED transaction takes its read snapshot first and
 *  only upgrades to a write lock at the first write — so two processes
 *  could both read the same audit-chain tail / job-claim state and one
 *  would then fail with SQLITE_BUSY_SNAPSHOT (not retried by busy_timeout).
 *  IMMEDIATE acquires the write lock AT `begin`, making every read inside
 *  a write transaction (chain tail, monotonic clamp, claim checks) happen
 *  under mutual exclusion — the sqlite analogue of sp_getapplock — while
 *  busy_timeout queues concurrent writers instead of erroring. */
export function sqliteDriverFacade(inner: {
  close(): void;
  prepare(sql: string): {
    readonly reader: boolean;
    all(params: unknown[]): unknown[];
    run(params: unknown[]): { changes: number | bigint; lastInsertRowid: number | bigint };
    iterate(params: unknown[]): IterableIterator<unknown>;
  };
}): KyselySqliteDatabase {
  return {
    close: () => inner.close(),
    prepare: (sqlText: string): KyselySqliteStatement => {
      const stmt = inner.prepare(
        sqlText.trim().toLowerCase() === "begin" ? "begin immediate" : sqlText,
      );
      return {
        get reader() {
          return stmt.reader;
        },
        all: (parameters) => stmt.all(parameters.map(mapParamToSqlite)),
        run: (parameters) => stmt.run(parameters.map(mapParamToSqlite)),
        iterate: (parameters) => stmt.iterate(parameters.map(mapParamToSqlite)),
      };
    },
  };
}
