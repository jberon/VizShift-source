/**
 * Task #500 — landing-freshness assessor. Pure-function tests: every
 * verdict path, the two persisted timestamp forms (QVD header UTC-no-
 * suffix vs ISO-Z), and the honesty rules — no cadence never fabricates
 * staleness, and "fresh" is unreachable without imported cadence.
 */
import { describe, it, expect } from "vitest";
import {
  qvdTimestampEpochMs,
  assessLandingFreshness,
  formatAgeText,
  formatCadenceText,
  MOVEMENT_FRESHNESS_LABELS,
  MOVEMENT_FRESHNESS_FILTERS,
} from "./movementFreshness";

const NOW = Date.parse("2026-08-23T12:00:00.000Z");
const RUN = { jobInstanceId: "ji-1", status: "Completed" };
const DAY = 86_400_000;

function verified(over: Record<string, unknown> = {}) {
  return {
    verdict: "verified" as const,
    jobInstanceId: "ji-1",
    checkedAt: "2026-08-20T12:00:00.000Z",
    expectedRows: 1000,
    ...over,
  };
}

describe("qvdTimestampEpochMs", () => {
  it("parses both persisted forms as UTC and orders them by epoch, not text", () => {
    // Header form (no suffix) vs ISO-Z on the same date: lexicographic
    // comparison sorts "T" (0x54) after " " (0x20) and would pick the
    // WRONG copy — epoch comparison must say the 09:00 header copy is later.
    const headerForm = qvdTimestampEpochMs("2026-08-10 09:00:00");
    const isoForm = qvdTimestampEpochMs("2026-08-10T08:00:00.000Z");
    expect(headerForm).toBe(Date.parse("2026-08-10T09:00:00Z"));
    expect(isoForm).toBe(Date.parse("2026-08-10T08:00:00.000Z"));
    expect(headerForm! > isoForm!).toBe(true);
    expect("2026-08-10 09:00:00" < "2026-08-10T08:00:00.000Z").toBe(true); // the trap
  });

  it("returns null for absent or unparseable input", () => {
    expect(qvdTimestampEpochMs(undefined)).toBeNull();
    expect(qvdTimestampEpochMs(null)).toBeNull();
    expect(qvdTimestampEpochMs("")).toBeNull();
    expect(qvdTimestampEpochMs("not a date")).toBeNull();
  });
});

describe("assessLandingFreshness — applicability", () => {
  it("returns null when nothing has moved (no run recorded)", () => {
    expect(assessLandingFreshness({ lastRun: null, nowMs: NOW })).toBeNull();
    expect(assessLandingFreshness({ nowMs: NOW })).toBeNull();
  });

  it("returns null while the last run is not Completed — the run status, not a freshness claim, describes that state", () => {
    for (const status of ["NotStarted", "InProgress", "Failed", "Unknown"]) {
      expect(
        assessLandingFreshness({
          lastRun: { jobInstanceId: "ji-1", status },
          verification: verified(),
          nowMs: NOW,
        }),
      ).toBeNull();
    }
  });
});

describe("assessLandingFreshness — unknown reasons (named, never a shrug)", () => {
  it("never-verified completed run → unknown/never_verified", () => {
    const a = assessLandingFreshness({ lastRun: RUN, verification: null, nowMs: NOW });
    expect(a).toMatchObject({ verdict: "unknown", unknownReason: "never_verified" });
    expect(a!.note).toContain("never verified");
  });

  it("a verification for an OLDER run does not describe this run → never_verified", () => {
    const a = assessLandingFreshness({
      lastRun: { jobInstanceId: "ji-2", status: "Completed" },
      verification: verified({ jobInstanceId: "ji-1" }),
      nowMs: NOW,
    });
    expect(a).toMatchObject({ verdict: "unknown", unknownReason: "never_verified" });
  });

  it("current check that did not verify (mismatch/unverifiable) → last_check_not_verified, naming the recorded verdict", () => {
    for (const verdict of ["mismatch", "unverifiable"] as const) {
      const a = assessLandingFreshness({
        lastRun: RUN,
        verification: verified({ verdict }),
        nowMs: NOW,
      });
      expect(a).toMatchObject({ verdict: "unknown", unknownReason: "last_check_not_verified" });
      expect(a!.note).toContain(`"${verdict}"`);
    }
  });

  it("verified but no cadence and no newer source → unknown with the last-verified age, never fabricated staleness", () => {
    const a = assessLandingFreshness({
      lastRun: RUN,
      verification: verified(), // checked 3 days before NOW
      sourceCopyTimestamp: "2026-08-19 00:00:00", // older than the check
      sourceRecordCount: 1000, // matches expectedRows
      cadence: null,
      nowMs: NOW,
    });
    expect(a).toMatchObject({ verdict: "unknown", unknownReason: "no_cadence" });
    expect(a!.note).toContain("last verified 3 days ago");
    expect(a!.note).toContain("cadence is not imported");
    expect(a!.lastVerifiedAt).toBe("2026-08-20T12:00:00.000Z");
  });

  it("unparseable verification timestamp → unknown/unparseable_verified_at", () => {
    const a = assessLandingFreshness({
      lastRun: RUN,
      verification: verified({ checkedAt: "garbage" }),
      nowMs: NOW,
    });
    expect(a).toMatchObject({ verdict: "unknown", unknownReason: "unparseable_verified_at" });
  });
});

