import { sql } from "kysely";
import type { AppDatabase } from "../db";
import { isMssql } from "../db/sqlCompat";

export interface LockedSidecarParent {
  id: string;
  blobsPurgedAt: Date | null;
}

/**
 * The mandatory first lock for every sidecar child mutation.
 *
 * Call only inside an existing transaction, before taking any write lock on
 * pbix_postprocess_jobs, visual_fidelity_jobs, visual_baselines, or
 * visual_fidelity_pages. This establishes one global parent-before-child lock
 * order with retention finalization. Under MSSQL RCSI, UPDLOCK+HOLDLOCK makes
 * this a current (not snapshot) read and holds the update lock to COMMIT.
 * SQLite takes its database writer reservation with a harmless same-value
 * UPDATE before reading the marker.
 */
export async function lockSidecarParent(
  trx: AppDatabase,
  jobId: string,
): Promise<LockedSidecarParent | undefined> {
  if (!trx.isTransaction) {
    throw new Error("lockSidecarParent requires an existing transaction");
  }
  if (isMssql()) {
    const result = await sql<{ id: string; blobs_purged_at: Date | null }>`
      SELECT id, blobs_purged_at
      FROM conversion_jobs WITH (UPDLOCK, HOLDLOCK, ROWLOCK)
      WHERE id = ${jobId}
    `.execute(trx);
    const row = result.rows[0];
    return row ? { id: row.id, blobsPurgedAt: row.blobs_purged_at } : undefined;
  }
  const locked = await trx.updateTable("conversion_jobs")
    .set({ updated_at: sql`updated_at` })
    .where("id", "=", jobId)
    .executeTakeFirst();
  if (Number(locked.numUpdatedRows ?? 0) === 0) return undefined;
  const row = await trx.selectFrom("conversion_jobs")
    .select(["id", "blobs_purged_at"])
    .where("id", "=", jobId)
    .executeTakeFirst();
  return row
    ? { id: row.id, blobsPurgedAt: row.blobs_purged_at as Date | null }
    : undefined;
}

export function assertSidecarParentUnpurged(
  parent: LockedSidecarParent | undefined,
): asserts parent is LockedSidecarParent {
  if (!parent) throw new Error("Conversion job does not exist");
  if (parent.blobsPurgedAt) {
    throw new Error("Cannot start or register sidecar work after retention purge");
  }
}