import { describe, it, expect } from "vitest";
import {
  resolveMeasureFidelityReadiness,
  formatReadinessLines,
  formatRunSummaryLines,
  verdictForAggregate,
  type MeasureFidelityReadinessInput,
} from "./measureFidelitySelfTest";
import type { MeasureFidelityAggregate } from "@shared/schema";

const base: MeasureFidelityReadinessInput = {
  samplingDensity: "medium",
  sampleCount: 1000,
  xmlaEndpoint: "https://xmla.example/executeQueries",
  xmlaTokenPresent: true,
  xmlaDatasetId: "ds-1",
  qlikUrlFromSettings: null,
  qlikUrlFromEnv: "https://qlik.example",
  qlikTokenPresent: true,
  qlikDefaultAppId: "app-1",
};

const agg = (over: Partial<MeasureFidelityAggregate>): MeasureFidelityAggregate => ({
  total: 0,
  matched: 0,
  mismatched: 0,
  qlikErrors: 0,
  pbixErrors: 0,
  manual: 0,
  dataMatchPct: null,
  ...over,
});

describe("resolveMeasureFidelityReadiness", () => {
  it("wouldRun when density on and both endpoints resolve", () => {
    const r = resolveMeasureFidelityReadiness(base);
    expect(r.wouldRun).toBe(true);
    expect(r.blockers).toHaveLength(0);
    expect(r.qlikUrlSource).toBe("env");
    expect(r.qlikUrl).toBe("https://qlik.example");
  });

  it("admin-ui qlik url wins over env", () => {
    const r = resolveMeasureFidelityReadiness({
      ...base,
      qlikUrlFromSettings: "https://admin.example",
    });
    expect(r.qlikUrlSource).toBe("admin-ui");
    expect(r.qlikUrl).toBe("https://admin.example");
  });

  it("density off is a hard blocker", () => {
    const r = resolveMeasureFidelityReadiness({
      ...base,
      samplingDensity: "off",
      sampleCount: 0,
    });
    expect(r.wouldRun).toBe(false);
    expect(r.densityOff).toBe(true);
    expect(r.blockers.some((b) => b.includes("off"))).toBe(true);
  });

  it("missing xmla endpoint blocks", () => {
    const r = resolveMeasureFidelityReadiness({ ...base, xmlaEndpoint: null });
    expect(r.wouldRun).toBe(false);
    expect(r.xmlaEndpointResolved).toBe(false);
    expect(r.blockers.some((b) => b.includes("XMLA endpoint"))).toBe(true);
  });

  it("missing qlik url (both sources) blocks", () => {
    const r = resolveMeasureFidelityReadiness({
      ...base,
      qlikUrlFromSettings: null,
      qlikUrlFromEnv: null,
    });
    expect(r.wouldRun).toBe(false);
    expect(r.qlikUrlResolved).toBe(false);
    expect(r.qlikUrlSource).toBeNull();
    expect(r.blockers.some((b) => b.includes("Qlik Engine URL"))).toBe(true);
  });

  it("missing default app id is a warning, not a blocker (per-job override)", () => {
    const r = resolveMeasureFidelityReadiness({ ...base, qlikDefaultAppId: null });
    expect(r.wouldRun).toBe(true);
    expect(r.blockers).toHaveLength(0);
    expect(r.warnings.some((w) => w.includes("default Qlik app id"))).toBe(true);
  });

  it("missing tokens surface as warnings", () => {
    const r = resolveMeasureFidelityReadiness({
      ...base,
      qlikTokenPresent: false,
      xmlaTokenPresent: false,
    });
    expect(r.wouldRun).toBe(true);
    expect(r.warnings.some((w) => w.includes("Qlik Engine bearer token"))).toBe(true);
    expect(r.warnings.some((w) => w.includes("XMLA bearer token"))).toBe(true);
  });
});

describe("verdictForAggregate", () => {
  it("heuristic when aggregate is null", () => {
    const v = verdictForAggregate(null);
    expect(v.measured).toBe(false);
    expect(v.label).toBe("Heuristic estimate");
  });

  it("heuristic when total is zero", () => {
    expect(verdictForAggregate(agg({ total: 0 })).measured).toBe(false);
  });

  it("heuristic when dataMatchPct is null (all errors)", () => {
    const v = verdictForAggregate(agg({ total: 3, qlikErrors: 3, dataMatchPct: null }));
    expect(v.measured).toBe(false);
    expect(v.label).toBe("Heuristic estimate");
  });

  it("measured 100% clean", () => {
    const v = verdictForAggregate(
      agg({ total: 4, matched: 4, dataMatchPct: 1 }),
    );
    expect(v.measured).toBe(true);
    expect(v.dataPct).toBe(100);
    expect(v.label).toBe("Measured: 100% data");
  });

  it("measured partial reports mismatch count", () => {
    const v = verdictForAggregate(
      agg({ total: 4, matched: 3, mismatched: 1, dataMatchPct: 0.75 }),
    );
    expect(v.measured).toBe(true);
    expect(v.dataPct).toBe(75);
    expect(v.label).toBe("Measured: 75% data (1 mismatched)");
  });
});

describe("formatReadinessLines", () => {
  it("renders a ready report with the run hint", () => {
    const lines = formatReadinessLines(resolveMeasureFidelityReadiness(base));
    const text = lines.join("\n");
    expect(text).toContain("Comparator would run: yes");
    expect(text).toContain("measure-fidelity run --job");
  });

  it("renders blockers when not ready", () => {
    const lines = formatReadinessLines(
      resolveMeasureFidelityReadiness({ ...base, xmlaEndpoint: null }),
    );
    const text = lines.join("\n");
    expect(text).toContain("Blockers:");
    expect(text).toContain("Not ready");
  });
});

describe("formatRunSummaryLines", () => {
  it("go verdict when measured numbers exist", () => {
    const lines = formatRunSummaryLines(
      "job-1",
      { status: "ok", insertedSamples: 4, comparedMeasures: 4 },
      agg({ total: 4, matched: 4, dataMatchPct: 1 }),
    );
    const text = lines.join("\n");
    expect(text).toContain("Measured: 100% data");
    expect(text).toContain("GO/NO-GO: measured numbers are live");
  });

  it("no-go verdict when the runner produced no comparable samples", () => {
    const lines = formatRunSummaryLines(
      "job-1",
      { status: "no_xmla_endpoint", insertedSamples: 0, comparedMeasures: 0 },
      null,
    );
    const text = lines.join("\n");
    expect(text).toContain("Heuristic estimate");
    expect(text).toContain("GO/NO-GO: no measured numbers yet");
  });
});