describe("assessLandingFreshness — stale requires hard evidence", () => {
  it("source copy AFTER the verified arrival → stale/source_newer (verified-then-source-updated edge)", () => {
    const a = assessLandingFreshness({
      lastRun: RUN,
      verification: verified({ checkedAt: "2026-08-20T12:00:00.000Z" }),
      sourceCopyTimestamp: "2026-08-21 06:00:00", // header form, later
      nowMs: NOW,
    });
    expect(a).toMatchObject({ verdict: "stale", staleBasis: "source_newer" });
    expect(a!.note).toContain("2026-08-21 06:00:00");
    expect(a!.note).toContain("2026-08-20T12:00:00.000Z");
  });

  it("epoch-normalizes the two timestamp forms — a header-form copy minutes newer than an ISO-Z check is stale even though it sorts EARLIER as text", () => {
    const checkedAt = "2026-08-21T05:00:00.000Z";
    const sourceTs = "2026-08-21 05:30:00"; // later by epoch, earlier as a string
    expect(sourceTs < checkedAt).toBe(true); // the lexicographic trap
    const a = assessLandingFreshness({
      lastRun: RUN,
      verification: verified({ checkedAt }),
      sourceCopyTimestamp: sourceTs,
      nowMs: NOW,
    });
    expect(a).toMatchObject({ verdict: "stale", staleBasis: "source_newer" });
  });

  it("header row count changed vs the verified count → stale/count_changed even without a newer timestamp", () => {
    const a = assessLandingFreshness({
      lastRun: RUN,
      verification: verified({ expectedRows: 1000 }),
      sourceCopyTimestamp: "2026-08-19 00:00:00", // NOT newer
      sourceRecordCount: 1200,
      nowMs: NOW,
    });
    expect(a).toMatchObject({ verdict: "stale", staleBasis: "count_changed" });
    expect(a!.note).toContain("1200 rows");
    expect(a!.note).toContain("matched 1000");
  });

  it("equal counts and an older copy are NOT stale evidence", () => {
    const a = assessLandingFreshness({
      lastRun: RUN,
      verification: verified({ expectedRows: 1000 }),
      sourceCopyTimestamp: "2026-08-19 00:00:00",
      sourceRecordCount: 1000,
      nowMs: NOW,
    });
    expect(a!.verdict).toBe("unknown");
  });
});

describe("assessLandingFreshness — cadence (optional input; none exists in VizShift today)", () => {
  const cadence = { intervalMs: DAY, basis: "qmc_import" };

  it("within the cadence window with no newer source → fresh", () => {
    const a = assessLandingFreshness({
      lastRun: RUN,
      verification: verified({ checkedAt: new Date(NOW - DAY / 2).toISOString() }),
      cadence,
      nowMs: NOW,
    });
    expect(a).toMatchObject({ verdict: "fresh" });
    expect(a!.note).toContain("every 1 day");
  });

  it("cadence elapsed since the verified arrival → stale/cadence_elapsed", () => {
    const a = assessLandingFreshness({
      lastRun: RUN,
      verification: verified({ checkedAt: new Date(NOW - 3 * DAY).toISOString() }),
      cadence,
      nowMs: NOW,
    });
    expect(a).toMatchObject({ verdict: "stale", staleBasis: "cadence_elapsed" });
  });

  it("newer source evidence beats an in-window cadence — fresh is never claimed over hard staleness", () => {
    const a = assessLandingFreshness({
      lastRun: RUN,
      verification: verified({ checkedAt: new Date(NOW - DAY / 2).toISOString() }),
      sourceCopyTimestamp: new Date(NOW - DAY / 4).toISOString(),
      cadence,
      nowMs: NOW,
    });
    expect(a).toMatchObject({ verdict: "stale", staleBasis: "source_newer" });
  });

  it("without cadence, fresh is unreachable by design", () => {
    const a = assessLandingFreshness({
      lastRun: RUN,
      verification: verified(),
      cadence: null,
      nowMs: NOW,
    });
    expect(a!.verdict).not.toBe("fresh");
  });
});

describe("wording helpers", () => {
  it("formatAgeText picks honest units", () => {
    expect(formatAgeText(-5)).toBe("less than a minute");
    expect(formatAgeText(30_000)).toBe("less than a minute");
    expect(formatAgeText(90_000)).toBe("1 minute");
    expect(formatAgeText(30 * 60_000)).toBe("30 minutes");
    expect(formatAgeText(5 * 3_600_000)).toBe("5 hours");
    expect(formatAgeText(3 * DAY)).toBe("3 days");
  });

  it("formatCadenceText renders whole days/hours/minutes", () => {
    expect(formatCadenceText(DAY)).toBe("1 day");
    expect(formatCadenceText(7 * DAY)).toBe("7 days");
    expect(formatCadenceText(12 * 3_600_000)).toBe("12 hours");
    expect(formatCadenceText(90 * 60_000)).toBe("90 minutes");
  });

  it("labels and filter vocabulary cover every verdict", () => {
    expect(Object.keys(MOVEMENT_FRESHNESS_LABELS).sort()).toEqual(["fresh", "stale", "unknown"]);
    const values = MOVEMENT_FRESHNESS_FILTERS.map((f) => f.value);
    expect(values).toEqual(["all", "stale", "fresh", "unknown", "unassessed"]);
  });
});
