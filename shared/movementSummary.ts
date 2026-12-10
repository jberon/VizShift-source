/**
 * Task #508 — estate-level movement health: one honest summary of where
 * every registry mapping stands, shared by the server summary endpoint
 * AND the Data Movement page strip so the two can never disagree.
 *
 * HONESTY CONTRACT
 * - Counts are DERIVED, never re-judged: the inputs are the same
 *   server-assessed freshness verdicts and Microsoft-reported run
 *   statuses the page rows already render. This module only buckets and
 *   counts — it introduces no new verdict logic.
 * - The buckets partition the estate: every mapping lands in exactly one,
 *   so the counts always sum to the total. Nothing is summarized away.
 * - "Not assessed" is its own bucket — never counted as healthy, never
 *   counted as a problem. When landing facts were unavailable for a read,
 *   the caller says so via `landingFactsUnavailable` and surfaces render
 *   the caveat sentence instead of pretending zero stale means all-clear.
 * - "Landed & verified" claims exactly what the facts support: a verified
 *   arrival for the latest completed run with no staleness evidence
 *   recorded. It does NOT claim freshness — that needs an imported
 *   cadence (see shared/movementFreshness.ts).
 * - Attention items carry the single-sourced sentences verbatim (the
 *   freshness note for stale rows, the constant below for failed runs).
 *   Raw Microsoft failure text stays on the admin page rows — it never
 *   rides the summary into sidebars or notification lists.
 */

import type { MovementFreshnessAssessment } from "./movementFreshness";

/** The per-mapping facts the summary derives from — a structural subset
 * of what the snapshot route already sends for each row. */
export interface MovementSummaryRowInput {
  id: string;
  filenamePattern: string;
  /** Microsoft-reported status of the last recorded run; null = no run. */
  lastRunStatus: string | null;
  /** Server-assessed landing freshness (null = not assessed). */
  freshness: MovementFreshnessAssessment | null;
}

/** Disjoint health buckets — every mapping lands in exactly one. */
export type MovementHealthBucket =
  | "verified"
  | "stale"
  | "landedUnverified"
  | "notAssessed"
  | "runFailed"
  | "inFlight"
  | "otherOutcome"
  | "notMoved";

export interface MovementSummaryCounts {
  total: number;
  /** Verified arrival for the latest completed run, no staleness evidence. */
  verified: number;
  /** Verified arrival with hard staleness evidence recorded. */
  stale: number;
  /** Run completed but its arrival was never verified (or the check
   * recorded a non-verified verdict, or belongs to an older run). */
  landedUnverified: number;
  /** Run completed but freshness was not assessed on this read (landing
   * facts unavailable) — unknown, not healthy, not a problem. */
  notAssessed: number;
  /** Last run Failed (Microsoft-reported). */
  runFailed: number;
  /** Last run NotStarted / InProgress. */
  inFlight: number;
  /** Last run ended without completing (Cancelled / Deduped / Unknown). */
  otherOutcome: number;
  /** No run recorded (the Copy job item may exist but was never run). */
  notMoved: number;
}

/** Counts in the Data Movement page's freshness-filter vocabulary — each
 * number equals exactly what that filter would show, by construction. */
export interface MovementFreshnessFilterCounts {
  stale: number;
  fresh: number;
  unknown: number;
  unassessed: number;
}

export interface MovementAttentionItem {
  id: string;
  filenamePattern: string;
  /** Single-sourced sentence, rendered verbatim by every surface. */
  note: string;
}

export interface MovementSummary {
  counts: MovementSummaryCounts;
  filterCounts: MovementFreshnessFilterCounts;
  /** True when the landing-facts read failed for this response — the
   * freshness-dependent buckets then say "not assessed", never "fine". */
  landingFactsUnavailable: boolean;
  /** Capped lists (full counts live in `counts`); `counts.stale` /
   * `counts.runFailed` are the authoritative totals. */
  attention: {
    stale: MovementAttentionItem[];
    runFailed: MovementAttentionItem[];
  };
}

/** Cap on each attention list — the counts carry the full numbers. */
export const MOVEMENT_ATTENTION_CAP = 8;

/** Display labels — single source for the strip, card, and badges. */
export const MOVEMENT_SUMMARY_COUNT_LABELS: Record<MovementHealthBucket, string> = {
  verified: "Landed & verified",
  stale: "Stale",
  landedUnverified: "Landed, not verified",
  notAssessed: "Not assessed",
  runFailed: "Failed last run",
  inFlight: "Moving now",
  otherOutcome: "Run ended without completing",
  notMoved: "Not moved yet",
};

