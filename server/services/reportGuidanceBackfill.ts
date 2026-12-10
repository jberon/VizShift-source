/**
 * Task #389 — backfill Origin (provenance) + producer-aware guidance onto
 * conversion reports created before the Task #388 upgrade.
 *
 * Reports stamped earlier carry an `mFidelity` block without per-table
 * `provenance` (the UI renders an em-dash) and only generic placeholder
 * notes — or, for the oldest jobs, no `mFidelity` block at all. Teams with a
 * large job history would otherwise have to re-run every conversion to see
 * the Origin column and producer-aware guidance.
 *
 * This service re-runs the SAME fidelity analysis the worker runs today —
 * never a parallel re-implementation — choosing provenance exactly the way
 * the worker's arrival paths do:
 *
 *   * `qvdMetadata.loadScript` present  → `analyzeLoadScriptFidelity`
 *     (stamps `in_app_load`), mirroring the QVW/QVF path.
 *   * bare `.qvd` source file with parsed fields → `analyzeStatementsFidelity`
 *     over the synthesized statement (stamps `standalone_upload`), mirroring
 *     the pure-QVD path, with the stored header creator driving
 *     `produced_by_app` guidance.
 *
 * Honesty note: the re-analysis consults the CURRENT QVD registry, exactly
 * like the on-demand download path (`/api/download/:id` re-emits M with the
 * live registry), so the refreshed block describes what a download today
 * actually produces — it never claims more than the emitter would emit.
 *
 * Contract (task requirements):
 *   * idempotent — a report whose tables all carry provenance is skipped, so
 *     re-running the backfill converges to zero updates;
 *   * skips active jobs — only terminal statuses are touched, and each
 *     candidate is re-read immediately before writing;
 *   * audited — one `data_sources_discovered` row per updated job
 *     (`op: "report_guidance_backfilled"`, same action the worker writes when
 *     it performs this analysis) plus one run-summary row
 *     (`op: "report_guidance_backfill_summary"`).
 */
import type {
  ConversionJob,
  ConversionReport,
  InsertAuditLog,
  JobStatus,
} from "@shared/schema";
import {
  analyzeLoadScriptFidelity,
  analyzeStatementsFidelity,
  synthesizeQvdStatement,
  type MFidelitySummary,
  type QvdTableProvenance,
} from "../conversion";
import type {
  QvdRegistryLookup,
  QvdMaterializedLookup,
} from "./powerQueryEmitter";
import { qvdLookupCtxForJob } from "./qvdRegistryLookup";
import {
  enrichQvdPlaceholderGuidance,
  type QvdGuidanceStorage,
} from "./qvdProvenance";

/**
 * Statuses a worker can no longer be writing report state for. Anything else
 * ("pending", "claimed", "parsing", "converting", "generating") is active —
 * its report is owned by the worker and must not be raced.
 */
const TERMINAL_STATUSES: ReadonlySet<JobStatus> = new Set<JobStatus>([
  "completed",
  "completed_unverified",
  "failed",
]);

/** Page size for the scan — bounds memory (reports embed load scripts). */
const SCAN_PAGE_SIZE = 200;

/** Structural slice of the storage layer the backfill needs (unit-testable). */
export interface ReportGuidanceBackfillStorage extends QvdGuidanceStorage {
  getConversionJobs(opts?: {
    limit?: number;
    offset?: number;
  }): Promise<ConversionJob[]>;
  getConversionJob(id: string): Promise<ConversionJob | undefined>;
  updateConversionJob(
    id: string,
    updates: Partial<ConversionJob>,
  ): Promise<ConversionJob | undefined>;
  createAuditLog(entry: InsertAuditLog): Promise<unknown>;
}

export type BackfillClassification =
  /** No conversion report stored — nothing to re-analyze. */
  | { kind: "no_report" }
  /** No load script AND not a bare .qvd with parsed fields — the worker
   *  would not have produced an mFidelity block either; leave untouched. */
  | { kind: "no_analyzable_source" }
  /** Every analyzed table already carries provenance (post-#388 or already
   *  backfilled), or the stored analysis legitimately found zero tables. */
  | { kind: "up_to_date" }
  | { kind: "needs_backfill"; origin: QvdTableProvenance };

