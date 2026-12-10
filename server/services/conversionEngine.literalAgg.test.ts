/**
 * Regression tests — numeric-literal aggregation arguments through the
 * PATTERN-FIRST ConversionEngine path (architect review, 2026-08-05).
 *
 * Qlik row-counting idioms like `Count({1} 1)` / `Sum({<F={'X'}>} 1)` used
 * to match set-analysis patterns whose templates interpolate the argument
 * verbatim, emitting invalid DAX (`COUNT(1)`, `SUM(1)`, `SUM(2)`) marked
 * high-confidence / auto — plausible-but-wrong output, an honesty-contract
 * violation. The guard (`isLiteralAggPatternMatch`) makes every dispatch
 * site skip such matches so the legacy translator's literal-aggregation
 * port handles them: COUNTROWS forms with a disclosed <TABLE> placeholder
 * at low confidence, or an honest manual-rewrite refusal.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { ConversionEngine } from "./conversionEngine";

// Invalid DAX shapes that must never be emitted: an aggregation whose
// argument is a bare numeric literal.
const INVALID_LITERAL_AGG = /\b(SUM|COUNT|AVERAGE|MIN|MAX)\s*\(\s*[+-]?\d+(?:\.\d+)?\s*\)/i;

describe("ConversionEngine — numeric-literal aggregation honesty", () => {
  let engine: ConversionEngine;

  beforeEach(() => {
    engine = new ConversionEngine();
  });

  const literalCases = [
    "Count({1} 1)",
    "Sum({1} 1)",
    "Sum({1} 2)",
    "Avg({1} 1)",
    "Sum({<Region={'US'}>} 1)",
    "Sum({$} 1)",
    "Sum({1} 2.5)",
  ];

  for (const qlik of literalCases) {
    it(`never emits invalid literal-agg DAX as auto/high for ${qlik}`, async () => {
      const result = await engine.convert({
        expression: qlik,
        expressionType: "auto",
      });

      // 1. The output must not contain SUM(1)/COUNT(2)-style invalid DAX.
      expect(result.convertedExpression).not.toMatch(INVALID_LITERAL_AGG);

      // 2. It must not be presented as finished high-confidence work.
      expect(result.confidenceLevel).not.toBe("high");
      expect(
        result.manualReviewRequired || result.confidenceLevel === "low",
      ).toBe(true);

      // 3. The uncertainty must be disclosed, not silent: either a warning
      //    or an explicit placeholder/refusal in the output.
      const disclosed =
        (result.warnings?.length ?? 0) > 0 ||
        result.convertedExpression.includes("<TABLE>") ||
        result.convertedExpression.includes("ERROR(");
      expect(disclosed).toBe(true);
    });
  }

  it("ports Sum({1} N) to N × COUNTROWS (parity with the {<…>} and {$} literal ports)", async () => {
    const result = await engine.convert({
      expression: "Sum({1} 2)",
      expressionType: "auto",
    });
    expect(result.convertedExpression).toContain(
      "2 * CALCULATE(COUNTROWS(<TABLE>), REMOVEFILTERS())",
    );
    expect(result.confidenceLevel).not.toBe("high");
  });

  it("still auto-converts full-set with a real column argument (guard must not over-block)", async () => {
    const result = await engine.convert({
      expression: "Count({1} Sales)",
      expressionType: "auto",
    });
    expect(result.convertedExpression).toContain("REMOVEFILTERS");
    expect(result.convertedExpression).not.toMatch(INVALID_LITERAL_AGG);
    // Column-argument full set stays an automatic, runnable port.
    expect(result.convertedExpression).toContain("COUNT(");
  });

  it("still auto-converts simple set filter with a real column argument", async () => {
    const result = await engine.convert({
      expression: "Sum({<Year={'2024'}>} Sales)",
      expressionType: "auto",
    });
    expect(result.convertedExpression).toContain("CALCULATE");
    expect(result.convertedExpression).not.toMatch(INVALID_LITERAL_AGG);
  });
});
