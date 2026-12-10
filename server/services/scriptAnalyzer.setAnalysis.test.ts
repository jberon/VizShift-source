import { describe, it, expect } from "vitest";
import { convertSetAnalysisToDax } from "./scriptAnalyzer";
import { translateQlikToDAX } from "../expressionTranslator";

// The interactive Set-Analysis converter is the SECOND, independent Qlik→DAX
// engine (see `.agents/memory/dual-set-analysis-engines.md`). The primary
// engine (`conversionEngine.ts`) already refuses to report a manual-review
// conversion at "high" confidence (Tasks #191/#194/#197). These tests lock in
// the same honesty guarantee for this engine: a result that raised a warning
// (i.e. needs manual review) or that produced only a comment placeholder must
// never surface at or above the "high" threshold (score >= 85 / level "high").
describe("convertSetAnalysisToDax — confidence honesty clamp", () => {
  it("clamps below 'high' when a matched pattern would otherwise score high but a warning demands manual review", () => {
    // Task #551: the old fixture ({1<...>} + the "Replace 'Table'" placeholder
    // warning) now converts CLEANLY (REMOVEFILTERS() port, no warning), so it
    // legitimately scores high. The same-field E() port keeps the premise this
    // test locks: a recognized pattern that RAISES a manual-review warning
    // must never surface at or above the high threshold.
    const result = convertSetAnalysisToDax("Sum({<Country=E({1<Year={2023}>}Country)>} Sales)");

    expect(result.warnings.length).toBeGreaterThan(0);
    expect(result.patternsUsed.length).toBeGreaterThan(0);
    expect(result.confidence.level).not.toBe("high");
    expect(result.confidence.score).toBeLessThan(85);
  });

  it("does NOT report high confidence for an alternate-state (warning) result", () => {
    const result = convertSetAnalysisToDax("Sum({$0<Region={'East'}>} Sales)");

    expect(result.warnings.length).toBeGreaterThan(0);
    expect(result.confidence.level).not.toBe("high");
    expect(result.confidence.score).toBeLessThan(85);
  });

  it("does NOT report high confidence for a partial / unrecognized placeholder", () => {
    const result = convertSetAnalysisToDax("{weird unparseable set}");

    // Comment-only DAX = nothing actually translated into runnable DAX.
    expect(result.dax.trim().startsWith("--")).toBe(true);
    expect(result.confidence.level).not.toBe("high");
    expect(result.confidence.score).toBeLessThan(85);
  });

  it("does NOT report high confidence when no set analysis is detected", () => {
    const result = convertSetAnalysisToDax("Sum(Sales)");

    expect(result.dax.trim().startsWith("--")).toBe(true);
    expect(result.confidence.level).not.toBe("high");
    expect(result.confidence.score).toBeLessThan(85);
  });

  // ── Nested-brace parsing (Task #203) ────────────────────────────────
  // The aggregation parser used to capture the set body with `\{([^}]*)\}`,
  // which stops at the FIRST nested `}`. That mis-parsed the converter's own
  // showcased examples where the value braces sit INSIDE the set braces
  // (`{$<Year={2024}>}`), emitting garbage like `SUM(>} Sales)`. These lock in
  // correct, balanced-brace extraction.
  describe("nested-brace expressions produce valid CALCULATE DAX", () => {
    it("single-value filter: Sum({$<Year={2024}>} Sales)", () => {
      const result = convertSetAnalysisToDax("Sum({$<Year={2024}>} Sales)");
      expect(result.dax).toContain("CALCULATE(");
      expect(result.dax).toContain("SUM(Sales)");
      expect(result.dax).toContain("Year = 2024");
      expect(result.dax).not.toContain(">}");
      expect(result.dax.trim().startsWith("--")).toBe(false);
    });

    it("single string value: Sum({$<Region={East}>} Sales)", () => {
      const result = convertSetAnalysisToDax("Sum({$<Region={East}>} Sales)");
      expect(result.dax).toContain("CALCULATE(");
      expect(result.dax).toContain("SUM(Sales)");
      expect(result.dax).toContain('Region = "East"');
      expect(result.dax).not.toContain(">}");
    });

    it("multi-value filter: Sum({$<Year={\"2023\",\"2024\"}>} Sales)", () => {
      const result = convertSetAnalysisToDax('Sum({$<Year={"2023","2024"}>} Sales)');
      expect(result.dax).toContain("CALCULATE(");
      expect(result.dax).toContain("Year IN {");
      expect(result.dax).toContain("2023");
      expect(result.dax).toContain("2024");
      expect(result.dax).not.toContain(">}");
    });

    it("comparison filter: Sum({$<Amount={\">=1000\"}>} Sales)", () => {
      const result = convertSetAnalysisToDax('Sum({$<Amount={">=1000"}>} Sales)');
      expect(result.dax).toContain("CALCULATE(");
      expect(result.dax).toContain("Amount >= 1000");
      expect(result.dax).not.toContain(">}");
    });

    it("clear-selection with nested filter: Sum({1<Year={2024}>} Sales)", () => {
      // Task #551 (#210): the full-set port is runnable REMOVEFILTERS() now,
      // never the silently-wrong ALL('Table') placeholder.
      const result = convertSetAnalysisToDax("Sum({1<Year={2024}>} Sales)");
      expect(result.dax).toContain("CALCULATE(");
      expect(result.dax).toContain("REMOVEFILTERS()");
      expect(result.dax).toContain("Year = 2024");
      expect(result.dax).not.toContain("ALL('Table')");
      expect(result.dax).not.toContain(">}");
    });
  });

  // ── Nested P() indirect selection: honest shared refusal ───────────
  // P()/E() element functions are advanced shapes. Rather than fabricating a
  // best-effort CALCULATETABLE(VALUES())/bare VALUES() filter (which cannot be
  // guaranteed to reproduce Qlik possible-values semantics), the friendly
  // converter now delegates to the shared honesty chokepoint
  // (`translateQlikToDAX(...).mustRewrite`) and returns the SAME non-runnable
  // ERROR("MANUAL_REWRITE_REQUIRED ...") placeholder the batch engine emits —
  // one consistent, honest result across both engines.
  describe("nested P() indirect selection returns the honest shared refusal", () => {
    it("Complex Nested showcase: Sum({$<Customer=P({$<Product={\"Premium\"}>}Customer)>} Sales)", () => {
      const result = convertSetAnalysisToDax(
        'Sum({$<Customer=P({$<Product={"Premium"}>}Customer)>} Sales)',
      );
      // No fabricated CALCULATETABLE(VALUES()) — an honest non-runnable refusal.
      expect(result.dax).toContain("MANUAL_REWRITE_REQUIRED");
      expect(result.dax).toContain("set_p_e_function");
      expect(result.dax.startsWith("ERROR(")).toBe(true);
      expect(result.dax).not.toContain("CALCULATETABLE(VALUES(Customer)");
      expect(result.warnings.length).toBeGreaterThan(0);
      expect(result.confidence.level).toBe("low");
      expect(result.confidence.score).toBeLessThan(85);
    });

    it("multi-value inner selection: Sum({$<Region=P({$<Tier={\"A\",\"B\"}>}Region)>} Sales)", () => {
      const result = convertSetAnalysisToDax(
        'Sum({$<Region=P({$<Tier={"A","B"}>}Region)>} Sales)',
      );
      expect(result.dax).toContain("MANUAL_REWRITE_REQUIRED");
      expect(result.dax).toContain("set_p_e_function");
      expect(result.dax).not.toContain("CALCULATETABLE(VALUES(Region)");
    });

    it("bare inner selection also refuses honestly: Sum({$<Customer=P({$}Customer)>} Sales)", () => {
      const result = convertSetAnalysisToDax("Sum({$<Customer=P({$}Customer)>} Sales)");
      expect(result.dax).toContain("MANUAL_REWRITE_REQUIRED");
      expect(result.dax).not.toContain("Customer IN VALUES(Customer)");
      expect(result.confidence.level).not.toBe("high");
    });
  });

  it("CAN report high confidence for a clean, warning-free translation", () => {
    // Clear-selection ({$<Region=>}) is a fully-supported pattern that emits
    // valid DAX with no warnings — this SHOULD be allowed to read as high.
    const result = convertSetAnalysisToDax("Sum({$<Region=>} Sales)");

    expect(result.warnings.length).toBe(0);
    expect(result.patternsUsed.length).toBeGreaterThan(0);
    expect(result.confidence.level).toBe("high");
    expect(result.confidence.score).toBeGreaterThanOrEqual(85);
  });
});

