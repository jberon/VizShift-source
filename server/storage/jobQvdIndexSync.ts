/**
 * Task #390 — write-side of the `job_qvd_index` lookup table.
 *
 * `syncJobQvdIndexInTrx` replaces a job's index rows from its
 * conversion_report and MUST run inside the SAME transaction as the report
 * write (all four write sites live in server/storage/jobs.ts), so the index
 * can never drift from the stored JSON: readers either see the old report +
 * old rows or the new report + new rows.
 *
 * `backfillJobQvdIndex` is the one-time catch-up for jobs converted before
 * the table existed. It is idempotent (wholesale replace per job), safe to
 * re-run, marker-guarded via app_settings, and runs automatically on server
 * boot (server/index.ts) plus on demand via scripts/backfill-qvd-index.ts.
 */

import type { AppDatabase } from "../db";
import { takeTop } from "../db/sqlCompat";
import { computeJobQvdIndexRows, parseReportForIndex } from "../services/jobQvdIndex";
import {
  hashLoadScript,
  parseStoredAddedRefs,
  type QvdManualRef,
} from "../services/qvdInventoryStatus";
import { bumpLandingFactsVersionInTrx } from "./landingFactsVersion";

/**
 * app_settings marker key for the completed backfill. BUMP THE VERSION
 * SUFFIX whenever `computeJobQvdIndexRows` changes what gets indexed —
 * including changes inside the extractors it calls (extractQvdBasenames,
 * extractStoreStatements, basenameOf). `readMarker` only honors the
 * CURRENT key, so after a bump the old version's row is inert and every
 * existing install re-indexes its whole history on next boot; operators
 * who can't wait for a restart run `scripts/backfill-qvd-index.ts --force`.
 *
 * Task #397: jobQvdIndexParserLockstep.test.ts hashes the extractor
 * sources and fails when they change without a bump here — update its
 * LOCKSTEP snapshot together with this constant.
 */
export const JOB_QVD_INDEX_BACKFILL_MARKER_KEY = "job_qvd_index_backfill_v3";
// _v3 (Task #412): ref/store rows gained dir_paths (and the standalone-upload
// fallback row content_sha256 + qvd_table_name); re-index so collision
// detection sees directory evidence from historical jobs' stored scripts.
// (Historical rows can't recover content hashes — reports written before
// sourceSha256 existed simply have none, and the columns stay NULL.)
//
// Task #417 (composite QVD identity) DELIBERATELY DOES NOT BUMP THIS MARKER.
// The bump rule above triggers on changes to *what gets indexed* —
// computeJobQvdIndexRows and its extractors — and #417 changes neither: it
// only adds READERS of the v3 evidence (dir_paths / content_sha256) that
// #412 already indexed. A _v4 bump would force every install to re-index
// its whole history at boot for byte-identical rows. Known evidence limits
// (unchanged by any re-index, they are absent from the source reports):
//   • jobs converted before sourceSha256 existed have no content hash, so
//     fingerprint pins can't exclude them — they stay basename-tier;
//   • standalone uploads have no load-script directory, so dir pins can't
//     exclude them either.
// The composite matcher treats missing evidence as "unverifiable, keep at
// basename tier" rather than "contradicted" for exactly this reason.
//
// Task #449 (confirmed QVD inventories) ALSO does not bump the marker.
// computeJobQvdIndexRows gained an OPTIONAL manualRefs input sourced from
// qvd_inventory_reviews rows; with no confirmation row the output is
// byte-identical to _v3, and no confirmation row can predate the feature —
// so a boot re-index of history would rewrite every job for identical rows.
// Fresh manual refs reach the index through the same in-transaction write
// sites instead (report writes in jobs.ts + the save/revoke re-sync in
// server/storage/qvdInventoryReviews.ts).

/**
 * INSERT chunk size: 12 explicit columns × 150 rows = 1800 parameters,
 * comfortably under SQL Server's 2100-parameter statement cap.
 */
const INSERT_CHUNK = 150;

/**
 * Replace the job's derived index rows from its report. Pass the SAME
 * executor (transaction) that writes conversion_report. Accepts the report
 * as object (pre-stringify write paths) or stored JSON string (backfill).
 * Returns the number of rows written.
 */
