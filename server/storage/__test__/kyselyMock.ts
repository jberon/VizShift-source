/**
 * Shared Kysely mock helper used by `server/storage/*.test.ts`.
 *
 * The production storage layer (post Postgres → SQL Server re-platform) calls
 * Kysely directly:
 *
 *   db.selectFrom("t").selectAll().where(...).orderBy(...).execute()
 *   db.selectFrom("t").select(...).executeTakeFirst()
 *   db.insertInto("t").values(v).returningAll().executeTakeFirstOrThrow()
 *   db.updateTable("t").set(v).where(...).returningAll().executeTakeFirst()
 *   db.deleteFrom("t").where(...).execute()
 *   db.transaction().execute(async (trx) => { ... })
 *   sql`...`.execute(db)               // raw SQL — returns { rows: [...] }
 *
 * This helper synthesizes a tiny query-builder proxy: every chain method
 * returns the same chain object, and the terminal `.execute*()` methods
 * resolve from a per-table FIFO result queue. The mock also exposes spies
 * so tests can assert what `.set(...)` / `.values(...)` were called with.
 *
 * For raw `sql\`...\`.execute(db)` calls, see `mockKyselyModule()` below.
 */

import { vi, type Mock } from "vitest";

// ────────────────────────────────────────────────────────────────────────────
// Raw-SQL queue
// ────────────────────────────────────────────────────────────────────────────

/** FIFO of results to return from `sql\`...\`.execute(...)` calls (in order). */
const rawSqlQueue: unknown[] = [];

/** Push a result to the front of the raw-SQL queue. */
export function queueRawSql(result: unknown) {
  rawSqlQueue.push(result);
}

/** Drop any leftover queued results. Call from `beforeEach`. */
export function clearRawSqlQueue() {
  rawSqlQueue.length = 0;
}

/**
 * Mock the `sql` tagged-template export from Kysely so that:
 *   - `sql\`...\`.execute(db)` returns the next queued raw-SQL result
 *     (default: `{ rows: [] }`).
 *   - `sql<T>\`...\`.as("alias")` keeps working as an opaque marker that can
 *     be passed into the chain mock's `.select(...)` without exploding.
 *   - `sql.id`, `sql.lit`, `sql.ref`, `sql.raw`, `sql.join` are no-op markers.
 *
 * Call from a test file's top-level `vi.mock("kysely", ...)`. Re-exports
 * everything else from kysely unchanged so production types still resolve.
 */
export function buildSqlMock(actualKysely: typeof import("kysely")) {
  function makeRawBuilder(): any {
    const builder: any = {
      __isSqlMock: true,
      as: (alias: string) => ({ ...builder, __alias: alias }),
      execute: vi.fn(async () => {
        if (rawSqlQueue.length === 0) return { rows: [] };
        return rawSqlQueue.shift();
      }),
    };
    return builder;
  }
  const sql: any = (..._args: unknown[]) => makeRawBuilder();
  sql.id = (s: string) => ({ __isSqlId: s });
  sql.lit = (v: unknown) => ({ __isSqlLit: v });
  sql.ref = (s: string) => ({ __isSqlRef: s });
  sql.raw = (s: string) => ({ __isSqlRaw: s });
  sql.join = (arr: unknown[]) => ({ __isSqlJoin: arr });
  return { ...actualKysely, sql };
}

// ────────────────────────────────────────────────────────────────────────────
// Db chain mock
// ────────────────────────────────────────────────────────────────────────────

/**
 * Result kinds. Each terminal method drains its own FIFO queue.
 * Tests typically use `queueExecute` / `queueTakeFirst`.
 */
type Kind = "execute" | "takeFirst" | "takeFirstOrThrow";

interface Capture {
  table: string;
  op: "select" | "insert" | "update" | "delete";
  values?: unknown;
  set?: unknown;
  wheres: Array<unknown[]>;
}

export interface KyselyMockDb {
  selectFrom: Mock;
  insertInto: Mock;
  updateTable: Mock;
  deleteFrom: Mock;
  transaction: Mock;
  /** Queue a result for the next `.execute()` (returns array). */
  queueExecute: (rows: unknown[]) => void;
  /** Queue a result for the next `.executeTakeFirst()` (returns single row or undefined). */
  queueTakeFirst: (row: unknown) => void;
  /** Queue a result for the next `.executeTakeFirstOrThrow()` (returns single row). */
  queueTakeFirstOrThrow: (row: unknown) => void;
  /** Queue a result for the next call regardless of terminal kind. */
  queueAny: (value: unknown) => void;
  /** Most recent capture from the chain — table/op/set/values/wheres. */
  lastCapture: () => Capture | undefined;
  /** Full capture history. */
  captures: Capture[];
  /** Reset all queues + captures. */
  reset: () => void;
}

