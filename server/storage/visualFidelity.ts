/**
 * Task #62 — Visual fidelity smoke test storage layer.
 *
 * Mirrors the pbixPostprocess pattern (Task #61): conversion-parent-first
 * serialization, conditionally guarded claims/result writes, and idempotent
 * enqueue. Adds two satellite tables (visual_baselines
 * one-per-(job, sheet); visual_fidelity_pages one-per-rendered-page).
 *
 * All best-effort: a sidecar / render / diff failure MUST NOT wedge
 * the conversion. Status `no_baseline` is a first-class terminal state
 * for the (very common) case where the analyst hasn't supplied a Qlik
 * screenshot — the queue still records the attempt so the UI can show
 * "Visual fidelity: no baseline available".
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
import type {
  VisualBaselinesTable,
  VisualFidelityJobsTable,
  VisualFidelityPagesTable,
} from "@shared/schema.mssql";
import type {
  InsertVisualFidelityJob,
  VisualBaseline,
  VisualBaselineSource,
  VisualFidelityJob,
  VisualFidelityPage,
  VisualFidelityPageStatus,
  VisualFidelityStatus,
} from "@shared/schema";

type FidelityRow = Selectable<VisualFidelityJobsTable> & {
  details: Selectable<VisualFidelityJobsTable>["details"] | Record<string, unknown>;
};
type BaselineRow = Selectable<VisualBaselinesTable>;
type PageRow = Selectable<VisualFidelityPagesTable>;

function toFidelity(r: FidelityRow): VisualFidelityJob {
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
    status: r.status as VisualFidelityStatus,
    outputFilePath: r.output_file_path,
    outputFileName: r.output_file_name,
    workerId: r.worker_id,
    claimedAt: r.claimed_at as unknown as Date | null,
    completedAt: r.completed_at as unknown as Date | null,
    errorMessage: r.error_message,
    pagesTotal: r.pages_total,
    pagesPassed: r.pages_passed,
    pagesReview: r.pages_review,
    renderLog: r.render_log,
    details,
    attempts: Number(r.attempts ?? 0),
    createdAt: r.created_at as unknown as Date,
  };
}

function toBaseline(r: BaselineRow): VisualBaseline {
  return {
    id: r.id,
    jobId: r.job_id,
    sheetId: r.sheet_id,
    sheetName: r.sheet_name,
    imageObjectKey: r.image_object_key,
    width: r.width,
    height: r.height,
    source: r.source as VisualBaselineSource,
    capturedAt: r.captured_at as unknown as Date,
  };
}

function toPage(r: PageRow): VisualFidelityPage {
  return {
    id: r.id,
    fidelityJobId: r.fidelity_job_id,
    jobId: r.job_id,
    pageName: r.page_name,
    matchedSheetId: r.matched_sheet_id,
    renderObjectKey: r.render_object_key,
    baselineObjectKey: r.baseline_object_key,
    heatmapObjectKey: r.heatmap_object_key,
    ssimScore: r.ssim_score,
    pixelDiffScore: r.pixel_diff_score,
    combinedScore: r.combined_score,
    requiresReview: !!r.requires_review,
    diffStatus: r.diff_status as VisualFidelityPageStatus,
    errorMessage: r.error_message,
    width: r.width,
    height: r.height,
    createdAt: r.created_at as unknown as Date,
  };
}

function buildResetPayload(
  input: InsertVisualFidelityJob,
): Updateable<VisualFidelityJobsTable> {
  return {
    status: "pending",
    output_file_path: input.outputFilePath,
    output_file_name: input.outputFileName,
    worker_id: null,
    claimed_at: null,
    completed_at: null,
    error_message: null,
    pages_total: null,
    pages_passed: null,
    pages_review: null,
    render_log: null,
    details: null,
  };
}

export function createVisualFidelityMethods(db: AppDatabase) {
  return {
    // ---- baselines -----------------------------------------------

    /**
     * Replace-by-(jobId, sheetId). Caller hands us the
     * already-uploaded object key (the route does the byte upload via
     * the storage adapter). DELETE-then-INSERT inside a single
     * transaction so the unique index never fires; concurrent uploads
     * for the same sheet converge on the last-writer-wins row.
     */
    async upsertVisualBaseline(input: {
      jobId: string;
      sheetId: string;
      sheetName: string;
      imageObjectKey: string;
      width: number | null;
      height: number | null;
      source: VisualBaselineSource;
    }): Promise<VisualBaseline> {
      return withOwnTransaction(db, async (trx) => {
        assertSidecarParentUnpurged(await lockSidecarParent(trx, input.jobId));
        await trx
          .deleteFrom("visual_baselines")
          .where("job_id", "=", input.jobId)
          .where("sheet_id", "=", input.sheetId)
          .execute();
        const id = randomUUID();
        const query = trx
          .insertInto("visual_baselines")
          .values({
            id,
            job_id: input.jobId,
            sheet_id: input.sheetId,
            sheet_name: input.sheetName,
            image_object_key: input.imageObjectKey,
            width: input.width,
            height: input.height,
            source: input.source,
          });
        const row = await executeTriggerSafeReturningOne(
          trx, "visual_baselines", id, query,
        );
        if (!row) throw new Error("Visual baseline insert did not return a row");
        return toBaseline(row as BaselineRow);
      });
    },

    async listVisualBaselinesForJob(jobId: string): Promise<VisualBaseline[]> {
      const rows = await db
        .selectFrom("visual_baselines")
        .selectAll()
        .where("job_id", "=", jobId)
        .orderBy("captured_at", "asc")
        .execute();
      return rows.map((r) => toBaseline(r as BaselineRow));
    },

    async deleteVisualBaseline(jobId: string, sheetId: string): Promise<boolean> {
      return withOwnTransaction(db, async (trx) => {
        if (!await lockSidecarParent(trx, jobId)) return false;
        const result = await trx.deleteFrom("visual_baselines")
          .where("job_id", "=", jobId).where("sheet_id", "=", sheetId)
          .executeTakeFirst();
        return Number(result.numDeletedRows ?? BigInt(0)) > 0;
      });
    },

    // ---- queue (outer fidelity job) ------------------------------

    async enqueueVisualFidelityJob(
      input: InsertVisualFidelityJob,
    ): Promise<VisualFidelityJob> {
      return withOwnTransaction(db, async (trx) => {
        assertSidecarParentUnpurged(await lockSidecarParent(trx, input.jobId));
        const existing = await trx.selectFrom("visual_fidelity_jobs")
          .selectAll().where("job_id", "=", input.jobId).executeTakeFirst();
        if (existing) {
          await trx
            .deleteFrom("visual_fidelity_pages")
            .where("fidelity_job_id", "=", existing.id)
            .execute();
          const query = trx
            .updateTable("visual_fidelity_jobs")
            .set(buildResetPayload(input))
            .where("id", "=", existing.id);
          const reset = await executeTriggerSafeReturningOne(
            trx, "visual_fidelity_jobs", existing.id, query,
          );
          if (!reset) throw new Error("Visual fidelity reset did not return a row");
          return toFidelity(reset as FidelityRow);
        }
        const id = randomUUID();
        const insertPayload: Insertable<VisualFidelityJobsTable> = {
          id, job_id: input.jobId, status: "pending",
          output_file_path: input.outputFilePath,
          output_file_name: input.outputFileName,
        };
          const query = trx
            .insertInto("visual_fidelity_jobs")
            .values(insertPayload);
          const inserted = await executeTriggerSafeReturningOne(
            trx, "visual_fidelity_jobs", id, query,
          );
          if (!inserted) {
            throw new Error("Visual fidelity insert did not return a row");
          }
          return toFidelity(inserted as FidelityRow);
      });
    },

    async getVisualFidelityJob(id: string): Promise<VisualFidelityJob | undefined> {
      const row = await db
        .selectFrom("visual_fidelity_jobs")
        .selectAll()
        .where("id", "=", id)
        .executeTakeFirst();
      return row ? toFidelity(row as FidelityRow) : undefined;
    },

    async getVisualFidelityJobByConversionId(
      jobId: string,
    ): Promise<VisualFidelityJob | undefined> {
      const row = await db
        .selectFrom("visual_fidelity_jobs")
        .selectAll()
        .where("job_id", "=", jobId)
        .executeTakeFirst();
      return row ? toFidelity(row as FidelityRow) : undefined;
    },

    async claimNextPendingVisualFidelityJob(
      workerId: string,
    ): Promise<VisualFidelityJob | undefined> {
      return withOwnTransaction(db, async (trx) => {
        const candidate = await takeTop(
          trx.selectFrom("visual_fidelity_jobs as f")
            .innerJoin("conversion_jobs as c", "c.id", "f.job_id")
            .select(["f.id", "f.job_id"]).where("f.status", "=", "pending")
            .where("c.blobs_purged_at", "is", null)
            .orderBy("f.created_at", "asc"),
          1,
        ).executeTakeFirst();
        if (!candidate) return undefined;
        const parent = await lockSidecarParent(trx, candidate.job_id);
        if (!parent || parent.blobsPurgedAt) return undefined;
        const query = trx.updateTable("visual_fidelity_jobs").set({
          status: "running", worker_id: workerId,
          claimed_at: sqlNowUtc() as unknown as Date,
          attempts: (eb) => eb("attempts", "+", 1),
        }).where("id", "=", candidate.id).where("job_id", "=", candidate.job_id)
          .where("status", "=", "pending");
        const row = await executeTriggerSafeReturningOne(
          trx, "visual_fidelity_jobs", candidate.id, query,
        );
        return row ? toFidelity(row as FidelityRow) : undefined;
      });
    },

    /**
     * Record a single per-page result (called by the sidecar after
     * each page renders + diffs). Worker_id-guarded against the
     * outer fidelity job; returns undefined on lost ownership so
     * the route can 409 the sidecar.
     */
    async recordVisualFidelityPage(args: {
      fidelityJobId: string;
      workerId: string;
      pageName: string;
      matchedSheetId: string | null;
      renderObjectKey: string | null;
      baselineObjectKey: string | null;
      heatmapObjectKey: string | null;
      ssimScore: number | null;
      pixelDiffScore: number | null;
      combinedScore: number | null;
      requiresReview: boolean;
      diffStatus: VisualFidelityPageStatus;
      errorMessage: string | null;
      width: number | null;
      height: number | null;
    }): Promise<VisualFidelityPage | undefined> {
      // Ownership probe — atomic with the insert via a transaction.
      return withOwnTransaction(db, async (trx) => {
        const initial = await trx
          .selectFrom("visual_fidelity_jobs")
          .select(["job_id"])
          .where("id", "=", args.fidelityJobId)
          .executeTakeFirst();
        if (!initial) return undefined;
        const parent = await lockSidecarParent(trx, initial.job_id);
        if (!parent || parent.blobsPurgedAt) return undefined;
        const owner = await trx.selectFrom("visual_fidelity_jobs")
          .select(["id", "worker_id", "status", "job_id"])
          .where("id", "=", args.fidelityJobId)
          .where("job_id", "=", initial.job_id).executeTakeFirst();
        if (!owner) return undefined;
        if (owner.worker_id !== args.workerId || owner.status !== "running") {
          return undefined;
        }
        const id = randomUUID();
        const query = trx
          .insertInto("visual_fidelity_pages")
          .values({
            id,
            fidelity_job_id: args.fidelityJobId,
            job_id: owner.job_id,
            page_name: args.pageName,
            matched_sheet_id: args.matchedSheetId,
            render_object_key: args.renderObjectKey,
            baseline_object_key: args.baselineObjectKey,
            heatmap_object_key: args.heatmapObjectKey,
            ssim_score: args.ssimScore,
            pixel_diff_score: args.pixelDiffScore,
            combined_score: args.combinedScore,
            requires_review: args.requiresReview,
            diff_status: args.diffStatus,
            error_message: args.errorMessage,
            width: args.width,
            height: args.height,
          });
        const row = await executeTriggerSafeReturningOne(
          trx, "visual_fidelity_pages", id, query,
        );
        if (!row) throw new Error("Visual fidelity page insert did not return a row");
        return toPage(row as PageRow);
      });
    },

    async recordVisualFidelityResult(args: {
      id: string;
      workerId: string;
      status: VisualFidelityStatus;
      errorMessage?: string | null;
      renderLog?: string | null;
      details?: Record<string, unknown> | null;
    }): Promise<VisualFidelityJob | undefined> {
      // Compute counts from per-page rows so the outer summary stays
      // consistent with the actual page records the sidecar wrote.
      return withOwnTransaction(db, async (trx) => {
        const initial = await trx.selectFrom("visual_fidelity_jobs")
          .select("job_id").where("id", "=", args.id).executeTakeFirst();
        if (!initial) return undefined;
        await lockSidecarParent(trx, initial.job_id);
        const rows = await trx
          .selectFrom("visual_fidelity_pages")
          .select([
            "diff_status",
            "requires_review",
          ])
          .where("fidelity_job_id", "=", args.id)
          .execute();
        const total = rows.length;
        const passed = rows.filter((r) => r.diff_status === "passed").length;
        const review = rows.filter((r) => !!r.requires_review).length;

        const payload: Updateable<VisualFidelityJobsTable> = {
          status: args.status,
          error_message: args.errorMessage ?? null,
          render_log: args.renderLog ?? null,
          details: args.details ? JSON.stringify(args.details) : null,
          pages_total: total,
          pages_passed: passed,
          pages_review: review,
          // Provider-portable "now" — SYSUTCDATETIME() is SQL Server-only.
          completed_at: sqlNowUtc() as unknown as Date,
        };
        const query = trx
          .updateTable("visual_fidelity_jobs")
          .set(payload)
          .where("id", "=", args.id)
          .where("job_id", "=", initial.job_id)
          .where("worker_id", "=", args.workerId)
          .where("status", "=", "running");
        const row = await executeTriggerSafeReturningOne(
          trx, "visual_fidelity_jobs", args.id, query,
        );
        return row ? toFidelity(row as FidelityRow) : undefined;
      });
    },

    async listVisualFidelityPagesForJob(jobId: string): Promise<VisualFidelityPage[]> {
      const rows = await db
        .selectFrom("visual_fidelity_pages")
        .selectAll()
        .where("job_id", "=", jobId)
        .orderBy("page_name", "asc")
        .execute();
      return rows.map((r) => toPage(r as PageRow));
    },
  };
}

export type VisualFidelityMethods = ReturnType<typeof createVisualFidelityMethods>;
