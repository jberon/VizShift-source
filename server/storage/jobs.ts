import type {
  ConversionJob,
  DataClass,
  InsertConversionJob,
  InsertValidationRule,
} from "@shared/schema";
import { randomUUID } from "crypto";
import { sql, type SqlBool } from "kysely";
import type { AppDatabase } from "../db";
import {
  executeTriggerSafeReturningOne,
  returnAll,
  isMssql,
  pageOffsetLimit,
  takeTop,
} from "../db/sqlCompat";
import { notifyJobAvailable } from "../worker/notifier";
import { incrementCounter } from "../metrics";
import { workerConfig } from "../config";
import { fromValidationRule } from "./analysis";
import { appendAuditLogsInTrx, type AuditWritePayload } from "../audit/chain";
import { syncJobQvdIndexInTrx } from "./jobQvdIndexSync";
import { bumpLandingFactsVersionInTrx } from "./landingFactsVersion";
import { withOwnTransaction } from "./trxAware";

/** Job statuses representing in-flight work that a worker has claimed. */
const ACTIVE_STATUSES = ["claimed", "parsing", "converting", "generating"] as const;
type ActiveStatus = (typeof ACTIVE_STATUSES)[number];

export const MAX_CLAIM_ATTEMPTS = workerConfig.maxClaimAttempts;
export const RETRY_BASE_MS = workerConfig.retryBaseMs;

/**
 * FK-cascade manual-cleanup contract (Task #253).
 *
 * SQL Server refuses multiple ON DELETE CASCADE paths that converge on the
 * same child row, so several child tables carry a direct `job_id` FK to
 * `conversion_jobs` that was demoted to `ON DELETE NO ACTION`. Each such
 * child falls into exactly one of two buckets:
 *
 *  - `JOB_MANUAL_CLEANUP_TABLES` — no surviving cascade path reaches the
 *    row, so `deleteConversionJob` MUST delete it explicitly inside the
 *    transaction *before* removing the job, or the final job delete fails
 *    with an FK violation at runtime. (This class of bug is invisible to
 *    mocked storage tests and only surfaces against a real SQL Server.)
 *  - `JOB_CASCADE_REACHABLE_NO_ACTION` — the row is still reached by a
 *    cascade through a *different*, NOT NULL parent FK that itself cascades
 *    from `conversion_jobs`, so no manual delete is required.
 *
 * `fkCascadeContract.test.ts` parses every `migrations/mssql/*.sql` file and
 * fails if a new direct NO ACTION FK to `conversion_jobs` is added without
 * being classified here (and, for manual tables, actually deleted below).
 * Adding a NO ACTION FK is therefore a deliberate, guarded decision.
 */
export const JOB_MANUAL_CLEANUP_TABLES = [
  // 0001: validation_results.job_id NO ACTION (rule path also cleaned).
  "validation_results",
  // 0001: rls_mappings.job_id NO ACTION (section_access path also cleaned).
  "rls_mappings",
  // 0001: data_lineage.job_id NO ACTION. Its transformation_id FK is
  // ON DELETE SET NULL — NOT a cascade path — so rows survive and block
  // the job delete unless removed here.
  "data_lineage",
  // 0025: lineage_dispatch_outbox.job_id NO ACTION with no other FK — no
  // cascade path at all.
  "lineage_dispatch_outbox",
] as const;

export const JOB_CASCADE_REACHABLE_NO_ACTION: Record<string, string> = {
  optimization_recommendations:
    "analysis_id (NOT NULL) -> model_analysis -> conversion_jobs, both ON DELETE CASCADE",
  test_runs:
    "test_id (NOT NULL) -> regression_tests -> conversion_jobs, both ON DELETE CASCADE",
};

export function computeBackoffMs(attemptCount: number): number {
  const exp = Math.max(1, attemptCount);
  const base = RETRY_BASE_MS * Math.pow(2, exp - 1);
  const jitter = 0.5 + Math.random();
  return Math.round(base * jitter);
}

export interface ReapResult {
  reapedJobIds: string[];
  requeuedCount: number;
  failedCount: number;
}

export interface JobStatsSnapshot {
  pending: number;
  inFlight: number;
  failed: number;
  completed: number;
  stalled: number;
  activeWorkers: number;
}

export interface WorkerHealthRow {
  workerId: string;
  jobCount: number;
  oldestClaimAgeMs: number;
  oldestJobId: string;
}

// ---------------------------------------------------------------------------
// Row mappers (snake_case DB rows → camelCase TS objects, and vice versa).
// ---------------------------------------------------------------------------

export function toConversionJob(r: any): ConversionJob {
  return {
    id: r.id,
    name: r.name,
    status: r.status,
    priority: r.priority,
    progress: r.progress,
    sourceFileName: r.source_file_name,
    sourceFileSize: r.source_file_size,
    sourceFileType: r.source_file_type,
    sourceFilePath: r.source_file_path,
    outputFileName: r.output_file_name ?? null,
    outputFilePath: r.output_file_path ?? null,
    recordCount: r.record_count ?? null,
    fieldCount: r.field_count ?? null,
    errorMessage: r.error_message ?? null,
    conversionReport: r.conversion_report ? JSON.parse(r.conversion_report) : null,
    department: r.department ?? null,
    submittedBy: r.submitted_by ?? null,
    tags: r.tags ? JSON.parse(r.tags) : null,
    category: r.category ?? null,
    workerId: r.worker_id ?? null,
    claimedAt: r.claimed_at ?? null,
    attemptCount: r.attempt_count ?? 0,
    attemptGeneration: Number(r.attempt_generation ?? 0),
    availableAt: r.available_at ?? null,
    terminalReason: r.terminal_reason ?? null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    completedAt: r.completed_at ?? null,
    // SQL Server returns BIT as boolean via tedious; coerce defensively
    // (legacy rows from before migration 0011 land here as undefined,
    // which we treat as opted-in to preserve the column default).
    useTheme: r.use_theme === undefined || r.use_theme === null ? true : !!r.use_theme,
    // Migration 0047 — sample-data provenance. Legacy rows (pre-0047)
    // surface as undefined → false, matching the column default.
    isSampleData: !!r.is_sample_data,
    envelopeKekProvider: r.envelope_kek_provider ?? null,
    envelopeKekVersion: r.envelope_kek_version ?? null,
    envelopeIv: r.envelope_iv ?? null,
    envelopeAuthTag: r.envelope_auth_tag ?? null,
    envelopeWrappedDek: r.envelope_wrapped_dek ?? null,
    envelopePlainSizeBytes:
      r.envelope_plain_size_bytes === undefined || r.envelope_plain_size_bytes === null
        ? null
        : Number(r.envelope_plain_size_bytes),
    // Task #77 — ABAC + approval. Defensive defaults so legacy rows
    // queried before the migration ran (e.g. unit-test fixtures) don't
    // throw NOT-NULL surprises at the type boundary.
    dataClass: r.data_class ?? "phi",
    workspaceTarget: r.workspace_target ?? null,
    approvalState: r.approval_state ?? "draft",
    // Task #293 — retention sweep marker (NULL = blobs not purged).
    blobsPurgedAt: r.blobs_purged_at ?? null,
  } as ConversionJob;
}

function toInsertRow(job: Partial<ConversionJob> | InsertConversionJob): Record<string, unknown> {
  const j = job as any;
  const out: Record<string, unknown> = {};
  if (j.id !== undefined) out.id = j.id;
  if (j.name !== undefined) out.name = j.name;
  if (j.status !== undefined) out.status = j.status;
  if (j.priority !== undefined) out.priority = j.priority;
  if (j.progress !== undefined) out.progress = j.progress;
  if (j.sourceFileName !== undefined) out.source_file_name = j.sourceFileName;
  if (j.sourceFileSize !== undefined) out.source_file_size = j.sourceFileSize;
  if (j.sourceFileType !== undefined) out.source_file_type = j.sourceFileType;
  if (j.sourceFilePath !== undefined) out.source_file_path = j.sourceFilePath;
  if (j.outputFileName !== undefined) out.output_file_name = j.outputFileName;
  if (j.outputFilePath !== undefined) out.output_file_path = j.outputFilePath;
  if (j.recordCount !== undefined) out.record_count = j.recordCount;
  if (j.fieldCount !== undefined) out.field_count = j.fieldCount;
  if (j.errorMessage !== undefined) out.error_message = j.errorMessage;
  if (j.conversionReport !== undefined) {
    out.conversion_report =
      j.conversionReport === null || j.conversionReport === undefined
        ? null
        : JSON.stringify(j.conversionReport);
  }
  if (j.department !== undefined) out.department = j.department;
  if (j.submittedBy !== undefined) out.submitted_by = j.submittedBy;
  if (j.tags !== undefined) {
    out.tags = j.tags === null || j.tags === undefined ? null : JSON.stringify(j.tags);
  }
  if (j.category !== undefined) out.category = j.category;
  if (j.workerId !== undefined) out.worker_id = j.workerId;
  if (j.claimedAt !== undefined) out.claimed_at = j.claimedAt;
  if (j.attemptCount !== undefined) out.attempt_count = j.attemptCount;
  if (j.attemptGeneration !== undefined) out.attempt_generation = j.attemptGeneration;
  if (j.availableAt !== undefined) out.available_at = j.availableAt;
  if (j.terminalReason !== undefined) out.terminal_reason = j.terminalReason;
  if (j.createdAt !== undefined) out.created_at = j.createdAt;
  if (j.updatedAt !== undefined) out.updated_at = j.updatedAt;
  if (j.completedAt !== undefined) out.completed_at = j.completedAt;
  if (j.useTheme !== undefined) out.use_theme = j.useTheme ? 1 : 0;
  if (j.isSampleData !== undefined) out.is_sample_data = j.isSampleData ? 1 : 0;
  // Task #77 — ABAC + approval workflow.
  if (j.dataClass !== undefined) out.data_class = j.dataClass;
  if (j.workspaceTarget !== undefined) out.workspace_target = j.workspaceTarget;
  if (j.approvalState !== undefined) out.approval_state = j.approvalState;
  // Task #73 — envelope encryption mirror columns. Sidecar on disk
  // is the source of truth; these are mirrored for audit + ops
  // queries (so an admin can `SELECT envelope_kek_version FROM
  // conversion_jobs` without traversing the storage volume).
  if (j.envelopeKekProvider !== undefined) out.envelope_kek_provider = j.envelopeKekProvider;
  if (j.envelopeKekVersion !== undefined) out.envelope_kek_version = j.envelopeKekVersion;
  if (j.envelopeIv !== undefined) out.envelope_iv = j.envelopeIv;
  if (j.envelopeAuthTag !== undefined) out.envelope_auth_tag = j.envelopeAuthTag;
  if (j.envelopeWrappedDek !== undefined) out.envelope_wrapped_dek = j.envelopeWrappedDek;
  if (j.envelopePlainSizeBytes !== undefined)
    out.envelope_plain_size_bytes = j.envelopePlainSizeBytes;
  return out;
}

/**
 * Task #293 — one purge-eligible terminal job plus every object path the
 * retention sweep must delete for it (source blob, output blob, validated
 * PBIX, visual-fidelity PBIX output, captured visual baselines, and
 * per-page render/baseline/heatmap images). NOT NULL locator columns remain
 * as non-PHI evidence after deletion; their blobs are still mandatory purge
 * requirements. Envelope/meta sidecars are removed by
 * `StorageAdapter.deleteObject` alongside each listed blob.
 */
export interface RetentionCandidate {
  jobId: string;
  name: string;
  /** Terminal timestamp used for eligibility: COALESCE(completed_at, updated_at). */
  terminalAt: Date | null;
  /** Deduped object paths to delete. May contain legacy non-object markers (adapter no-ops those). */
  paths: string[];
}

export type RetentionPurgeState =
  | "pending"
  | "running"
  | "succeeded"
  | "retryable_failed"
  | "terminal_failed";
export type RetentionReconciliationState =
  | "unchecked"
  | "confirmed_absent"
  | "drift_present"
  | "unknown";

