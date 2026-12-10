/**
 * Task #400 — read-only rollup queries for the QVD supply-chain map.
 *
 * Rolls `job_qvd_index` (per-job QVD facts stamped transactionally with every
 * conversion_report write — Task #390) up into per-FILE records: who consumes
 * each basename, who produces it, and how many placeholder tables a registry
 * mapping for it would unlock. No report JSON is parsed here — everything
 * reads the derived index + `conversion_jobs` columns.
 *
 * Glob matching against registry patterns deliberately does NOT happen in
 * SQL: callers (server/services/qvdSupplyChain.ts) run the SAME JS
 * `matchPattern` the requeue scan and the emitter use, so pattern semantics
 * cannot drift in translation (Task #390 precedent in jobsRequeue.ts).
 *
 * Honesty contracts mirrored from jobsRequeue.ts:
 *  - producers count ONLY completed / completed_unverified jobs — a failed
 *    conversion is not evidence of a converted producer;
 *  - requeue eligibility uses the JOB-LEVEL placeholder gate
 *    (placeholder_count > 0, non-active status) — exactly what
 *    findJobsAffectedByRegistryEntry would flip;
 *  - "unlocks N placeholder tables" sums the PER-BASENAME
 *    qvd_placeholder_count (migration 0050/sqlite 0003), never the job-level
 *    total, so a job placeholder-ing three different files credits each file
 *    only with its own tables.
 */

import { sql } from "kysely";
import type { AppDatabase } from "../db";

/** Same set the requeue scan treats as "never touch" (jobsRequeue.ts). */
const ACTIVE_STATUSES = [
  "pending",
  "claimed",
  "parsing",
  "converting",
  "generating",
] as const;

/** Producer honesty: statuses whose parsed script facts are real. */
const PRODUCER_STATUSES = ["completed", "completed_unverified"] as const;

/** Chunk size for `IN (...)` lists — stays well under MSSQL's 2100-parameter cap. */
const IN_CHUNK = 500;

function chunked<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export interface QvdRefRollupRow {
  basenameLower: string;
  /** Deterministic display casing (MIN over recorded casings). */
  basename: string;
  /** Distinct jobs with a 'ref' row — every conversion whose facts touch the file. */
  consumerJobs: number;
  /** SUM of per-basename qvd table counts across those jobs. */
  qvdTables: number;
  realTables: number;
  placeholderTables: number;
  /** Distinct jobs where THIS file has ≥1 placeholder table. */
  placeholderJobs: number;
  /**
   * Distinct non-active jobs passing the JOB-LEVEL placeholder gate — the
   * population findJobsAffectedByRegistryEntry would offer to requeue.
   */
  requeueEligibleJobs: number;
  /** Distinct completed/completed_unverified jobs with a 'store' row. */
  producerJobs: number;
}

export interface QvdSupplyChainProducerRow {
  basenameLower: string;
  jobId: string;
  jobName: string;
  status: string;
  completedAt: Date | null;
  isSampleData: boolean;
}

export interface QvdSupplyChainConsumerRow {
  basenameLower: string;
  jobId: string;
  jobName: string;
  status: string;
  sourceFileType: string | null;
  completedAt: Date | null;
  isSampleData: boolean;
  qvdTables: number;
  realTables: number;
  placeholderTables: number;
  /** Job-level report total (requeue-gate parity), NOT per-basename. */
  jobPlaceholderCount: number;
}

