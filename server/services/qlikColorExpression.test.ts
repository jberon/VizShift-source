/**
 * Tests for the Qlik color expression → DAX SWITCH translator (Task #83).
 *
 * The translator is conservative-by-design: a wrong color rule on a
 * clinician's mortality KPI is a real patient-safety hazard, so anything
 * we can't deterministically translate must fall back via `ok: false`.
 * These tests pin both the happy paths AND the must-not-translate paths.
 */

import { describe, expect, it } from "vitest";
import { translateColorExpression } from "./qlikColorExpression";

describe("translateColorExpression", () => {
  it("translates a single-threshold if() into SWITCH(TRUE(), …)", () => {
    const r = translateColorExpression({
      expression: "if(Sum(Sales) > 100, green(), red())",
      parentMeasureName: "TotalSales",
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.dax).toContain("SWITCH(");
    expect(r.dax).toContain("TRUE()");
    expect(r.dax).toContain("[TotalSales] > 100");
    expect(r.dax).toContain('"#00B050"'); // green
    expect(r.dax).toContain('"#FF0000"'); // red default
    expect(r.branchCount).toBe(2);
    expect(r.isLiteral).toBe(false);
  });

  it("translates a chained 3-branch if into a 3-branch SWITCH", () => {
    const r = translateColorExpression({
      expression:
        "if(Avg(LOS) > 7, red(), if(Avg(LOS) > 3, yellow(), green()))",
      parentMeasureName: "AvgLOS",
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.branchCount).toBe(3);
    expect(r.dax).toContain("[AvgLOS] > 7");
    expect(r.dax).toContain("[AvgLOS] > 3");
    expect(r.dax).toContain('"#FFC000"'); // yellow → Power BI safe yellow
    expect(r.hexFallback).toBe("#00B050"); // green is the trailing default
  });

  it("normalizes hex literals + accepts rgb()/argb()", () => {
    const a = translateColorExpression({
      expression: "'#abcdef'",
      parentMeasureName: "X",
    });
    expect(a.ok).toBe(true);
    if (a.ok) expect(a.hexFallback).toBe("#ABCDEF");

    const b = translateColorExpression({
      expression: "rgb(255, 192, 0)",
      parentMeasureName: "X",
    });
    expect(b.ok).toBe(true);
    if (b.ok) expect(b.hexFallback).toBe("#FFC000");

    const c = translateColorExpression({
      expression: "argb(255, 0, 176, 80)",
      parentMeasureName: "X",
    });
    expect(c.ok).toBe(true);
    if (c.ok) expect(c.hexFallback).toBe("#00B050");
  });

  it("treats a bare color literal as a constant SWITCH-free DAX literal", () => {
    const r = translateColorExpression({
      expression: "red()",
      parentMeasureName: "Anything",
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.isLiteral).toBe(true);
    expect(r.dax).toBe('"#FF0000"');
    expect(r.dax).not.toContain("SWITCH");
  });

  it("rejects set-analysis (clinician-safety hazard if mistranslated)", () => {
    const r = translateColorExpression({
      expression: "if(Sum({<Year={2025}>}Mortality) > 0.05, red(), green())",
      parentMeasureName: "MortalityRate",
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason).toBe("cf_unparseable");
  });

  it("rejects boolean conjunctions in the condition", () => {
    const r = translateColorExpression({
      expression: "if(Sum(Sales) > 100 and Sum(Sales) < 200, green(), red())",
      parentMeasureName: "X",
    });
    expect(r.ok).toBe(false);
  });

  it("rejects an unknown named color (no silent default)", () => {
    const r = translateColorExpression({
      expression: "if(Sum(Sales) > 100, magenta_burst(), green())",
      parentMeasureName: "X",
    });
    expect(r.ok).toBe(false);
  });

  it("rejects more branches than the safety cap", () => {
    // 9 nested if() branches — exceeds MAX_BRANCHES=8.
    let expr = "green()";
    for (let i = 0; i < 9; i++) {
      expr = `if(Sum(X) > ${i}, red(), ${expr})`;
    }
    const r = translateColorExpression({
      expression: expr,
      parentMeasureName: "X",
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason).toBe("cf_too_complex");
  });

  it("returns failure on empty input", () => {
    const r = translateColorExpression({
      expression: "",
      parentMeasureName: "X",
    });
    expect(r.ok).toBe(false);
  });

  it("rejects when CF condition aggregates a different measure than its parent (Task #83 review)", () => {
    // Parent measure is Sum(Sales) but the CF condition references
    // Avg(Mortality) — a clinician-safety hazard if mistranslated because
    // the visible value would be colored by an unrelated metric.
    const r = translateColorExpression({
      expression: "if(Avg(Mortality) > 5, red(), green())",
      parentMeasureName: "Sales",
      parentMeasureExpression: "Sum(Sales)",
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason).toBe("cf_references_distinct_aggregation");
  });

  it("accepts when CF condition aggregates the same measure as its parent", () => {
    const r = translateColorExpression({
      expression: "if(Sum(Sales) > 100, red(), green())",
      parentMeasureName: "Sales",
      parentMeasureExpression: "Sum(Sales)",
    });
    expect(r.ok).toBe(true);
  });
});