/** What "Landed & verified" does and does not claim. */
export const MOVEMENT_VERIFIED_COUNT_HELP =
  "Arrival verified for the latest completed run, with no staleness evidence recorded. Currency beyond that is not asserted — freshness needs an imported refresh cadence.";

/** Shown when a read could not assess freshness — zero stale is NOT all-clear. */
export const MOVEMENT_SUMMARY_NOT_ASSESSED_CAVEAT =
  "Landing freshness was not assessed on this read — landing facts were unavailable. These counts state what is known; the absence of stale findings here is not an all-clear.";

/** The attention sentence for a failed run. Deliberately does NOT include
 * Microsoft's raw failure text — that stays on the admin page rows. */
export const MOVEMENT_ATTENTION_RUN_FAILED_SENTENCE =
  "The last move run failed — Microsoft reported the run did not complete. Open Data Movement for the run details.";

/** Explicit untracked zero-state — never a fabricated 0% or empty chart. */
export const MOVEMENT_UNTRACKED_SENTENCE =
  "Movement untracked — no data mappings recorded yet. Movement health appears once the QVD registry has mappings.";

/**
 * Bucket one mapping. Run status is consulted first (a failed or
 * in-flight run's landing state is described by the run itself); the
 * freshness verdict only refines COMPLETED runs, mirroring
 * assessLandingFreshness which returns null for non-completed runs.
 */
export function movementHealthBucketOf(row: MovementSummaryRowInput): MovementHealthBucket {
  if (!row.lastRunStatus) return "notMoved";
  switch (row.lastRunStatus) {
    case "NotStarted":
    case "InProgress":
      return "inFlight";
    case "Failed":
      return "runFailed";
    case "Completed": {
      const f = row.freshness;
      if (!f) return "notAssessed";
      if (f.verdict === "stale") return "stale";
      if (
        f.unknownReason === "never_verified" ||
        f.unknownReason === "last_check_not_verified"
      ) {
        return "landedUnverified";
      }
      // "fresh", or a verified arrival whose currency is unknown
      // (no cadence / unparseable timestamp) — verified, nothing more.
      return "verified";
    }
    default:
      // Cancelled / Deduped / Unknown — ended without completing.
      return "otherOutcome";
  }
}

/** Count the estate. Pure; both the server endpoint and the page strip
 * call exactly this, so their numbers can never diverge. */
export function computeMovementSummary(
  rows: MovementSummaryRowInput[],
  landingFactsUnavailable: boolean,
): MovementSummary {
  const counts: MovementSummaryCounts = {
    total: rows.length,
    verified: 0,
    stale: 0,
    landedUnverified: 0,
    notAssessed: 0,
    runFailed: 0,
    inFlight: 0,
    otherOutcome: 0,
    notMoved: 0,
  };
  const filterCounts: MovementFreshnessFilterCounts = {
    stale: 0,
    fresh: 0,
    unknown: 0,
    unassessed: 0,
  };
  const staleItems: MovementAttentionItem[] = [];
  const failedItems: MovementAttentionItem[] = [];
  rows.forEach((row) => {
    const bucket = movementHealthBucketOf(row);
    counts[bucket] += 1;
    const f = row.freshness;
    if (!f) filterCounts.unassessed += 1;
    else filterCounts[f.verdict] += 1;
    if (bucket === "stale" && staleItems.length < MOVEMENT_ATTENTION_CAP && f) {
      staleItems.push({ id: row.id, filenamePattern: row.filenamePattern, note: f.note });
    }
    if (bucket === "runFailed" && failedItems.length < MOVEMENT_ATTENTION_CAP) {
      failedItems.push({
        id: row.id,
        filenamePattern: row.filenamePattern,
        note: MOVEMENT_ATTENTION_RUN_FAILED_SENTENCE,
      });
    }
  });
  return {
    counts,
    filterCounts,
    landingFactsUnavailable,
    attention: { stale: staleItems, runFailed: failedItems },
  };
}

/**
 * Single source for the summary endpoint path. The server registers the
 * route with it; every client consumer uses it as the query key AND every
 * mutation that can change the estate (registry edits, movement runs)
 * invalidates it — the movement snapshot key does NOT prefix-cover this
 * key, so a literal drifting in one file would silently stop refreshes.
 */
export const MOVEMENT_SUMMARY_API_PATH = "/api/admin/fabric-movement/summary";
