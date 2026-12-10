/**
 * Task #61 — Windows PBIX postprocess sidecar storage layer.
 *
 * The sidecar polls `claimNextPendingPbixPostprocessJob` over HTTPS
 * (service-token auth — see `server/routes/postprocess.ts`), opens the
 * PBIX in Tabular Editor / Power BI Desktop, runs a refresh, and POSTs
 * the result back via `recordPbixPostprocessResult`.
 *
 * Every mutation follows the shared conversion-parent-before-child locking
 * protocol. Claims perform an RCSI-safe candidate read, lock and revalidate
 * the parent, then conditionally flip the still-pending child. Result writes
 * are gated by worker_id so a stale agent cannot overwrite a new owner.
 */
import { randomUUID } from "node:crypto";
import { type Insertable, type Selectable, type Updateable } from "kysely";
import type { AppDatabase } from "../db";
import {
  executeTriggerSafeReturningOne,
  sqlNowUtc,
  takeTop,
} from "../db/sqlCompat";
import { withOwnTransaction } from "./trxAware";
import {
  assertSidecarParentUnpurged,
  lockSidecarParent,
} from "./sidecarParentLock";
import type { PbixPostprocessJobsTable } from "@shared/schema.mssql";
import type {
  PbixPostprocessJob,
  PbixPostprocessStatus,
  InsertPbixPostprocessJob,
} from "@shared/schema";

type PostprocessRow = Selectable<PbixPostprocessJobsTable> & {
  // `details` is persisted as nvarchar(max) but Kysely returns it
  // as `string | null`; tedious occasionally hands back already-
  // parsed JSON, so widen the union for `toJob`'s defensive parser.
  details: Selectable<PbixPostprocessJobsTable>["details"] | Record<string, unknown>;
};

function toJob(r: PostprocessRow): PbixPostprocessJob {
  let details: Record<string, unknown> | null = null;
  if (r.details) {
    try {
      details =
        typeof r.details === "string"
          ? (JSON.parse(r.details) as Record<string, unknown>)
          : r.details;
    } catch {
      details = null;
    }
  }
  return {
    id: r.id,
    jobId: r.job_id,
    status: r.status,
    outputFilePath: r.output_file_path,
    outputFileName: r.output_file_name,
    workerId: r.worker_id,
    // Kysely's Timestamp ColumnType selects as Date at runtime; the
    // structural cast normalizes the type so the public API contract
    // stays Date | null.
    claimedAt: r.claimed_at as unknown as Date | null,
    completedAt: r.completed_at as unknown as Date | null,
    errorMessage: r.error_message,
    validatedPbixPath: r.validated_pbix_path,
    postprocessLog: r.postprocess_log,
    details,
    attempts: Number(r.attempts ?? 0),
    createdAt: r.created_at as unknown as Date,
  };
}

/** Typed update payload that resets a row back to a clean `pending`. */
function buildResetPayload(
  input: InsertPbixPostprocessJob,
): Updateable<PbixPostprocessJobsTable> {
  return {
    status: "pending",
    output_file_path: input.outputFilePath,
    output_file_name: input.outputFileName,
    worker_id: null,
    claimed_at: null,
    completed_at: null,
    error_message: null,
    validated_pbix_path: null,
    postprocess_log: null,
    details: null,
  };
}

