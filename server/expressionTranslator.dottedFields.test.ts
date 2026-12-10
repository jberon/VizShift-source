// Dotted-field fidelity + literal-aggregation honesty for the shared
// Qlik→DAX engine (translateQlikToDAX backs the file pipeline,
// /api/expressions/translate, the batch ConversionEngine, and the
// interactive Script Analyzer converter).
//
// Real Qlik models routinely use dotted FIELD names — dots are ordinary
// characters in a Qlik field name, not table qualifiers. Proven by the
// world-countries-regions corpus this suite mirrors: fields like
// `Country.Region` / `Country.NameCommon` live in real QVD headers. Before
// the fix, the engine silently emitted invalid or wrong-field DAX for every
// one of these shapes — at medium/high confidence.
import { describe, it, expect } from "vitest";
import { translateQlikToDAX } from "./expressionTranslator";

describe("dotted field names survive translation as single tokens", () => {
  it("brackets a bare dotted field whole, never per segment", () => {
    const r = translateQlikToDAX("Sum(Country.Population)");
    expect(r.translated).toContain("SUM([Country.Population])");
    expect(r.translated).not.toContain("[Country].[Population]");
  });

  it("keeps the full dotted field name in set-analysis filters", () => {
    // Task #551: plain `{<...>}` now routes through the shared simple parser
    // (engine-canon output: unbracketed fields, multiline CALCULATE) so all
    // three conversion surfaces emit byte-identical DAX. The dotted-name
    // property still holds: the FULL dotted field survives as one token.
    const r = translateQlikToDAX(
      "Count({<Country.Region={'Europe'}>} Country.NameCommon)",
    );
    expect(r.translated).toContain('Country.Region = "Europe"');
    expect(r.translated).toContain("COUNT(Country.NameCommon)");
    // The old dot-blind capture matched only the trailing segment and
    // filtered a NONEXISTENT field.
    expect(r.translated).not.toMatch(/(?<!\.)\[?Region\]? =/);
  });

  it("keeps dotted fields in multi-value set filters", () => {
    const r = translateQlikToDAX(
      "Count({<Country.Region={'Europe','Asia'}>} Country.NameCommon)",
    );
    expect(r.translated).toContain('Country.Region IN {"Europe", "Asia"}');
  });

  it("translates Count(DISTINCT dotted.field) to DISTINCTCOUNT", () => {
    const r = translateQlikToDAX("Count(DISTINCT Country.CodeThreeLetters)");
    expect(r.translated).toContain("DISTINCTCOUNT([Country.CodeThreeLetters])");
    expect(r.translated).not.toContain("[DISTINCT]");
  });

  it("ports full-set {1} over a dotted field to REMOVEFILTERS()", () => {
    // Task #551: emitted via the shared full-set helper (engine canon —
    // unbracketed measure) so translator and pattern engine stay identical.
    const r = translateQlikToDAX("Count({1} Country.NameCommon)");
    expect(r.translated).toContain("CALCULATE(COUNT(Country.NameCommon), REMOVEFILTERS())");
  });

  it("still translates plain single-word fields (regression)", () => {
    const r = translateQlikToDAX("Sum({<Year={2024}>} Sales)");
    expect(r.translated).toContain("CALCULATE");
    expect(r.translated).toContain("Year = 2024");
  });
});

describe("aggregations over numeric literals are ported or refused, never fabricated", () => {
  it("rewrites Sum({<…>} 1) to COUNTROWS over a disclosed <TABLE> placeholder", () => {
    const r = translateQlikToDAX("Sum({<Country.Region={'Europe'}>} 1)");
    expect(r.translated).toContain("COUNTROWS(<TABLE>)");
    expect(r.translated).toContain('[Country.Region] = "Europe"');
    expect(r.translated).not.toContain("SUM(1)");
    expect(r.warnings.some((w) => w.includes("literal_agg_countrows"))).toBe(true);
    // A <TABLE> placeholder is not runnable — must surface as low confidence.
    expect(r.confidence).toBe("low");
  });

  it("rewrites Count({1} 1) to COUNTROWS + REMOVEFILTERS, not COUNT(1)", () => {
    const r = translateQlikToDAX("Count({1} 1)");
    expect(r.translated).toContain("CALCULATE(COUNTROWS(<TABLE>), REMOVEFILTERS())");
    expect(r.translated).not.toContain("COUNT(1)");
  });

  it("scales Sum({<…>} N) as N * COUNTROWS", () => {
    const r = translateQlikToDAX("Sum({<Year={2024}>} 2)");
    expect(r.translated).toContain("2 * CALCULATE(COUNTROWS(<TABLE>)");
  });

  it("refuses Avg over a literal instead of emitting AVERAGE(1)", () => {
    const r = translateQlikToDAX("Avg({<Year={2024}>} 1)");
    expect(r.translated).not.toContain("AVERAGE(1)");
    expect(r.warnings.some((w) => w.includes("manual rewrite required"))).toBe(true);
  });
});

describe("Concat / Aggr recognition (Qlik is case-insensitive)", () => {
  it("rewrites Concat(field, 'delim') to CONCATENATEX with a <TABLE> placeholder", () => {
    const r = translateQlikToDAX("Concat(Country.Region, ' , ')");
    expect(r.translated).toContain("CONCATENATEX(<TABLE>, [Country.Region], \" , \")");
    expect(r.warnings.some((w) => w.includes("concat_concatenatex"))).toBe(true);
    expect(r.confidence).toBe("low");
    // Placeholder must survive the field-bracketing pass intact.
    expect(r.translated).not.toContain("<[TABLE]>");
  });

  it("rewrites lowercase concat( identically", () => {
    const r = translateQlikToDAX("concat(Country.Region, ' , ')");
    expect(r.translated).toContain("CONCATENATEX(");
    expect(r.warnings.some((w) => w.includes("Unknown function"))).toBe(false);
  });

  it("uses VALUES() for Concat(DISTINCT …)", () => {
    const r = translateQlikToDAX("Concat(DISTINCT Country.Region, ',')");
    expect(r.translated).toContain("CONCATENATEX(VALUES(<TABLE>[Country.Region])");
  });

  it("names Aggr() honestly instead of 'Unknown function'", () => {
    const r = translateQlikToDAX("Aggr(Count(Country.NameCommon), Country.Region)");
    expect(r.warnings.some((w) => w.includes("Unknown function: Aggr"))).toBe(false);
    expect(r.confidence).toBe("low");
  });
});

describe("manual-completion placeholders survive end-to-end", () => {
  it("ApplyMap's <KEY_COL>/<VALUE_COL> placeholders are not corrupted by bracketing", () => {
    const r = translateQlikToDAX("ApplyMap('CodeMap', Country.NameCommon)");
    expect(r.translated).toContain("CodeMap[<VALUE_COL>]");
    expect(r.translated).toContain("CodeMap[<KEY_COL>]");
    expect(r.translated).not.toContain("<[");
  });
});
