#!/usr/bin/env tsx
/**
 * Task #390 — operator entry point for the job_qvd_index backfill.
 *
 * The server runs this automatically once per install on boot
 * (marker-guarded via app_settings); this script exists for operators who
 * want to re-run it deterministically — e.g. after restoring a database
 * snapshot or when told to re-index after an extraction-rule change.
 *
 * The core lives in server/storage/jobQvdIndexSync.ts so the sqlite
 * integration suite exercises the exact code this script runs.
 *
 * Usage:
 *   npx tsx scripts/backfill-qvd-index.ts            # respects the done-marker
 *   npx tsx scripts/backfill-qvd-index.ts --force    # re-index everything
 */
import "../server/loadEnv"; // FIRST — standalone script must see .env before any env-reading import
// Provider-dispatching barrel — the backfill must run against the active
// engine (sqlite default / mssql enterprise), never SQL Server directly.
import { db } from "../server/db";
import { backfillJobQvdIndex } from "../server/storage/jobQvdIndexSync";

async function main(): Promise<void> {
  const force = process.argv.includes("--force");
  const result = await backfillJobQvdIndex(db, {
    force,
    log: (message, level) => {
      const line = `[backfill-qvd-index] ${message}`;
      if (level === "error" || level === "warn") console.error(line);
      else console.log(line);
    },
  });
  if (result.skipped) {
    console.log(
      "[backfill-qvd-index] already completed on this install (marker set). Use --force to re-index.",
    );
    return;
  }
  console.log(
    `[backfill-qvd-index] done: ${result.scanned} job(s) indexed, ${result.indexedRows} rows written, ${result.failedJobs} failure(s)`,
  );
  if (result.failedJobs > 0) {
    console.error(
      "[backfill-qvd-index] some jobs failed — marker NOT set; fix the errors above and re-run",
    );
    process.exitCode = 1;
  }
}

main()
  .then(() => process.exit(process.exitCode ?? 0))
  .catch((err) => {
    console.error(`[backfill-qvd-index] fatal: ${(err as Error).stack ?? err}`);
    process.exit(1);
  });
