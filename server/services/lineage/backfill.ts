/**
 * Task #78 — OpenLineage backfill core, factored out of
 * `scripts/lineage-backfill.ts` so the sqlite/mssql integration suites can
 * run the real backfill (real governance-merged query, real outbox
 * idempotency, real dispatch loop) against a live database without the
 * CLI's env parsing / `process.exit` shell.
 *
 * Governance-merged = status `completed` AND approval_state `approved`
 * (Task #77 four-stage workflow): lineage published to the enterprise
 * catalog must reflect what's actually live in Power BI. A `completed`
 * conversion that hasn't cleared review may still be rejected; publishing
 * its lineage would seed Purview/Collibra with phantom datasets.
 */
// Provider-dispatching barrel — backfill must run against the active
// engine (sqlite default / mssql enterprise), not SQL Server directly.
import { db } from "../../db";
import { takeTop } from "../../db/sqlCompat";
import { emitConversionLineage } from "./index";
import type { LineageProvider } from "./provider";
import { alreadyDispatched } from "./outbox";

export interface BackfillOptions {
  limit: number;
  dryRun: boolean;
  /** The resolved lineage provider (must be non-null; the CLI validates). */
  provider: LineageProvider;
  /** Progress/log sink — defaults to console.log; tests can silence it. */
  log?: (line: string) => void;
}

export interface BackfillResult {
  candidates: number;
  dispatched: number;
  skipped: number;
  failed: number;
}

export async function runLineageBackfill(opts: BackfillOptions): Promise<BackfillResult> {
  const log = opts.log ?? ((line: string) => console.log(line));

  const jobs = await db
    .selectFrom("conversion_jobs")
    .select(["id", "name", "status", "approval_state"])
    .where("status", "=", "completed")
    .where("approval_state", "=", "approved")
    .orderBy("completed_at", "desc")
    .$call((q) => takeTop(q, opts.limit))
    .execute();

  log(`[lineage-backfill] candidates: ${jobs.length}`);

  let dispatched = 0;
  let skipped = 0;
  let failed = 0;

  for (const job of jobs) {
    if (await alreadyDispatched(job.id, opts.provider.name)) {
      skipped += 1;
      continue;
    }
    if (opts.dryRun) {
      log(`[dry-run] would emit lineage for ${job.id} (${job.name})`);
      continue;
    }
    const result = await emitConversionLineage(job.id, { provider: opts.provider });
    if (result.status === "dispatched") dispatched += 1;
    else if (result.status === "skipped") skipped += 1;
    else failed += 1;
    if ((dispatched + failed) % 25 === 0) {
      log(
        `[lineage-backfill] progress: dispatched=${dispatched} failed=${failed} skipped=${skipped}`,
      );
    }
  }

  log(
    `[lineage-backfill] done: dispatched=${dispatched} failed=${failed} skipped=${skipped}`,
  );
  return { candidates: jobs.length, dispatched, skipped, failed };
}