export async function syncJobQvdIndexInTrx(
  executor: AppDatabase,
  opts: {
    jobId: string;
    conversionReport: unknown;
    sourceFileName: string | null | undefined;
  },
): Promise<number> {
  const manualRefs = await readConfirmedManualRefs(
    executor,
    opts.jobId,
    opts.conversionReport,
  );
  const rows = computeJobQvdIndexRows({
    conversionReport: opts.conversionReport,
    sourceFileName: opts.sourceFileName,
    ...(manualRefs ? { manualRefs } : {}),
  });
  await executor.deleteFrom("job_qvd_index").where("job_id", "=", opts.jobId).execute();
  for (let i = 0; i < rows.length; i += INSERT_CHUNK) {
    const chunk = rows.slice(i, i + INSERT_CHUNK);
    await executor
      .insertInto("job_qvd_index")
      .values(
        chunk.map((r) => ({
          job_id: opts.jobId,
          relation: r.relation,
          basename: r.basename,
          basename_lower: r.basenameLower,
          ord: r.ord,
          placeholder_count: r.placeholderCount,
          qvd_table_count: r.qvdTableCount,
          qvd_real_count: r.qvdRealCount,
          qvd_placeholder_count: r.qvdPlaceholderCount,
          dir_paths: r.dirPaths.length > 0 ? JSON.stringify(r.dirPaths) : null,
          content_sha256: r.contentSha256,
          qvd_table_name: r.qvdTableName,
        })) as any,
      )
      .execute();
  }
  // Task #504 — this function is the chokepoint every conversion_report
  // write already runs through, so it doubles as the landing-facts
  // version stamp (see server/storage/landingFactsVersion.ts): the token
  // and the report it summarizes commit or roll back together. Review
  // re-syncs and boot backfill also land here; their bumps are spurious
  // (they don't change movement facts) but harmless — one extra memo
  // rebuild — and keeping the bump unconditional keeps the contract
  // auditable at a single site. App_settings is touched LAST in every
  // bumping transaction (lock-order note in landingFactsVersion.ts).
  await bumpLandingFactsVersionInTrx(executor);
  return rows.length;
}

/**
 * Task #449 — reviewer-added QVD references, read INSIDE the same
 * transaction as the index write so replacement rows and the confirmation
 * they derive from can never skew. Merged ONLY while the stored
 * confirmation still matches the CURRENT script text (sha binding): after
 * a re-conversion changes the script, stale manual refs dropping out is
 * exactly the honest behavior — the app returns to "inventory unconfirmed"
 * and the index returns to scan-only facts.
 */
async function readConfirmedManualRefs(
  executor: AppDatabase,
  jobId: string,
  conversionReport: unknown,
): Promise<QvdManualRef[] | undefined> {
  const report = parseReportForIndex(conversionReport);
  const script = report?.qvdMetadata?.loadScript;
  if (!script || !script.trim()) return undefined;
  const row = await executor
    .selectFrom("qvd_inventory_reviews")
    .select(["script_sha256", "added_refs"])
    .where("job_id", "=", jobId)
    .executeTakeFirst();
  if (!row) return undefined;
  const storedSha = String((row as any).script_sha256 ?? "").toLowerCase();
  if (storedSha !== hashLoadScript(script)) return undefined;
  const refs = parseStoredAddedRefs((row as any).added_refs);
  return refs.length > 0 ? refs : undefined;
}

export interface JobQvdIndexBackfillResult {
  /** True when the marker said the backfill already ran (nothing done). */
  skipped: boolean;
  /** Jobs with a conversion_report that were (re-)indexed. */
  scanned: number;
  /** Total index rows written across all scanned jobs. */
  indexedRows: number;
  /** Jobs whose re-index failed (logged; marker stays unset so boot retries). */
  failedJobs: number;
}

type BackfillLog = (message: string, level?: "info" | "warn" | "error") => void;

async function readMarker(db: AppDatabase): Promise<boolean> {
  const row = await db
    .selectFrom("app_settings")
    .select(["value"])
    .where("key", "=", JOB_QVD_INDEX_BACKFILL_MARKER_KEY)
    .executeTakeFirst();
  return (row as any)?.value === "1";
}

