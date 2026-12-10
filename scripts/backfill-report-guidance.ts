#!/usr/bin/env tsx
/**
 * Task #389 — CLI wrapper for the conversion-report provenance/guidance
 * backfill (the admin endpoint `POST /api/admin/report-guidance-backfill`
 * runs the same core; this wrapper serves on-prem operators who prefer a
 * shell over the API).
 *
 * Re-runs the worker's fidelity analysis over stored conversion reports so
 * jobs converted before the Task #388 upgrade show the Origin column
 * (Standalone upload / Loaded in app) and producer-aware placeholder
 * guidance without re-running each conversion.
 *
 * Idempotent: reports whose tables already carry provenance are skipped —
 * re-invoke until `updated` prints 0 to drain a large history in bounded
 * passes. Active (non-terminal) jobs are never touched. Every updated job
 * gets an audit row, plus one run-summary row per invocation.
 *
 * Usage:
 *   npx tsx scripts/backfill-report-guidance.ts [--limit 1000] [--dry-run]
 */
import "../server/loadEnv"; // FIRST — standalone script must see .env before any env-reading import
import { db } from "../server/db";
import { storage } from "../server/storage";
import { runReportGuidanceBackfill } from "../server/services/reportGuidanceBackfill";

interface Args {
  limit: number;
  dryRun: boolean;
}

function parseArgs(): Args {
  const argv = process.argv.slice(2);
  const out: Args = { limit: 1000, dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--limit" && argv[i + 1]) {
      out.limit = Math.max(1, Number(argv[++i]));
    } else if (a === "--dry-run") {
      out.dryRun = true;
    }
  }
  return out;
}

async function main(): Promise<void> {
  const args = parseArgs();
  console.log(
    `[backfill-report-guidance] limit=${args.limit} dryRun=${args.dryRun}`,
  );
  const result = await runReportGuidanceBackfill({
    storage,
    limit: args.limit,
    dryRun: args.dryRun,
    triggeredBy: "cli:backfill-report-guidance",
  });
  console.log(JSON.stringify(result, null, 2));
  await db.destroy();
}

main().catch((err) => {
  console.error("[backfill-report-guidance] fatal:", err);
  process.exit(1);
});
