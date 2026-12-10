// Dialect-portable SQL helpers — the ONLY sanctioned place for
// provider-conditional query syntax.
//
// Everything here branches on the resolved provider ONCE per call site, so
// storage/service code reads declaratively (`takeTop(q, 5)`) and never
// hand-rolls TOP vs LIMIT again. The preflight guard enforces this: bare
// row-limit / OUTPUT-clause builder calls outside this file fail CI.
//
// Provider semantics notes:
//   * MSSQL `.limit()` is NOT translated by Kysely 0.28 (emits a literal
//     `limit` keyword — silent breakage; see
//     .agents/memory/kysely-mssql-limit.md). MSSQL uses TOP / OFFSET-FETCH.
//   * SQLite has no TOP / FETCH FIRST — it needs LIMIT/OFFSET.
//   * Row-returning writes: MSSQL uses the OUTPUT clause, SQLite RETURNING.
//   * Timestamps: MSSQL compares DATETIME2 natively; SQLite stores UTC
//     ISO-8601 TEXT ('YYYY-MM-DDTHH:MM:SS.SSSZ'), where lexicographic
//     order == chronological order, so >=/<=/BETWEEN work unchanged.

import {
  sql,
  type InsertQueryBuilder,
  type RawBuilder,
  type Selectable,
  type SelectQueryBuilder,
  type UpdateQueryBuilder,
} from "kysely";
import { resolveDbProvider } from "./provider";

const MSSQL_TRIGGER_PROTECTED_TABLES = new Set([
  "conversion_jobs",
  "pbix_postprocess_jobs",
  "visual_fidelity_jobs",
  "visual_baselines",
  "visual_fidelity_pages",
]);

function mutationTargetTable(qb: unknown): string | undefined {
  const source = qb as { toOperationNode?: () => unknown };
  if (typeof source?.toOperationNode !== "function") return undefined;
  const operation = source.toOperationNode() as {
    kind?: string;
    into?: unknown;
    table?: unknown;
  };
  const target = operation.into ?? operation.table;
  if (!target) return undefined;
  const names: string[] = [];
  const visit = (node: unknown): void => {
    if (!node || typeof node !== "object") return;
    const record = node as Record<string, unknown>;
    if (record.kind === "IdentifierNode" && typeof record.name === "string") {
      names.push(record.name.toLowerCase());
      return;
    }
    for (const value of Object.values(record)) {
      if (Array.isArray(value)) value.forEach(visit);
      else visit(value);
    }
  };
  visit(target);
  return names.reverse().find((name) => MSSQL_TRIGGER_PROTECTED_TABLES.has(name));
}

function assertMssqlBareOutputAllowed(qb: unknown): void {
  const table = mutationTargetTable(qb);
  if (table) {
    throw new Error(
      `Bare MSSQL OUTPUT is forbidden for trigger-protected table ${table}; ` +
      "use trigger-compatible OUTPUT INTO or executeTriggerSafeReturningOne in a transaction",
    );
  }
}

export function isMssql(): boolean {
  return resolveDbProvider() === "mssql";
}

export function isSqlite(): boolean {
  return resolveDbProvider() === "sqlite";
}

/**
 * Trigger-compatible row return for tables protected by MSSQL DML triggers.
 * The executor and query must belong to the same transaction: the affected-row
 * check and re-select are one logical operation and must not race another
 * writer.
 */
export async function executeTriggerSafeReturningOne(
  executor: any,
  table: string,
  id: string,
  query: any,
): Promise<any | undefined> {
  if (!isMssql()) return query.returningAll().executeTakeFirst();
  const result = await query.executeTakeFirst();
  const count = result?.numUpdatedRows ?? result?.numInsertedOrUpdatedRows ?? result?.numInsertedRows;
  if (count !== undefined && Number(count) === 0) return undefined;
  return executor.selectFrom(table).selectAll().where("id", "=", id).executeTakeFirst();
}

/** `SELECT TOP(n)` on MSSQL, `LIMIT n` on SQLite. */
export function takeTop<DB, TB extends keyof DB, O>(
  qb: SelectQueryBuilder<DB, TB, O>,
  n: number,
): SelectQueryBuilder<DB, TB, O> {
  return isMssql() ? qb.top(n) : qb.limit(n);
}

/** Offset pagination: `OFFSET x ROWS FETCH NEXT y ROWS ONLY` on MSSQL,
 *  `LIMIT y OFFSET x` on SQLite. MSSQL requires an ORDER BY on the
 *  builder — every existing call site has one; new ones must too. */
