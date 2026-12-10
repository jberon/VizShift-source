import { describe, it, expect } from "vitest";
// Import from the pure module only — no asyncHandler / server bootstrap.
import { buildTranslationReport } from "./translationReport-pure";
import {
  buildFidelityReport,
  summarizeEstate,
  fidelityReportToCsv,
  estateFidelityToCsv,
} from "./fidelityReport-pure";
import type { ConversionReport } from "@shared/schema";

// Known translator outcomes (verified in expressionTranslator.test.ts):
//   Sum(Sales)               → high, no warnings          → FAITHFUL
//   RangeSum(Values)         → medium/low, not mustRewrite → NEEDS-REVIEW
//   Peek(Field, 0)           → low, not mustRewrite        → NEEDS-REVIEW
//   Sum({<C=P({1<Y={2023}>}C)>} Sales) → P() mustRewrite   → REFUSED
//   Sum({$1<Year={2024}>} Sales)       → alt-state mustRewrite → REFUSED
const FAITHFUL_EXPR = "Sum(Sales)";
const REVIEW_EXPR_A = "RangeSum(Values)";
const REVIEW_EXPR_B = "Peek(Field, 0)";
const REFUSED_EXPR_A = "Sum({<Country=P({1<Year={2023}>}Country)>} Sales)";
const REFUSED_EXPR_B = "Sum({$1<Year={2024}>} Sales)";

function fullReport(): ConversionReport {
  return {
    summary: {
      totalFields: 10,
      convertedFields: 8,
      warningsCount: 3,
      errorsCount: 2,
      recordsProcessed: 1000,
    },
    expressionConversions: [
      { original: FAITHFUL_EXPR, converted: "SUM([Sales])", type: "expression", status: "success" },
      { original: REVIEW_EXPR_A, converted: "?", type: "expression", status: "warning" },
      { original: REVIEW_EXPR_B, converted: "?", type: "expression", status: "warning" },
      { original: REFUSED_EXPR_A, converted: "(rewrite)", type: "set_analysis", status: "manual_review" },
      { original: REFUSED_EXPR_B, converted: "(rewrite)", type: "set_analysis", status: "manual_review" },
    ],
    visualSummary: {
      counts: { translated: 3, placeholder: 2, total: 5 },
      fallbackMeasureCount: 1,
      outcomes: [
        { qlikObjectId: "v1", sheetName: "S1", title: "Sales KPI", qlikChartType: "kpi", powerbiVisualType: "card", status: "translated", confidence: 90, notes: [] },
        { qlikObjectId: "v2", sheetName: "S1", title: "Weird Chart", qlikChartType: "mekko", powerbiVisualType: "table", status: "placeholder", confidence: 20, reason: "unsupported chart", notes: [] },
        { qlikObjectId: "v3", sheetName: "S2", title: "Gauge", qlikChartType: "gauge", powerbiVisualType: "table", status: "placeholder", confidence: 20, notes: [] },
      ],
    },
    mFidelity: {
      tables: [
        { tableName: "FactSales", fidelity: "real", sourceKind: "sql" },
        { tableName: "DimDate", fidelity: "real", sourceKind: "sql" },
        { tableName: "DimStore", fidelity: "placeholder", sourceKind: "inline", reason: "no connection string" },
        { tableName: "OddSource", fidelity: "manual_review", sourceKind: "rest", reason: "unsupported connector" },
      ],
      dataSources: [
        { name: "FactSales", type: "sql", kind: "table" },
        { name: "DimStore", type: "inline", kind: "table", requiresManualCompletion: true },
      ],
      counts: { real: 2, placeholder: 1 },
    },
    sectionAccessTranslation: {
      adDomain: { defaultDomain: "CORP", upnSuffix: null, aliases: 0 },
      counts: { total: 6, converted: 4, needsReview: 1, manualRequired: 1, incompatible: 0 },
      perBranch: { user: 0, group: 0, ntname: 0, admin: 0, reduction: 0, omit: 0, empty: 0 },
      perRole: [],
    },
  };
}

function job(id: string, name: string, report: ConversionReport | null, status = "completed") {
  return { id, name, status, conversionReport: report };
}

