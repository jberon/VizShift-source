/**
 * Task #251 — GATED keyset (seek) pagination integration test for the
 * append-only audit log.
 *
 * GATED by RUN_MSSQL_INTEGRATION=1 (CI brings up an MSSQL container; the dev
 * sandbox has no SQL Server and auto-skips). Holds the shared
 * `qs_test_serializer` session applock for the full run to serialize against
 * the other live-DB suites (per replit.md "Gotchas").
 *
 * Proves the two properties the keyset change exists to guarantee:
 *   1. Correctness — walking the whole seeded window via the (created_at, id)
 *      DESC seek visits every row exactly once, with no duplicates or skips
 *      across page boundaries even under heavy created_at ties. Tie width
 *      (TIES_PER_TS) is deliberately coprime to the page size so a tie group
 *      straddles a page boundary, exercising the `(created_at =, id <)` branch
 *      of the seek predicate.
 *   2. Scale — per-page latency stays flat deep in a large table, because the
 *      seek rides `audit_logs_created_at_idx` instead of scanning + discarding
 *      an ever-growing OFFSET prefix.
 *
 * Rows are tagged via `username` and seeded with FUTURE `created_at` so they
 * sort at the front of the newest-first stream; the walk is bounded to that
 * window and every in-window row must be one of ours.
 *
 * Note: `audit_logs.id` is a UNIQUEIDENTIFIER whose SQL-side ordering differs
 * from JS string ordering, so the correctness proof is complete-coverage +
 * no-duplicates (which a broken tie seek would violate by skipping/repeating),
 * not a JS-side assertion of the intra-tie id order.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "kysely";
import { db } from "../db.mssql";
import { storage } from "./index";

const GATED = process.env.RUN_MSSQL_INTEGRATION === "1";
const TAG = `audit_keyset_test_${process.pid}_${Date.now()}`;

// Total seeded rows — 50k by default so the seek is exercised deep in the
// table; override for a faster local container run.
const SEED_ROWS = Math.max(1000, Number(process.env.AUDIT_KEYSET_PERF_ROWS ?? 50_000));
const PAGE = 1000; // SQL Server caps a multi-row VALUES insert at 1000 rows.
const TIES_PER_TS = 7; // coprime to PAGE → tie groups straddle page boundaries.
// Per-page SLO; an index-backed TOP() seek clears this. Env-tunable because the
// absolute number is TDS-RTT + row-hydration sensitive on shared CI hardware —
// the constant-cost (flatness) assertion below is the hardware-independent guard.
const PERF_P95_MS = Math.max(1, Number(process.env.AUDIT_KEYSET_PERF_P95_MS ?? 100));

// Future base so our rows are the newest in the DESC stream; nothing else lives
// in the future, so the walk is bounded to just our window.
const BASE_MS = Date.now() + 12 * 60 * 60 * 1000;
const GROUPS = Math.ceil(SEED_ROWS / TIES_PER_TS);
// Strictly below our earliest seeded timestamp — the walk stops when it pages
// past this floor into pre-existing (present-day) rows.
const FLOOR_MS = BASE_MS - GROUPS;

/** 'YYYY-MM-DD HH:mm:ss.mmm' — DATETIME2(3) parses ISO-8601 without the 'Z'. */
function fmtDateTime2(ms: number): string {
  return new Date(ms).toISOString().replace("T", " ").replace("Z", "");
}

type Cursor = { beforeCreatedAt: Date; beforeId: string };