export function createPbixPostprocessMethods(db: AppDatabase) {
  return {
    /**
     * Enqueue a single postprocess job for a freshly-completed
     * conversion. Idempotent at the (job_id) level via the
     * `ux_ppj_job_id` unique index, which guarantees one row per
     * conversion job even under concurrent worker double-fire.
     *
     * Re-run semantics: if a row already exists (terminal or
     * otherwise), we **reset it back to `pending`** and refresh
     * `output_file_path` / `output_file_name` so the sidecar picks
     * up the *new* PBIX bytes from the re-conversion. Worker_id /
     * claimed_at / completed_at / error_message / log / details are
     * cleared so the new run gets a clean slate. `attempts` is
     * preserved so an operator can see how many times this job has
     * been postprocessed across its history.
     *
     * Race fallback: if a parallel enqueue beat us to the INSERT
     * (the unique index throws 2627/2601), we re-fetch and reset so
     * both writers converge on the same canonical row.
     */
    async enqueuePbixPostprocessJob(
      input: InsertPbixPostprocessJob,
    ): Promise<PbixPostprocessJob> {
      return withOwnTransaction(db, async (trx) => {
        assertSidecarParentUnpurged(await lockSidecarParent(trx, input.jobId));
        const insertPayload: Insertable<PbixPostprocessJobsTable> = {
          id: randomUUID(),
          job_id: input.jobId,
          status: "pending",
          output_file_path: input.outputFilePath,
          output_file_name: input.outputFileName,
        };
        const existing = await trx
          .selectFrom("pbix_postprocess_jobs")
          .selectAll()
          .where("job_id", "=", input.jobId)
          .executeTakeFirst();
        const id = existing?.id ?? insertPayload.id as string;
        const query = existing
          ? trx.updateTable("pbix_postprocess_jobs")
              .set(buildResetPayload(input)).where("id", "=", existing.id)
          : trx.insertInto("pbix_postprocess_jobs").values(insertPayload);
        const row = await executeTriggerSafeReturningOne(
          trx, "pbix_postprocess_jobs", id, query,
        );
        if (!row) throw new Error("PBIX sidecar enqueue did not mutate a row");
        return toJob(row as PostprocessRow);
      });
    },

    async getPbixPostprocessJob(id: string): Promise<PbixPostprocessJob | undefined> {
      const row = await db
        .selectFrom("pbix_postprocess_jobs")
        .selectAll()
        .where("id", "=", id)
        .executeTakeFirst();
      return row ? toJob(row as PostprocessRow) : undefined;
    },

    async getPbixPostprocessJobByConversionId(
      jobId: string,
    ): Promise<PbixPostprocessJob | undefined> {
      const row = await db
        .selectFrom("pbix_postprocess_jobs")
        .selectAll()
        .where("job_id", "=", jobId)
        .executeTakeFirst();
      return row ? toJob(row as PostprocessRow) : undefined;
    },

    /**
     * Claim protocol: read a candidate without taking child X, lock its
     * conversion parent, reject a marked parent, then conditionally update the
     * same still-pending child. A raced candidate returns undefined.
     */
    async claimNextPendingPbixPostprocessJob(
      workerId: string,
    ): Promise<PbixPostprocessJob | undefined> {
      return withOwnTransaction(db, async (trx) => {
        const candidate = await takeTop(
          trx.selectFrom("pbix_postprocess_jobs as p")
            .innerJoin("conversion_jobs as c", "c.id", "p.job_id")
            .select(["p.id", "p.job_id"])
            .where("p.status", "=", "pending")
            .where("c.blobs_purged_at", "is", null)
            .orderBy("p.created_at", "asc"),
          1,
        ).executeTakeFirst();
        if (!candidate) return undefined;
        const parent = await lockSidecarParent(trx, candidate.job_id);
        if (!parent || parent.blobsPurgedAt) return undefined;
        const query = trx.updateTable("pbix_postprocess_jobs").set({
          status: "running", worker_id: workerId,
          claimed_at: sqlNowUtc() as unknown as Date,
          attempts: (eb) => eb("attempts", "+", 1),
        }).where("id", "=", candidate.id).where("job_id", "=", candidate.job_id)
          .where("status", "=", "pending");
        const row = await executeTriggerSafeReturningOne(
          trx, "pbix_postprocess_jobs", candidate.id, query,
        );
        return row ? toJob(row as PostprocessRow) : undefined;
      });
    },

    /**
     * Record the sidecar's terminal result for a postprocess job.
     * Guarded by `worker_id` so a stale agent that wakes up after a
     * re-claim can't overwrite the current owner's state. Returns
     * undefined when the row no longer belongs to the supplied
     * worker (caller MUST treat that as a "lost ownership" case).
     */
    async recordPbixPostprocessResult(args: {
      id: string;
      workerId: string;
      status: PbixPostprocessStatus;
      errorMessage?: string | null;
      validatedPbixPath?: string | null;
      postprocessLog?: string | null;
      details?: Record<string, unknown> | null;
    }): Promise<PbixPostprocessJob | undefined> {
      const payload: Updateable<PbixPostprocessJobsTable> = {
        status: args.status,
        error_message: args.errorMessage ?? null,
        validated_pbix_path: args.validatedPbixPath ?? null,
        postprocess_log: args.postprocessLog ?? null,
        details: args.details ? JSON.stringify(args.details) : null,
        // Provider-portable "now" (SYSUTCDATETIME on MSSQL, strftime ISO on
        // sqlite); cast through the Updateable column-type union.
        completed_at: sqlNowUtc() as unknown as Date,
      };
      // Guard on `status='running'` in addition to `worker_id` so a
      // duplicate/late POST from the same worker can't overwrite an
      // already-terminal row. Combined with the constant-time token
      // check this gives single-terminal-write semantics: the first
      // /result POST wins, subsequent ones return 409 (lost
      // ownership) at the route layer.
      return withOwnTransaction(db, async (trx) => {
          const initial = await trx.selectFrom("pbix_postprocess_jobs")
            .select("job_id").where("id", "=", args.id).executeTakeFirst();
          if (!initial) return undefined;
          await lockSidecarParent(trx, initial.job_id);
          const result = await trx
            .updateTable("pbix_postprocess_jobs")
            .set(payload)
            .where("id", "=", args.id)
            .where("job_id", "=", initial.job_id)
            .where("worker_id", "=", args.workerId)
            .where("status", "=", "running")
            .executeTakeFirst();
          if (Number(result.numUpdatedRows) === 0) return undefined;
          const row = await trx
            .selectFrom("pbix_postprocess_jobs")
            .selectAll()
            .where("id", "=", args.id)
            .executeTakeFirstOrThrow();
          return toJob(row as PostprocessRow);
        });
    },

    /**
     * Record only the validated PBIX path for a postprocess job —
     * does NOT touch `status`, `completed_at`, or any terminal-result
     * fields. Used by the validated-pbix upload endpoint so the
     * upload step can run independently of (and before / after) the
     * terminal `/result` write without muddying lifecycle semantics.
     * Worker_id-guarded the same way `recordPbixPostprocessResult`
     * is. Returns undefined on lost ownership.
     */
    async recordPbixPostprocessValidatedPath(args: {
      id: string;
      workerId: string;
      validatedPbixPath: string;
    }): Promise<PbixPostprocessJob | undefined> {
      const payload: Updateable<PbixPostprocessJobsTable> = {
        validated_pbix_path: args.validatedPbixPath,
      };
      return withOwnTransaction(db, async (trx) => {
          const initial = await trx.selectFrom("pbix_postprocess_jobs")
            .select("job_id").where("id", "=", args.id).executeTakeFirst();
          if (!initial) return undefined;
          const parent = await lockSidecarParent(trx, initial.job_id);
          if (!parent || parent.blobsPurgedAt) return undefined;
          const result = await trx
            .updateTable("pbix_postprocess_jobs")
            .set(payload)
            .where("id", "=", args.id)
            .where("job_id", "=", initial.job_id)
            .where("worker_id", "=", args.workerId)
            .executeTakeFirst();
          if (Number(result.numUpdatedRows) === 0) return undefined;
          const row = await trx
            .selectFrom("pbix_postprocess_jobs")
            .selectAll()
            .where("id", "=", args.id)
            .executeTakeFirstOrThrow();
          return toJob(row as PostprocessRow);
        });
    },
  };
}

export type PbixPostprocessMethods = ReturnType<typeof createPbixPostprocessMethods>;