export interface RetentionPurgeObject {
  id: string;
  purgeJobId: string;
  objectKey: string;
  objectKind: string;
  state: RetentionPurgeState;
  attemptCount: number;
  leaseOwner: string | null;
  leaseGeneration: number;
  leaseExpiresAt: Date | null;
  nextAttemptAt: Date | null;
  lastError: string | null;
  succeededAt: Date | null;
  lastAttemptAt: Date | null;
  reconciliationState: RetentionReconciliationState;
  reconciledAt: Date | null;
  reconciliationError: string | null;
}

export interface RetentionPurgeJob {
  id: string;
  conversionJobId: string;
  jobName: string;
  eligibleAt: Date;
  state: RetentionPurgeState;
  attemptCount: number;
  leaseOwner: string | null;
  leaseGeneration: number;
  leaseExpiresAt: Date | null;
  nextAttemptAt: Date | null;
  lastError: string | null;
  reconciliationState: RetentionReconciliationState;
  reconciledAt: Date | null;
  completedAt: Date | null;
  objects: RetentionPurgeObject[];
}

export interface RetentionPurgeSweep {
  id: string;
  workerId: string;
  startedAt: Date;
  completedAt: Date | null;
  status: "running" | "succeeded" | "failed";
  discoveredJobs: number;
  claimedJobs: number;
  deletedObjects: number;
  retryableFailures: number;
  terminalFailures: number;
  reconciliationDrift: number;
  reconciliationUnknown: number;
  lastError: string | null;
}

const RETENTION_ERROR_MAX = 2048;
function validateRetentionWorkerId(workerId: string): void {
  if (!workerId.trim() || workerId.length > 255) {
    throw new RangeError("workerId must contain 1-255 characters");
  }
}

function validateRetentionGeneration(generation: number): void {
  if (!Number.isSafeInteger(generation) || generation < 1) {
    throw new RangeError("generation must be a positive safe integer");
  }
}

function retentionLimit(value: number, max: number): number {
  if (!Number.isFinite(value)) throw new RangeError("limit must be finite");
  return Math.max(1, Math.min(max, Math.floor(value)));
}

function validateRetentionDate(value: Date, name: string): void {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new RangeError(`${name} must be a valid Date`);
  }
}

