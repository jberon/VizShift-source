/**
 * Task #86 — focused unit tests for the status-driven honesty badge.
 * Locks the contract that `no_baseline` and any non-terminal/error
 * state degrade to a heuristic / pending / failed label rather than
 * a measured one — preventing the CF7 analyst-trust regression the
 * task was created to close.
 */
import { describe, it, expect } from "vitest";
import { deriveFidelityBadge } from "@/components/VisualDiffPanel";

const base = {
  id: "j1",
  completedAt: null,
  errorMessage: null,
  total: 0,
  passed: 0,
  review: 0,
};

describe("deriveFidelityBadge", () => {
  it("returns heuristic when no fidelity job exists", () => {
    const b = deriveFidelityBadge(undefined);
    expect(b.kind).toBe("heuristic");
    expect(b.pct).toBeNull();
  });

  it("returns heuristic for terminal no_baseline (even when pages exist)", () => {
    const b = deriveFidelityBadge({ ...base, status: "no_baseline", total: 5, passed: 5, review: 0 });
    expect(b.kind).toBe("heuristic");
    expect(b.label).toContain("no baseline");
  });

  it("returns pending for pending/running", () => {
    expect(deriveFidelityBadge({ ...base, status: "pending" }).kind).toBe("pending");
    expect(deriveFidelityBadge({ ...base, status: "running" }).kind).toBe("pending");
  });

  it("returns measurement_failed for render_failed / sidecar_error", () => {
    expect(deriveFidelityBadge({ ...base, status: "render_failed" }).kind).toBe("measurement_failed");
    expect(deriveFidelityBadge({ ...base, status: "sidecar_error" }).kind).toBe("measurement_failed");
  });

  it("returns measured_pass when status=passed and all pages pass", () => {
    const b = deriveFidelityBadge({ ...base, status: "passed", total: 4, passed: 4, review: 0 });
    expect(b.kind).toBe("measured_pass");
    expect(b.pct).toBe(100);
  });

  it("returns measured_partial when status=partial with review pages", () => {
    const b = deriveFidelityBadge({ ...base, status: "partial", total: 5, passed: 3, review: 2 });
    expect(b.kind).toBe("measured_partial");
    expect(b.pct).toBe(60);
    expect(b.label).toContain("2 need review");
  });

  it("degrades to heuristic when terminal status reports zero pages diffed", () => {
    const b = deriveFidelityBadge({ ...base, status: "passed", total: 0, passed: 0, review: 0 });
    expect(b.kind).toBe("heuristic");
    expect(b.label).toContain("no pages diffed");
  });

  it("treats unknown status as heuristic (defensive)", () => {
    const b = deriveFidelityBadge({ ...base, status: "something_new" });
    expect(b.kind).toBe("heuristic");
  });

  // Task #106 — data-side half of the honesty badge.
  describe("with measureFidelity (Task #106)", () => {
    const agg = (matched: number, mismatched: number) => ({
      total: matched + mismatched,
      matched,
      mismatched,
      qlikErrors: 0,
      pbixErrors: 0,
      manual: 0,
      dataMatchPct: matched + mismatched > 0 ? matched / (matched + mismatched) : null,
    });

    it("upgrades passed+all-data-matched to measured_pass_data with dual-pct label", () => {
      const b = deriveFidelityBadge(
        { ...base, status: "passed", total: 4, passed: 4, review: 0 },
        agg(10, 0),
      );
      expect(b.kind).toBe("measured_pass_data");
      expect(b.pct).toBe(100);
      expect(b.dataPct).toBe(100);
      expect(b.label).toBe("Measured: 100% visual / 100% data");
    });

    it("downgrades to measured_partial_data when data side has mismatches even if visual passes", () => {
      const b = deriveFidelityBadge(
        { ...base, status: "passed", total: 4, passed: 4, review: 0 },
        agg(8, 2),
      );
      expect(b.kind).toBe("measured_partial_data");
      expect(b.dataPct).toBe(80);
      expect(b.label).toContain("80% data");
    });

    it("stays measured_partial_data when both sides flagged", () => {
      const b = deriveFidelityBadge(
        { ...base, status: "partial", total: 5, passed: 3, review: 2 },
        agg(7, 3),
      );
      expect(b.kind).toBe("measured_partial_data");
      expect(b.pct).toBe(60);
      expect(b.dataPct).toBe(70);
    });

    it("renders data-only label when no visual fidelity job exists yet", () => {
      const b = deriveFidelityBadge(undefined, agg(5, 0));
      expect(b.kind).toBe("measured_pass_data");
      expect(b.label).toBe("Measured: 100% data");
    });

    it("data-only label includes mismatched count when partial", () => {
      const b = deriveFidelityBadge(undefined, agg(7, 3));
      expect(b.kind).toBe("measured_partial_data");
      expect(b.label).toContain("3 mismatched");
    });

    it("upgrades no_baseline to measured data label when comparator did run", () => {
      const b = deriveFidelityBadge({ ...base, status: "no_baseline" }, agg(10, 0));
      expect(b.kind).toBe("measured_pass_data");
      expect(b.label).toContain("no visual baseline");
    });

    it("ignores measureFidelity when dataMatchPct is null (all-error rows)", () => {
      const allErrors = {
        total: 5,
        matched: 0,
        mismatched: 0,
        qlikErrors: 5,
        pbixErrors: 0,
        manual: 0,
        dataMatchPct: null,
      };
      const b = deriveFidelityBadge(
        { ...base, status: "passed", total: 4, passed: 4, review: 0 },
        allErrors,
      );
      expect(b.kind).toBe("measured_pass");
      expect(b.dataPct).toBeNull();
    });
  });
});