/**
 * Decide whether a job's stored report needs the provenance/guidance
 * backfill, and which arrival path applies. Mirrors the worker's own
 * gating: load script present wins (QVW/QVF path); otherwise a bare `.qvd`
 * source file with at least one parsed field takes the pure-QVD path.
 */
export function classifyReportForBackfill(
  job: Pick<ConversionJob, "sourceFileName" | "fieldCount" | "conversionReport">,
): BackfillClassification {
  const report = job.conversionReport;
  if (!report || typeof report !== "object") return { kind: "no_report" };

  const loadScript = report.qvdMetadata?.loadScript;
  let origin: QvdTableProvenance | null = null;
  if (typeof loadScript === "string" && loadScript.trim()) {
    origin = "in_app_load";
  } else {
    const fieldCount = report.qvdMetadata?.fieldCount ?? job.fieldCount ?? 0;
    if (/\.qvd$/i.test(job.sourceFileName ?? "") && fieldCount > 0) {
      origin = "standalone_upload";
    }
  }
  if (!origin) return { kind: "no_analyzable_source" };

  const m = report.mFidelity;
  if (m && Array.isArray(m.tables)) {
    // Zero analyzed tables: re-analysis of the same source yields the same
    // emptiness — nothing to stamp, and skipping keeps the run idempotent.
    if (m.tables.length === 0) return { kind: "up_to_date" };
    if (m.tables.every((t) => !!t.provenance)) return { kind: "up_to_date" };
  }
  return { kind: "needs_backfill", origin };
}

export interface ReportGuidanceBackfillOptions {
  storage: ReportGuidanceBackfillStorage;
  /** Max reports to (re)write in this invocation. Default 1000, cap 10000. */
  limit?: number;
  /** Scan and classify only — no report writes, no per-job audit rows. */
  dryRun?: boolean;
  /** Actor attribution recorded in the audit details (user id or "cli"). */
  triggeredBy?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  /**
   * Registry lookup injection for tests. When absent, the live lookups are
   * built once per run; a registry build failure ABORTS the run, because
   * analyzing without the registry would silently downgrade registry-bound
   * rows back to placeholder.
   */
  lookups?: {
    qvdLookup?: QvdRegistryLookup;
    materializedLookup?: QvdMaterializedLookup | null;
  };
  /** Progress/log sink — defaults to console.log; tests can silence it. */
  log?: (line: string) => void;
}

export interface ReportGuidanceBackfillResult {
  dryRun: boolean;
  /** Jobs examined by the scan (all pages, all statuses). */
  scanned: number;
  /** Reports rewritten with a fresh mFidelity block (or that would be, on dry run). */
  updated: number;
  /** Placeholder QVD rows that received producer-aware guidance across all updates. */
  guidanceEnriched: number;
  /** Non-terminal jobs left untouched (a worker may still own their report). */
  skippedActive: number;
  /** Reports already carrying provenance on every table. */
  skippedUpToDate: number;
  /** Jobs with no report or no analyzable source (worker would emit nothing either). */
  skippedIneligible: number;
  /** Candidates whose re-analysis or persist failed (logged; run continues). */
  failed: number;
  /** True when the scan stopped early because `limit` candidates were processed. */
  limitReached: boolean;
}

/**
 * Run the backfill. Never throws for a single bad report — per-job failures
 * are counted and logged so one corrupt row cannot strand the rest of the
 * estate's history.
 */