async function writeMarker(db: AppDatabase): Promise<void> {
  const existing = await db
    .selectFrom("app_settings")
    .select(["key"])
    .where("key", "=", JOB_QVD_INDEX_BACKFILL_MARKER_KEY)
    .executeTakeFirst();
  // updated_by is a user reference (UNIQUEIDENTIFIER on MSSQL, TEXT on
  // sqlite). This is a system-initiated write with no acting user, so it
  // must be NULL: the string "system" passed sqlite silently but failed
  // GUID conversion on real SQL Server, and the race-catch below then
  // swallowed the error — the marker never landed and every boot re-ran
  // the full backfill scan. Found against real MSSQL (Task #395).
  if (existing) {
    await db
      .updateTable("app_settings")
      .set({ value: "1", updated_by: null, updated_at: new Date() } as any)
      .where("key", "=", JOB_QVD_INDEX_BACKFILL_MARKER_KEY)
      .execute();
    return;
  }
  try {
    await db
      .insertInto("app_settings")
      .values({
        key: JOB_QVD_INDEX_BACKFILL_MARKER_KEY,
        value: "1",
        updated_by: null,
      } as any)
      .execute();
  } catch (insertErr) {
    // Likely lost a concurrent-boot insert race — the other writer set the
    // same marker, so converging via UPDATE is correct. But verify the
    // convergence: if the row still isn't there, the insert failed for a
    // real reason (schema/type/constraint) and swallowing it would leave
    // the marker silently unset forever.
    const updated = await db
      .updateTable("app_settings")
      .set({ value: "1", updated_by: null, updated_at: new Date() } as any)
      .where("key", "=", JOB_QVD_INDEX_BACKFILL_MARKER_KEY)
      .execute();
    const converged =
      Array.isArray(updated) &&
      updated.some((r: any) => Number(r?.numUpdatedRows ?? 0) > 0);
    if (!converged && !(await readMarker(db))) throw insertErr;
  }
}

/**
 * Index every job whose conversion_report is non-null. Keyset-paginated by
 * id (predicate and ORDER BY share the engine's own id ordering, so the walk
 * is complete on both providers). Each job is re-read and replaced inside
 * its own small transaction so a concurrent live report write can't be
 * clobbered with stale facts and one bad row can't poison the run.
 *
 * The completion marker is only written when every job succeeded; a partial
 * run stays unmarked and is retried (idempotently) on next boot.
 */
export async function backfillJobQvdIndex(
  db: AppDatabase,
  opts: { force?: boolean; pageSize?: number; log?: BackfillLog } = {},
): Promise<JobQvdIndexBackfillResult> {
  const log: BackfillLog = opts.log ?? (() => {});
  const pageSize = Math.max(1, Math.min(1000, opts.pageSize ?? 200));

  if (!opts.force && (await readMarker(db))) {
    return { skipped: true, scanned: 0, indexedRows: 0, failedJobs: 0 };
  }

  let scanned = 0;
  let indexedRows = 0;
  let failedJobs = 0;
  let lastId: string | null = null;

  for (;;) {
    let q = db
      .selectFrom("conversion_jobs")
      .select(["id"])
      .where("conversion_report", "is not", null)
      .orderBy("id")
      .$call((qb) => takeTop(qb, pageSize));
    if (lastId !== null) q = q.where("id", ">", lastId);
    const page = await q.execute();
    if (page.length === 0) break;

    for (const row of page) {
      const jobId = (row as any).id as string;
      lastId = jobId;
      try {
        const written = await db.transaction().execute(async (trx) => {
          // Re-read inside the transaction: if a live write replaced the
          // report since the page was fetched, we index the fresh value.
          const fresh = await trx
            .selectFrom("conversion_jobs")
            .select(["conversion_report", "source_file_name"])
            .where("id", "=", jobId)
            .executeTakeFirst();
          if (!fresh || (fresh as any).conversion_report == null) return 0;
          return syncJobQvdIndexInTrx(trx as unknown as AppDatabase, {
            jobId,
            conversionReport: (fresh as any).conversion_report,
            sourceFileName: (fresh as any).source_file_name ?? null,
          });
        });
        scanned += 1;
        indexedRows += written;
      } catch (err) {
        failedJobs += 1;
        log(
          `job_qvd_index backfill: job ${jobId} failed: ${(err as Error).message}`,
          "error",
        );
      }
    }
    if (page.length < pageSize) break;
  }

  if (failedJobs === 0) {
    await writeMarker(db);
  } else {
    log(
      `job_qvd_index backfill: ${failedJobs} job(s) failed — completion marker NOT set, will retry next boot`,
      "warn",
    );
  }
  return { skipped: false, scanned, indexedRows, failedJobs };
}