// Task #235 — dual-engine parity on ADVANCED whole-expression shapes.
// Before this fix the interactive converter's step parser did NOT model
// whole-expression time-intelligence / top-N shapes: it fell through to its
// single-value / comparison branches and emitted plausible-but-WRONG DAX at
// high(90) with ZERO warnings (leaking a raw `$(=AddMonths(...))`, or emitting
// `Customer = "=Rank(Sales)<=10"` as a literal filter) while the primary engine
// honestly returned DATESINPERIOD/DATEADD/DATESYTD/TOPN at medium + 1 warning.
// The converter now defers to the primary engine for `wholeExprPattern` hits, so
// the two engines can never drift on these shapes. See
// `.agents/memory/dual-set-analysis-engines.md`.
describe("convertSetAnalysisToDax — advanced whole-expression parity (Task #235)", () => {
  const advancedCases: { name: string; qlik: string; expectDaxIncludes: string }[] = [
    {
      name: "rolling-12-months",
      qlik: 'Sum({<MonthYear={">=$(=AddMonths(Max(MonthYear),-11))<=$(=Max(MonthYear))"}>} Sales)',
      expectDaxIncludes: "DATESINPERIOD(",
    },
    {
      name: "prior-period-months",
      qlik: 'Sum({<MonthYear={"=$(=AddMonths(Max(MonthYear),-3))"}>} Sales)',
      expectDaxIncludes: "DATEADD(",
    },
    {
      name: "year-to-date-flag",
      qlik: "Sum({<YTDFlag={1}>} Sales)",
      expectDaxIncludes: "DATESYTD(",
    },
    {
      name: "top-n-rank",
      qlik: 'Sum({<Customer={"=Rank(Sales)<=10"}>} Sales)',
      expectDaxIncludes: "TOPN(",
    },
  ];

  for (const c of advancedCases) {
    it(`defers to the primary engine for ${c.name} (identical DAX, confidence, warnings)`, () => {
      const primary = translateQlikToDAX(c.qlik);
      const interactive = convertSetAnalysisToDax(c.qlik);

      // The two engines must agree byte-for-byte on the translated DAX.
      expect(interactive.dax).toBe(primary.translated);
      expect(interactive.dax).toContain(c.expectDaxIncludes);

      // Honesty: an advanced pattern carries a manual-review warning and MUST
      // NOT read as high confidence in either engine.
      expect(primary.warnings.length).toBeGreaterThan(0);
      expect(interactive.warnings).toEqual(primary.warnings);
      expect(interactive.confidence.level).not.toBe("high");
      expect(interactive.confidence.score).toBeLessThan(85);

      // The old bug signature: a raw Qlik dollar-expansion or rank string
      // surfacing as EXECUTABLE DAX. Any `$(` / raw `Rank(` now only appears
      // inside the trailing `/* Qlik: <original> */` provenance comment, never
      // in the runnable DAX body.
      const daxBody = interactive.dax.split("/* Qlik:")[0];
      expect(daxBody).not.toContain("$(");
      expect(daxBody).not.toContain('="=Rank(');
    });
  }

  it("clamps a warning-bearing HIGH primary pattern (basic AGGR) below high (honesty invariant)", () => {
    // `set_aggr_basic` carries a RAW high pattern-confidence AND a manual-verify
    // warning. The batch engine clamps warning-bearing highs to medium before
    // surfacing them (conversionEngine Task #191/#194); the interactive deferral
    // must apply the SAME clamp instead of mirroring the raw "high" — otherwise a
    // result that raised a warning would dishonestly read as high AND drift from
    // the batch engine's surfaced confidence.
    const qlik = "Aggr(Sum(Sales), Region)";
    const primary = translateQlikToDAX(qlik);
    const interactive = convertSetAnalysisToDax(qlik);

    // It IS a whole-expression pattern hit that the interactive engine defers on.
    expect(interactive.dax).toBe(primary.translated);
    // The raw primary confidence is "high" and it carries a manual-review warning
    // — exactly the combination the honesty clamp exists to catch.
    expect(primary.confidence).toBe("high");
    expect(primary.warnings.length).toBeGreaterThan(0);
    expect(interactive.warnings).toEqual(primary.warnings);
    // The surfaced interactive confidence must be clamped below high.
    expect(interactive.confidence.level).not.toBe("high");
    expect(interactive.confidence.score).toBeLessThan(85);
  });

  it("does NOT hijack simple field-modifier shapes (still uses the richer step parser)", () => {
    // `{$<Field={val}>}` is NOT a whole-expression pattern — the primary engine
    // leaves it untranslated, so the interactive step parser must keep handling
    // it (multi-step breakdown + real CALCULATE), not defer.
    const result = convertSetAnalysisToDax("Sum({$<Region={'East'}>} Sales)");
    expect(result.dax).toContain("CALCULATE");
    expect(result.steps.length).toBeGreaterThan(1);
    expect(result.dax).not.toContain("/* Qlik:");
  });
});

