/**
 * Task #500 — landing freshness: is a moved mapping's cloud landing still
 * current against the latest facts VizShift holds about its source?
 *
 * HONESTY CONTRACT
 * - Verdicts derive ONLY from persisted facts: the run-keyed arrival
 *   verification, converted QVD copy timestamps and header row counts,
 *   and an OPTIONAL imported refresh cadence. Nothing is probed live.
 * - "stale" requires hard evidence: a source copy timestamped after the
 *   verified arrival, a header row count that no longer matches the
 *   verified count, or an imported cadence window that has elapsed.
 *   Without such evidence the verdict is "unknown" with the last-verified
 *   age — never a fabricated staleness claim.
 * - "fresh" is claimable ONLY when an imported cadence exists, the
 *   verified arrival is within its window, and no newer source evidence
 *   is recorded. No structured cadence exists in VizShift today (cadence
 *   import is a separate, undone task), so today's verdicts are stale or
 *   unknown — that asymmetry is deliberate, not a bug.
 * - Every user-facing sentence lives HERE (single source). Server routes,
 *   the evidence pack, and the admin page render these verbatim and never
 *   compose their own freshness claims.
 */

import type { MovementVerificationRecord } from "./fabricMovement";

// ─── Timestamp normalization ────────────────────────────────────────────

/**
 * Epoch ms for copy-timestamp ordering. Stored timestamps arrive in TWO
 * formats: QVD headers store UTC as "YYYY-MM-DD hh:mm:ss" (CreateUtcTime,
 * no zone suffix) while headerless conversions store ISO-Z — lexicographic
 * comparison would sort "T" after " " and pick the WRONG copy on the same
 * date. Normalize zone-less date-times to UTC ("Z") so comparisons are
 * also timezone-independent; unparseable → null (never wins a comparison).
 */
export function qvdTimestampEpochMs(ts: string | null | undefined): number | null {
  if (!ts) return null;
  const t = ts.trim();
  const normalized = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?(\.\d+)?$/.test(t)
    ? `${t.replace(" ", "T")}Z`
    : t;
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? ms : null;
}

// ─── Vocabulary ─────────────────────────────────────────────────────────

export type MovementFreshnessVerdict = "stale" | "fresh" | "unknown";

/** Why a landing is stale — every basis names specific persisted evidence. */
export type MovementStaleBasis = "source_newer" | "count_changed" | "cadence_elapsed";

/** Why freshness could not be assessed — named states, never a bare shrug. */
export type MovementFreshnessUnknownReason =
  | "never_verified"
  | "last_check_not_verified"
  | "no_cadence"
  | "unparseable_verified_at";

export const MOVEMENT_FRESHNESS_LABELS: Record<MovementFreshnessVerdict, string> = {
  stale: "Stale",
  fresh: "Fresh",
  unknown: "Freshness unknown",
};

export const MOVEMENT_STALE_BASIS_LABELS: Record<MovementStaleBasis, string> = {
  source_newer: "newer source copy",
  count_changed: "source row count changed",
  cadence_elapsed: "refresh cadence elapsed",
};

/** Shown when a stale-scoped action has nothing to act on. */
export const MOVEMENT_NO_STALE_MESSAGE =
  "No moved mapping shows stale-landing evidence right now.";

/** Filter vocabulary for the admin page — labels single-sourced here. */
export const MOVEMENT_FRESHNESS_FILTERS = [
  { value: "all", label: "All mappings" },
  { value: "stale", label: "Stale" },
  { value: "fresh", label: "Fresh" },
  { value: "unknown", label: "Freshness unknown" },
  { value: "unassessed", label: "Not assessed" },
] as const;
export type MovementFreshnessFilter = (typeof MOVEMENT_FRESHNESS_FILTERS)[number]["value"];

// ─── Assessment ─────────────────────────────────────────────────────────

/** An imported refresh cadence. None exists in VizShift today — the QMC
 * scheduler import is a separate task — so callers pass null and every
 * cadence-dependent branch stays unreachable until real evidence arrives. */
export interface MovementRefreshCadence {
  intervalMs: number;
  /** Provenance of the cadence, e.g. "qmc_import" — imported evidence only. */
  basis: string;
}

export interface MovementFreshnessInput {
  /** The mapping's last recorded run (Microsoft-reported status). */
  lastRun?: { jobInstanceId: string; status: string } | null;
  /** The persisted arrival verification (run-keyed). */
  verification?: Pick<
    MovementVerificationRecord,
    "verdict" | "jobInstanceId" | "checkedAt" | "expectedRows"
  > | null;
  /** Latest converted source copy's recorded timestamp (either stored form). */
  sourceCopyTimestamp?: string | null;
  /** Latest converted source copy's header row count. */
  sourceRecordCount?: number | null;
  cadence?: MovementRefreshCadence | null;
  /** Injected clock for deterministic assessment and tests. */
  nowMs: number;
}

export interface MovementFreshnessAssessment {
  verdict: MovementFreshnessVerdict;
  staleBasis?: MovementStaleBasis;
  unknownReason?: MovementFreshnessUnknownReason;
  /** checkedAt of the verified arrival this assessment is anchored to. */
  lastVerifiedAt?: string;
  sourceCopyTimestamp?: string;
  sourceRecordCount?: number;
  /** Row count the verified arrival matched (from the verification record). */
  expectedRows?: number;
  /** The single-sourced sentence surfaces render verbatim. */
  note: string;
}

