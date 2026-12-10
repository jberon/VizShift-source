/**
 * Task #64 — Auto re-queue past conversions when a new registry mapping
 * covers them.
 *
 * `findJobsAffectedByRegistryEntry(entry)` returns terminal jobs whose load
 * script touches a QVD basename matching the registry entry's
 * `filenamePattern` AND whose report stamped at least one placeholder
 * partition. Jobs already in an active pending/in-flight state are
 * excluded — analyst doesn't need to be told "we'll re-queue 47 jobs!" if
 * 12 are already running.
 *
 * Task #390 — both this scan and `findJobsStoringQvds` used to load EVERY
 * terminal job's conversion_report JSON and re-parse load scripts per call.
 * They now hit `job_qvd_index`, the per-job QVD fact table stamped inside
 * every conversion_report write (see server/storage/jobQvdIndexSync.ts and
 * server/services/jobQvdIndex.ts), so cost scales with matching rows, not
 * job history. Behavior is contract-identical to the legacy scans: same
 * extractors feed the index, `matchPattern` still runs in JS (zero
 * glob→SQL translation drift), newest completed producer still wins.
 *
 * `requeueJobsForRegistryEntry({entry, jobIds, priority})` flips the
 * matched rows back to `status='pending'` (preserving ownership /
 * `submitted_by`), clears worker_id + claimed_at, and preserves cumulative
 * attempt_count. Exhausted jobs are deliberately skipped.
 * sets the configured priority (defaults to `low` so admin-initiated
 * re-runs never starve fresh user uploads). The caller is responsible
 * for the per-admin rate cap (we expose `countRecentConversionRequeues`
 * for that — kept here so tests can mock it independently).
 */

import { sql } from "kysely";
import type { AppDatabase } from "../db";
import {
  executeTriggerSafeReturningOne,
  isMssql,
  returnAll,
  sqlUtcMinutesAgo,
} from "../db/sqlCompat";
import type {
  ConversionJob,
  QvdRegistryEntry,
  ConversionReport,
  Priority as JobPriority,
} from "@shared/schema";
import { matchPattern } from "../services/qvdRegistry";
import { pinContradicted } from "@shared/qvdPatternMatch";
import { MAX_CLAIM_ATTEMPTS } from "./jobs";
import { notifyJobAvailable } from "../worker/notifier";
import { incrementCounter } from "../metrics";
import { withOwnTransaction } from "./trxAware";

/** Statuses we consider "active" — never re-queue these. */
const ACTIVE_STATUSES = [
  "pending",
  "claimed",
  "parsing",
  "converting",
  "generating",
] as const;

export interface AffectedJob {
  jobId: string;
  jobName: string;
  status: string;
  matchedQvds: string[];
  placeholderCount: number;
  completedAt: Date | null;
  submittedBy: string | null;
}

export interface RequeueResult {
  requeued: ConversionJob[];
  /** Jobs requested but skipped because they were no longer eligible. */
  skipped: Array<{ jobId: string; reason: "active" | "exhausted" | "missing" | "no_match" }>;
}

function safeReport(s: string | null | undefined): ConversionReport | null {
  if (!s) return null;
  try {
    return JSON.parse(s) as ConversionReport;
  } catch {
    return null;
  }
}

/** Chunk size for `IN (...)` lists — stays well under MSSQL's 2100-parameter cap. */
const IN_CHUNK = 500;