// Task #238 — dual-engine parity on SIMPLE field-modifier shapes.
// The interactive converter and the batch engine used to run TWO independent
// parsers for `{$<Field={val}>}` / `{1<Field={val}>}`: the interactive engine
// translated them to CALCULATE(...) while the batch engine
// (`translateQlikToDAX`) left them UNTRANSLATED and then mangled them through
// its function/field/operator passes — so the same Qlik input produced two
// different answers depending on which entry point the user hit. Both engines
// now call the SAME shared `translateSimpleSetAnalysis`, so their DAX,
// warnings, and surfaced confidence must match byte-for-byte. These tests lock
// that in. See `.agents/memory/dual-set-analysis-engines.md`.
describe("convertSetAnalysisToDax — simple field-modifier parity (Task #238)", () => {
  const simpleCases: { name: string; qlik: string; expectDaxIncludes: string }[] = [
    {
      name: "current-state single numeric value",
      qlik: "Sum({$<Year={2024}>} Sales)",
      expectDaxIncludes: "Year = 2024",
    },
    {
      name: "current-state single string value",
      qlik: "Sum({$<Region={East}>} Sales)",
      expectDaxIncludes: 'Region = "East"',
    },
    {
      name: "current-state multi-value IN list",
      qlik: 'Sum({$<Year={"2023","2024"}>} Sales)',
      expectDaxIncludes: "Year IN {",
    },
    {
      name: "current-state comparison",
      qlik: 'Sum({$<Amount={">=1000"}>} Sales)',
      expectDaxIncludes: "Amount >= 1000",
    },
    {
      name: "current-state clear-selection",
      qlik: "Sum({$<Region=>} Sales)",
      expectDaxIncludes: "SUM(Sales)",
    },
    {
      name: "full-set single value",
      qlik: "Sum({1<Year={2024}>} Sales)",
      expectDaxIncludes: "REMOVEFILTERS()",
    },
  ];

  for (const c of simpleCases) {
    it(`produces IDENTICAL DAX + warnings + confidence for ${c.name}`, () => {
      const primary = translateQlikToDAX(c.qlik);
      const interactive = convertSetAnalysisToDax(c.qlik);

      // The interactive converter is now a strict presentation layer over the
      // batch engine: its DAX and warnings MUST come from the primary engine.
      expect(interactive.dax).toBe(primary.translated);
      expect(interactive.dax).toContain(c.expectDaxIncludes);
      expect(interactive.warnings).toEqual(primary.warnings);

      // Neither engine leaves the raw set-analysis brace untranslated.
      expect(interactive.dax).not.toContain(">}");
      expect(interactive.dax).not.toContain("{$<");
      expect(interactive.dax).not.toContain("{1<");
      // A real translation, not a comment placeholder.
      expect(interactive.dax.trim().startsWith("--")).toBe(false);

      // Surfaced confidence LEVEL agrees across both engines.
      const primaryLevel =
        primary.confidence === "high"
          ? "high"
          : primary.confidence === "medium"
            ? "medium"
            : "low";
      expect(interactive.confidence.level).toBe(primaryLevel);

      // The interactive engine still narrates the conversion step-by-step.
      expect(interactive.steps.length).toBeGreaterThan(0);
    });
  }

  it("batch engine now owns bare {$} and plain {<...>} via the shared parser (Task #551/#241)", () => {
    // Task #551 extends the Task #238 routing: bare `{$}`, bare `{1}`, and
    // plain `{<Field={val}>}` whole-expression aggregations all resolve
    // through the shared simple parser / shared emitters, byte-identical
    // with conversionEngine's set_current_selection / set_full_set /
    // set_simple_equals outputs.
    const bare = translateQlikToDAX("Sum({$} Sales)");
    expect(bare.translated).toBe("SUM(Sales)");
    expect(bare.warnings).toEqual([]);

    const plain = translateQlikToDAX("Sum({<Region={East}>} Sales)");
    expect(plain.translated).toBe('CALCULATE(\n    SUM(Sales),\n    Region = "East"\n)');

    // Compound expressions must NOT be swallowed whole — each occurrence
    // converts on the per-occurrence legacy path instead.
    const compound = translateQlikToDAX(
      "Sum({$<Year={2024}>} Sales) + Sum({$<Year={2023}>} Sales)",
    );
    expect(compound.translated).toContain("+");
    expect(compound.translated).not.toContain("{$<");
  });
});
