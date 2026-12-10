/**
 * Sprint #11 — Set Analysis edge case coverage.
 *
 * The original expressionTranslator.test.ts covers basic function and
 * field translation. This file targets the advanced Set Analysis
 * patterns we *intentionally* flag rather than auto-translate: P()/E()
 * functions, alternate-state references, set algebra operators, and
 * wildcard search expressions. The contract here is "we never silently
 * produce wrong DAX for these — we always emit a specific warning."
 */
import { describe, it, expect } from "vitest";
import { translateQlikToDAX } from "./expressionTranslator";

describe("Set Analysis edge cases", () => {
  describe("P() / E() (possible/excluded values)", () => {
    it("emits a P()/E() warning for nested possible-values syntax", () => {
      const r = translateQlikToDAX("Sum({<Country=P({1<Year={2023}>}Country)>} Sales)");
      expect(r.warnings.some((w) => /P\(\)\/E\(\)/.test(w))).toBe(true);
    });

    it("converts SAME-FIELD E() with an inner {1<...>} modifier to a replace-filter (Task #551/#213)", () => {
      // The excluded field equals the outer field, and E() runs under state
      // {1} (selection-independent), so this specific shape has a
      // deterministic port instead of a refusal.
      const r = translateQlikToDAX("Sum({<Country=E({1<Year={2023}>}Country)>} Sales)");
      expect(r.mustRewrite ?? false).toBe(false);
      expect(r.translated).toContain("FILTER(ALL(<TABLE>[Country])");
      expect(r.translated).toContain(
        "CALCULATETABLE(VALUES(<TABLE>[Country]), REMOVEFILTERS(), Year = 2023)",
      );
      expect(r.warnings.some((w) => /set_e_function_converted/.test(w))).toBe(true);
      expect(r.confidence).not.toBe("high");
    });

    it("still refuses CROSS-FIELD E() (excluded values)", () => {
      // Inner field ≠ outer field — the port above would be wrong, so the
      // honest refusal stands.
      const r = translateQlikToDAX("Sum({<Country=E({1<Year={2023}>}Region)>} Sales)");
      expect(r.warnings.some((w) => /P\(\)\/E\(\)/.test(w))).toBe(true);
    });

    it("refuses BARE E() / P(field) element functions instead of emitting string-literal filters (Task #551)", () => {
      // `Customer=E()` used to become the silently-wrong equality filter
      // `Customer = "E()"` on every surface.
      const bareE = translateQlikToDAX("Sum({<Customer=E()>} Sales)");
      expect(bareE.mustRewrite).toBe(true);
      expect(bareE.translated).not.toContain('"E()"');
      expect(bareE.warnings.some((w) => /P\(\)\/E\(\)/.test(w))).toBe(true);

      const bareP = translateQlikToDAX("Sum({<Customer=P(Customer)>} Sales)");
      expect(bareP.mustRewrite).toBe(true);
      expect(bareP.translated).not.toContain('"P(Customer)"');
      expect(bareP.warnings.some((w) => /P\(\)\/E\(\)/.test(w))).toBe(true);
    });

    it("does not trip the bare-element-function check on Euler's e() outside Set Analysis", () => {
      const r = translateQlikToDAX("If(Rate < 2 and K = e(), Sales, 0)");
      expect(r.warnings.some((w) => /P\(\)\/E\(\)/.test(w))).toBe(false);
    });

    it("does NOT trip on a function with a single letter that just happens to be P", () => {
      // Pmt is a financial function, not the set-analysis P().
      const r = translateQlikToDAX("Pmt(0.05, 12, 1000)");
      expect(r.warnings.some((w) => /P\(\)\/E\(\)/.test(w))).toBe(false);
    });
  });

  describe("Alternate-state references", () => {
    it("flags numeric alternate state {$1<...>}", () => {
      const r = translateQlikToDAX("Sum({$1<Year={2024}>} Sales)");
      expect(r.warnings.some((w) => /alternate-state/i.test(w))).toBe(true);
    });

    it("flags underscore-numeric alternate state {$_1<...>}", () => {
      const r = translateQlikToDAX("Sum({$_1<Year={2024}>} Sales)");
      expect(r.warnings.some((w) => /alternate-state/i.test(w))).toBe(true);
    });

    it("flags named-state alternate state {[State 1]<...>}", () => {
      const r = translateQlikToDAX("Sum({[State 1]<Year={2024}>} Sales)");
      expect(r.warnings.some((w) => /alternate-state/i.test(w))).toBe(true);
    });

    it("does NOT flag a vanilla {$} (current selection) as alternate state", () => {
      const r = translateQlikToDAX("Sum({$} Sales)");
      expect(r.warnings.some((w) => /alternate-state/i.test(w))).toBe(false);
    });
  });

  describe("Set algebra operators", () => {
    it("flags union of {1} + {$}", () => {
      const r = translateQlikToDAX("Sum({1+$} Sales)");
      expect(r.warnings.some((w) => /Set algebra/.test(w))).toBe(true);
    });

    it("flags intersection of {1} * {$<Country={'US'}>}", () => {
      const r = translateQlikToDAX("Sum({1*$<Country={'US'}>} Sales)");
      expect(r.warnings.some((w) => /Set algebra/.test(w))).toBe(true);
    });

    it("flags difference {1-$<Country={'US'}>}", () => {
      const r = translateQlikToDAX("Sum({1-$<Country={'US'}>} Sales)");
      expect(r.warnings.some((w) => /Set algebra/.test(w))).toBe(true);
    });

    it("does NOT trip on plain arithmetic (Year - 1)", () => {
      const r = translateQlikToDAX("Sum({<Year={=Max(Year)-1}>} Sales)");
      expect(r.warnings.some((w) => /Set algebra/.test(w))).toBe(false);
    });
  });

  describe("Wildcard search", () => {
    it("flags wildcard {<Country={\"US*\"}>}", () => {
      const r = translateQlikToDAX('Sum({<Country={"US*"}>} Sales)');
      expect(r.warnings.some((w) => /[Ww]ildcard/.test(w))).toBe(true);
    });

    it("flags single-char wildcard {<Code={\"A?B\"}>}", () => {
      const r = translateQlikToDAX('Sum({<Code={"A?B"}>} Sales)');
      expect(r.warnings.some((w) => /[Ww]ildcard/.test(w))).toBe(true);
    });

    it("does NOT trip on plain string equality {<Country={'US'}>}", () => {
      const r = translateQlikToDAX("Sum({<Country={'US'}>} Sales)");
      expect(r.warnings.some((w) => /[Ww]ildcard/.test(w))).toBe(false);
    });
  });

  describe("Confidence downgrade", () => {
    it("Set Analysis with edge-case warnings yields medium confidence (not silent high)", () => {
      const r = translateQlikToDAX("Sum({$1<Year={2024}>} Sales)");
      // Any warnings emitted from the set-analysis pass must demote confidence
      // from "high". We accept either medium or low — the contract is "not
      // silently high".
      expect(r.confidence).not.toBe("high");
    });
  });

  // Task #125: advanced Set Analysis must emit a non-runnable
  // ERROR("MANUAL_REWRITE_REQUIRED ...") placeholder and flag mustRewrite.
  describe("mustRewrite placeholders (Task #125)", () => {
    const cases: Array<{ name: string; expr: string; reasonRe: RegExp }> = [
      { name: "P() / E() (legacy fallback)", expr: "Sum({<Country=P({1<Year={2023}>}Country)>} Sales)", reasonRe: /set_p_e_function|set_p_function/ },
      { name: "alternate-state {$1<...>}",   expr: "Sum({$1<Year={2024}>} Sales)",                       reasonRe: /set_alternate_state/ },
      { name: "set algebra union {1+$}",     expr: "Sum({1+$} Sales)",                                   reasonRe: /set_algebra/ },
      { name: "wildcard search",             expr: 'Sum({<Country={"US*"}>} Sales)',                     reasonRe: /set_wildcard/ },
    ];
    for (const c of cases) {
      it(`${c.name} → ERROR() placeholder + mustRewrite=true`, () => {
        const r = translateQlikToDAX(c.expr);
        expect(r.mustRewrite).toBe(true);
        expect(r.translated).toMatch(/ERROR\("MANUAL_REWRITE_REQUIRED /);
        expect(r.confidence).toBe("low");
        expect((r.mustRewriteReasons ?? []).some((x) => c.reasonRe.test(x))).toBe(true);
      });
    }

    it("plain Set Analysis stays runnable (no ERROR() placeholder, no mustRewrite)", () => {
      const r = translateQlikToDAX("Sum({<Year={2024}>} Sales)");
      expect(r.mustRewrite).toBeFalsy();
      expect(r.translated).not.toMatch(/ERROR\("MANUAL_REWRITE_REQUIRED /);
    });

    // Task #125 review parity: legacy fallback set-algebra regex now
    // includes `/` so non-Sum symmetric-diff shapes still trip the
    // placeholder lock (pattern-library Sum-form is already covered).
    it("non-Sum symmetric-diff {1/$} via legacy fallback emits ERROR() placeholder", () => {
      const r = translateQlikToDAX("Avg({1/$<Country={'US'}>} Sales)");
      expect(r.mustRewrite).toBe(true);
      expect(r.translated).toMatch(/^ERROR\("MANUAL_REWRITE_REQUIRED \[set_algebra\]:/);
      expect((r.mustRewriteReasons ?? [])).toContain("set_algebra");
    });

    // Token-substitution path: a `[State::Field]` reference inside a
    // larger expression must lock the WHOLE expression to the
    // placeholder, not embed the ERROR() as a nested operand.
    it("bracket-form alternate-state inside If(...) locks the whole expression to the placeholder", () => {
      const expr = "If([Comparison::Year]=2024, 1, 0)";
      const r = translateQlikToDAX(expr);
      expect(r.mustRewrite).toBe(true);
      expect(r.confidence).toBe("low");
      // Whole expression replaced — must START with ERROR("MANUAL_REWRITE_REQUIRED ...
      expect(r.translated).toMatch(/^ERROR\("MANUAL_REWRITE_REQUIRED \[set_alternate_state_bracket\]:/);
      // Original expression embedded verbatim (modulo whitespace
      // collapse + double→single quote in `forceManualRewrite`).
      expect(r.translated).toContain("If([Comparison::Year]=2024, 1, 0)");
      // No surviving If(...) wrapper outside the ERROR() string.
      expect(r.translated).not.toMatch(/^If\(/);
      expect((r.mustRewriteReasons ?? [])).toContain("set_alternate_state_bracket");
    });
  });

  // Regression: the legacy parseSetExpression paths used a naive
  // `valuesStr.split(",")` that shattered a single quoted value containing a
  // comma (e.g. {'Smith, Jr'}) into two bogus members — silently producing the
  // WRONG filter/exclusion with no warning. Both the field-inclusion and
  // field-exclusion (`-=`) paths now use the quote-aware splitSetValues + the
  // shared formatSetLiteral typing, matching the patternLibrary fix.
  describe("Quote-aware value splitting (legacy fallback comma-in-value)", () => {
    it("keeps a single quoted value containing a comma intact (inclusion)", () => {
      // Task #551: plain `{<...>}` inclusion now routes through the shared
      // simple parser (engine canon: unbracketed field, multiline CALCULATE).
      const r = translateQlikToDAX("Sum({<City={'New York, NY'}>} Sales)");
      expect(r.translated).toContain('City = "New York, NY"');
      // Must NOT have shattered into two members.
      expect(r.translated).not.toMatch(/City\]? = "New York" \|\|/);
    });

    it("still converts a genuine multi-value list into an IN filter (inclusion)", () => {
      const r = translateQlikToDAX("Sum({<Region={'East','West'}>} Sales)");
      expect(r.translated).toContain('Region IN {"East", "West"}');
    });

    it("keeps numeric multi-value literals unquoted (inclusion)", () => {
      const r = translateQlikToDAX("Sum({<Id={1,2,3}>} Sales)");
      expect(r.translated).toContain("Id IN {1, 2, 3}");
    });

    it("keeps a single quoted value containing a comma intact (exclusion `-=`)", () => {
      const r = translateQlikToDAX("Sum({<Name-={'Smith, Jr'}>} Sales)");
      expect(r.translated).toContain('KEEPFILTERS(NOT([Name] = "Smith, Jr"))');
      expect(r.translated).not.toMatch(/\[Name\] = "Smith" \|\| \[Name\] = "Jr"/);
    });

    it("still splits a genuine multi-value exclusion list into OR members (`-=`)", () => {
      const r = translateQlikToDAX("Sum({<Product-={'Widget','Gadget'}>} Sales)");
      expect(r.translated).toContain('KEEPFILTERS(NOT(([Product] = "Widget" || [Product] = "Gadget")))');
    });
  });

  describe("full set {1} runnable port (Task #210)", () => {
    it("converts Sum({1} …) to CALCULATE(SUM, REMOVEFILTERS()) with no manual-rewrite flag", () => {
      const r = translateQlikToDAX("Sum({1} Sales)");
      // The later field-reference pass brackets bare fields ([Sales]).
      expect(r.translated).toMatch(/CALCULATE\(SUM\(\[?Sales\]?\), REMOVEFILTERS\(\)\)/);
      expect(r.translated).not.toContain("MANUAL_REWRITE_REQUIRED");
      expect(r.mustRewrite ?? false).toBe(false);
      expect(r.confidence).toBe("medium");
      expect(r.warnings.some((w) => w.includes("REMOVEFILTERS"))).toBe(true);
    });

    it("converts the other simple aggregation wrappers (Count/Avg/Min/Max)", () => {
      expect(translateQlikToDAX("Count({1} OrderId)").translated)
        .toMatch(/CALCULATE\(COUNT\(\[?OrderId\]?\), REMOVEFILTERS\(\)\)/);
      expect(translateQlikToDAX("Avg({1} Price)").translated)
        .toMatch(/CALCULATE\(AVERAGE\(\[?Price\]?\), REMOVEFILTERS\(\)\)/);
      expect(translateQlikToDAX("Min({1} Price)").translated)
        .toMatch(/CALCULATE\(MIN\(\[?Price\]?\), REMOVEFILTERS\(\)\)/);
      expect(translateQlikToDAX("Max({1} Price)").translated)
        .toMatch(/CALCULATE\(MAX\(\[?Price\]?\), REMOVEFILTERS\(\)\)/);
    });

    it("still refuses nested-argument {1} shapes with the honest placeholder", () => {
      const r = translateQlikToDAX("Sum({1} If(Sales > 0, Sales))");
      expect(r.translated).toContain("MANUAL_REWRITE_REQUIRED");
      expect(r.mustRewriteReasons ?? []).toContain("set_full_set");
    });

    it("does not hijack P({1} …) possible-values into the aggregation port", () => {
      const r = translateQlikToDAX("Avg({<Customer=P({1} Region)>} Sales)");
      expect(r.translated).not.toContain("REMOVEFILTERS()");
      expect((r.mustRewriteReasons ?? []).length).toBeGreaterThan(0);
    });
  });
});