export function pageOffsetLimit<DB, TB extends keyof DB, O>(
  qb: SelectQueryBuilder<DB, TB, O>,
  offset: number,
  limit: number,
): SelectQueryBuilder<DB, TB, O> {
  return isMssql() ? qb.offset(offset).fetch(limit) : qb.limit(limit).offset(offset);
}

/** Current UTC instant as a SQL expression — SYSUTCDATETIME() /
 *  strftime ISO-8601. Typed `Date` because both providers surface
 *  timestamp columns as JS Dates at the Kysely boundary. */
export function sqlNowUtc(): RawBuilder<Date> {
  return isMssql()
    ? sql<Date>`SYSUTCDATETIME()`
    : sql<Date>`strftime('%Y-%m-%dT%H:%M:%fZ','now')`;
}

/** UTC instant `minutes` ago — DATEADD / strftime modifier. */
export function sqlUtcMinutesAgo(minutes: number): RawBuilder<Date> {
  return isMssql()
    ? sql<Date>`DATEADD(minute, ${-minutes}, SYSUTCDATETIME())`
    : sql<Date>`strftime('%Y-%m-%dT%H:%M:%fZ','now', ${`-${minutes} minutes`})`;
}

/** Calendar year of a timestamp column, as an INTEGER. */
export function sqlYearOf(columnRef: string): RawBuilder<number> {
  return isMssql()
    ? sql<number>`YEAR(${sql.ref(columnRef)})`
    : sql<number>`CAST(strftime('%Y', ${sql.ref(columnRef)}) AS INTEGER)`;
}

/** Calendar month (1-12) of a timestamp column, as an INTEGER. */
export function sqlMonthOf(columnRef: string): RawBuilder<number> {
  return isMssql()
    ? sql<number>`MONTH(${sql.ref(columnRef)})`
    : sql<number>`CAST(strftime('%m', ${sql.ref(columnRef)}) AS INTEGER)`;
}

/* Row locks for read-then-decide transactions: there is deliberately NO
 * `withRowLock` helper here anymore. SQL Server table hints (`WITH
 * (UPDLOCK, ROWLOCK)`) must sit in the FROM clause immediately after the
 * table reference, and Kysely has no seam there — the old helper used
 * `modifyEnd`, which appends AFTER the WHERE clause and produces a runtime
 * T-SQL syntax error that mocked/sqlite tests can never surface. To hold a
 * row until COMMIT for a check-then-write guard, assert it with a
 * same-value UPDATE inside a transaction, followed by a SELECT through
 * `executeTriggerSafeReturningOne`: the guard predicate lives in the UPDATE's
 * own WHERE (atomic), the exclusive row lock is held to txn end on MSSQL, and
 * single-writer SQLite serializes the transactions anyway. */

/** Row-returning INSERT/UPDATE: OUTPUT-inserted-star on MSSQL,
 *  RETURNING-star on SQLite. Use as `.$call(returnAll)` right where the
 *  OUTPUT-clause builder call used to sit.
 *
 *  Single conditional-typed signature on purpose: a function with
 *  overloads contributes only its LAST overload when passed as a
 *  callback (e.g. to `$call`), which mis-infers insert chains. */
type ReturnAllResult<QB> =
  QB extends InsertQueryBuilder<infer DB, infer TB, unknown>
    ? InsertQueryBuilder<DB, TB, Selectable<DB[TB & keyof DB]>>
    : QB extends UpdateQueryBuilder<infer DB, infer UT, infer TB, unknown>
      ? UpdateQueryBuilder<DB, UT, TB, Selectable<DB[TB & keyof DB]>>
      : never;

export function returnAll<
  QB extends
    | InsertQueryBuilder<any, any, any>
    | UpdateQueryBuilder<any, any, any, any>,
>(qb: QB): ReturnAllResult<QB> {
  // The one sanctioned OUTPUT-clause call site; all other code goes
  // through this helper (enforced by preflight).
  if (isMssql()) assertMssqlBareOutputAllowed(qb);
  return (
    isMssql() ? (qb as any).outputAll("inserted") : (qb as any).returningAll()
  ) as ReturnAllResult<QB>;
}

/** Id-only variant of {@link returnAll} for INSERTs that only need the
 *  generated key back: OUTPUT inserted.id / RETURNING id. */
export function returnInsertedId<DB, TB extends keyof DB, O>(
  qb: InsertQueryBuilder<DB, TB, O>,
): InsertQueryBuilder<DB, TB, { id: string }> {
  if (isMssql()) assertMssqlBareOutputAllowed(qb);
  return (
    isMssql()
      ? (qb as any).output(["inserted.id"])
      : (qb as any).returning(["id"])
  ) as InsertQueryBuilder<DB, TB, { id: string }>;
}
