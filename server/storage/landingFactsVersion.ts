/**
 * Task #504 — landing-facts version stamp: the invalidation half of the
 * movement landing-facts cache (read half in
 * server/services/fabricMovementRuntime.ts, `landingOrderForScope`).
 *
 * WHY: the Data Movement page assesses landing freshness on every
 * snapshot GET, and building landing facts re-reads EVERY conversion job
 * (storage.getConversionJobs → buildLandingRequirements). During an
 * active run the follower refreshes the page roughly every 20 s, so on a
 * large estate that full rescan ran constantly. The cure is a memoized
 * build — but movement freshness verdicts must NEVER be computed from
 * facts older than the persisted rows they summarize, and cache
 * invalidation must hold across replicas (in-process signals guard
 * nothing there).
 *
 * MECHANISM: one app_settings row (`landing_facts_version`) holds an
 * opaque random token. Every transaction that changes a landing-facts
 * INPUT overwrites it with a fresh token IN THAT SAME TRANSACTION — the
 * derived-index rule (see job_qvd_index): readers either see the old
 * inputs + old token or the new inputs + new token, never a mix that
 * outlives the commit. If the bump fails the whole write fails, so the
 * stamp cannot drift from the data. Cached reads re-read this one row on
 * every call and rebuild on any change; the row lives in the shared DB,
 * so a write on one replica invalidates every replica's next read. No
 * backfill marker is needed: unlike job_qvd_index this row carries no
 * computed content — a missing row (pre-feature install) just reads as
 * the distinguished "absent" token, and process restart already clears
 * the only derived content (the in-process memo).
 *
 * WHAT COUNTS AS AN INPUT (bump sites, keep in lock-step):
 *   - every conversion_report write — all of them run through
 *     `syncJobQvdIndexInTrx` (server/storage/jobQvdIndexSync.ts), which
 *     calls the bump; the jobs.driftGuard/report-write contract already
 *     pins report writes to that chokepoint;
 *   - conversion-job row deletion (`deleteConversionJobs`) — a deleted
 *     analyzed job removes its evidence from the landing spec.
 * Deliberately NOT bumped: name/status/progress-only job updates.
 * MovementLandingFacts derives solely from conversion_report content and
 * row existence — landing identity/target from mFidelity sources, columns
 * from dataTypeMapping, record counts/copy timestamps from qvdMetadata;
 * evidence notes name the source QVD (never the app), and canonical-copy
 * tie-breaks use jobId, not name (see landingRequirements-pure.ts). If a
 * future change makes any other column feed the movement facts, add its
 * write path here and to this list.
 *
 * Lock ordering: every bumping transaction touches its own rows first and
 * app_settings LAST, and the movement config/credential writers touch
 * app_settings only — one shared row, consistent order, no new deadlock
 * cycles.
 */

import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import type { AppDatabase } from "../db";
import { isMssql, sqlNowUtc } from "../db/sqlCompat";

/** app_settings key for the landing-facts version token. */
export const LANDING_FACTS_VERSION_KEY = "landing_facts_version";

/**
 * Overwrite the version row with a fresh random token. MUST be called
 * with the SAME executor (transaction) that writes the landing-facts
 * input rows. Token identity is the only contract — readers compare for
 * equality; nothing is monotonic and nothing decodes the value.
 */
export async function bumpLandingFactsVersionInTrx(executor: AppDatabase): Promise<void> {
  const token = randomUUID();
  if (isMssql()) {
    // MERGE + HOLDLOCK makes the match-then-act atomic under concurrency
    // (same pattern as storage.setAppSetting). updated_by stays NULL —
    // system write, and the column is a GUID user reference on MSSQL.
    await sql`
      MERGE INTO app_settings WITH (HOLDLOCK) AS t
      USING (SELECT ${LANDING_FACTS_VERSION_KEY} AS [key]) AS s ON t.[key] = s.[key]
      WHEN MATCHED THEN UPDATE SET
        value = ${token},
        updated_by = NULL,
        updated_at = SYSDATETIMEOFFSET()
      WHEN NOT MATCHED THEN INSERT ([key], value, updated_by)
        VALUES (${LANDING_FACTS_VERSION_KEY}, ${token}, NULL);
    `.execute(executor);
  } else {
    // SQLite native upsert; atomicity comes from the single writer.
    await sql`
      INSERT INTO app_settings (key, value, updated_by)
      VALUES (${LANDING_FACTS_VERSION_KEY}, ${token}, NULL)
      ON CONFLICT (key) DO UPDATE SET
        value = ${token},
        updated_by = NULL,
        updated_at = ${sqlNowUtc()}
    `.execute(executor);
  }
}