function chunked<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export function createJobsRequeueMethods(db: AppDatabase) {
  return {
    /**
     * Return terminal jobs whose load script references a QVD basename
     * matching the registry entry's pattern AND whose mFidelity stamped at
     * least one placeholder partition. Active rows are excluded so the
     * admin doesn't get a misleading "47 affected" when 12 are already
     * mid-flight.
     *
     * Task #390 — two bounded queries against job_qvd_index instead of a
     * full conversion_report rescan:
     *   1. DISTINCT candidate basenames ('ref' rows with placeholders) —
     *      bounded by the number of distinct QVD names ever referenced.
     *      Glob matching stays in JS via the SAME `matchPattern` the legacy
     *      scan used, so pattern semantics cannot drift in translation.
     *   2. Matching rows joined to their non-active jobs.
     * `ord` preserves the legacy matchedQvds ordering (script extraction
     * order); the standalone-.qvd fallback is baked into the index rows at
     * write time (see computeJobQvdIndexRows).
     */
    async findJobsAffectedByRegistryEntry(
      entry: Pick<QvdRegistryEntry, "filenamePattern"> & {
        sourceDirPath?: string | null;
        contentSha256?: string | null;
      },
    ): Promise<AffectedJob[]> {
      const candidates = await db
        .selectFrom("job_qvd_index")
        .select(["basename", "basename_lower"])
        .distinct()
        .where("relation", "=", "ref")
        .where("placeholder_count", ">", 0)
        .execute();

      // A lower-key can appear under several original casings; matchPattern
      // lowercases both sides, so the outcome is identical for all of them —
      // evaluate each key once.
      const processed = new Set<string>();
      const matchedLowers: string[] = [];
      for (const c of candidates) {
        const lower = (c as any).basename_lower as string;
        if (processed.has(lower)) continue;
        processed.add(lower);
        if (matchPattern(entry.filenamePattern, (c as any).basename as string)) {
          matchedLowers.push(lower);
        }
      }
      if (matchedLowers.length === 0) return [];

      const rows: any[] = [];
      for (const chunk of chunked(matchedLowers, IN_CHUNK)) {
        const part = await db
          .selectFrom("job_qvd_index as i")
          .innerJoin("conversion_jobs as j", "j.id", "i.job_id")
          .select([
            "i.basename as basename",
            "i.ord as ord",
            "i.placeholder_count as placeholder_count",
            "i.dir_paths as dir_paths",
            "i.content_sha256 as content_sha256",
            "j.id as job_id",
            "j.name as job_name",
            "j.status as status",
            "j.completed_at as completed_at",
            "j.submitted_by as submitted_by",
          ])
          .where("i.relation", "=", "ref")
          .where("i.placeholder_count", ">", 0)
          .where("i.basename_lower", "in", chunk)
          .where("j.status", "not in", ACTIVE_STATUSES as unknown as any)
          .execute();
        rows.push(...part);
      }

      const byJob = new Map<
        string,
        { job: AffectedJob; matches: Array<{ basename: string; ord: number }> }
      >();
      for (const r of rows as any[]) {
        // Task #417 — row-level pin filter: this ROW's own evidence (the
        // dirs its script referenced the file from; the upload's content
        // hash) decides whether the entry's pins contradict it. A row with
        // no evidence is unverifiable and stays in (pins narrow, they
        // don't require proof), matching matchQvdComposite semantics.
        if (entry.sourceDirPath || entry.contentSha256) {
          let dirPaths: string[] = [];
          if (typeof r.dir_paths === "string" && r.dir_paths) {
            try {
              const parsed = JSON.parse(r.dir_paths);
              if (Array.isArray(parsed)) {
                dirPaths = parsed.filter((d): d is string => typeof d === "string");
              }
            } catch {
              /* unreadable evidence = no evidence */
            }
          }
          const rowHash =
            typeof r.content_sha256 === "string" && r.content_sha256
              ? [r.content_sha256.toLowerCase()]
              : [];
          if (
            pinContradicted(entry, {
              basename: r.basename,
              ...(dirPaths.length > 0 ? { dirPaths } : {}),
              ...(rowHash.length > 0 ? { contentSha256s: rowHash } : {}),
            })
          ) {
            continue;
          }
        }
        let g = byJob.get(r.job_id);
        if (!g) {
          g = {
            job: {
              jobId: r.job_id,
              jobName: r.job_name,
              status: r.status,
              matchedQvds: [],
              placeholderCount: Number(r.placeholder_count ?? 0),
              completedAt: ((r.completed_at as Date | null) ?? null),
              submittedBy: r.submitted_by ?? null,
            },
            matches: [],
          };
          byJob.set(r.job_id, g);
        }
        g.matches.push({ basename: r.basename, ord: Number(r.ord ?? 0) });
      }
      const out: AffectedJob[] = [];
      for (const { job, matches } of Array.from(byJob.values())) {
        matches.sort((a, b) => a.ord - b.ord);
        job.matchedQvds = matches.map((m) => m.basename);
        out.push(job);
      }
      // Newest first so the dialog preview shows recent work first.
      out.sort((a, b) => {
        const at = a.completedAt?.getTime() ?? 0;
        const bt = b.completedAt?.getTime() ?? 0;
        return bt - at;
      });
      return out;
    },

    /**
     * Task #388 — "who produces this QVD?" lookup: which successfully
     * converted job's load script `STORE ... INTO <basename>`s each of the
     * requested basenames (case-insensitive)? Newest producing job wins per
     * basename. Powers producer-aware placeholder guidance.
     *
     * HONESTY: only `completed` / `completed_unverified` jobs qualify —
     * the guidance says "written by the converted app X", and a failed
     * conversion is not evidence of a converted producer.
     * (`completed_unverified` = conversion finished structurally, only
     * sidecar validation pending, so its parsed script facts are real.)
     *
     * Task #390 — hits the indexed 'store' facts in job_qvd_index instead
     * of parsing every completed job's report, then fetches
     * conversion_report ONLY for the winning producer jobs (the guidance
     * enricher re-mines suggestions from the returned loadScript).
     */
    async findJobsStoringQvds(
      basenames: string[],
      opts: { excludeJobId?: string | null } = {},
    ): Promise<
      Array<{
        basename: string;
        jobId: string;
        jobName: string;
        loadScript: string | null;
        completedAt: Date | null;
      }>
    > {
      if (basenames.length === 0) return [];
      const wanted = new Map<string, string>();
      for (const b of basenames) {
        const trimmed = (b ?? "").trim();
        if (trimmed) wanted.set(trimmed.toLowerCase(), trimmed);
      }
      if (wanted.size === 0) return [];

      const candidateRows: any[] = [];
      for (const chunk of chunked(Array.from(wanted.keys()), IN_CHUNK)) {
        let q = db
          .selectFrom("job_qvd_index as i")
          .innerJoin("conversion_jobs as j", "j.id", "i.job_id")
          .select([
            "i.basename_lower as basename_lower",
            "i.ord as ord",
            "j.id as job_id",
            "j.name as job_name",
            "j.completed_at as completed_at",
          ])
          .where("i.relation", "=", "store")
          .where("i.basename_lower", "in", chunk)
          .where("j.status", "in", [
            "completed",
            "completed_unverified",
          ] as unknown as any);
        if (opts.excludeJobId) {
          q = q.where("j.id", "!=", opts.excludeJobId);
        }
        candidateRows.push(...(await q.execute()));
      }
      if (candidateRows.length === 0) return [];

      // Newest-first so the producer we keep per basename is the most
      // recently completed conversion of the producing app (null
      // completed_at sorts last — legacy parity).
      const dated = candidateRows
        .map((r) => ({
          r,
          at: ((r.completed_at as Date | null) ?? null)?.getTime?.() ?? 0,
        }))
        .sort((a, b) => b.at - a.at);

      const winners = new Map<
        string,
        { jobId: string; jobName: string; completedAt: Date | null; at: number; ord: number }
      >();
      for (const { r, at } of dated) {
        const key = r.basename_lower as string;
        if (!wanted.has(key) || winners.has(key)) continue;
        winners.set(key, {
          jobId: r.job_id,
          jobName: r.job_name,
          completedAt: ((r.completed_at as Date | null) ?? null),
          at,
          ord: Number(r.ord ?? 0),
        });
      }
      if (winners.size === 0) return [];

      // Fetch reports only for the few winning jobs to return loadScript.
      const winnerJobIds = Array.from(
        new Set(Array.from(winners.values()).map((w) => w.jobId)),
      );
      const loadScriptByJob = new Map<string, string | null>();
      for (const chunk of chunked(winnerJobIds, IN_CHUNK)) {
        const reportRows = await db
          .selectFrom("conversion_jobs")
          .select(["id", "conversion_report"])
          .where("id", "in", chunk)
          .execute();
        for (const rr of reportRows as any[]) {
          const report = safeReport(rr.conversion_report);
          loadScriptByJob.set(rr.id, report?.qvdMetadata?.loadScript ?? null);
        }
      }

      // Legacy emission order: newest producing job first, then store
      // extraction order within a job.
      const entries = Array.from(winners.entries());
      entries.sort((a, b) => (b[1].at - a[1].at) || (a[1].ord - b[1].ord));
      return entries.map(([key, w]) => ({
        basename: wanted.get(key)!,
        jobId: w.jobId,
        jobName: w.jobName,
        loadScript: loadScriptByJob.get(w.jobId) ?? null,
        completedAt: w.completedAt,
      }));
    },

    /**
     * Re-queue the requested jobIds at the given priority (default
     * `low`). Only jobs in non-active statuses are flipped; everything
     * else is reported back in `skipped`. ownership / submitted_by /
     * department / tags are preserved — this is a "re-run with the
     * same metadata" operation, not a clone.
     */
    async requeueJobsForRegistryEntry(opts: {
      jobIds: string[];
      priority?: JobPriority;
    }): Promise<RequeueResult> {
      const priority: JobPriority = opts.priority ?? "low";
      if (!opts.jobIds.length) return { requeued: [], skipped: [] };

      const skipped: RequeueResult["skipped"] = [];
      const requeued: ConversionJob[] = [];

      // SQL Server forbids a bare OUTPUT clause on conversion_jobs while its
      // retention guard trigger is enabled. Update each distinct id and
      // re-select it under the same transaction; SQLite keeps its native
      // single-statement RETURNING path.
      const rows = await withOwnTransaction(db, async (trx) => {
        const set = {
          status: "pending",
          priority,
          progress: 0,
          worker_id: null,
          claimed_at: null,
          available_at: null,
          error_message: null,
          terminal_reason: null,
          attempt_generation: sql`COALESCE(attempt_generation, 0) + 1`,
          updated_at: new Date(),
        } as any;
        if (!isMssql()) {
          return trx.updateTable("conversion_jobs")
            .set(set)
            .where("id", "in", opts.jobIds)
            .where("status", "not in", ACTIVE_STATUSES as unknown as any)
            .where("attempt_count", "<", MAX_CLAIM_ATTEMPTS)
            .$call(returnAll)
            .execute();
        }
        const updated: any[] = [];
        for (const id of Array.from(new Set(opts.jobIds))) {
          const row = await executeTriggerSafeReturningOne(
            trx,
            "conversion_jobs",
            id,
            trx.updateTable("conversion_jobs")
              .set(set)
              .where("id", "=", id)
              .where("status", "not in", ACTIVE_STATUSES as unknown as any)
              .where("attempt_count", "<", MAX_CLAIM_ATTEMPTS),
          );
          if (row) updated.push(row);
        }
        return updated;
      });

      const flipped = new Set<string>();
      for (const r of rows) {
        flipped.add((r as any).id);
        // Re-shape the row to the public ConversionJob contract;
        // we deliberately only return the bits the route needs.
        requeued.push({
          id: (r as any).id,
          name: (r as any).name,
          status: (r as any).status,
          priority: (r as any).priority,
          progress: (r as any).progress,
          submittedBy: (r as any).submitted_by ?? null,
          createdAt: (r as any).created_at,
          updatedAt: (r as any).updated_at,
        } as unknown as ConversionJob);
      }
      for (const id of opts.jobIds) {
        if (flipped.has(id)) continue;
        // Was the row missing or just active? One quick lookup tells us.
        const existing = await db
          .selectFrom("conversion_jobs")
          .select(["status", "attempt_count"])
          .where("id", "=", id)
          .executeTakeFirst();
        if (!existing) {
          skipped.push({ jobId: id, reason: "missing" });
        } else if ((existing as any).attempt_count >= MAX_CLAIM_ATTEMPTS) {
          skipped.push({ jobId: id, reason: "exhausted" });
        } else {
          skipped.push({ jobId: id, reason: "active" });
        }
      }

      if (requeued.length > 0) {
        incrementCounter("vizshift_jobs_registry_requeued_total", requeued.length);
        void notifyJobAvailable();
      }
      return { requeued, skipped };
    },

    /**
     * Count `conversion_requeued` audit rows in the last `windowMinutes`
     * minutes attributed to the given username. Used by the route to
     * enforce the per-admin/hour rate cap without an extra table.
     * Returns 0 when username is null (anonymous bypass impossible —
     * route requires admin auth).
     */
    async countRecentConversionRequeues(opts: {
      username: string | null;
      windowMinutes?: number;
    }): Promise<number> {
      if (!opts.username) return 0;
      // Clamp to [1, 10080] (1 minute → 7 days). Defense-in-depth on top of
      // the kysely template-tag parameterization that replaced the original
      // sql.lit() usage (GHSA-8cpq-38p9-67gx) — keeps a NaN, negative, or
      // absurdly-large windowMinutes from yielding either a SQL error or a
      // pathological table scan.
      const rawMinutes = Number(opts.windowMinutes ?? 60);
      const minutes = Number.isFinite(rawMinutes)
        ? Math.max(1, Math.min(10080, Math.trunc(rawMinutes)))
        : 60;
      const row = await db
        .selectFrom("audit_logs")
        .select(sql<number>`COUNT(*)`.as("count"))
        .where("action", "=", "conversion_requeued")
        .where("username", "=", opts.username)
        .where(
          "created_at",
          ">=",
          sqlUtcMinutesAgo(minutes) as any,
        )
        .executeTakeFirst();
      return Number((row as any)?.count ?? 0);
    },
  };
}

export type JobsRequeueMethods = ReturnType<typeof createJobsRequeueMethods>;
