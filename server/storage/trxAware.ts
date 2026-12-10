import type { AppDatabase } from "../db";

/**
 * Run `fn` inside a database transaction — unless `db` already IS a live
 * transaction, in which case the work simply joins the caller's
 * transaction instead.
 *
 * Why this exists: `storage.runAuditedMutation` hands its callback a
 * transaction-bound storage instance (Kysely's `Transaction extends
 * Kysely`), and Kysely THROWS if `.transaction()` is called on a
 * Transaction. Any storage method that owns an internal transaction
 * (demoted-FK cascades and other multi-statement invariants) must open it
 * through this helper or it becomes unusable inside audited mutations.
 *
 * Kysely's public `isTransaction` flag distinguishes the two cases.
 */
export async function withOwnTransaction<T>(
  db: AppDatabase,
  fn: (trx: AppDatabase) => Promise<T>,
): Promise<T> {
  if (db.isTransaction) {
    return await fn(db);
  }
  return await db.transaction().execute(async (trx) => fn(trx as unknown as AppDatabase));
}