describe.skipIf(!GATED)("storage.getAuditLogs keyset pagination (integration)", () => {
  let lockHeld = false;

  beforeAll(async () => {
    await sql
      .raw(
        "EXEC sp_getapplock @Resource='qs_test_serializer', @LockMode='Exclusive', @LockOwner='Session', @LockTimeout=60000",
      )
      .execute(db);
    lockHeld = true;

    // Clean slate for this tag in case a prior aborted run leaked rows.
    await sql.raw(`DELETE FROM audit_logs WHERE username = '${TAG}'`).execute(db);

    // Batched multi-row INSERT. row_hash defaults to '' and id to NEWID(); we
    // bypass the audit chain deliberately — this suite exercises the read/seek
    // path, not chain integrity (owned by the chain tests).
    for (let start = 0; start < SEED_ROWS; start += PAGE) {
      const end = Math.min(start + PAGE, SEED_ROWS);
      const tuples: string[] = [];
      for (let i = start; i < end; i++) {
        const group = Math.floor(i / TIES_PER_TS);
        tuples.push(`('file_downloaded', '${TAG}', '${fmtDateTime2(BASE_MS - group)}')`);
      }
      await sql
        .raw(`INSERT INTO audit_logs (action, username, created_at) VALUES ${tuples.join(",")}`)
        .execute(db);
    }
  }, 600_000);

  afterAll(async () => {
    await sql
      .raw(`DELETE FROM audit_logs WHERE username = '${TAG}'`)
      .execute(db)
      .catch(() => {});
    if (lockHeld) {
      // Pooled connection may differ from the acquiring one; tolerate the
      // "not currently held" mismatch (lock frees on connection reset / exit).
      await sql
        .raw("EXEC sp_releaseapplock @Resource='qs_test_serializer', @LockOwner='Session'")
        .execute(db)
        .catch((err: unknown) => {
          if (!String((err as Error)?.message ?? err).includes("not currently held")) throw err;
        });
    }
  }, 120_000);

  it("seeks every seeded row exactly once (no skips, no dupes) under page-straddling ties", async () => {
    const seenIds: string[] = [];
    const seenSet = new Set<string>();
    let cursor: Cursor | undefined;
    let prevMs = Number.POSITIVE_INFINITY;
    let exited = false;
    let guard = 0;
    const maxPages = Math.ceil(SEED_ROWS / PAGE) + 5;

    while (!exited) {
      if (guard++ > maxPages) throw new Error(`walk exceeded ${maxPages} pages — window bound broken`);
      const rows = await storage.getAuditLogs({ limit: PAGE, cursor });
      if (rows.length === 0) break;

      for (const row of rows) {
        const ms = row.createdAt.getTime();
        if (ms <= FLOOR_MS) {
          exited = true; // paged out of our future window into pre-existing rows
          break;
        }
        // Only our seeded rows live in the future window.
        expect(row.username).toBe(TAG);
        // created_at is monotonically non-increasing across the whole stream.
        expect(ms).toBeLessThanOrEqual(prevMs);
        prevMs = ms;
        seenIds.push(row.id);
        seenSet.add(row.id);
      }

      const last = rows[rows.length - 1];
      cursor = { beforeCreatedAt: last.createdAt, beforeId: last.id };
      if (rows.length < PAGE) break; // reached the end of the table
    }

    // Visited every seeded row exactly once — the seek neither skipped nor
    // duplicated a row across the many page-straddling tie groups.
    expect(seenIds.length).toBe(SEED_ROWS);
    expect(seenSet.size).toBe(SEED_ROWS);
  }, 300_000);

  it("keeps per-page latency flat deep in the table (p95 SLO + constant-cost)", async () => {
    const durations: number[] = [];
    let cursor: Cursor | undefined;
    let guard = 0;
    const maxPages = Math.ceil(SEED_ROWS / PAGE) + 5;

    while (guard++ <= maxPages) {
      const t0 = Date.now();
      const rows = await storage.getAuditLogs({ limit: PAGE, cursor });
      durations.push(Date.now() - t0);
      if (rows.length === 0) break;
      const last = rows[rows.length - 1];
      if (last.createdAt.getTime() <= FLOOR_MS) break; // out of our window
      cursor = { beforeCreatedAt: last.createdAt, beforeId: last.id };
      if (rows.length < PAGE) break;
    }

    expect(durations.length).toBeGreaterThanOrEqual(10);

    const sorted = [...durations].sort((a, b) => a - b);
    const p95 = sorted[Math.min(sorted.length - 1, Math.ceil(0.95 * sorted.length) - 1)];
    expect(p95, `keyset page p95=${p95}ms exceeded ${PERF_P95_MS}ms SLO`).toBeLessThan(PERF_P95_MS);

    // Constant-cost proof (hardware-independent): deep pages must not balloon
    // vs. shallow pages the way a deep OFFSET scan would.
    const q = Math.max(1, Math.floor(durations.length / 4));
    const avg = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
    const shallow = avg(durations.slice(0, q));
    const deep = avg(durations.slice(-q));
    expect(deep, `deep avg=${deep}ms vs shallow avg=${shallow}ms — not constant-cost`).toBeLessThan(
      shallow * 4 + 25,
    );
  }, 300_000);
});
