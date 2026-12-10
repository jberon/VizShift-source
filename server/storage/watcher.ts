import { sql } from "kysely";
import type { AppDatabase } from "../db";
import { returnAll, takeTop, isSqlite } from "../db/sqlCompat";
import type {
  WatchFolderIngest,
  InsertWatchFolderIngest,
  WatchIngestStatus,
} from "@shared/schema";

function toIngest(r: any): WatchFolderIngest {
  return {
    id: r.id,
    folderPath: r.folder_path,
    filePath: r.file_path,
    fileName: r.file_name,
    sha256: r.sha256,
    sizeBytes: Number(r.size_bytes),
    jobId: r.job_id ?? null,
    status: r.status as WatchIngestStatus,
    errorMessage: r.error_message ?? null,
    host: r.host ?? null,
    ingestedAt: r.ingested_at,
  };
}

export type ClaimWatchFolderIngestResult = {
  ingest: WatchFolderIngest;
  inserted: boolean;
};

export function createWatcherMethods(db: AppDatabase) {
  return {
    async findWatchFolderIngestBySha(
      folderPath: string,
      sha256: string,
    ): Promise<WatchFolderIngest | null> {
      const row = await db
        .selectFrom("watch_folder_ingests")
        .selectAll()
        .where("folder_path", "=", folderPath)
        .where("sha256", "=", sha256)
        .executeTakeFirst();
      return row ? toIngest(row) : null;
    },

    /**
     * Atomically claim the (folder_path, sha256) slot for an incoming
     * watcher upload. If no row exists yet a new one is inserted and
     * returned with `inserted: true`. If another writer (e.g. a second
     * watcher instance on a different host firing at the same instant)
     * has already claimed the slot, the existing row is returned with
     * `inserted: false` — the caller must treat that as a duplicate
     * and avoid creating a second conversion_jobs row.
     *
     * Implementation: MERGE WITH (HOLDLOCK) gives us "first writer
     * wins" semantics inside a single round-trip, and the OUTPUT
     * clause emits the row regardless of whether it came from the
     * INSERT or MATCHED branch (using $action to discriminate). This
     * is bit-identical to the SAML cache provider pattern in
     * `server/auth/samlCacheProvider.ts` and avoids the unique-index
     * 500 the route used to surface under concurrent ingests.
     */
    async claimWatchFolderIngestSlot(
      input: InsertWatchFolderIngest,
    ): Promise<ClaimWatchFolderIngestResult> {
      const status: WatchIngestStatus = input.status ?? "queued";
      if (isSqlite()) {
        // SQLite port of the MERGE below: INSERT … ON CONFLICT DO NOTHING
        // + RETURNING is the same "first writer wins" in one round-trip
        // (the single writer serializes concurrent ingests; the conflict
        // target is the ux_wfi_folder_sha unique index). Empty RETURNING =
        // another ingest already claimed the slot → fall through to the
        // canonical SELECT below.
        const ins = await sql<any>`
          INSERT INTO watch_folder_ingests
            (folder_path, file_path, file_name, sha256, size_bytes,
             job_id, status, error_message, host)
          VALUES (${input.folderPath}, ${input.filePath}, ${input.fileName},
                  ${input.sha256}, ${input.sizeBytes}, ${input.jobId ?? null},
                  ${status}, ${input.errorMessage ?? null}, ${input.host ?? null})
          ON CONFLICT (folder_path, sha256) DO NOTHING
          RETURNING *
        `.execute(db);
        const insRows = ((ins as any).rows ?? []) as any[];
        if (insRows.length > 0) {
          return { ingest: toIngest(insRows[0]), inserted: true };
        }
      } else {
        const result = await sql<any>`
          MERGE INTO watch_folder_ingests WITH (HOLDLOCK) AS target
          USING (SELECT
            ${input.folderPath} AS folder_path,
            ${input.sha256}     AS sha256,
            ${input.filePath}   AS file_path,
            ${input.fileName}   AS file_name,
            ${input.sizeBytes}  AS size_bytes,
            ${input.jobId ?? null}        AS job_id,
            ${status}                     AS status,
            ${input.errorMessage ?? null} AS error_message,
            ${input.host ?? null}         AS host
          ) AS src
          ON target.folder_path = src.folder_path
             AND target.sha256  = src.sha256
          WHEN NOT MATCHED THEN
            INSERT (folder_path, file_path, file_name, sha256, size_bytes,
                    job_id, status, error_message, host)
            VALUES (src.folder_path, src.file_path, src.file_name, src.sha256,
                    src.size_bytes, src.job_id, src.status, src.error_message, src.host)
          OUTPUT
            $action                AS merge_action,
            inserted.id            AS id,
            inserted.folder_path   AS folder_path,
            inserted.file_path     AS file_path,
            inserted.file_name     AS file_name,
            inserted.sha256        AS sha256,
            inserted.size_bytes    AS size_bytes,
            inserted.job_id        AS job_id,
            inserted.status        AS status,
            inserted.error_message AS error_message,
            inserted.host          AS host,
            inserted.ingested_at   AS ingested_at;
        `.execute(db);
        const rows = ((result as any).rows ?? []) as any[];
        if (rows.length > 0) {
          const row = rows[0];
          return {
            ingest: toIngest(row),
            inserted: String(row.merge_action).toUpperCase() === "INSERT",
          };
        }
      }
      // No row came back (MERGE with no WHEN MATCHED branch, or sqlite
      // ON CONFLICT DO NOTHING on a duplicate). Fall through to SELECT so
      // callers always get the canonical existing row.
      const existing = await db
        .selectFrom("watch_folder_ingests")
        .selectAll()
        .where("folder_path", "=", input.folderPath)
        .where("sha256", "=", input.sha256)
        .executeTakeFirstOrThrow();
      return { ingest: toIngest(existing), inserted: false };
    },

    /**
     * Attach a freshly-created conversion_job to an ingest row that
     * was previously claimed without one. Used by the watcher route
     * to keep "claim slot" and "create job" as two separate steps so
     * a duplicate claim never leaves an orphan conversion_jobs row.
     *
     * Guarded by `WHERE job_id IS NULL` so we can't accidentally
     * overwrite a job_id that was already attached by a concurrent
     * winner — if that ever happens, we return null and the caller
     * MUST treat that as an invariant violation, not a soft fallback.
     */
    async attachJobToWatchFolderIngest(
      ingestId: string,
      jobId: string,
    ): Promise<WatchFolderIngest | null> {
      const row = await db
        .updateTable("watch_folder_ingests")
        .set({ job_id: jobId } as any)
        .where("id", "=", ingestId)
        .where("job_id", "is", null)
        .$call(returnAll)
        .executeTakeFirst();
      return row ? toIngest(row) : null;
    },

    async recordWatchFolderIngest(
      input: InsertWatchFolderIngest,
    ): Promise<WatchFolderIngest> {
      const claim = await this.claimWatchFolderIngestSlot(input);
      return claim.ingest;
    },

    async listRecentWatchFolderIngests(limit = 100): Promise<WatchFolderIngest[]> {
      const rows = await db
        .selectFrom("watch_folder_ingests")
        .selectAll()
        .orderBy("ingested_at", "desc")
        .$call((q) => takeTop(q, limit))
        .execute();
      return rows.map(toIngest);
    },
  };
}

export type WatcherMethods = ReturnType<typeof createWatcherMethods>;