export async function runReportGuidanceBackfill(
  opts: ReportGuidanceBackfillOptions,
): Promise<ReportGuidanceBackfillResult> {
  const { storage } = opts;
  const limit = Math.max(1, Math.min(opts.limit ?? 1000, 10_000));
  const dryRun = opts.dryRun ?? false;
  const log = opts.log ?? ((line: string) => console.log(line));

  let qvdLookup: QvdRegistryLookup | undefined;
  let materializedLookup: QvdMaterializedLookup | null;
  if (opts.lookups) {
    qvdLookup = opts.lookups.qvdLookup;
    materializedLookup = opts.lookups.materializedLookup ?? null;
  } else {
    // Same lookups the worker builds per conversion. Registry failure is
    // fatal by design (see doc above); the materialized lookup stays
    // best-effort exactly like the worker path.
    const { buildQvdLookup } = await import("./qvdRegistryLookup");
    qvdLookup = await buildQvdLookup();
    const { buildMaterializedQvdLookup } = await import(
      "./qvdMaterializedRegistry"
    );
    materializedLookup = await buildMaterializedQvdLookup().catch(() => null);
  }

  // On a dry run the guidance enrichment must not write either — the
  // producer path re-mines registry suggestions (an idempotent insert on a
  // real run). Counts are unaffected: a suppressed fresh mine downgrades
  // `suggestion_pending` to `produced_by_job`, which enriches all the same.
  const guidanceStorage: QvdGuidanceStorage = dryRun
    ? { ...storage, bulkInsertQvdRegistrySuggestions: async () => [] }
    : storage;

  const result: ReportGuidanceBackfillResult = {
    dryRun,
    scanned: 0,
    updated: 0,
    guidanceEnriched: 0,
    skippedActive: 0,
    skippedUpToDate: 0,
    skippedIneligible: 0,
    failed: 0,
    limitReached: false,
  };

  let processed = 0;
  let offset = 0;
  scan: for (;;) {
    const page = await storage.getConversionJobs({
      limit: SCAN_PAGE_SIZE,
      offset,
    });
    if (page.length === 0) break;
    for (const scannedJob of page) {
      result.scanned++;
      if (!TERMINAL_STATUSES.has(scannedJob.status)) {
        result.skippedActive++;
        continue;
      }
      const cls = classifyReportForBackfill(scannedJob);
      if (cls.kind === "up_to_date") {
        result.skippedUpToDate++;
        continue;
      }
      if (cls.kind !== "needs_backfill") {
        result.skippedIneligible++;
        continue;
      }
      if (processed >= limit) {
        result.limitReached = true;
        break scan;
      }
      processed++;
      try {
        await backfillOneJob(scannedJob.id, {
          storage,
          guidanceStorage,
          qvdLookup,
          materializedLookup,
          dryRun,
          triggeredBy: opts.triggeredBy ?? null,
          ipAddress: opts.ipAddress ?? null,
          userAgent: opts.userAgent ?? null,
          result,
        });
      } catch (err) {
        result.failed++;
        log(
          `[report-guidance-backfill] job ${scannedJob.id} failed: ${(err as Error).message}`,
        );
      }
    }
    if (page.length < SCAN_PAGE_SIZE) break;
    offset += page.length;
  }

  // Run summary is always audited — triggering a backfill (even a dry run)
  // is an admin action worth a trace.
  await storage.createAuditLog({
    action: "data_sources_discovered",
    details: {
      op: "report_guidance_backfill_summary",
      dryRun,
      limit,
      scanned: result.scanned,
      updated: result.updated,
      guidanceEnriched: result.guidanceEnriched,
      skippedActive: result.skippedActive,
      skippedUpToDate: result.skippedUpToDate,
      skippedIneligible: result.skippedIneligible,
      failed: result.failed,
      limitReached: result.limitReached,
      triggeredBy: opts.triggeredBy ?? null,
    },
    ipAddress: opts.ipAddress ?? null,
    userAgent: opts.userAgent ?? null,
  });

  log(
    `[report-guidance-backfill] scanned=${result.scanned} updated=${result.updated} ` +
      `guidance=${result.guidanceEnriched} activeSkipped=${result.skippedActive} ` +
      `upToDate=${result.skippedUpToDate} ineligible=${result.skippedIneligible} ` +
      `failed=${result.failed}${dryRun ? " (dry run)" : ""}`,
  );

  return result;
}