describe("buildFidelityReport — expression buckets reconcile with translation-report", () => {
  const j = job("job-1", "Sales", fullReport());
  const tr = buildTranslationReport(j);
  const fr = buildFidelityReport(j);

  it("refused == translation-report mustRewrite total", () => {
    expect(fr.categories.expressions.refused).toBe(tr.totals.mustRewrite);
  });

  it("faithful == translation-report high total (high is always warning-free & never mustRewrite)", () => {
    expect(fr.categories.expressions.faithful).toBe(tr.totals.high);
  });

  it("expression buckets are exhaustive over all expressions", () => {
    const { faithful, needsReview, refused, total } = fr.categories.expressions;
    expect(faithful + needsReview + refused).toBe(total);
    expect(total).toBe(tr.totals.expressions);
  });

  it("routes each expression into the expected bucket", () => {
    const refusedOriginals = fr.refusedExpressions.map((e) => e.original);
    const reviewOriginals = fr.reviewExpressions.map((e) => e.original);
    expect(refusedOriginals).toContain(REFUSED_EXPR_A);
    expect(refusedOriginals).toContain(REFUSED_EXPR_B);
    expect(reviewOriginals).toContain(REVIEW_EXPR_A);
    expect(reviewOriginals).toContain(REVIEW_EXPR_B);
    // The clean expression must NOT surface as outstanding work.
    expect(refusedOriginals).not.toContain(FAITHFUL_EXPR);
    expect(reviewOriginals).not.toContain(FAITHFUL_EXPR);
  });

  it("refused drill-down carries the Qlik source, the stub, and a reason", () => {
    const item = fr.refusedExpressions.find((e) => e.original === REFUSED_EXPR_A);
    expect(item).toBeDefined();
    expect(item!.translated).toMatch(/MANUAL_REWRITE_REQUIRED|ERROR\(/);
    expect(item!.reasons.length).toBeGreaterThan(0);
    expect(item!.bucket).toBe("refused");
  });
});

describe("buildFidelityReport — non-expression categories read persisted data verbatim", () => {
  const fr = buildFidelityReport(job("job-1", "Sales", fullReport()));

  it("visuals: translated=faithful, placeholder=needs-review, never refused", () => {
    expect(fr.categories.visuals).toMatchObject({ faithful: 3, needsReview: 2, refused: 0, total: 5 });
  });

  it("fallback measures are their OWN category (not folded into visuals)", () => {
    expect(fr.categories.visualMeasures).toMatchObject({ faithful: 0, needsReview: 1, refused: 0, total: 1 });
  });

  it("data-model tables: real=faithful, placeholder=needs-review, manual_review=refused", () => {
    expect(fr.categories.dataSources).toMatchObject({ faithful: 2, needsReview: 1, refused: 1, total: 4 });
    expect(fr.dataSourceItems.map((d) => d.name).sort()).toEqual(["DimStore", "OddSource"]);
  });

  it("RLS: converted=faithful, manualRequired+incompatible=refused", () => {
    expect(fr.categories.rls).toMatchObject({ faithful: 4, needsReview: 1, refused: 1, total: 6 });
  });

  it("errorsCount is surfaced separately, NOT inside any bucket", () => {
    expect(fr.errors).toBe(2);
  });
});

describe("buildFidelityReport — honest headline", () => {
  it("overall is the sum of every category and coverage uses the full denominator", () => {
    const j = job("job-1", "Sales", fullReport());
    const tr = buildTranslationReport(j);
    const fr = buildFidelityReport(j);
    const exprF = tr.totals.high;
    const exprR = tr.totals.mustRewrite;
    const exprN = tr.totals.expressions - exprF - exprR;
    expect(fr.overall.faithful).toBe(exprF + 3 + 0 + 2 + 4);
    expect(fr.overall.needsReview).toBe(exprN + 2 + 1 + 1 + 1);
    expect(fr.overall.refused).toBe(exprR + 0 + 0 + 1 + 1);
    expect(fr.overall.total).toBe(fr.overall.faithful + fr.overall.needsReview + fr.overall.refused);
    expect(fr.overall.coveragePercent).toBe(
      Math.floor((fr.overall.faithful / fr.overall.total) * 100),
    );
  });

  it("reports a truthful 100% only when there is zero outstanding work", () => {
    const clean: ConversionReport = {
      summary: { totalFields: 1, convertedFields: 1, warningsCount: 0, errorsCount: 0, recordsProcessed: 0 },
      expressionConversions: [
        { original: FAITHFUL_EXPR, converted: "SUM([Sales])", type: "expression", status: "success" },
      ],
    };
    const fr = buildFidelityReport(job("clean", "Clean", clean));
    expect(fr.overall.needsReview + fr.overall.refused).toBe(0);
    expect(fr.overall.coveragePercent).toBe(100);
  });

  it("never rounds up to 100% while any item is outstanding", () => {
    const faithfuls = Array.from({ length: 199 }, () => ({
      original: FAITHFUL_EXPR,
      converted: "SUM([Sales])",
      type: "expression" as const,
      status: "success" as const,
    }));
    const report: ConversionReport = {
      summary: { totalFields: 0, convertedFields: 0, warningsCount: 0, errorsCount: 0, recordsProcessed: 0 },
      expressionConversions: [
        ...faithfuls,
        { original: REVIEW_EXPR_A, converted: "?", type: "expression", status: "warning" },
      ],
    };
    const fr = buildFidelityReport(job("almost", "Almost", report));
    expect(fr.overall.total).toBe(200);
    expect(fr.overall.coveragePercent).toBe(99);
  });

  it("returns null coverage when there are no translatable items", () => {
    const fr = buildFidelityReport(job("empty", "Empty", null));
    expect(fr.overall.total).toBe(0);
    expect(fr.overall.coveragePercent).toBeNull();
  });
});

describe("summarizeEstate", () => {
  it("only folds in completed jobs and sums per-job reports", () => {
    const j1 = job("j1", "Alpha", fullReport());
    const j2 = job("j2", "Bravo", fullReport());
    const pending = job("j3", "Charlie", fullReport(), "pending");
    const estate = summarizeEstate([j1, j2, pending]);

    expect(estate.dashboards).toBe(2);
    expect(estate.perDashboard).toHaveLength(2);

    const one = buildFidelityReport(j1);
    expect(estate.overall.faithful).toBe(one.overall.faithful * 2);
    expect(estate.overall.needsReview).toBe(one.overall.needsReview * 2);
    expect(estate.overall.refused).toBe(one.overall.refused * 2);
    expect(estate.errors).toBe(one.errors * 2);
  });

  it("estate category totals equal Σ of per-job categories", () => {
    const j1 = job("j1", "Alpha", fullReport());
    const estate = summarizeEstate([j1]);
    const one = buildFidelityReport(j1);
    expect(estate.categories.expressions).toEqual(one.categories.expressions);
    expect(estate.categories.dataSources).toEqual(one.categories.dataSources);
  });

  it("aggregates refusal reasons across the estate", () => {
    const estate = summarizeEstate([job("j1", "Alpha", fullReport())]);
    expect(estate.topRefusalReasons.length).toBeGreaterThan(0);
    const totalRefused = estate.topRefusalReasons.reduce((s, r) => s + r.count, 0);
    expect(totalRefused).toBeGreaterThanOrEqual(estate.overall.refused === 0 ? 0 : 1);
  });

  it("sorts dashboards by heaviest manual effort first", () => {
    const heavy = job("heavy", "Heavy", fullReport());
    const cleanReport: ConversionReport = {
      summary: { totalFields: 1, convertedFields: 1, warningsCount: 0, errorsCount: 0, recordsProcessed: 0 },
      expressionConversions: [
        { original: FAITHFUL_EXPR, converted: "SUM([Sales])", type: "expression", status: "success" },
      ],
    };
    const light = job("light", "Light", cleanReport);
    const estate = summarizeEstate([light, heavy]);
    expect(estate.perDashboard[0].jobId).toBe("heavy");
  });
});

describe("CSV serializers", () => {
  it("per-job CSV lists every outstanding item with a header", () => {
    const fr = buildFidelityReport(job("job-1", "Sales", fullReport()));
    const csv = fidelityReportToCsv(fr);
    const lines = csv.trim().split("\r\n");
    expect(lines[0]).toBe("category,bucket,item,generated,reason");
    // refused + review expressions + placeholder visuals + non-real tables.
    const expected =
      fr.refusedExpressions.length + fr.reviewExpressions.length + fr.visualItems.length + fr.dataSourceItems.length;
    expect(lines.length - 1).toBe(expected);
    expect(csv).toContain("refused");
  });

  it("estate CSV emits one row per dashboard", () => {
    const estate = summarizeEstate([job("j1", "Alpha", fullReport()), job("j2", "Bravo", fullReport())]);
    const csv = estateFidelityToCsv(estate);
    const lines = csv.trim().split("\r\n");
    expect(lines[0]).toBe("dashboard,faithful,needs_review,refused,items,coverage_percent,errors");
    expect(lines.length - 1).toBe(2);
  });
});
