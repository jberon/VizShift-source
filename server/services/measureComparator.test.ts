import { describe, it, expect } from "vitest";
import {
  classifyPair,
  compareMeasures,
  matchPercent,
} from "./measureComparator";
import { MockMeasureEvaluator, type EvaluatorResult } from "./measureEvaluator";

const D = (sig: string) => ({ signature: sig, values: { Region: sig } });

describe("matchPercent", () => {
  it("returns 1 for identical values", () => {
    expect(matchPercent(100, 100)).toBe(1);
  });
  it("returns 1 for both zero (avoids divide-by-zero)", () => {
    expect(matchPercent(0, 0)).toBe(1);
  });
  it("scales with relative diff", () => {
    expect(matchPercent(100, 90)).toBeCloseTo(0.9, 5);
  });
  it("clamps to 0 on huge diff", () => {
    expect(matchPercent(1, 1000)).toBe(0);
  });
  it("returns 0 on NaN", () => {
    expect(matchPercent(Number.NaN, 1)).toBe(0);
  });
});

describe("classifyPair", () => {
  it("matched within default 0.5% tolerance", () => {
    const r = classifyPair(
      { ok: true, value: 100 },
      { ok: true, value: 100.1 },
    );
    expect(r.status).toBe("matched");
    expect(r.matchPct).toBeCloseTo(0.999, 2);
  });
  it("mismatched outside default tolerance", () => {
    const r = classifyPair({ ok: true, value: 100 }, { ok: true, value: 80 });
    expect(r.status).toBe("mismatched");
    expect(r.matchPct).toBeCloseTo(0.8, 2);
  });
  it("qlik_error when only qlik fails", () => {
    const r = classifyPair(
      { ok: false, reason: "auth", message: "401" },
      { ok: true, value: 100 },
    );
    expect(r.status).toBe("qlik_error");
    expect(r.errorMessage).toContain("auth");
    expect(r.matchPct).toBeNull();
  });
  it("pbix_error when only pbix fails", () => {
    const r = classifyPair(
      { ok: true, value: 100 },
      { ok: false, reason: "transport", message: "ECONNREFUSED" },
    );
    expect(r.status).toBe("pbix_error");
    expect(r.errorMessage).toContain("transport");
  });
  it("qlik_error first when both fail (carries both reasons in message)", () => {
    const r = classifyPair(
      { ok: false, reason: "auth", message: "q" },
      { ok: false, reason: "transport", message: "p" },
    );
    expect(r.status).toBe("qlik_error");
    expect(r.errorMessage).toContain("qlik:auth");
    expect(r.errorMessage).toContain("pbix:transport");
  });
  it("pbix_error when pbix returns null but qlik returns a value (measure missing)", () => {
    const r = classifyPair({ ok: true, value: 100 }, { ok: true, value: null });
    expect(r.status).toBe("pbix_error");
  });
  it("matched when both null (measure undefined for tuple on both sides)", () => {
    const r = classifyPair(
      { ok: true, value: null },
      { ok: true, value: null },
    );
    expect(r.status).toBe("matched");
    expect(r.matchPct).toBe(1);
  });
  it("respects custom relTolerance", () => {
    const tight = classifyPair(
      { ok: true, value: 100 },
      { ok: true, value: 99 },
      { relTolerance: 0.001 },
    );
    expect(tight.status).toBe("mismatched");
    const loose = classifyPair(
      { ok: true, value: 100 },
      { ok: true, value: 99 },
      { relTolerance: 0.05 },
    );
    expect(loose.status).toBe("matched");
  });
  it("respects absTolerance for tiny values", () => {
    const r = classifyPair(
      { ok: true, value: 0.0000001 },
      { ok: true, value: 0.0000002 },
      { absTolerance: 1e-6 },
    );
    expect(r.status).toBe("matched");
  });
});

describe("compareMeasures", () => {
  it("aggregates across (measure, dim) cross-product", async () => {
    const margWestErr: EvaluatorResult = {
      ok: false,
      reason: "transport",
      message: "timeout",
    };
    const qlik = new MockMeasureEvaluator(
      "qlik",
      new Map<string, EvaluatorResult>([
        ["Sales|East", { ok: true, value: 1000 }],
        ["Sales|West", { ok: true, value: 800 }],
        ["Margin|East", { ok: true, value: 150 }],
        ["Margin|West", margWestErr],
      ]),
    );
    const pbix = new MockMeasureEvaluator(
      "pbix",
      new Map<string, EvaluatorResult>([
        ["Sales|East", { ok: true, value: 1000 }],
        ["Sales|West", { ok: true, value: 600 }],
        ["Margin|East", { ok: true, value: 150 }],
        ["Margin|West", { ok: true, value: 100 }],
      ]),
    );
    const r = await compareMeasures({
      jobId: "job-1",
      qlik,
      pbix,
      measures: [
        { name: "Sales", expression: "Sum(Sales)" },
        { name: "Margin", expression: "Sum(Margin)" },
      ],
      dimensionTuples: [D("East"), D("West")],
    });
    expect(r.samples).toHaveLength(4);
    expect(r.aggregate).toEqual({
      total: 4,
      matched: 2,
      mismatched: 1,
      qlikErrors: 1,
      pbixErrors: 0,
      dataMatchPct: 2 / 3,
    });
    const salesWest = r.samples.find(
      (s) => s.measureName === "Sales" && s.dimensionSignature === "West",
    );
    expect(salesWest?.status).toBe("mismatched");
    expect(salesWest?.matchPct).toBeCloseTo(0.75, 2);
  });

  it("dataMatchPct is null when no comparable samples (all errors)", async () => {
    const err: EvaluatorResult = {
      ok: false,
      reason: "auth",
      message: "401",
    };
    const qlik = new MockMeasureEvaluator(
      "qlik",
      new Map<string, EvaluatorResult>([["X|D", err]]),
    );
    const pbix = new MockMeasureEvaluator(
      "pbix",
      new Map<string, EvaluatorResult>([["X|D", err]]),
    );
    const r = await compareMeasures({
      jobId: "job-2",
      qlik,
      pbix,
      measures: [{ name: "X", expression: "Sum(X)" }],
      dimensionTuples: [D("D")],
    });
    expect(r.aggregate.dataMatchPct).toBeNull();
    expect(r.aggregate.qlikErrors).toBe(1);
    expect(r.aggregate.matched).toBe(0);
  });

  it("empty measures or dims yields empty samples + null aggregate", async () => {
    const ev = new MockMeasureEvaluator("qlik", new Map());
    const ev2 = new MockMeasureEvaluator("pbix", new Map());
    const r = await compareMeasures({
      jobId: "job-3",
      qlik: ev,
      pbix: ev2,
      measures: [],
      dimensionTuples: [D("D")],
    });
    expect(r.samples).toHaveLength(0);
    expect(r.aggregate.dataMatchPct).toBeNull();
  });
});