export function createKyselyMockDb(): KyselyMockDb {
  // Each new mock db wipes the global raw-SQL FIFO so that leftover
  // queued results from a previous test can never bleed into this one.
  // Tests already construct a fresh db in beforeEach, so this gives us
  // automatic isolation without requiring every suite to remember.
  clearRawSqlQueue();

  const executeQueue: unknown[][] = [];
  const takeFirstQueue: unknown[] = [];
  const takeFirstOrThrowQueue: unknown[] = [];
  const anyQueue: unknown[] = [];
  const captures: Capture[] = [];

  function makeChain(capture: Capture): any {
    const chain: any = {};
    const passthroughKeys = [
      // NOTE: SQL Server paging uses `.top()` / `.offset().fetch()` — Kysely
      // does NOT translate `.limit()` to TDS (it emits a literal `limit`, which
      // SQL Server rejects). `limit`/`offset` stay for legacy call sites; `top`
      // and `fetch` MUST be here or any getWorkerHealth-style `.top(1)` chain
      // throws "top is not a function" in these mocks.
      "selectAll", "select", "where", "orderBy", "groupBy", "limit", "offset",
      "top", "fetch",
      "returningAll", "returning", "outputAll", "output",
      "leftJoin", "innerJoin", "rightJoin", "fullJoin", "on", "using",
      "distinct", "having", "with", "as", "if", "modifyEnd",
    ];
    for (const k of passthroughKeys) {
      chain[k] = vi.fn((...args: unknown[]) => {
        if (k === "where") capture.wheres.push(args);
        return chain;
      });
    }
    // `$call(fn)` executes fn immediately with the chain — matches Kysely
    // semantics, so provider-compat helpers (takeTop, pageOffsetLimit,
    // returnAll) flow through the mock transparently on either provider
    // branch.
    chain.$call = vi.fn((fn: (c: unknown) => unknown) => fn(chain));
    chain.set = vi.fn((v: unknown) => { capture.set = v; return chain; });
    chain.values = vi.fn((v: unknown) => { capture.values = v; return chain; });
    chain.execute = vi.fn(async () => {
      if (anyQueue.length > 0) return anyQueue.shift();
      if (executeQueue.length > 0) return executeQueue.shift();
      return [];
    });
    chain.executeTakeFirst = vi.fn(async () => {
      if (anyQueue.length > 0) return anyQueue.shift();
      if (takeFirstQueue.length > 0) return takeFirstQueue.shift();
      return undefined;
    });
    chain.executeTakeFirstOrThrow = vi.fn(async () => {
      if (anyQueue.length > 0) return anyQueue.shift();
      if (takeFirstOrThrowQueue.length > 0) return takeFirstOrThrowQueue.shift();
      throw new Error("Mock: executeTakeFirstOrThrow called with empty queue");
    });
    return chain;
  }

  function startCapture(table: string, op: Capture["op"]): any {
    const cap: Capture = { table, op, wheres: [] };
    captures.push(cap);
    return makeChain(cap);
  }

  // Aggregate-function helpers (db.fn.countAll(), db.fn.count(), db.fn.sum(), …)
  // each return an opaque marker that walks the chain like a normal selection.
  function makeFnMarker(name: string): any {
    const marker: any = { __isFn: name, as: (alias: string) => ({ ...marker, __alias: alias }) };
    return marker;
  }
  const fn: any = {
    countAll: (..._a: unknown[]) => makeFnMarker("countAll"),
    count: (..._a: unknown[]) => makeFnMarker("count"),
    sum: (..._a: unknown[]) => makeFnMarker("sum"),
    avg: (..._a: unknown[]) => makeFnMarker("avg"),
    max: (..._a: unknown[]) => makeFnMarker("max"),
    min: (..._a: unknown[]) => makeFnMarker("min"),
    coalesce: (..._a: unknown[]) => makeFnMarker("coalesce"),
  };

  const db: KyselyMockDb & { fn: any } = {
    selectFrom: vi.fn((table: string) => startCapture(table, "select")),
    insertInto: vi.fn((table: string) => startCapture(table, "insert")),
    updateTable: vi.fn((table: string) => startCapture(table, "update")),
    deleteFrom: vi.fn((table: string) => startCapture(table, "delete")),
    transaction: vi.fn(() => ({
      execute: vi.fn(async (fn: (trx: KyselyMockDb) => Promise<unknown>) => fn(db)),
    })),
    fn,
    queueExecute: (rows: unknown[]) => { executeQueue.push(rows); },
    queueTakeFirst: (row: unknown) => { takeFirstQueue.push(row); },
    queueTakeFirstOrThrow: (row: unknown) => { takeFirstOrThrowQueue.push(row); },
    queueAny: (v: unknown) => { anyQueue.push(v); },
    lastCapture: () => captures[captures.length - 1],
    captures,
    reset: () => {
      executeQueue.length = 0;
      takeFirstQueue.length = 0;
      takeFirstOrThrowQueue.length = 0;
      anyQueue.length = 0;
      captures.length = 0;
      clearRawSqlQueue();
    },
  };
  return db;
}