/** Human age like "3 days" / "5 hours" / "less than a minute". */
export function formatAgeText(ageMs: number): string {
  const ms = ageMs < 0 ? 0 : ageMs;
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "less than a minute";
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"}`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"}`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? "" : "s"}`;
}

/** Cadence interval like "7 days" / "12 hours" / "90 minutes". */
export function formatCadenceText(intervalMs: number): string {
  if (intervalMs % 86_400_000 === 0) {
    const d = intervalMs / 86_400_000;
    return `${d} day${d === 1 ? "" : "s"}`;
  }
  if (intervalMs % 3_600_000 === 0) {
    const h = intervalMs / 3_600_000;
    return `${h} hour${h === 1 ? "" : "s"}`;
  }
  const m = Math.max(1, Math.round(intervalMs / 60_000));
  return `${m} minute${m === 1 ? "" : "s"}`;
}

/**
 * Assess one moved mapping's landing freshness from persisted facts only.
 * Returns null when there is nothing to assess: no recorded run, or the
 * last run did not complete (an in-flight or failed run's landing state
 * is described by the run status itself, not by a freshness claim).
 */
export function assessLandingFreshness(
  input: MovementFreshnessInput,
): MovementFreshnessAssessment | null {
  const run = input.lastRun;
  if (!run || run.status !== "Completed") return null;

  const srcTs = input.sourceCopyTimestamp ?? undefined;
  const srcCount =
    typeof input.sourceRecordCount === "number" ? input.sourceRecordCount : undefined;
  const sourceFacts = {
    ...(srcTs !== undefined ? { sourceCopyTimestamp: srcTs } : {}),
    ...(srcCount !== undefined ? { sourceRecordCount: srcCount } : {}),
  };

  const v = input.verification;
  // Verification is run-keyed: a record for an older run does not describe
  // the landing this completed run produced.
  if (!v || v.jobInstanceId !== run.jobInstanceId) {
    return {
      verdict: "unknown",
      unknownReason: "never_verified",
      ...sourceFacts,
      note:
        "Unknown — this completed run's arrival was never verified, so there is no verified landing to compare the source against. Verify arrival first.",
    };
  }
  if (v.verdict !== "verified") {
    return {
      verdict: "unknown",
      unknownReason: "last_check_not_verified",
      ...sourceFacts,
      note: `Unknown — the last arrival check recorded "${v.verdict}", not a verified arrival, so there is no verified baseline to compare the source against.`,
    };
  }

  const verifiedEpoch = qvdTimestampEpochMs(v.checkedAt);
  const anchored = {
    lastVerifiedAt: v.checkedAt,
    ...sourceFacts,
    ...(typeof v.expectedRows === "number" ? { expectedRows: v.expectedRows } : {}),
  };
  if (verifiedEpoch === null) {
    return {
      verdict: "unknown",
      unknownReason: "unparseable_verified_at",
      ...anchored,
      note:
        "Unknown — the verified arrival's timestamp could not be parsed, so the landing's age cannot be computed.",
    };
  }

  // Hard staleness evidence #1: a source copy recorded AFTER the verified
  // arrival (epoch-normalized — the two stored timestamp forms never
  // compare lexicographically).
  const srcEpoch = qvdTimestampEpochMs(srcTs);
  if (srcEpoch !== null && srcEpoch > verifiedEpoch) {
    return {
      verdict: "stale",
      staleBasis: "source_newer",
      ...anchored,
      note: `Stale — a converted copy of the source carries timestamp ${srcTs}, later than the verified arrival at ${v.checkedAt}. The landed data predates the source's latest recorded state; re-run the move.`,
    };
  }
  // Hard staleness evidence #2: the latest copy's header row count no
  // longer matches the count the arrival verification matched.
  if (srcCount !== undefined && typeof v.expectedRows === "number" && srcCount !== v.expectedRows) {
    return {
      verdict: "stale",
      staleBasis: "count_changed",
      ...anchored,
      note: `Stale — the latest converted copy's header records ${srcCount} rows, but the verified arrival matched ${v.expectedRows}. The source's recorded row count changed after the move; re-run the move.`,
    };
  }

  const ageText = formatAgeText(input.nowMs - verifiedEpoch);
  if (input.cadence) {
    const cadenceText = formatCadenceText(input.cadence.intervalMs);
    if (input.nowMs - verifiedEpoch > input.cadence.intervalMs) {
      return {
        verdict: "stale",
        staleBasis: "cadence_elapsed",
        ...anchored,
        note: `Stale — the imported refresh cadence says the source reloads every ${cadenceText}, and the arrival was verified ${ageText} ago, so at least one scheduled source reload postdates the verified landing; re-run the move.`,
      };
    }
    return {
      verdict: "fresh",
      ...anchored,
      note: `Fresh — verified ${ageText} ago, within the imported refresh cadence (every ${cadenceText}), with no newer source evidence recorded.`,
    };
  }
  return {
    verdict: "unknown",
    unknownReason: "no_cadence",
    ...anchored,
    note: `Unknown — last verified ${ageText} ago. No newer source copy is recorded, but the source's refresh cadence is not imported, so currency cannot be asserted either way.`,
  };
}