export function createQvdSupplyChainMethods(db: AppDatabase) {
  return {
    /**
     * Whole-estate per-file rollup. Bounded by the number of DISTINCT QVD
     * basenames ever recorded (not by job history) — three grouped scans of
     * an indexed table, merged in JS.
     */
    async getQvdRefRollup(): Promise<QvdRefRollupRow[]> {
      const refAgg = await db
        .selectFrom("job_qvd_index")
        .select([
          "basename_lower",
          sql<string>`MIN(basename)`.as("basename"),
          sql<number>`COUNT(DISTINCT job_id)`.as("consumer_jobs"),
          sql<number>`COALESCE(SUM(qvd_table_count), 0)`.as("qvd_tables"),
          sql<number>`COALESCE(SUM(qvd_real_count), 0)`.as("real_tables"),
          sql<number>`COALESCE(SUM(qvd_placeholder_count), 0)`.as("placeholder_tables"),
          sql<number>`COUNT(DISTINCT CASE WHEN qvd_placeholder_count > 0 THEN job_id END)`.as(
            "placeholder_jobs",
          ),
        ])
        .where("relation", "=", "ref")
        .groupBy("basename_lower")
        .execute();

      const requeueAgg = await db
        .selectFrom("job_qvd_index as i")
        .innerJoin("conversion_jobs as j", "j.id", "i.job_id")
        .select([
          "i.basename_lower as basename_lower",
          sql<number>`COUNT(DISTINCT i.job_id)`.as("requeue_eligible"),
        ])
        .where("i.relation", "=", "ref")
        .where("i.placeholder_count", ">", 0)
        .where("j.status", "not in", ACTIVE_STATUSES as unknown as any)
        .groupBy("i.basename_lower")
        .execute();

      const producerAgg = await db
        .selectFrom("job_qvd_index as i")
        .innerJoin("conversion_jobs as j", "j.id", "i.job_id")
        .select([
          "i.basename_lower as basename_lower",
          sql<number>`COUNT(DISTINCT i.job_id)`.as("producer_jobs"),
        ])
        .where("i.relation", "=", "store")
        .where("j.status", "in", PRODUCER_STATUSES as unknown as any)
        .groupBy("i.basename_lower")
        .execute();

      const requeueBy = new Map(
        (requeueAgg as any[]).map((r) => [r.basename_lower as string, Number(r.requeue_eligible ?? 0)]),
      );
      const producersBy = new Map(
        (producerAgg as any[]).map((r) => [r.basename_lower as string, Number(r.producer_jobs ?? 0)]),
      );

      return (refAgg as any[]).map((r) => ({
        basenameLower: r.basename_lower as string,
        basename: (r.basename as string) ?? (r.basename_lower as string),
        consumerJobs: Number(r.consumer_jobs ?? 0),
        qvdTables: Number(r.qvd_tables ?? 0),
        realTables: Number(r.real_tables ?? 0),
        placeholderTables: Number(r.placeholder_tables ?? 0),
        placeholderJobs: Number(r.placeholder_jobs ?? 0),
        requeueEligibleJobs: requeueBy.get(r.basename_lower as string) ?? 0,
        producerJobs: producersBy.get(r.basename_lower as string) ?? 0,
      }));
    },

    /**
     * Producer + consumer job details for a bounded set of files (one page
     * plus the impact queue). Producers honor the completed-only contract;
     * consumers include every job with recorded facts (status is returned so
     * the UI can label failed/superseded runs honestly).
     */
    async getQvdSupplyChainDetails(basenameLowers: string[]): Promise<{
      producers: QvdSupplyChainProducerRow[];
      consumers: QvdSupplyChainConsumerRow[];
    }> {
      const keys = Array.from(
        new Set(basenameLowers.map((b) => (b ?? "").trim().toLowerCase()).filter(Boolean)),
      );
      if (keys.length === 0) return { producers: [], consumers: [] };

      const producers: QvdSupplyChainProducerRow[] = [];
      const consumers: QvdSupplyChainConsumerRow[] = [];

      for (const chunk of chunked(keys, IN_CHUNK)) {
        const producerRows = await db
          .selectFrom("job_qvd_index as i")
          .innerJoin("conversion_jobs as j", "j.id", "i.job_id")
          .select([
            "i.basename_lower as basename_lower",
            "j.id as job_id",
            "j.name as job_name",
            "j.status as status",
            "j.completed_at as completed_at",
            "j.is_sample_data as is_sample_data",
          ])
          .where("i.relation", "=", "store")
          .where("i.basename_lower", "in", chunk)
          .where("j.status", "in", PRODUCER_STATUSES as unknown as any)
          .execute();
        for (const r of producerRows as any[]) {
          producers.push({
            basenameLower: r.basename_lower,
            jobId: r.job_id,
            jobName: r.job_name,
            status: r.status,
            completedAt: (r.completed_at as Date | null) ?? null,
            isSampleData: !!r.is_sample_data,
          });
        }

        const consumerRows = await db
          .selectFrom("job_qvd_index as i")
          .innerJoin("conversion_jobs as j", "j.id", "i.job_id")
          .select([
            "i.basename_lower as basename_lower",
            "i.qvd_table_count as qvd_table_count",
            "i.qvd_real_count as qvd_real_count",
            "i.qvd_placeholder_count as qvd_placeholder_count",
            "i.placeholder_count as placeholder_count",
            "j.id as job_id",
            "j.name as job_name",
            "j.status as status",
            "j.source_file_type as source_file_type",
            "j.completed_at as completed_at",
            "j.is_sample_data as is_sample_data",
          ])
          .where("i.relation", "=", "ref")
          .where("i.basename_lower", "in", chunk)
          .execute();
        for (const r of consumerRows as any[]) {
          consumers.push({
            basenameLower: r.basename_lower,
            jobId: r.job_id,
            jobName: r.job_name,
            status: r.status,
            sourceFileType: r.source_file_type ?? null,
            completedAt: (r.completed_at as Date | null) ?? null,
            isSampleData: !!r.is_sample_data,
            qvdTables: Number(r.qvd_table_count ?? 0),
            realTables: Number(r.qvd_real_count ?? 0),
            placeholderTables: Number(r.qvd_placeholder_count ?? 0),
            jobPlaceholderCount: Number(r.placeholder_count ?? 0),
          });
        }
      }

      return { producers, consumers };
    },
  };
}

export type QvdSupplyChainMethods = ReturnType<typeof createQvdSupplyChainMethods>;
