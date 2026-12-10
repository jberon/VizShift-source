/**
 * Task #78 — `lineage_dispatch_outbox` helpers.
 *
 * Thin Kysely wrappers around the outbox table. We deliberately keep
 * this OUTSIDE `IStorage` — the outbox is internal to the lineage
 * subsystem (no UI surface, no other consumer), and routing it through
 * the broad storage interface would balloon every storage mock for
 * zero behavioural benefit.
 */
import { db } from "../../db";
import type { AppDatabase } from "../../db";
import { returnInsertedId, sqlNowUtc, takeTop } from "../../db/sqlCompat";

export interface OutboxRow {
  id: string;
  runId: string;
  jobId: string | null;
  provider: string;
  payload: string;
  status: "pending" | "dispatched" | "failed";
  attempts: number;
  lastError: string | null;
  createdAt: Date;
  dispatchedAt: Date | null;
}

interface RawOutboxRow {
  id: string;
  run_id: string;
  job_id: string | null;
  provider: string;
  payload: string;
  status: string;
  attempts: number;
  last_error: string | null;
  created_at: unknown;
  dispatched_at: unknown;
}

function toOutbox(r: RawOutboxRow): OutboxRow {
  return {
    id: r.id,
    runId: r.run_id,
    jobId: r.job_id,
    provider: r.provider,
    payload: r.payload,
    status: r.status as OutboxRow["status"],
    attempts: r.attempts,
    lastError: r.last_error,
    createdAt: r.created_at as Date,
    dispatchedAt: (r.dispatched_at as Date | null) ?? null,
  };
}

export async function insertOutboxRow(args: {
  runId: string;
  jobId: string | null;
  provider: string;
  payload: unknown;
}, dbLike: AppDatabase = db): Promise<OutboxRow> {
  const inserted = await dbLike
    .insertInto("lineage_dispatch_outbox")
    .values({
      run_id: args.runId,
      job_id: args.jobId,
      provider: args.provider,
      payload: JSON.stringify(args.payload),
    })
    .$call(returnInsertedId)
    .executeTakeFirstOrThrow();
  const row = await dbLike
    .selectFrom("lineage_dispatch_outbox")
    .selectAll()
    .where("id", "=", (inserted as { id: string }).id)
    .executeTakeFirstOrThrow();
  return toOutbox(row);
}

export async function markDispatched(
  id: string,
  attempts: number,
  dbLike: AppDatabase = db,
): Promise<void> {
  await dbLike
    .updateTable("lineage_dispatch_outbox")
    .set({
      status: "dispatched",
      attempts,
      dispatched_at: sqlNowUtc(),
    })
    .where("id", "=", id)
    .execute();
}

export async function markFailed(
  id: string,
  error: string,
  attempts: number,
  dbLike: AppDatabase = db,
): Promise<void> {
  await dbLike
    .updateTable("lineage_dispatch_outbox")
    .set({
      status: "failed",
      last_error: error.slice(0, 4000),
      attempts,
    })
    .where("id", "=", id)
    .execute();
}

export async function bumpAttempt(
  id: string,
  attempts: number,
  error: string,
  dbLike: AppDatabase = db,
): Promise<void> {
  await dbLike
    .updateTable("lineage_dispatch_outbox")
    .set({ attempts, last_error: error.slice(0, 4000) })
    .where("id", "=", id)
    .execute();
}

/**
 * Idempotency helper for the backfill script: returns true if the given
 * (runId, provider) pair has already been dispatched successfully so
 * the backfill can skip it.
 */
export async function alreadyDispatched(runId: string, provider: string): Promise<boolean> {
  const row = await db
    .selectFrom("lineage_dispatch_outbox")
    .select(["id"])
    .where("run_id", "=", runId)
    .where("provider", "=", provider)
    .where("status", "=", "dispatched")
    .$call((q) => takeTop(q, 1))
    .executeTakeFirst();
  return !!row;
}

export async function listFailedForRedispatch(limit: number): Promise<OutboxRow[]> {
  const rows = await db
    .selectFrom("lineage_dispatch_outbox")
    .selectAll()
    .where("status", "=", "failed")
    .orderBy("created_at", "asc")
    .$call((q) => takeTop(q, limit))
    .execute();
  return rows.map(toOutbox);
}
