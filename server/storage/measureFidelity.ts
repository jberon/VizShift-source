/**
 * Task #106 — measure_fidelity_samples storage layer.
 *
 * Schema lives in migration 0028 (Task #86 shipped the table
 * scaffolding ahead of the comparator orchestrator). Insert is
 * batched (8 cols × 250 rows = 2000 parameters; SQL Server's hard
 * cap is 2100 parameters per batch). Reads are unindexed scans —
 * row counts per (job_id) are small enough (sampling-density "low"
 * = 200 rows × ~30 measures = 6k rows) that the existing
 * `ix_mfs_job_id` covers everything we need today.
 */
import type { Selectable } from "kysely";
import type { AppDatabase } from "../db";
import { takeTop } from "../db/sqlCompat";
import type { MeasureFidelitySamplesTable } from "@shared/schema.mssql";
import type {
  InsertMeasureFidelitySample,
  MeasureFidelityAggregate,
  MeasureFidelitySample,
  MeasureSampleStatus,
} from "@shared/schema";

type Row = Selectable<MeasureFidelitySamplesTable>;

/**
 * Fold a set of status rows into the public aggregate shape. Shared by
 * the per-job and latest-job readers so the "measured vs heuristic"
 * verdict is computed identically no matter which entry point asks.
 */
function aggregateStatuses(rows: { status: string }[]): MeasureFidelityAggregate {
  let matched = 0,
    mismatched = 0,
    qlikErrors = 0,
    pbixErrors = 0,
    manual = 0;
  for (const r of rows) {
    switch (r.status) {
      case "matched":
        matched++;
        break;
      case "mismatched":
        mismatched++;
        break;
      case "qlik_error":
        qlikErrors++;
        break;
      case "pbix_error":
        pbixErrors++;
        break;
      case "manual":
        manual++;
        break;
    }
  }
  const denom = matched + mismatched;
  return {
    total: rows.length,
    matched,
    mismatched,
    qlikErrors,
    pbixErrors,
    manual,
    dataMatchPct: denom > 0 ? matched / denom : null,
  };
}

function toModel(r: Row): MeasureFidelitySample {
  return {
    id: r.id,
    jobId: r.job_id,
    measureName: r.measure_name,
    dimensionSignature: r.dimension_signature,
    qlikValue: r.qlik_value as unknown as number | null,
    pbixValue: r.pbix_value as unknown as number | null,
    matchPct: r.match_pct as unknown as number | null,
    status: r.status as MeasureSampleStatus,
    errorMessage: r.error_message,
    capturedAt: r.captured_at as unknown as Date,
  };
}

export function createMeasureFidelityMethods(db: AppDatabase) {
  return {
    async insertMeasureFidelitySamples(
      samples: InsertMeasureFidelitySample[],
    ): Promise<number> {
      if (samples.length === 0) return 0;
      const rows = samples.map((s) => ({
        job_id: s.jobId,
        measure_name: s.measureName,
        dimension_signature: s.dimensionSignature,
        qlik_value: s.qlikValue ?? null,
        pbix_value: s.pbixValue ?? null,
        match_pct: s.matchPct ?? null,
        status: s.status,
        error_message: s.errorMessage ?? null,
      }));
      // 8 cols × 200 rows = 1600 params, well under SQL Server's 2100
      // param-per-batch cap. Conservative buffer leaves headroom for
      // future column additions (e.g. `manual_by` for Task #107
      // analyst-override audit) before we'd need to re-chunk.
      const CHUNK = 200;
      let total = 0;
      for (let i = 0; i < rows.length; i += CHUNK) {
        const chunk = rows.slice(i, i + CHUNK);
        await db.insertInto("measure_fidelity_samples").values(chunk).execute();
        total += chunk.length;
      }
      return total;
    },

    async listMeasureFidelitySamplesForJob(
      jobId: string,
    ): Promise<MeasureFidelitySample[]> {
      const rows = await db
        .selectFrom("measure_fidelity_samples")
        .selectAll()
        .where("job_id", "=", jobId)
        .orderBy("captured_at", "asc")
        .execute();
      return rows.map((r) => toModel(r as Row));
    },

    async getMeasureFidelityAggregate(
      jobId: string,
    ): Promise<MeasureFidelityAggregate> {
      const rows = await db
        .selectFrom("measure_fidelity_samples")
        .select(["status"])
        .where("job_id", "=", jobId)
        .execute();
      return aggregateStatuses(rows);
    },

    /**
     * The most recently sampled conversion job's aggregate — powers the
     * readiness wizard's "last measured verdict" without the caller
     * needing to know a specific job id. Returns null when the comparator
     * has never produced a single sample (honest "not yet proven" state).
     * Row limiting via takeTop() — TOP(1) on SQL Server, LIMIT 1 on SQLite.
     */
    async getLatestMeasureFidelityAggregate(): Promise<{
      jobId: string;
      capturedAt: Date;
      aggregate: MeasureFidelityAggregate;
    } | null> {
      const latest = await db
        .selectFrom("measure_fidelity_samples")
        .select((eb) => [
          "job_id",
          eb.fn.max("captured_at").as("last_captured"),
        ])
        .groupBy("job_id")
        .orderBy("last_captured", "desc")
        .$call((q) => takeTop(q, 1))
        .execute();
      if (latest.length === 0) return null;
      const jobId = latest[0].job_id;
      const rows = await db
        .selectFrom("measure_fidelity_samples")
        .select(["status"])
        .where("job_id", "=", jobId)
        .execute();
      return {
        jobId,
        capturedAt: latest[0].last_captured as unknown as Date,
        aggregate: aggregateStatuses(rows),
      };
    },

    async deleteMeasureFidelitySamplesForJob(jobId: string): Promise<number> {
      const r = await db
        .deleteFrom("measure_fidelity_samples")
        .where("job_id", "=", jobId)
        .executeTakeFirst();
      return Number(r.numDeletedRows ?? BigInt(0));
    },
  };
}