async function backfillOneJob(
  jobId: string,
  deps: {
    storage: ReportGuidanceBackfillStorage;
    guidanceStorage: QvdGuidanceStorage;
    qvdLookup: QvdRegistryLookup | undefined;
    materializedLookup: QvdMaterializedLookup | null;
    dryRun: boolean;
    triggeredBy: string | null;
    ipAddress: string | null;
    userAgent: string | null;
    result: ReportGuidanceBackfillResult;
  },
): Promise<void> {
  // Re-read immediately before writing: the scan page may be seconds old and
  // a requeue could have flipped the job back to an active status, or the
  // worker could have re-stamped the report since. The fresh row is both the
  // race guard and the analysis input.
  const job = await deps.storage.getConversionJob(jobId);
  if (!job) return;
  if (!TERMINAL_STATUSES.has(job.status)) {
    deps.result.skippedActive++;
    return;
  }
  const cls = classifyReportForBackfill(job);
  if (cls.kind === "up_to_date") {
    deps.result.skippedUpToDate++;
    return;
  }
  if (cls.kind !== "needs_backfill") {
    deps.result.skippedIneligible++;
    return;
  }

  const report = job.conversionReport as ConversionReport;
  let summary: MFidelitySummary;
  if (cls.origin === "in_app_load") {
    summary = analyzeLoadScriptFidelity(
      report.qvdMetadata?.loadScript,
      deps.qvdLookup,
      deps.materializedLookup ?? undefined,
    );
  } else {
    // Task #417 — a standalone upload's persisted content hash is identity
    // evidence: rebuild the lookup with it so hash-pinned mappings resolve
    // exactly as the worker's probe did (the shared per-run lookup has no
    // per-job fingerprint). Best-effort: on failure, fall back to the
    // shared lookup rather than failing the backfill of this job.
    let uploadLookup = deps.qvdLookup;
    const ctx = qvdLookupCtxForJob(job);
    if (ctx) {
      const { buildQvdLookup } = await import("./qvdRegistryLookup");
      uploadLookup = await buildQvdLookup(ctx).catch(() => deps.qvdLookup);
    }
    summary = analyzeStatementsFidelity(
      [
        synthesizeQvdStatement(
          report.qvdMetadata?.tableName || "Unknown",
          job.sourceFileName,
        ),
      ],
      uploadLookup,
      deps.materializedLookup ?? undefined,
      { provenance: "standalone_upload" },
    );
  }

  // Producer-aware guidance — best-effort by the same contract as the
  // worker: a failure here must never abort the provenance stamp itself.
  let guidanceEnriched = 0;
  try {
    guidanceEnriched = await enrichQvdPlaceholderGuidance(summary, {
      storage: deps.guidanceStorage,
      currentJobId: job.id,
      // The stored header creator drives `produced_by_app` on the
      // standalone path only — exactly like the worker's pure-QVD branch.
      // ("Unknown"/blank stamps produce no guidance; enforced downstream.)
      creatorApp:
        cls.origin === "standalone_upload"
          ? (report.qvdMetadata?.creator ?? null)
          : null,
    });
  } catch {
    guidanceEnriched = 0;
  }

  if (!deps.dryRun) {
    // Replace ONLY the mFidelity block; every other stamped section
    // (visuals, expression fidelity, time intelligence, overrides…) is the
    // original conversion's record and stays untouched.
    await deps.storage.updateConversionJob(job.id, {
      conversionReport: { ...report, mFidelity: summary },
    });
    await deps.storage.createAuditLog({
      jobId: job.id,
      action: "data_sources_discovered",
      details: {
        op: "report_guidance_backfilled",
        origin: cls.origin,
        tablesAnalyzed: summary.tables.length,
        real: summary.counts.real,
        placeholder: summary.counts.placeholder,
        manualReview: summary.counts.manualReview,
        guidanceEnriched,
        triggeredBy: deps.triggeredBy,
      },
      ipAddress: deps.ipAddress,
      userAgent: deps.userAgent,
    });
  }
  deps.result.updated++;
  deps.result.guidanceEnriched += guidanceEnriched;
}