function sanitizeRetentionError(error: unknown): string {
  return String(error instanceof Error ? error.message : error)
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/[^\s?#]+)\?[^\s#]*/gi, "$1?[REDACTED]")
    .replace(/(\s|^)(\/[^\s?#]+)\?[^\s#]*/g, "$1$2?[REDACTED]")
    .replace(/\b(authorization\s*:\s*)(?:bearer|basic)\s+\S+/gi, "$1[REDACTED]")
    .replace(/\b(bearer|basic)\s+[A-Za-z0-9+/._~=-]+/gi, "$1 [REDACTED]")
    .replace(/([a-z][a-z0-9+.-]*:\/\/)[^/\s:@]+:[^/\s@]+@/gi, "$1[REDACTED]@")
    .replace(
      /["']?\b(password|passwd|pwd|token|secret|client[_-]?secret|api[_-]?key|access[_-]?key|credential)s?["']?\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi,
      "$1=[REDACTED]",
    )
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .slice(0, RETENTION_ERROR_MAX);
}

function toRetentionSweep(r: any): RetentionPurgeSweep {
  return {
    id: r.id,
    workerId: r.worker_id,
    startedAt: r.started_at,
    completedAt: r.completed_at ?? null,
    status: r.status,
    discoveredJobs: Number(r.discovered_jobs ?? 0),
    claimedJobs: Number(r.claimed_jobs ?? 0),
    deletedObjects: Number(r.deleted_objects ?? 0),
    retryableFailures: Number(r.retryable_failures ?? 0),
    terminalFailures: Number(r.terminal_failures ?? 0),
    reconciliationDrift: Number(r.reconciliation_drift ?? 0),
    reconciliationUnknown: Number(r.reconciliation_unknown ?? 0),
    lastError: r.last_error == null ? null : sanitizeRetentionError(r.last_error),
  };
}

function toRetentionObject(r: any): RetentionPurgeObject {
  return {
    id: r.id,
    purgeJobId: r.purge_job_id,
    objectKey: r.object_key,
    objectKind: r.object_kind,
    state: r.state,
    attemptCount: Number(r.attempt_count ?? 0),
    leaseOwner: r.lease_owner ?? null,
    leaseGeneration: Number(r.lease_generation ?? 0),
    leaseExpiresAt: r.lease_expires_at ?? null,
    nextAttemptAt: r.next_attempt_at ?? null,
    lastError: r.last_error == null ? null : sanitizeRetentionError(r.last_error),
    succeededAt: r.succeeded_at ?? null,
    lastAttemptAt: r.last_attempt_at ?? null,
    reconciliationState: r.reconciliation_state,
    reconciledAt: r.reconciled_at ?? null,
    reconciliationError:
      r.reconciliation_error == null ? null : sanitizeRetentionError(r.reconciliation_error),
  };
}

function toRetentionJob(r: any, objects: RetentionPurgeObject[] = []): RetentionPurgeJob {
  return {
    id: r.id,
    conversionJobId: r.conversion_job_id,
    jobName: r.job_name ?? "",
    eligibleAt: r.eligible_at,
    state: r.state,
    attemptCount: Number(r.attempt_count ?? 0),
    leaseOwner: r.lease_owner ?? null,
    leaseGeneration: Number(r.lease_generation ?? 0),
    leaseExpiresAt: r.lease_expires_at ?? null,
    nextAttemptAt: r.next_attempt_at ?? null,
    lastError: r.last_error == null ? null : sanitizeRetentionError(r.last_error),
    reconciliationState: r.reconciliation_state,
    reconciledAt: r.reconciled_at ?? null,
    completedAt: r.completed_at ?? null,
    objects,
  };
}

type RetentionRequirement = { objectKey: string; objectKind: string };

/** Complete current blob-reference inventory for one conversion job. */
async function collectRetentionRequirements(
  queryDb: AppDatabase,
  jobId: string,
  direct?: { source_file_path: string | null; output_file_path: string | null },
): Promise<RetentionRequirement[]> {
  const conversion = direct ?? await queryDb.selectFrom("conversion_jobs")
    .select(["source_file_path", "output_file_path"]).where("id", "=", jobId)
    .executeTakeFirstOrThrow();
  const [pbix, fidelityJobs, baselines, pages] = await Promise.all([
    queryDb.selectFrom("pbix_postprocess_jobs")
      .select(["output_file_path", "validated_pbix_path"]).where("job_id", "=", jobId).execute(),
    queryDb.selectFrom("visual_fidelity_jobs")
      .select("output_file_path").where("job_id", "=", jobId).execute(),
    queryDb.selectFrom("visual_baselines")
      .select("image_object_key").where("job_id", "=", jobId).execute(),
    queryDb.selectFrom("visual_fidelity_pages")
      .select(["render_object_key", "baseline_object_key", "heatmap_object_key"])
      .where("job_id", "=", jobId).execute(),
  ]);
  const exact = new Map<string, string>();
  const add = (objectKey: string | null | undefined, objectKind: string) => {
    if (objectKey && !exact.has(objectKey)) exact.set(objectKey, objectKind);
  };
  add(conversion.source_file_path, "source");
  add(conversion.output_file_path, "output");
  for (const row of pbix) {
    add(row.output_file_path, "pbix_output");
    add(row.validated_pbix_path, "validated_pbix");
  }
  for (const row of fidelityJobs) add(row.output_file_path, "visual_fidelity_output");
  for (const row of baselines) add(row.image_object_key, "visual_baseline");
  for (const row of pages) {
    add(row.render_object_key, "fidelity_render");
    add(row.baseline_object_key, "fidelity_baseline");
    add(row.heatmap_object_key, "fidelity_heatmap");
  }
  return Array.from(exact, ([objectKey, objectKind]) => ({ objectKey, objectKind }));
}

async function hasActiveRetentionSidecarWork(
  queryDb: AppDatabase,
  jobId: string,
): Promise<boolean> {
  const pbix = await queryDb.selectFrom("pbix_postprocess_jobs")
    .select("id").where("job_id", "=", jobId)
    .where("status", "in", ["pending", "running"]).executeTakeFirst();
  if (pbix) return true;
  const fidelity = await queryDb.selectFrom("visual_fidelity_jobs")
    .select("id").where("job_id", "=", jobId)
    .where("status", "in", ["pending", "running"]).executeTakeFirst();
  return !!fidelity;
}

export function createJobMethods(db: AppDatabase) {
  return {
    // Task #77 — `dataClassAllowlist` is typed `DataClass[]` (not the
    // wider `string[]`) so the SQL filter binds against the
    // `data_class` column without an `as any` cast at the Kysely
    // boundary (validator round-4 finding).
    async getConversionJobs(opts?: {
      limit?: number;
      offset?: number;
      scope?: { role: "admin" | "analyst" | "viewer"; departmentAllowlist: string[] | null; dataClassAllowlist: DataClass[] | null } | null;
    }): Promise<ConversionJob[]> {
      let q = db
        .selectFrom("conversion_jobs")
        .selectAll()
        .orderBy(
          sql`CASE priority WHEN 'critical' THEN 1 WHEN 'high' THEN 2 WHEN 'normal' THEN 3 WHEN 'low' THEN 4 ELSE 5 END`,
          "asc",
        )
        .orderBy("created_at", "desc")
        // Task #251 — unique PK tiebreaker so rows sharing the same
        // (priority, created_at) never shuffle between offset pages. Without
        // it deep pagination can skip or repeat a row.
        .orderBy("id", "asc");
      // Task #77 — push the ABAC predicate down to SQL. Mirrors
      // `isInScope`: admins skip; null allowlist = no filter; empty
      // array = explicit deny-all (`WHERE 1=0`); department NULL on the
      // row falls through (open).
      if (opts?.scope && opts.scope.role !== "admin") {
        const dept = opts.scope.departmentAllowlist;
        const dc = opts.scope.dataClassAllowlist;
        if (dept !== null) {
          if (dept.length === 0) q = q.where(sql<SqlBool>`1=0`);
          else q = q.where((eb) => eb.or([
            eb("department", "is", null),
            eb("department", "in", dept),
          ]));
        }
        if (dc !== null) {
          if (dc.length === 0) q = q.where(sql<SqlBool>`1=0`);
          else q = q.where("data_class", "in", dc);
        }
      }
      if (opts?.limit != null) {
        q = pageOffsetLimit(q, opts.offset ?? 0, opts.limit);
      }
      const rows = await q.execute();
      return rows.map(toConversionJob);
    },

    async getConversionJobsCount(opts?: {
      scope?: { role: "admin" | "analyst" | "viewer"; departmentAllowlist: string[] | null; dataClassAllowlist: DataClass[] | null } | null;
    }): Promise<number> {
      let q = db
        .selectFrom("conversion_jobs")
        .select(sql<number>`COUNT(*)`.as("count"));
      if (opts?.scope && opts.scope.role !== "admin") {
        const dept = opts.scope.departmentAllowlist;
        const dc = opts.scope.dataClassAllowlist;
        if (dept !== null) {
          if (dept.length === 0) q = q.where(sql<SqlBool>`1=0`);
          else q = q.where((eb) => eb.or([
            eb("department", "is", null),
            eb("department", "in", dept),
          ]));
        }
        if (dc !== null) {
          if (dc.length === 0) q = q.where(sql<SqlBool>`1=0`);
          else q = q.where("data_class", "in", dc);
        }
      }
      const row = await q.executeTakeFirst();
      return Number((row as any)?.count ?? 0);
    },

    async getConversionJob(id: string): Promise<ConversionJob | undefined> {
      const row = await db
        .selectFrom("conversion_jobs")
        .selectAll()
        .where("id", "=", id)
        .executeTakeFirst();
      return row ? toConversionJob(row) : undefined;
    },

    async listObjectPathSubmitters(objectPath: string): Promise<{
      matched: boolean;
      submitters: string[];
    }> {
      // Exact match only — object paths are stored verbatim (canonical
      // form `/objects/uploads/<uuid>`), so no LIKE patterns and no
      // normalization: a path the app never recorded simply doesn't match.
      //
      // SECURITY: only tables whose path column is SERVER-derived may count
      // as ownership evidence. `conversion_jobs.source_file_path` is minted
      // by multer/the storage adapter and `output_file_path` by the worker;
      // the artifact tables inherit ownership by joining to the job row.
      // (Task #550: `scheduled_conversions` — whose client-supplied path was
      // poisoned evidence that had to be excluded here — was removed
      // outright, so the "server-derived only" rule now holds by
      // construction. Its absence is pinned by
      // objectPathSubmitters.integration.test.ts.)
      const [direct, postprocess, fidelityJobs, fidelityPages, baselines] =
        await Promise.all([
          db
            .selectFrom("conversion_jobs")
            .select(["submitted_by"])
            .where((eb) =>
              eb.or([
                eb("source_file_path", "=", objectPath),
                eb("output_file_path", "=", objectPath),
              ]),
            )
            .execute(),
          db
            .selectFrom("pbix_postprocess_jobs")
            .innerJoin("conversion_jobs", "conversion_jobs.id", "pbix_postprocess_jobs.job_id")
            .select(["conversion_jobs.submitted_by"])
            .where((eb) =>
              eb.or([
                eb("pbix_postprocess_jobs.output_file_path", "=", objectPath),
                eb("pbix_postprocess_jobs.validated_pbix_path", "=", objectPath),
              ]),
            )
            .execute(),
          db
            .selectFrom("visual_fidelity_jobs")
            .innerJoin("conversion_jobs", "conversion_jobs.id", "visual_fidelity_jobs.job_id")
            .select(["conversion_jobs.submitted_by"])
            .where("visual_fidelity_jobs.output_file_path", "=", objectPath)
            .execute(),
          db
            .selectFrom("visual_fidelity_pages")
            .innerJoin("conversion_jobs", "conversion_jobs.id", "visual_fidelity_pages.job_id")
            .select(["conversion_jobs.submitted_by"])
            .where((eb) =>
              eb.or([
                eb("visual_fidelity_pages.render_object_key", "=", objectPath),
                eb("visual_fidelity_pages.baseline_object_key", "=", objectPath),
                eb("visual_fidelity_pages.heatmap_object_key", "=", objectPath),
              ]),
            )
            .execute(),
          db
            .selectFrom("visual_baselines")
            .innerJoin("conversion_jobs", "conversion_jobs.id", "visual_baselines.job_id")
            .select(["conversion_jobs.submitted_by"])
            .where("visual_baselines.image_object_key", "=", objectPath)
            .execute(),
        ]);

      const rows = [
        ...direct,
        ...postprocess,
        ...fidelityJobs,
        ...fidelityPages,
        ...baselines,
      ];
      const submitters: string[] = [];
      rows.forEach((row) => {
        const s = (row as { submitted_by: string | null }).submitted_by;
        if (s != null && s !== "" && !submitters.includes(s)) submitters.push(s);
      });
      return { matched: rows.length > 0, submitters };
    },

    async createConversionJob(job: InsertConversionJob): Promise<ConversionJob> {
      const values = toInsertRow(job);
      if (isMssql()) values.id = randomUUID();
      let row;
      if (values.conversion_report != null) {
        // Task #390 — a report present at create time (seed/import paths)
        // must stamp job_qvd_index in the same transaction as the insert so
        // the derived index can never drift from the stored JSON.
        row = await db.transaction().execute(async (trx) => {
          let inserted;
          if (isMssql()) {
            await trx.insertInto("conversion_jobs").values(values as any).execute();
            inserted = await trx.selectFrom("conversion_jobs").selectAll()
              .where("id", "=", values.id as string).executeTakeFirstOrThrow();
          } else {
            inserted = await trx.insertInto("conversion_jobs").values(values as any)
              .$call(returnAll).executeTakeFirstOrThrow();
          }
          await syncJobQvdIndexInTrx(trx, {
            jobId: (inserted as any).id,
            conversionReport: values.conversion_report,
            sourceFileName: ((inserted as any).source_file_name as string | null) ?? null,
          });
          return inserted;
        });
      } else {
        row = await withOwnTransaction(db, async (trx) => {
          if (isMssql()) {
            await trx.insertInto("conversion_jobs").values(values as any).execute();
            return trx.selectFrom("conversion_jobs").selectAll()
              .where("id", "=", values.id as string).executeTakeFirstOrThrow();
          }
          return trx.insertInto("conversion_jobs").values(values as any)
            .$call(returnAll).executeTakeFirstOrThrow();
        });
      }
      // Fire NOTIFY so any LISTENing worker wakes up immediately and tries to
      // claim, instead of waiting up to pollIntervalMs (Sprint #6). Best-effort.
      void notifyJobAvailable();
      return toConversionJob(row);
    },

    async updateConversionJob(
      id: string,
      updates: Partial<ConversionJob>,
    ): Promise<ConversionJob | undefined> {
      const setRow = toInsertRow({ ...updates, updatedAt: new Date() } as any);
      if (updates.conversionReport !== undefined) {
        // Task #390 — every conversion_report write replaces the job's
        // derived job_qvd_index rows in the SAME transaction (a null report
        // clears them), so producer/impact lookups never see drift.
        const row = await db.transaction().execute(async (trx) => {
          const query = trx
            .updateTable("conversion_jobs")
            .set(setRow as any)
            .where("id", "=", id);
          const updated = await executeTriggerSafeReturningOne(
            trx, "conversion_jobs", id, query,
          );
          if (updated) {
            await syncJobQvdIndexInTrx(trx, {
              jobId: id,
              conversionReport: updates.conversionReport,
              sourceFileName: ((updated as any).source_file_name as string | null) ?? null,
            });
          }
          return updated;
        });
        return row ? toConversionJob(row) : undefined;
      }
      const row = await withOwnTransaction(db, async (trx) =>
        executeTriggerSafeReturningOne(
          trx,
          "conversion_jobs",
          id,
          trx.updateTable("conversion_jobs").set(setRow as any).where("id", "=", id),
        ));
      return row ? toConversionJob(row) : undefined;
    },

    async deleteConversionJob(id: string): Promise<void> {
      await this.deleteConversionJobs([id]);
    },

    async deleteConversionJobs(ids: string[]): Promise<void> {
      if (ids.length === 0) return;
      // FK NOTE (Task #253): several child tables carry a direct job_id FK to
      // conversion_jobs demoted to ON DELETE NO ACTION (MSSQL refuses multiple
      // cascade paths). Those with no surviving cascade path — see
      // JOB_MANUAL_CLEANUP_TABLES — MUST be deleted explicitly inside this
      // transaction before the job rows, or the final delete fails with an FK
      // violation. `optimization_recommendations` + `test_runs` are
      // deliberately NOT cleaned here: they remain cascade-reachable via a
      // NOT NULL parent FK (see JOB_CASCADE_REACHABLE_NO_ACTION). Keep the
      // DELETEs below in lockstep with JOB_MANUAL_CLEANUP_TABLES — the
      // fkCascadeContract test asserts each manual table is deleted here.
      //
      // Task #294 (bulk deletion): set-based deletes over `job_id IN (...)`
      // replace the old one-job-per-transaction loop, collapsing bulk
      // cleanup from 7·N statements to 7·ceil(N/500). Chunked at 500 ids so
      // each statement stays comfortably under SQL Server's 2100-parameter
      // limit. All chunks share ONE transaction so a bulk delete is
      // all-or-nothing.
      const CHUNK = 500;
      await db.transaction().execute(async (trx) => {
        for (let i = 0; i < ids.length; i += CHUNK) {
          const chunk = ids.slice(i, i + CHUNK);
          const idList = sql.join(chunk.map((id) => sql`${id}`));
          await sql`DELETE FROM validation_results WHERE rule_id IN (SELECT id FROM validation_rules WHERE job_id IN (${idList}))`.execute(trx);
          await sql`DELETE FROM validation_results WHERE job_id IN (${idList})`.execute(trx);
          await sql`DELETE FROM rls_mappings WHERE section_access_id IN (SELECT id FROM section_access_rules WHERE job_id IN (${idList}))`.execute(trx);
          await sql`DELETE FROM rls_mappings WHERE job_id IN (${idList})`.execute(trx);
          await sql`DELETE FROM data_lineage WHERE job_id IN (${idList})`.execute(trx);
          await sql`DELETE FROM lineage_dispatch_outbox WHERE job_id IN (${idList})`.execute(trx);
          await trx.deleteFrom("conversion_jobs").where("id", "in", chunk).execute();
        }
        // Task #504 — deletion removes an analyzed job's evidence from the
        // landing spec, so it must stamp the landing-facts version in the
        // SAME transaction (the report-write sites bump via
        // syncJobQvdIndexInTrx; deletes are the one input change that
        // doesn't pass through it). Once per transaction, after all
        // chunks — app_settings last, per the lock-order contract.
        await bumpLandingFactsVersionInTrx(trx);
      });
    },

    /**
     * Atomically claim the next pending job for a worker process.
     *
     * MSSQL: equivalent of Postgres `FOR UPDATE SKIP LOCKED` — the
     * `WITH (UPDLOCK, READPAST, ROWLOCK)` hint causes other concurrent
     * workers to skip locked rows instead of blocking, so multiple worker
     * instances can poll the same table without double-processing.
     * SQLite: the database-wide single writer makes the claim UPDATE
     * atomic on its own — there is never a competing uncommitted claimer
     * whose rows would need skipping.
     */
    async claimNextPendingJob(workerId: string): Promise<ConversionJob | null> {
      const rows = await this.claimNextPendingJobs(workerId, 1);
      return rows[0] ?? null;
    },

    /**
     * Task #8: batch-claim N pending jobs in a single round-trip.
     *
     * Pattern: a CTE selects up to N candidate rows in priority order with
     * `WITH (UPDLOCK, READPAST, ROWLOCK)` so concurrent workers skip rows
     * that are mid-claim instead of blocking on them — same SKIP-LOCKED
     * semantics as the singular path, just spread across N rows. The outer
     * UPDATE+OUTPUT atomically transitions all candidates to 'claimed' and
     * returns them in one trip. Each row carries the same lease/ownership
     * fields the processor's ownership guard already checks, so per-job
     * safety is unchanged from the single-claim path.
     */
    async claimNextPendingJobs(
      workerId: string,
      batchSize: number,
    ): Promise<ConversionJob[]> {
      const n = Math.max(1, Math.floor(batchSize));
      const result = isMssql()
        ? await sql<any>`
            DECLARE @claimed TABLE (id UNIQUEIDENTIFIER PRIMARY KEY);
            WITH next_jobs AS (
              SELECT TOP (${n}) id
              FROM conversion_jobs WITH (UPDLOCK, READPAST, ROWLOCK)
              WHERE status = 'pending'
                 AND blobs_purged_at IS NULL
                AND (available_at IS NULL OR available_at <= SYSUTCDATETIME())
              ORDER BY CASE priority
                         WHEN 'critical' THEN 0
                         WHEN 'high' THEN 1
                         WHEN 'normal' THEN 2
                         WHEN 'low' THEN 3
                         ELSE 4
                       END,
                       created_at
            )
            UPDATE cj
            SET status = 'claimed',
                worker_id = ${workerId},
                claimed_at = SYSUTCDATETIME(),
                attempt_count = ISNULL(cj.attempt_count, 0) + 1,
                attempt_generation = ISNULL(cj.attempt_generation, 0) + 1,
                available_at = NULL,
                updated_at = SYSUTCDATETIME()
            OUTPUT inserted.id INTO @claimed(id)
            FROM conversion_jobs cj
            INNER JOIN next_jobs nj ON nj.id = cj.id;
            SELECT cj.* FROM conversion_jobs cj JOIN @claimed c ON c.id=cj.id
          `.execute(db)
        : // SQLite: UPDATE … WHERE id IN (SELECT … LIMIT n) RETURNING *.
          // Atomic under the single writer; RETURNING replaces OUTPUT.
          // App clock == DB clock here (embedded), so JS Dates are the
          // exact SYSUTCDATETIME() analogue.
          await sql<any>`
            UPDATE conversion_jobs
            SET status = 'claimed',
                worker_id = ${workerId},
                claimed_at = ${new Date()},
                attempt_count = COALESCE(attempt_count, 0) + 1,
                attempt_generation = COALESCE(attempt_generation, 0) + 1,
                available_at = NULL,
                updated_at = ${new Date()}
            WHERE id IN (
              SELECT id FROM conversion_jobs
              WHERE status = 'pending'
                 AND blobs_purged_at IS NULL
                AND (available_at IS NULL OR available_at <= ${new Date()})
              ORDER BY CASE priority
                         WHEN 'critical' THEN 0
                         WHEN 'high' THEN 1
                         WHEN 'normal' THEN 2
                         WHEN 'low' THEN 3
                         ELSE 4
                       END,
                       created_at
              LIMIT ${n}
            )
            RETURNING *
          `.execute(db);
      const rows = ((result as any).rows ?? []) as any[];
      if (rows.length === 0) return [];
      incrementCounter("vizshift_jobs_claimed_total", rows.length);
      return rows.map(toConversionJob);
    },

    /**
     * Reap jobs whose worker lease has expired.
     */
    async reapStalledJobs(opts: {
      staleMs: number;
      action?: "requeue" | "fail";
    }): Promise<ReapResult> {
      const action = opts.action ?? "requeue";
      const staleMs = opts.staleMs;
      return db.transaction().execute(async (trx) => {
        // Select stalled jobs. MSSQL: READPAST gives SKIP-LOCKED semantics
        // against concurrent reapers. SQLite: the single writer serializes
        // reapers, and the cutoff uses the app clock — same machine as the
        // embedded DB, so it matches SYSUTCDATETIME() semantics.
        const stalledRows = isMssql()
          ? await sql<any>`
              SELECT * FROM conversion_jobs WITH (UPDLOCK, READPAST, ROWLOCK)
              WHERE status IN ('claimed','parsing','converting','generating')
                 AND blobs_purged_at IS NULL
                AND claimed_at IS NOT NULL
                AND claimed_at < DATEADD(ms, -${staleMs}, SYSUTCDATETIME())
            `.execute(trx)
          : await sql<any>`
              SELECT * FROM conversion_jobs
              WHERE status IN ('claimed','parsing','converting','generating')
                 AND blobs_purged_at IS NULL
                AND claimed_at IS NOT NULL
                AND claimed_at < ${new Date(Date.now() - staleMs)}
            `.execute(trx);
        const stalled = ((stalledRows as any).rows ?? []) as any[];

        if (stalled.length === 0) {
          return { reapedJobIds: [], requeuedCount: 0, failedCount: 0 };
        }

        const now = new Date();
        const exhausted = stalled.filter(
          (j) => (j.attempt_count ?? 0) >= MAX_CLAIM_ATTEMPTS,
        );
        const retryable =
          action === "fail"
            ? []
            : stalled.filter((j) => (j.attempt_count ?? 0) < MAX_CLAIM_ATTEMPTS);
        const forcedFails = action === "fail" ? stalled : exhausted;

        if (forcedFails.length > 0) {
          await trx
            .updateTable("conversion_jobs")
            .set({
              status: "failed",
              error_message:
                action === "fail"
                  ? "Worker lease expired (likely crashed mid-conversion)"
                  : `Worker lease expired after ${MAX_CLAIM_ATTEMPTS} attempts; giving up`,
              terminal_reason: action === "fail" ? "crashed" : "exhausted",
              worker_id: null,
              claimed_at: null,
              attempt_generation: sql`COALESCE(attempt_generation, 0) + 1`,
              updated_at: now,
            } as any)
            .where(
              "id",
              "in",
              forcedFails.map((j) => j.id),
            )
            .execute();
          incrementCounter("vizshift_jobs_reaped_failed_total", forcedFails.length);
        }

        // Requeue with per-row exponential backoff + jitter.
        for (const j of retryable) {
          const backoffMs = computeBackoffMs(j.attempt_count ?? 0);
          await trx
            .updateTable("conversion_jobs")
            .set({
              status: "pending",
              progress: 0,
              worker_id: null,
              claimed_at: null,
              available_at: new Date(now.getTime() + backoffMs),
              attempt_generation: sql`COALESCE(attempt_generation, 0) + 1`,
              updated_at: now,
            } as any)
            .where("id", "=", j.id)
             .where("blobs_purged_at", "is", null)
            .execute();
        }
        if (retryable.length > 0) {
          incrementCounter("vizshift_jobs_reaped_requeued_total", retryable.length);
        }

        const summary: ReapResult = {
          reapedJobIds: stalled.map((j) => j.id as string),
          requeuedCount: retryable.length,
          failedCount: forcedFails.length,
        };
        if (retryable.length > 0) void notifyJobAvailable();
        return summary;
      });
    },

    /**
     * Refresh the lease on a job currently owned by `workerId`.
     */
    async heartbeatJob(
      jobId: string,
      workerId: string,
      expectedGeneration?: number,
    ): Promise<boolean> {
      let updateQ = db
        .updateTable("conversion_jobs")
        .set({ claimed_at: new Date() } as any)
        .where("id", "=", jobId)
        .where("worker_id", "=", workerId);
      if (expectedGeneration !== undefined) {
        updateQ = updateQ.where("attempt_generation", "=", expectedGeneration);
      }
      const result = await updateQ
        .executeTakeFirst();
      return Number(result.numUpdatedRows ?? 0) > 0;
    },

    /**
     * Backfill jobs left in an active status with no lease.
     */
    async recoverOrphanedJobs(): Promise<{ recoveredJobIds: string[] }> {
      return db.transaction().execute(async (trx) => {
        const orphanRows = isMssql()
          ? await sql<any>`
              SELECT id FROM conversion_jobs WITH (UPDLOCK, READPAST, ROWLOCK)
              WHERE status IN ('claimed','parsing','converting','generating')
                 AND blobs_purged_at IS NULL
                AND claimed_at IS NULL
            `.execute(trx)
          : await sql<any>`
              SELECT id FROM conversion_jobs
              WHERE status IN ('claimed','parsing','converting','generating')
                 AND blobs_purged_at IS NULL
                AND claimed_at IS NULL
            `.execute(trx);
        const orphans = ((orphanRows as any).rows ?? []) as Array<{ id: string }>;
        if (orphans.length === 0) return { recoveredJobIds: [] };
        const ids = orphans.map((j) => j.id);
        await trx
          .updateTable("conversion_jobs")
          .set({
            status: "pending",
            progress: 0,
            worker_id: null,
            claimed_at: null,
            available_at: null,
            attempt_generation: sql`COALESCE(attempt_generation, 0) + 1`,
            updated_at: new Date(),
          } as any)
          .where("id", "in", ids)
           .where("blobs_purged_at", "is", null)
          .execute();
        void notifyJobAvailable();
        return { recoveredJobIds: ids };
      });
    },

    async retryFailedConversionJob(id: string): Promise<ConversionJob | undefined> {
      const row = await withOwnTransaction(db, async (trx) =>
        executeTriggerSafeReturningOne(
          trx,
          "conversion_jobs",
          id,
          trx.updateTable("conversion_jobs").set({
            status: "pending", progress: 0, error_message: null,
            worker_id: null, claimed_at: null, available_at: null,
            terminal_reason: null,
            attempt_generation: sql`COALESCE(attempt_generation, 0) + 1`,
            updated_at: new Date(),
          } as any).where("id", "=", id).where("status", "=", "failed")
            .where("blobs_purged_at", "is", null),
        ));
      if (row) void notifyJobAvailable();
      return row ? toConversionJob(row) : undefined;
    },

    async forceRequeueJob(
      id: string,
      opts?: { overrideLifetimeCap?: boolean },
    ): Promise<ConversionJob | undefined> {
      const row = await withOwnTransaction(db, async (trx) => {
        let updateQ = trx.updateTable("conversion_jobs").set({
            status: "pending",
            progress: 0,
            worker_id: null,
            claimed_at: null,
            available_at: null,
            error_message: null,
            terminal_reason: null,
            attempt_generation: sql`COALESCE(attempt_generation, 0) + 1`,
            updated_at: new Date(),
          } as any)
          .where("id", "=", id)
          .where("blobs_purged_at", "is", null);
        if (!opts?.overrideLifetimeCap) {
          updateQ = updateQ.where("attempt_count", "<", MAX_CLAIM_ATTEMPTS);
        }
        return executeTriggerSafeReturningOne(trx, "conversion_jobs", id, updateQ);
      });
      if (row) {
        incrementCounter("vizshift_jobs_force_requeued_total");
        void notifyJobAvailable();
      }
      return row ? toConversionJob(row) : undefined;
    },

    /**
     * Administrative requeue plus its audit record in one transaction. This
     * is intentionally separate from forceRequeueJob for old callers, but
     * routes must use it: an override of the lifetime cap is not valid unless
     * its audit-chain row commits with the state transition.
     */
    async forceRequeueJobWithAudit(args: {
      id: string;
      overrideLifetimeCap?: boolean;
      audit: AuditWritePayload;
    }): Promise<ConversionJob | undefined> {
      const row = await db.transaction().execute(async (trx) => {
        let updateQ = trx
          .updateTable("conversion_jobs")
          .set({
            status: "pending",
            progress: 0,
            worker_id: null,
            claimed_at: null,
            available_at: null,
            error_message: null,
            terminal_reason: null,
            attempt_generation: sql`COALESCE(attempt_generation, 0) + 1`,
            updated_at: new Date(),
          } as any)
          .where("id", "=", args.id)
          .where("blobs_purged_at", "is", null);
        if (!args.overrideLifetimeCap) {
          updateQ = updateQ.where("attempt_count", "<", MAX_CLAIM_ATTEMPTS);
        }
        const updated = await executeTriggerSafeReturningOne(
          trx, "conversion_jobs", args.id, updateQ,
        );
        if (!updated) return undefined;
        await appendAuditLogsInTrx(trx, [args.audit]);
        return updated;
      });
      if (row) {
        incrementCounter("vizshift_jobs_force_requeued_total");
        void notifyJobAvailable();
      }
      return row ? toConversionJob(row) : undefined;
    },

    async updateOwnedJob(
      id: string,
      workerId: string,
      updates: Partial<ConversionJob>,
      expectedGeneration?: number,
    ): Promise<ConversionJob | undefined> {
      const setRow = toInsertRow({ ...updates, updatedAt: new Date() } as any);
      if (updates.conversionReport !== undefined) {
        // Task #390 — same index stamping as updateConversionJob; skipped
        // when the ownership guard matches no row (lease was lost).
        const row = await withOwnTransaction(db, async (trx) => {
          let updated = trx
            .updateTable("conversion_jobs")
            .set(setRow as any)
            .where("id", "=", id)
            .where("worker_id", "=", workerId);
          if (expectedGeneration !== undefined) {
            updated = updated.where("attempt_generation", "=", expectedGeneration);
          }
          const row = await executeTriggerSafeReturningOne(
            trx, "conversion_jobs", id, updated,
          );
          if (row) {
            await syncJobQvdIndexInTrx(trx, {
              jobId: id,
              conversionReport: updates.conversionReport,
              sourceFileName: ((row as any).source_file_name as string | null) ?? null,
            });
          }
          return row;
        });
        return row ? toConversionJob(row) : undefined;
      }
      const row = await withOwnTransaction(db, async (trx) => {
        let updateQ = trx.updateTable("conversion_jobs")
          .set(setRow as any)
          .where("id", "=", id)
          .where("worker_id", "=", workerId);
        if (expectedGeneration !== undefined) {
          updateQ = updateQ.where("attempt_generation", "=", expectedGeneration);
        }
        return executeTriggerSafeReturningOne(trx, "conversion_jobs", id, updateQ);
      });
      return row ? toConversionJob(row) : undefined;
    },

    async updateOwnedJobWithAudit(args: {
      jobId: string;
      workerId: string;
      expectedGeneration: number;
      updates: Partial<ConversionJob>;
      audit: AuditWritePayload;
    }): Promise<ConversionJob | undefined> {
      const row = await db.transaction().execute(async (trx) => {
        const setRow = toInsertRow({
          ...args.updates,
          updatedAt: new Date(),
        } as any);
        const updateQ = trx
          .updateTable("conversion_jobs")
          .set(setRow as any)
          .where("id", "=", args.jobId)
          .where("worker_id", "=", args.workerId)
          .where("attempt_generation", "=", args.expectedGeneration);
        const updated = await executeTriggerSafeReturningOne(
          trx, "conversion_jobs", args.jobId, updateQ,
        );
        if (!updated) return undefined;
        if (args.updates.conversionReport !== undefined) {
          await syncJobQvdIndexInTrx(trx, {
            jobId: args.jobId,
            conversionReport: args.updates.conversionReport,
            sourceFileName:
              ((updated as any).source_file_name as string | null) ?? null,
          });
        }
        await appendAuditLogsInTrx(trx, [args.audit]);
        return updated;
      });
      if (row && args.updates.status === "pending") void notifyJobAvailable();
      return row ? toConversionJob(row) : undefined;
    },

    /**
     * Sprint #14: atomically finalize a conversion job AND regenerate its
     * `source='auto'` validation suite AND append both audit-log rows
     * (`conversion_completed` + `validation_suite_generated`) inside a
     * single SQL Server transaction.
     *
     * Rationale: previously the worker did `phaseUpdate(status=completed)`,
     * `createAuditLog(conversion_completed)`, then a best-effort
     * try/catch around suite regeneration. A reader could observe a
     * `completed` job with no auto rules — and worse, the audit chain
     * would record completion before the suite existed. This single-trx
     * variant means readers either see (a) job not yet completed
     * (status=`generating`, lease intact, reaper retries), or (b) job
     * completed AND auto-suite present AND both audit rows in the chain.
     *
     * Ownership guard: when `workerId` is non-null the UPDATE is gated
     * on `worker_id=?` (mirrors `updateOwnedJob`). If no row matches
     * (admin force-requeue/force-fail won the race) the function returns
     * null, the open transaction commits empty, and nothing else is
     * written. When `workerId` is null (inline / test mode) the UPDATE is
     * unconditional on the primary key — preserves legacy behavior.
     */
    async completeConversionJobWithSuite(args: {
      jobId: string;
      workerId: string | null;
      expectedGeneration?: number;
      updates: Partial<ConversionJob>;
      autoRules: InsertValidationRule[];
      audits: AuditWritePayload[];
    }): Promise<{
      job: ConversionJob;
      deletedAutoRules: number;
      createdAutoRules: number;
    } | null> {
      const { jobId, workerId, expectedGeneration, updates, autoRules, audits } = args;
      return await db.transaction().execute(async (trx) => {
        const setRow = toInsertRow({ ...updates, updatedAt: new Date() } as any);
        let updateQ = trx
          .updateTable("conversion_jobs")
          .set(setRow as any)
          .where("id", "=", jobId);
        if (workerId) {
          updateQ = updateQ.where("worker_id", "=", workerId);
        }
        if (expectedGeneration !== undefined) {
          updateQ = updateQ.where("attempt_generation", "=", expectedGeneration);
        }
        const updatedRow = await executeTriggerSafeReturningOne(
          trx, "conversion_jobs", jobId, updateQ,
        );
        if (!updatedRow) return null;

        // Task #390 — completion is the primary conversion_report write:
        // stamp the job's derived QVD index rows inside the same transaction.
        if (updates.conversionReport !== undefined) {
          await syncJobQvdIndexInTrx(trx, {
            jobId,
            conversionReport: updates.conversionReport,
            sourceFileName: ((updatedRow as any).source_file_name as string | null) ?? null,
          });
        }

        const deleted = await trx
          .deleteFrom("validation_rules")
          .where("job_id", "=", jobId)
          .where("source", "=", "auto")
          .executeTakeFirst();
        const deletedAutoRules = Number(deleted?.numDeletedRows ?? 0);

        let createdAutoRules = 0;
        if (autoRules.length > 0) {
          const values = autoRules.map((r) =>
            fromValidationRule({ ...r, jobId, source: "auto" as const }),
          );
          await trx.insertInto("validation_rules").values(values).execute();
          createdAutoRules = autoRules.length;
        }

        if (audits.length > 0) {
          await appendAuditLogsInTrx(trx, audits);
        }

        return {
          job: toConversionJob(updatedRow),
          deletedAutoRules,
          createdAutoRules,
        };
      });
    },

    async forceFailJob(id: string, reason: string): Promise<ConversionJob | undefined> {
      const row = await withOwnTransaction(db, async (trx) =>
        executeTriggerSafeReturningOne(
          trx,
          "conversion_jobs",
          id,
          trx.updateTable("conversion_jobs").set({
            status: "failed",
            error_message: reason || "Cancelled by administrator",
            terminal_reason: "cancelled",
            worker_id: null,
            claimed_at: null,
            available_at: null,
            attempt_generation: sql`COALESCE(attempt_generation, 0) + 1`,
            updated_at: new Date(),
          } as any).where("id", "=", id),
        ));
      if (row) incrementCounter("vizshift_jobs_force_failed_total");
      return row ? toConversionJob(row) : undefined;
    },

    /**
     * Per-worker view: each row currently owning leases, plus oldest claim age.
     */
    async getWorkerHealth(): Promise<WorkerHealthRow[]> {
      const result = await sql<{
        worker_id: string;
        job_count: number;
        oldest_claim: Date | null;
      }>`
        SELECT worker_id,
               COUNT(id) AS job_count,
               MIN(claimed_at) AS oldest_claim
        FROM conversion_jobs
        WHERE status IN ('claimed','parsing','converting','generating')
          AND worker_id IS NOT NULL
          AND claimed_at IS NOT NULL
        GROUP BY worker_id
      `.execute(db);
      const rows = (result as any).rows as Array<{
        worker_id: string;
        job_count: number;
        oldest_claim: Date | null;
      }>;

      const out: WorkerHealthRow[] = [];
      const now = Date.now();
      for (const r of rows) {
        if (!r.worker_id) continue;
        const oldest = await db
          .selectFrom("conversion_jobs")
          .select("id")
          .where("worker_id", "=", r.worker_id)
          .where("status", "in", ACTIVE_STATUSES as unknown as ActiveStatus[])
          .where("claimed_at", "is not", null)
          .orderBy("claimed_at", "asc")
          .$call((q) => takeTop(q, 1))
          .executeTakeFirst();
        out.push({
          workerId: r.worker_id,
          jobCount: Number(r.job_count ?? 0),
          oldestClaimAgeMs: r.oldest_claim
            ? now - new Date(r.oldest_claim).getTime()
            : 0,
          oldestJobId: (oldest as any)?.id ?? "",
        });
      }
      return out.sort((a, b) => b.oldestClaimAgeMs - a.oldestClaimAgeMs);
    },

    /**
     * Aggregate counts. SQL Server doesn't support `COUNT(*) FILTER (WHERE ...)`,
     * so we use `SUM(CASE WHEN ... THEN 1 ELSE 0 END)` instead.
     */
    async getJobStats(opts: { staleMs: number }): Promise<JobStatsSnapshot> {
      const staleMs = opts.staleMs;
      // SYSUTCDATETIME()/DATEADD() are SQL Server-only; on sqlite the app
      // clock is the exact analogue (embedded DB, same machine) and the
      // TEXT-ISO timestamp columns compare correctly against a JS Date param.
      const now = new Date();
      const staleCutoff = new Date(now.getTime() - staleMs);
      const nowExpr = isMssql() ? sql.raw("SYSUTCDATETIME()") : sql`${now}`;
      const staleExpr = isMssql()
        ? sql`DATEADD(ms, ${-staleMs}, SYSUTCDATETIME())`
        : sql`${staleCutoff}`;
      const result = await sql<{
        pending: number;
        in_flight: number;
        failed: number;
        completed: number;
        stalled: number;
        active_workers: number;
      }>`
        SELECT
          SUM(CASE WHEN status = 'pending' AND (available_at IS NULL OR available_at <= ${nowExpr}) THEN 1 ELSE 0 END) AS pending,
          SUM(CASE WHEN status IN ('claimed','parsing','converting','generating') THEN 1 ELSE 0 END) AS in_flight,
          SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed,
          SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed,
          SUM(CASE WHEN status IN ('claimed','parsing','converting','generating')
                    AND claimed_at IS NOT NULL
                    AND claimed_at < ${staleExpr}
                   THEN 1 ELSE 0 END) AS stalled,
          COUNT(DISTINCT CASE WHEN worker_id IS NOT NULL
                                AND status IN ('claimed','parsing','converting','generating')
                              THEN worker_id END) AS active_workers
        FROM conversion_jobs
      `.execute(db);
      const row = (result as any).rows?.[0] ?? {};
      return {
        pending: Number(row.pending ?? 0),
        inFlight: Number(row.in_flight ?? 0),
        failed: Number(row.failed ?? 0),
        completed: Number(row.completed ?? 0),
        stalled: Number(row.stalled ?? 0),
        activeWorkers: Number(row.active_workers ?? 0),
      };
    },

    /**
     * Task #571 — atomically discover eligible conversion rows and freeze
     * their complete deletion requirement before any pointer can be nulled.
     */
    async discoverRetentionPurgeJobs(opts: {
      cutoff: Date;
      limit: number;
    }): Promise<RetentionPurgeJob[]> {
      validateRetentionDate(opts.cutoff, "cutoff");
      const limit = retentionLimit(opts.limit, 1000);
      return withOwnTransaction(db, async (trx) => {
        const candidates = await trx
          .selectFrom("conversion_jobs")
          .select(["id", "name", "source_file_path", "output_file_path", "completed_at", "updated_at"])
          .where("status", "in", ["completed", "failed"])
          .where("blobs_purged_at", "is", null)
          .where(sql<SqlBool>`COALESCE(completed_at, updated_at) < ${opts.cutoff}`)
          .where(({ not, exists, selectFrom }) =>
            not(exists(selectFrom("retention_purge_jobs").select("id")
              .whereRef("conversion_job_id", "=", "conversion_jobs.id"))))
          .orderBy(sql`COALESCE(completed_at, updated_at)`, "asc")
          .orderBy("id", "asc")
          .$call((q) => takeTop(q, limit))
          .execute();
        const created: RetentionPurgeJob[] = [];
        for (const candidate of candidates) {
          // Hold the conversion row through child-path collection. This
          // prevents the legacy marker/finalizer from nulling pointers after
          // discovery's SELECT but before the immutable snapshot is written.
          const candidateLock = await trx.updateTable("conversion_jobs")
            .set({ updated_at: sql`updated_at` })
            .where("id", "=", candidate.id)
            .where("status", "in", ["completed", "failed"])
            .where("blobs_purged_at", "is", null)
            .where(sql<SqlBool>`COALESCE(completed_at, updated_at) < ${opts.cutoff}`)
            .executeTakeFirst();
          if (Number(candidateLock.numUpdatedRows ?? 0) === 0) continue;
          const lockedCandidate = await trx.selectFrom("conversion_jobs").selectAll()
            .where("id", "=", candidate.id).executeTakeFirstOrThrow();
          // Recheck after acquiring the conversion-row lock. Another
          // discoverer may have committed its parent while this transaction
          // waited for that lock.
          const converged = await trx.selectFrom("retention_purge_jobs")
            .select("id").where("conversion_job_id", "=", candidate.id).executeTakeFirst();
          if (converged) continue;
          let parent: any;
          try {
            parent = await trx
              .insertInto("retention_purge_jobs")
              .values({
                conversion_job_id: candidate.id,
                job_name: candidate.name,
                eligible_at: (lockedCandidate.completed_at ?? lockedCandidate.updated_at) as Date,
              })
              .$call(returnAll)
              .executeTakeFirstOrThrow();
          } catch (error) {
            parent = await trx
              .selectFrom("retention_purge_jobs")
              .selectAll()
              .where("conversion_job_id", "=", candidate.id)
              .executeTakeFirst();
            if (!parent) throw error;
            continue;
          }

          const requirements = await collectRetentionRequirements(trx, candidate.id, lockedCandidate);
          let objectRows: any[] = [];
          if (requirements.length > 0) {
            objectRows = await trx
              .insertInto("retention_purge_objects")
              .values(requirements.map(({ objectKey: object_key, objectKind: object_kind }) => ({
                purge_job_id: parent.id,
                object_key,
                object_kind,
              })))
              .$call(returnAll)
              .execute();
          }
          created.push(toRetentionJob(parent, objectRows.map(toRetentionObject)));
        }
        return created;
      });
    },

    async claimRetentionPurgeJobs(opts: {
      workerId: string;
      now: Date;
      leaseMs: number;
      limit: number;
    }): Promise<RetentionPurgeJob[]> {
      validateRetentionWorkerId(opts.workerId);
      validateRetentionDate(opts.now, "now");
      if (!Number.isFinite(opts.leaseMs) || opts.leaseMs <= 0) {
        throw new RangeError("leaseMs must be positive");
      }
      const limit = retentionLimit(opts.limit, 100);
      const leaseExpires = new Date(opts.now.getTime() + Math.max(1, opts.leaseMs));
      return withOwnTransaction(db, async (trx) => {
        const claimedResult = isMssql()
          ? await sql<any>`
              DECLARE @claimed TABLE (id UNIQUEIDENTIFIER PRIMARY KEY);
              ;WITH claimable AS (
                SELECT TOP (${limit}) *
                FROM retention_purge_jobs WITH (UPDLOCK, READPAST, ROWLOCK, READCOMMITTEDLOCK)
                WHERE state = 'pending'
                   OR (state = 'retryable_failed' AND (next_attempt_at IS NULL OR next_attempt_at <= ${opts.now}))
                   OR (state = 'running' AND lease_expires_at <= ${opts.now})
                ORDER BY eligible_at, id
              )
              UPDATE claimable
              SET state = 'running', attempt_count = attempt_count + 1,
                  lease_generation = lease_generation + 1,
                  lease_owner = ${opts.workerId}, lease_expires_at = ${leaseExpires},
                  next_attempt_at = NULL, updated_at = ${opts.now}
              OUTPUT inserted.id INTO @claimed(id);
              SELECT p.* FROM retention_purge_jobs p JOIN @claimed c ON c.id=p.id;
            `.execute(trx)
          : await sql<any>`
              UPDATE retention_purge_jobs
              SET state = 'running', attempt_count = attempt_count + 1,
                  lease_generation = lease_generation + 1,
                  lease_owner = ${opts.workerId}, lease_expires_at = ${leaseExpires},
                  next_attempt_at = NULL, updated_at = ${opts.now}
              WHERE id IN (
                SELECT id FROM retention_purge_jobs
                WHERE state = 'pending'
                   OR (state = 'retryable_failed' AND (next_attempt_at IS NULL OR next_attempt_at <= ${opts.now}))
                   OR (state = 'running' AND lease_expires_at <= ${opts.now})
                ORDER BY eligible_at, id LIMIT ${limit}
              )
              RETURNING *
            `.execute(trx);
        const claimed = (claimedResult as any).rows ?? [];
        if (claimed.length === 0) return [];
        const ids = claimed.map((r: any) => r.id);
        await trx.updateTable("retention_purge_objects")
          .set({
            state: "retryable_failed",
            next_attempt_at: opts.now,
            lease_owner: null,
            lease_expires_at: null,
            last_error: "Recovered after parent lease expiry",
            updated_at: opts.now,
          })
          .where("purge_job_id", "in", ids)
          .where("state", "=", "running")
          .execute();
        const objects = await trx.selectFrom("retention_purge_objects").selectAll()
          .where("purge_job_id", "in", ids).where("state", "!=", "succeeded")
          .orderBy("id").execute();
        return claimed.map((row: any) =>
          toRetentionJob(
            row,
            objects.filter((o) => String(o.purge_job_id).toLowerCase() === String(row.id).toLowerCase()).map(toRetentionObject),
          ));
      });
    },

    async renewRetentionPurgeJobLease(opts: {
      purgeJobId: string;
      workerId: string;
      generation: number;
      now: Date;
      leaseMs: number;
    }): Promise<Date | null> {
      validateRetentionWorkerId(opts.workerId);
      validateRetentionGeneration(opts.generation);
      validateRetentionDate(opts.now, "now");
      if (!Number.isFinite(opts.leaseMs) || opts.leaseMs <= 0) {
        throw new RangeError("leaseMs must be positive");
      }
      const leaseExpiresAt = new Date(opts.now.getTime() + opts.leaseMs);
      validateRetentionDate(leaseExpiresAt, "lease expiry");
      return withOwnTransaction(db, async (trx) => {
        const parent = await trx.updateTable("retention_purge_jobs")
          .set({ lease_expires_at: leaseExpiresAt, updated_at: opts.now })
          .where("id", "=", opts.purgeJobId)
          .where("state", "=", "running")
          .where("lease_owner", "=", opts.workerId)
          .where("lease_generation", "=", opts.generation)
          .where("lease_expires_at", ">", opts.now)
          .$call(returnAll).executeTakeFirst();
        if (!parent) return null;
        await trx.updateTable("retention_purge_objects")
          .set({ lease_expires_at: leaseExpiresAt, updated_at: opts.now })
          .where("purge_job_id", "=", opts.purgeJobId)
          .where("state", "=", "running")
          .where("lease_owner", "=", opts.workerId)
          .where("lease_generation", "=", opts.generation)
          .execute();
        return leaseExpiresAt;
      });
    },

    async startRetentionPurgeObject(opts: {
      objectId: string;
      purgeJobId: string;
      workerId: string;
      generation: number;
      now: Date;
    }): Promise<boolean> {
      validateRetentionWorkerId(opts.workerId);
      validateRetentionGeneration(opts.generation);
      validateRetentionDate(opts.now, "now");
      return withOwnTransaction(db, async (trx) => {
        const parent = await trx.updateTable("retention_purge_jobs")
          .set({ updated_at: sql`updated_at` })
          .where("id", "=", opts.purgeJobId).where("state", "=", "running")
          .where("lease_owner", "=", opts.workerId).where("lease_generation", "=", opts.generation)
          .where("lease_expires_at", ">", opts.now).$call(returnAll).executeTakeFirst();
        if (!parent) return false;
        const row = await trx.updateTable("retention_purge_objects")
          .set({
            state: "running", attempt_count: sql`attempt_count + 1`,
            lease_owner: opts.workerId, lease_generation: opts.generation,
            lease_expires_at: parent.lease_expires_at, next_attempt_at: null,
            last_attempt_at: opts.now, updated_at: opts.now,
          })
          .where("id", "=", opts.objectId).where("purge_job_id", "=", opts.purgeJobId)
          .where("state", "in", ["pending", "retryable_failed"])
          .$call(returnAll).executeTakeFirst();
        return !!row;
      });
    },

    async ackRetentionPurgeObjectSuccess(opts: {
      objectId: string; workerId: string; generation: number; now: Date;
    }): Promise<boolean> {
      validateRetentionWorkerId(opts.workerId);
      validateRetentionGeneration(opts.generation);
      validateRetentionDate(opts.now, "now");
      const row = await db.updateTable("retention_purge_objects")
        .set({
          state: "succeeded", succeeded_at: opts.now, completed_at: opts.now,
          lease_owner: null, lease_expires_at: null, next_attempt_at: null,
          last_error: null, updated_at: opts.now,
        })
        .where("id", "=", opts.objectId).where("state", "=", "running")
        .where("lease_owner", "=", opts.workerId).where("lease_generation", "=", opts.generation)
        .where("lease_expires_at", ">", opts.now)
        .$call(returnAll).executeTakeFirst();
      return !!row;
    },

    async ackRetentionPurgeObjectFailure(opts: {
      objectId: string;
      workerId: string;
      generation: number;
      now: Date;
      state: "retryable_failed" | "terminal_failed";
      nextAttemptAt: Date | null;
      error: unknown;
    }): Promise<boolean> {
      validateRetentionWorkerId(opts.workerId);
      validateRetentionGeneration(opts.generation);
      validateRetentionDate(opts.now, "now");
      if (opts.state === "retryable_failed" && opts.nextAttemptAt) {
        validateRetentionDate(opts.nextAttemptAt, "nextAttemptAt");
      }
      if (opts.state === "retryable_failed" && !opts.nextAttemptAt) {
        throw new RangeError("nextAttemptAt is required for retryable_failed");
      }
      const row = await db.updateTable("retention_purge_objects")
        .set({
          state: opts.state,
          next_attempt_at: opts.state === "terminal_failed" ? null : opts.nextAttemptAt,
          last_error: sanitizeRetentionError(opts.error),
          completed_at: opts.state === "terminal_failed" ? opts.now : null,
          lease_owner: null, lease_expires_at: null, updated_at: opts.now,
        })
        .where("id", "=", opts.objectId).where("state", "=", "running")
        .where("lease_owner", "=", opts.workerId).where("lease_generation", "=", opts.generation)
        .where("lease_expires_at", ">", opts.now)
        .$call(returnAll).executeTakeFirst();
      return !!row;
    },

    async finishRetentionPurgeJob(opts: {
      purgeJobId: string;
      workerId: string;
      generation: number;
      now: Date;
      audit: AuditWritePayload;
      remediatedDrift?: boolean;
    }): Promise<RetentionPurgeState | null> {
      validateRetentionWorkerId(opts.workerId);
      validateRetentionGeneration(opts.generation);
      validateRetentionDate(opts.now, "now");
      return withOwnTransaction(db, async (trx) => {
        const parent = await trx.updateTable("retention_purge_jobs")
          .set({ updated_at: opts.now })
          .where("id", "=", opts.purgeJobId).where("state", "=", "running")
          .where("lease_owner", "=", opts.workerId).where("lease_generation", "=", opts.generation)
          .where("lease_expires_at", ">", opts.now)
          .$call(returnAll).executeTakeFirst();
        if (!parent) return null;
        // Lock the conversion row through requirement revalidation and final
        // marker stamping. Production sidecar mutations take this same parent
        // lock before child DML, so they either commit first and are observed
        // below or wait until the marker makes path registration ineligible.
        const conversionLock = await trx.updateTable("conversion_jobs")
          .set({ updated_at: sql`updated_at` })
          .where("id", "=", parent.conversion_job_id)
          .executeTakeFirst();
        if (Number(conversionLock.numUpdatedRows ?? 0) === 0) {
          throw new Error("Retention finalization conversion row is missing");
        }
        const conversion = await trx.selectFrom("conversion_jobs").selectAll()
          .where("id", "=", parent.conversion_job_id).executeTakeFirstOrThrow();
        if (await hasActiveRetentionSidecarWork(trx, parent.conversion_job_id)) {
          await trx.updateTable("retention_purge_jobs").set({
            state: "retryable_failed",
            next_attempt_at: new Date(opts.now.getTime() + 60_000),
            last_error: "Sidecar processing is still active",
            completed_at: null,
            lease_owner: null,
            lease_expires_at: null,
            updated_at: opts.now,
          }).where("id", "=", opts.purgeJobId).execute();
          return "retryable_failed";
        }
        const currentRequirements = await collectRetentionRequirements(
          trx,
          parent.conversion_job_id,
          conversion,
        );
        const objects = await trx.selectFrom("retention_purge_objects").selectAll()
          .where("purge_job_id", "=", opts.purgeJobId).execute();
        const ledgerKeys = new Set(objects.map((o) => o.object_key));
        const missing = currentRequirements.filter((r) => !ledgerKeys.has(r.objectKey));
        if (missing.length > 0) {
          await trx.insertInto("retention_purge_objects").values(missing.map((requirement) => ({
            purge_job_id: opts.purgeJobId,
            object_key: requirement.objectKey,
            object_kind: requirement.objectKind,
          }))).execute();
          await trx.updateTable("retention_purge_jobs").set({
            state: "retryable_failed",
            next_attempt_at: opts.now,
            last_error: "Required object set expanded during finalization",
            completed_at: null,
            lease_owner: null,
            lease_expires_at: null,
            updated_at: opts.now,
          }).where("id", "=", opts.purgeJobId).execute();
          return "retryable_failed";
        }

        const terminal = objects.find((o) => o.state === "terminal_failed");
        const unfinished = objects.filter((o) => o.state !== "succeeded");
        if (terminal || unfinished.length > 0) {
          const due = unfinished.map((o) => o.next_attempt_at).filter(Boolean) as Date[];
          const next = due.length ? new Date(Math.min(...due.map((d) => new Date(d as any).getTime()))) : opts.now;
          const state: RetentionPurgeState = terminal ? "terminal_failed" : "retryable_failed";
          await trx.updateTable("retention_purge_jobs").set({
            state, next_attempt_at: terminal ? null : next,
            last_error: terminal?.last_error ?? unfinished.find((o) => o.last_error)?.last_error ?? null,
            completed_at: terminal ? opts.now : null,
            lease_owner: null, lease_expires_at: null, updated_at: opts.now,
          }).where("id", "=", opts.purgeJobId).execute();
          return state;
        }

        // A reconciler found and re-deleted drift after the original honest
        // completion. The conversion marker remains historical evidence; do
        // not stamp it again and do not mint a second audit event.
        if (conversion.blobs_purged_at) {
          await trx.updateTable("retention_purge_jobs").set({
            state: "succeeded", completed_at: opts.now, next_attempt_at: null,
            lease_owner: null, lease_expires_at: null, last_error: null,
            reconciliation_state: opts.remediatedDrift ? "confirmed_absent" : parent.reconciliation_state,
            reconciled_at: opts.remediatedDrift ? opts.now : parent.reconciled_at,
            updated_at: opts.now,
          }).where("id", "=", opts.purgeJobId).execute();
          return "succeeded";
        }

        await trx.updateTable("pbix_postprocess_jobs").set({
          validated_pbix_path: null,
        } as any).where("job_id", "=", parent.conversion_job_id).execute();
        await trx.updateTable("visual_fidelity_pages").set({
          render_object_key: null, baseline_object_key: null, heatmap_object_key: null,
        } as any).where("job_id", "=", parent.conversion_job_id).execute();

        const marked = await trx.updateTable("conversion_jobs").set({
          blobs_purged_at: opts.now, output_file_path: null,
          envelope_kek_provider: null, envelope_kek_version: null, envelope_iv: null,
          envelope_auth_tag: null, envelope_wrapped_dek: null,
          envelope_plain_size_bytes: null, updated_at: opts.now,
        } as any).where("id", "=", parent.conversion_job_id)
          .where("blobs_purged_at", "is", null).where("status", "in", ["completed", "failed"])
          .executeTakeFirst();
        if (Number(marked.numUpdatedRows ?? 0) === 0) {
          throw new Error("Retention finalization lost conversion eligibility");
        }
        await trx.updateTable("retention_purge_jobs").set({
          state: "succeeded", completed_at: opts.now, next_attempt_at: null,
          lease_owner: null, lease_expires_at: null, last_error: null, updated_at: opts.now,
        }).where("id", "=", opts.purgeJobId).execute();
        const details = opts.audit.details && typeof opts.audit.details === "object"
          ? opts.audit.details as Record<string, unknown> : {};
        await appendAuditLogsInTrx(trx as any, [{
          ...opts.audit,
          jobId: parent.conversion_job_id,
          details: { ...details, purgedJobIds: [parent.conversion_job_id], purgedCount: 1 },
        }]);
        return "succeeded";
      });
    },

    async listRetentionPurgeReconciliation(opts: {
      limit: number;
    }): Promise<Array<RetentionPurgeObject & {
      conversionJobId: string; jobName: string; parentState: RetentionPurgeState;
    }>> {
      const rows = await db.selectFrom("retention_purge_objects as o")
        .innerJoin("retention_purge_jobs as p", "p.id", "o.purge_job_id")
        .selectAll("o").select([
          "p.conversion_job_id", "p.state as parent_state", "p.job_name",
        ]).orderBy("o.reconciled_at", "asc").orderBy("o.id", "asc")
        .$call((q) => takeTop(q, retentionLimit(opts.limit, 200))).execute();
      return rows.map((r: any) => ({
        ...toRetentionObject(r),
        conversionJobId: r.conversion_job_id,
        jobName: r.job_name,
        parentState: r.parent_state,
      }));
    },

    async recordRetentionPurgeReconciliation(opts: {
      objectId: string;
      expectedState: RetentionPurgeState;
      result: Exclude<RetentionReconciliationState, "unchecked">;
      now: Date;
      error?: unknown;
    }): Promise<boolean> {
      validateRetentionDate(opts.now, "now");
      return withOwnTransaction(db, async (trx) => {
        const object = await trx.updateTable("retention_purge_objects").set({
          reconciliation_state: opts.result,
          reconciled_at: opts.now,
          reconciliation_error: opts.result === "unknown"
            ? sanitizeRetentionError(opts.error ?? "Unknown reconciliation result") : null,
          ...(opts.result === "drift_present" ? {
            state: sql<any>`CASE WHEN state = 'succeeded' THEN 'retryable_failed' ELSE state END`,
            next_attempt_at: sql<any>`CASE WHEN state = 'succeeded' THEN ${opts.now} ELSE next_attempt_at END`,
            completed_at: sql<any>`CASE WHEN state = 'succeeded' THEN NULL ELSE completed_at END`,
            lease_owner: sql<any>`CASE WHEN state = 'succeeded' THEN NULL ELSE lease_owner END`,
            lease_expires_at: sql<any>`CASE WHEN state = 'succeeded' THEN NULL ELSE lease_expires_at END`,
          } : {}),
          updated_at: opts.now,
        }).where("id", "=", opts.objectId)
          .where("state", "=", opts.expectedState)
          .$call(returnAll).executeTakeFirst();
        if (!object) return false;
        const siblingStates = await trx.selectFrom("retention_purge_objects")
          .select("reconciliation_state").where("purge_job_id", "=", object.purge_job_id).execute();
        const values = siblingStates.map((r) => r.reconciliation_state);
        const parentReconciliation: RetentionReconciliationState =
          values.includes("drift_present") ? "drift_present"
            : values.includes("unknown") ? "unknown"
              : values.length > 0 && values.every((s) => s === "confirmed_absent")
                ? "confirmed_absent" : "unchecked";
        await trx.updateTable("retention_purge_jobs").set({
          reconciliation_state: parentReconciliation,
          reconciled_at: opts.now,
          updated_at: opts.now,
          ...(opts.result === "drift_present" && object.succeeded_at ? {
            state: "retryable_failed" as const, next_attempt_at: opts.now, completed_at: null,
            lease_owner: null, lease_expires_at: null,
          } : {}),
        }).where("id", "=", object.purge_job_id).execute();
        return true;
      });
    },

    async startRetentionPurgeSweep(opts: {
      workerId: string;
      now: Date;
    }): Promise<RetentionPurgeSweep> {
      validateRetentionWorkerId(opts.workerId);
      validateRetentionDate(opts.now, "now");
      const row = await db.insertInto("retention_purge_sweeps").values({
        worker_id: opts.workerId,
        started_at: opts.now,
      }).$call(returnAll).executeTakeFirstOrThrow();
      return toRetentionSweep(row);
    },

    async finishRetentionPurgeSweep(opts: {
      sweepId: string;
      workerId: string;
      now: Date;
      status: "succeeded" | "failed";
      discoveredJobs: number;
      claimedJobs: number;
      deletedObjects: number;
      retryableFailures: number;
      terminalFailures: number;
      reconciliationDrift: number;
      reconciliationUnknown: number;
      error?: unknown;
    }): Promise<RetentionPurgeSweep | null> {
      validateRetentionWorkerId(opts.workerId);
      validateRetentionDate(opts.now, "now");
      const counts = [
        opts.discoveredJobs, opts.claimedJobs, opts.deletedObjects,
        opts.retryableFailures, opts.terminalFailures,
        opts.reconciliationDrift, opts.reconciliationUnknown,
      ];
      if (counts.some((n) => !Number.isSafeInteger(n) || n < 0)) {
        throw new RangeError("sweep counts must be non-negative safe integers");
      }
      const row = await db.updateTable("retention_purge_sweeps").set({
        completed_at: opts.now,
        status: opts.status,
        discovered_jobs: opts.discoveredJobs,
        claimed_jobs: opts.claimedJobs,
        deleted_objects: opts.deletedObjects,
        retryable_failures: opts.retryableFailures,
        terminal_failures: opts.terminalFailures,
        reconciliation_drift: opts.reconciliationDrift,
        reconciliation_unknown: opts.reconciliationUnknown,
        last_error: opts.status === "failed"
          ? sanitizeRetentionError(opts.error ?? "Retention sweep failed") : null,
      }).where("id", "=", opts.sweepId)
        .where("worker_id", "=", opts.workerId)
        .where("status", "=", "running")
        .$call(returnAll).executeTakeFirst();
      return row ? toRetentionSweep(row) : null;
    },

    async getRetentionPurgeStatus(opts: { cutoff: Date; operatorLimit?: number }): Promise<{
      parentsByState: Record<RetentionPurgeState, number>;
      objectsByState: Record<RetentionPurgeState, number>;
      oldestUnfinishedEligibleAt: Date | null;
      nextAttemptAt: Date | null;
      lastSuccessfulAt: Date | null;
      driftCount: number;
      unknownCount: number;
      latestSweepAt: Date | null;
      latestSuccessfulSweepAt: Date | null;
      latestSweep: RetentionPurgeSweep | null;
      operatorItems: Array<Record<string, unknown>>;
    }> {
      validateRetentionDate(opts.cutoff, "cutoff");
      const states: RetentionPurgeState[] = ["pending", "running", "succeeded", "retryable_failed", "terminal_failed"];
      const [parentGroups, objectGroups, summary, reconciliation, items, latestSweep, latestSuccessfulSweep] = await Promise.all([
        db.selectFrom("retention_purge_jobs").select(["state", sql<number>`COUNT(*)`.as("count")]).groupBy("state").execute(),
        db.selectFrom("retention_purge_objects").select(["state", sql<number>`COUNT(*)`.as("count")]).groupBy("state").execute(),
        db.selectFrom("retention_purge_jobs").select([
          sql<Date>`MIN(CASE WHEN state NOT IN ('succeeded','terminal_failed') AND eligible_at < ${opts.cutoff} THEN eligible_at END)`.as("oldest"),
          sql<Date>`MIN(CASE WHEN state IN ('pending','retryable_failed') THEN next_attempt_at END)`.as("next_at"),
          sql<Date>`MAX(CASE WHEN state = 'succeeded' THEN completed_at END)`.as("last_success"),
        ]).executeTakeFirstOrThrow(),
        db.selectFrom("retention_purge_objects").select([
          sql<number>`SUM(CASE WHEN reconciliation_state = 'drift_present' THEN 1 ELSE 0 END)`.as("drift_count"),
          sql<number>`SUM(CASE WHEN reconciliation_state = 'unknown' THEN 1 ELSE 0 END)`.as("unknown_count"),
        ]).executeTakeFirstOrThrow(),
        db.selectFrom("retention_purge_objects as o")
          .innerJoin("retention_purge_jobs as p", "p.id", "o.purge_job_id")
          .select([
            "p.conversion_job_id as job_id", "p.job_name", "o.object_kind",
            "o.state", "o.reconciliation_state", "o.attempt_count", "o.lease_owner",
            "o.lease_expires_at", "o.next_attempt_at", "o.last_error",
          ])
          .where((eb) => eb.or([
            eb("o.state", "in", ["running", "retryable_failed", "terminal_failed"]),
            eb("o.reconciliation_state", "=", "drift_present"),
          ])).orderBy("o.updated_at", "desc")
          .$call((q) => takeTop(q, Math.max(1, Math.min(200, opts.operatorLimit ?? 50)))).execute(),
        db.selectFrom("retention_purge_sweeps").selectAll()
          .orderBy("started_at", "desc").orderBy("id", "desc")
          .$call((q) => takeTop(q, 1)).executeTakeFirst(),
        db.selectFrom("retention_purge_sweeps").select("completed_at")
          .where("status", "=", "succeeded")
          .orderBy("completed_at", "desc").orderBy("id", "desc")
          .$call((q) => takeTop(q, 1)).executeTakeFirst(),
      ]);
      const counts = (rows: any[]) => Object.fromEntries(states.map((state) => [
        state, Number(rows.find((r) => r.state === state)?.count ?? 0),
      ])) as Record<RetentionPurgeState, number>;
      return {
        parentsByState: counts(parentGroups), objectsByState: counts(objectGroups),
        oldestUnfinishedEligibleAt: summary.oldest ?? null,
        nextAttemptAt: summary.next_at ?? null, lastSuccessfulAt: summary.last_success ?? null,
        driftCount: Number(reconciliation.drift_count ?? 0),
        unknownCount: Number(reconciliation.unknown_count ?? 0),
        latestSweepAt: latestSweep?.started_at ?? null,
        latestSuccessfulSweepAt: latestSuccessfulSweep?.completed_at ?? null,
        latestSweep: latestSweep ? toRetentionSweep(latestSweep) : null,
        operatorItems: items.map((r) => ({
          jobId: r.job_id, jobName: r.job_name, objectKind: r.object_kind,
          state: r.state, reconciliationState: r.reconciliation_state,
          attempts: Number(r.attempt_count), leaseOwner: r.lease_owner,
          leaseExpiresAt: r.lease_expires_at, nextAttemptAt: r.next_attempt_at,
          lastError: r.last_error == null ? null : sanitizeRetentionError(r.last_error),
        })),
      };
    },

    /**
     * Task #293 — PHI retention sweep, read side. Lists terminal jobs
     * (`completed`/`failed`) whose retention window has lapsed
     * (`COALESCE(completed_at, updated_at) < cutoff`) and whose blobs have
     * not yet been purged, oldest first, together with every object path
     * the sweep must delete: the job's own source + output blobs plus the
     * child artifacts (PBIX postprocess output / validated PBIX, visual
     * fidelity PBIX output, captured visual baselines, and per-page
     * render/baseline/heatmap images). NOT NULL path columns are retained as
     * locator evidence after deletion, but their referenced blobs are still
     * mandatory members of this deletion set. Read-only — the
     * sweep deletes blobs first and only then calls
     * `markJobsBlobsPurged` for the jobs whose deletions ALL succeeded.
     */
    async listRetentionCandidates(opts: {
      cutoff: Date;
      limit: number;
    }): Promise<RetentionCandidate[]> {
      const n = Math.max(1, Math.floor(opts.limit));
      const jobs = await db
        .selectFrom("conversion_jobs")
        .select([
          "id",
          "name",
          "source_file_path",
          "output_file_path",
          "completed_at",
          "updated_at",
        ])
        .where("status", "in", ["completed", "failed"])
        .where("blobs_purged_at", "is", null)
        .where(sql<SqlBool>`COALESCE(completed_at, updated_at) < ${opts.cutoff}`)
        .orderBy(sql`COALESCE(completed_at, updated_at)`, "asc")
        // Unique tiebreaker so equal-timestamp rows never shuffle between
        // batches (same rationale as getConversionJobs pagination).
        .orderBy("id", "asc")
        .$call((q) => takeTop(q, n))
        .execute();
      if (jobs.length === 0) return [];
      const ids = jobs.map((j) => j.id);
      const [pbixRows, fidelityRows, baselineRows, pageRows] = await Promise.all([
        db.selectFrom("pbix_postprocess_jobs")
          .select(["job_id", "output_file_path", "validated_pbix_path"])
          .where("job_id", "in", ids).execute(),
        db.selectFrom("visual_fidelity_jobs")
          .select(["job_id", "output_file_path"]).where("job_id", "in", ids).execute(),
        db.selectFrom("visual_baselines")
          .select(["job_id", "image_object_key"]).where("job_id", "in", ids).execute(),
        db.selectFrom("visual_fidelity_pages")
          .select(["job_id", "render_object_key", "baseline_object_key", "heatmap_object_key"])
          .where("job_id", "in", ids).execute(),
      ]);
      const childPaths = new Map<string, string[]>();
      const push = (jobId: string, p: string | null | undefined) => {
        if (!p) return;
        const arr = childPaths.get(jobId);
        if (arr) arr.push(p);
        else childPaths.set(jobId, [p]);
      };
      for (const r of pbixRows) {
        push(r.job_id, r.output_file_path);
        push(r.job_id, r.validated_pbix_path);
      }
      for (const r of fidelityRows) push(r.job_id, r.output_file_path);
      for (const r of baselineRows) push(r.job_id, r.image_object_key);
      for (const r of pageRows) {
        push(r.job_id, r.render_object_key);
        push(r.job_id, r.baseline_object_key);
        push(r.job_id, r.heatmap_object_key);
      }
      return jobs.map((j) => {
        const paths = new Set<string>();
        if (j.source_file_path) paths.add(j.source_file_path);
        if (j.output_file_path) paths.add(j.output_file_path);
        for (const p of childPaths.get(j.id) ?? []) paths.add(p);
        return {
          jobId: j.id,
          name: j.name,
          terminalAt: (j.completed_at ?? j.updated_at ?? null) as Date | null,
          paths: Array.from(paths),
        };
      });
    },

    /**
     * Task #293 compatibility-only legacy write path (deprecated). The
     * migration-0062 conversion trigger is the mixed-version deployment
     * boundary: old sweepers may delete idempotently, but cannot claim
     * completion; new workers recover from the durable ledger.
     *
     * ONE transaction that:
     *
     *   1. Stamps `blobs_purged_at` and nulls `output_file_path` +
     *      `envelope_*` on the given jobs — but ONLY rows that are still
     *      terminal and not already purged (idempotent under concurrent
     *      sweeps; a second sweep marks zero rows and writes no audit row).
     *      `source_file_path` is deliberately retained (non-PHI UUID path,
     *      documented on the schema).
     *   2. Nulls the child PHI artifact pointers whose blobs the sweep just
     *      deleted: `pbix_postprocess_jobs.validated_pbix_path` and the
     *      three `visual_fidelity_pages` object keys. (Their NOT NULL
     *      `output_file_path` mirrors the job's own retained UUID path.)
     *   3. Appends ONE SHA-256-chained `retention_purged` audit row for the
     *      batch, with the actually-marked job ids merged into `details`.
     *
     * MUST be called only for jobs whose blob deletions ALL succeeded —
     * the DB is marked purged strictly AFTER storage says the PHI is gone,
     * never before. Returns the ids actually marked.
     */
    async markJobsBlobsPurged(args: {
      jobIds: string[];
      audit: AuditWritePayload;
    }): Promise<string[]> {
      const { jobIds, audit } = args;
      if (jobIds.length === 0) return [];
      return await withOwnTransaction(db, async (trx) => {
        const now = new Date();
        const safeIds: string[] = [];
        for (const jobId of Array.from(new Set(jobIds)).sort()) {
          const parent = await trx.selectFrom("retention_purge_jobs")
            .select("id").where("conversion_job_id", "=", jobId).executeTakeFirst();
          if (!parent) continue;
          const parentLock = await trx.updateTable("retention_purge_jobs")
            .set({ updated_at: sql`updated_at` }).where("id", "=", parent.id)
            .executeTakeFirst();
          if (Number(parentLock.numUpdatedRows ?? 0) === 0) continue;
          const locked = await trx.updateTable("conversion_jobs")
            .set({ updated_at: sql`updated_at` })
            .where("id", "=", jobId)
            .where("blobs_purged_at", "is", null)
            .where("status", "in", ["completed", "failed"])
            .executeTakeFirst();
          if (Number(locked.numUpdatedRows ?? 0) === 0) continue;
          if (await hasActiveRetentionSidecarWork(trx, jobId)) {
            await trx.updateTable("retention_purge_jobs").set({
              state: "retryable_failed",
              next_attempt_at: new Date(now.getTime() + 60_000),
              last_error: "Sidecar processing is still active",
              completed_at: null,
              lease_owner: null,
              lease_expires_at: null,
              updated_at: now,
            }).where("conversion_job_id", "=", jobId).execute();
            continue;
          }
          const conversion = await trx.selectFrom("conversion_jobs")
            .select(["source_file_path", "output_file_path"])
            .where("id", "=", jobId).executeTakeFirstOrThrow();
          const objects = await trx.selectFrom("retention_purge_objects")
            .select(["object_key", "state"]).where("purge_job_id", "=", parent.id).execute();
          if (objects.some((object) => object.state !== "succeeded")) continue;
          const keys = new Set(objects.map((object) => object.object_key));
          const requirements = await collectRetentionRequirements(trx, jobId, conversion);
          if (!requirements.every((requirement) => keys.has(requirement.objectKey))) continue;
          safeIds.push(jobId);
        }
        if (safeIds.length === 0) return [];
        await trx.updateTable("pbix_postprocess_jobs").set({
          validated_pbix_path: null,
        } as any).where("job_id", "in", safeIds).execute();
        await trx.updateTable("visual_fidelity_pages").set({
          render_object_key: null, baseline_object_key: null, heatmap_object_key: null,
        } as any).where("job_id", "in", safeIds).execute();
        const markedIds: string[] = [];
        for (const jobId of safeIds) {
          const result = await trx.updateTable("conversion_jobs")
            .set({
              blobs_purged_at: now,
              output_file_path: null,
              envelope_kek_provider: null,
              envelope_kek_version: null,
              envelope_iv: null,
              envelope_auth_tag: null,
              envelope_wrapped_dek: null,
              envelope_plain_size_bytes: null,
              updated_at: now,
            } as any)
            .where("id", "=", jobId)
            .where("blobs_purged_at", "is", null)
            .where("status", "in", ["completed", "failed"])
            .executeTakeFirst();
          if (Number(result.numUpdatedRows ?? 0) > 0) markedIds.push(jobId);
        }
        if (markedIds.length === 0) return [];

        const baseDetails =
          audit.details && typeof audit.details === "object"
            ? (audit.details as Record<string, unknown>)
            : {};
        await appendAuditLogsInTrx(trx as any, [
          {
            ...audit,
            details: {
              ...baseDetails,
              purgedJobIds: markedIds,
              purgedCount: markedIds.length,
            },
          },
        ]);
        return markedIds;
      });
    },

    /**
     * Task #293 — read-only counts for the admin retention card.
     * `cutoff: null` means retention is disabled (eligible = 0 by
     * definition — nothing will be purged).
     */
    async getRetentionCounts(opts: {
      cutoff: Date | null;
    }): Promise<{ terminalJobs: number; purgedJobs: number; eligibleJobs: number }> {
      const eligibleExpr = opts.cutoff
        ? sql`SUM(CASE WHEN status IN ('completed','failed')
                        AND blobs_purged_at IS NULL
                        AND COALESCE(completed_at, updated_at) < ${opts.cutoff}
                       THEN 1 ELSE 0 END)`
        : sql`0`;
      const result = await sql<{
        terminal_jobs: number;
        purged_jobs: number;
        eligible_jobs: number;
      }>`
        SELECT
          SUM(CASE WHEN status IN ('completed','failed') THEN 1 ELSE 0 END) AS terminal_jobs,
          SUM(CASE WHEN blobs_purged_at IS NOT NULL THEN 1 ELSE 0 END) AS purged_jobs,
          ${eligibleExpr} AS eligible_jobs
        FROM conversion_jobs
      `.execute(db);
      const row = (result as any).rows?.[0] ?? {};
      return {
        terminalJobs: Number(row.terminal_jobs ?? 0),
        purgedJobs: Number(row.purged_jobs ?? 0),
        eligibleJobs: Number(row.eligible_jobs ?? 0),
      };
    },
  };
}
