#!/usr/bin/env tsx
/**
 * Task #78 — OpenLineage backfill.
 *
 * Walks every conversion job that is *governance-merged* (status
 * `completed` AND approval_state `approved` — i.e., the four-stage
 * Task #77 workflow has carried it all the way through draft →
 * submitted → reviewed → approved) newest-first and emits a RunEvent
 * against the configured `LINEAGE_PROVIDER`. Skips jobs that already
 * have a `dispatched` outbox row for the same (runId, provider) —
 * re-running is safe.
 *
 * Why approved-only: lineage published to the enterprise catalog must
 * reflect what's actually live in Power BI. A `completed` conversion
 * that hasn't cleared review may still be rejected and never promoted;
 * publishing its lineage would seed Purview/Collibra with phantom
 * datasets the business never sees.
 *
 * Usage:
 *   LINEAGE_PROVIDER=marquez MARQUEZ_URL=http://localhost:5000 \
 *     npx tsx scripts/lineage-backfill.ts [--limit 1000] [--dry-run]
 *
 * Exits non-zero if the provider is `none` (most likely operator
 * error — never silently skip the whole backfill).
 */
import "../server/loadEnv"; // FIRST — standalone script must see .env before any env-reading import
// Provider-dispatching barrel — backfill must run against the active
// engine (sqlite default / mssql enterprise), not SQL Server directly.
// The backfill core lives in server/services/lineage/backfill.ts so the
// integration suites can run it against a live database.
import { db } from "../server/db";
import { resolveProviderName, createProvider } from "../server/services/lineage";
import { runLineageBackfill } from "../server/services/lineage/backfill";

interface Args {
  limit: number;
  dryRun: boolean;
}

function parseArgs(): Args {
  const argv = process.argv.slice(2);
  // Default limit is intentionally large enough to drain a typical
  // hospital-scale backlog (~5k approved conversions) in one pass.
  // For larger estates, pass `--limit` explicitly and re-invoke until
  // the printed `candidates:` line returns 0.
  const out: Args = { limit: 10_000, dryRun: false };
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
  const providerName = resolveProviderName();
  if (providerName === "none") {
    console.error(
      "[lineage-backfill] LINEAGE_PROVIDER=none — refusing to run. Set marquez/purview/collibra.",
    );
    process.exit(2);
  }
  const provider = createProvider();
  if (!provider) {
    console.error(
      `[lineage-backfill] provider ${providerName} resolved but missing required env (URL/token/AAD).`,
    );
    process.exit(2);
  }

  console.log(
    `[lineage-backfill] provider=${providerName} limit=${args.limit} dryRun=${args.dryRun}`,
  );

  await runLineageBackfill({
    limit: args.limit,
    dryRun: args.dryRun,
    provider,
  });
  await db.destroy();
}

main().catch((err) => {
  console.error("[lineage-backfill] fatal:", err);
  process.exit(1);
});
