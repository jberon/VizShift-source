// ── Task #551 — Set-Analysis cross-surface parity lock (#241) ──
//
// Three surfaces translate Qlik Set Analysis:
//   1. translateQlikToDAX        — shared translator (file pipeline,
//                                  /api/expressions/translate, engine fallback)
//   2. conversionEngine.convert  — batch pattern engine (worker, punch list)
//   3. convertSetAnalysisToDax   — interactive Script Analyzer converter
//
// The parity bar this suite locks:
//   • byte-identical DAX PROPER for every legacy shape all surfaces convert
//     — with exactly ONE allowed metadata difference: the translator appends
//     a trailing `/* Qlik: <original> */` provenance comment to
//     whole-expression pattern hits (pre-#551 decoration shared by
//     rolling-12/YTD/top-N/E()-port) that the batch engine does not; and
//   • the same DECISION CLASS (convertible vs manual/mustRewrite) with the
//     same `[reason:*]` keys on refusals.
// Numeric confidence intentionally stays engine-specific (each surface has
// its own honesty clamps) and is NOT pinned here — only the class boundary
// "never silently wrong, never falsely manual" is.
//
// History: before #551 these surfaces drifted — `{1<...>}` was mislabeled
// manual by one engine and garbage-converted by another (#210), named states
// shipped high-confidence garbage, bare E()/P() became string-literal
// filters, and compound `$<` expressions were mangled whole. Every row here
// is one of those bug shapes, frozen at the parity bar.
import { describe, it, expect } from "vitest";
import { translateQlikToDAX } from "../expressionTranslator";
import { conversionEngine } from "./conversionEngine";
import { convertSetAnalysisToDax } from "./scriptAnalyzer";

/** Strip the translator's single trailing provenance comment (see helper doc). */
const stripProvenanceComment = (dax: string): string =>
  dax.replace(/ \/\* Qlik: [\s\S]*\*\/$/, "");

const reasonKeysOf = (warnings: string[]): string[] =>
  Array.from(
    new Set(
      warnings.flatMap((w) =>
        Array.from(w.matchAll(/\[reason:([a-z0-9_]+)\]/g)).map((m) => m[1]),
      ),
    ),
  ).sort();

interface SurfaceRun {
  translator: ReturnType<typeof translateQlikToDAX>;
  engine: Awaited<ReturnType<typeof conversionEngine.convert>>;
  interactive: ReturnType<typeof convertSetAnalysisToDax>;
}

async function runSurfaces(
  expression: string,
  context?: { tableName?: string },
): Promise<SurfaceRun> {
  const translator = translateQlikToDAX(expression, context);
  const engine = await conversionEngine.convert({
    expression,
    expressionType: "set_analysis",
    context,
  });
  const interactive = convertSetAnalysisToDax(expression);
  return { translator, engine, interactive };
}

/** All three surfaces convert (not manual), engine DAX === translator DAX. */
async function expectConvertibleParity(
  expression: string,
  opts: { expectDax?: string; interactiveParity?: boolean; context?: { tableName?: string } } = {},
): Promise<SurfaceRun> {
  const run = await runSurfaces(expression, opts.context);
  const { translator, engine, interactive } = run;

  expect(translator.mustRewrite ?? false, `translator mustRewrite for ${expression}`).toBe(false);
  expect(engine.mustRewrite ?? false, `engine mustRewrite for ${expression}`).toBe(false);
  // Decision class: convertible means NOT the manual/error placeholder path.
  expect(translator.translated).not.toContain("ERROR(");
  expect(engine.convertedExpression).not.toContain("ERROR(");

  // Byte-identical DAX between translator and batch engine — modulo the
  // translator's trailing `/* Qlik: <original> */` provenance comment, a
  // pre-#551 decoration it appends to every whole-expression pattern hit
  // (rolling-12, YTD, top-N, E()-port, ...). The DAX proper must match
  // byte-for-byte; only that one trailing comment form may differ.
  expect(engine.convertedExpression, `engine vs translator drift for ${expression}`).toBe(
    stripProvenanceComment(translator.translated),
  );
  if (opts.expectDax !== undefined) {
    expect(stripProvenanceComment(translator.translated)).toBe(opts.expectDax);
  }
  // The interactive converter takes no context, so only compare when the
  // context-free output is expected to match (default yes).
  if ((opts.interactiveParity ?? true) && !opts.context) {
    expect(interactive.dax, `interactive vs translator drift for ${expression}`).toBe(
      translator.translated,
    );
  }
  return run;
}

/** All three surfaces refuse (manual class) with the same reason keys. */
async function expectRefusalParity(expression: string): Promise<SurfaceRun> {
  const run = await runSurfaces(expression);
  const { translator, engine, interactive } = run;

  expect(translator.mustRewrite, `translator should refuse ${expression}`).toBe(true);
  expect(engine.mustRewrite, `engine should refuse ${expression}`).toBe(true);
  expect(engine.manualReviewRequired).toBe(true);

  const tKeys = reasonKeysOf(translator.warnings);
  const eKeys = reasonKeysOf(engine.warnings);
  expect(tKeys.length, `translator refusal must carry a [reason:*] key: ${expression}`).toBeGreaterThan(0);
  expect(eKeys, `reason-key drift for ${expression}`).toEqual(tKeys);

  // Interactive defers to the shared refusal chokepoint — same placeholder.
  expect(interactive.dax).toBe(translator.translated);
  expect(interactive.confidence.level).toBe("low");
  return run;
}

describe("Set-Analysis surface parity (Task #551 / #241)", () => {
  // ── #210: {1<...>} full-set with modifiers — was falsely manual/garbage ──
  it("{1<...>} Sum converts identically everywhere", async () => {
    const { translator } = await expectConvertibleParity("Sum({1<Year={2024}>} Sales)");
    expect(translator.translated).toContain("REMOVEFILTERS()");
    expect(translator.translated).toContain("Year = 2024");
    // Silent-garbage guard: the old alternate-state match emitted a bogus
    // state comment; the old fallback dropped the {1} entirely.
    expect(translator.translated).not.toMatch(/alternate state|State/i);
  });

  it("{1<...>} Count converts identically everywhere", async () => {
    const { translator } = await expectConvertibleParity("Count({1<Region={'East'}>} Id)");
    expect(translator.translated).toContain("COUNT(Id)");
    expect(translator.translated).toContain('Region = "East"');
    expect(translator.translated).toContain("REMOVEFILTERS()");
  });

  // ── #211: {$<...>} passthrough shapes ──
  it("{$<...>} simple equals converts identically everywhere", async () => {
    await expectConvertibleParity("Sum({$<Year={2024}>} Sales)", {
      expectDax: "CALCULATE(\n    SUM(Sales),\n    Year = 2024\n)",
    });
  });

  it("plain {<...>} simple equals converts identically everywhere", async () => {
    await expectConvertibleParity("Sum({<Region={East}>} Sales)", {
      expectDax: 'CALCULATE(\n    SUM(Sales),\n    Region = "East"\n)',
    });
  });

  it("plain {<...>} Avg maps to AVERAGE (never the invalid AVG) on every surface", async () => {
    const { translator } = await expectConvertibleParity(
      "Avg({<Region={'East','West'}>} Price)",
    );
    expect(translator.translated).toContain("AVERAGE(Price)");
    expect(translator.translated).toContain('Region IN {"East", "West"}');
    expect(translator.translated).not.toMatch(/\bAVG\(/);
  });

  it("multi-value IN list converts identically everywhere", async () => {
    await expectConvertibleParity("Sum({$<Region={'East','West'}>} Sales)", {
      expectDax: 'CALCULATE(\n    SUM(Sales),\n    Region IN {"East", "West"}\n)',
    });
  });

  // ── Bare {$} / {1} exact shapes ──
  it("bare {$} is a clean no-op conversion on every surface", async () => {
    await expectConvertibleParity("Sum({$} Sales)", { expectDax: "SUM(Sales)" });
  });

  it("bare {1} ports to REMOVEFILTERS() without table context", async () => {
    const { translator } = await expectConvertibleParity("Sum({1} Sales)");
    expect(translator.translated).toBe("CALCULATE(SUM(Sales), REMOVEFILTERS())");
  });

  it("bare {1} ports to ALL(table) when the owning table is known (translator/engine)", async () => {
    const { translator } = await expectConvertibleParity("Sum({1} Sales)", {
      context: { tableName: "Orders" },
    });
    expect(translator.translated).toBe("CALCULATE(SUM(Sales), ALL(Orders))");
  });

  // ── DISTINCT parity ──
  it("Count({<...>} distinct X) becomes DISTINCTCOUNT everywhere", async () => {
    const { translator } = await expectConvertibleParity(
      "Count({<Year={2024}>} distinct CustomerID)",
    );
    expect(translator.translated).toContain("DISTINCTCOUNT(CustomerID)");
    // Silent-wrong guard: COUNT(distinct CustomerID) is invalid DAX.
    expect(translator.translated).not.toMatch(/COUNT\(\s*distinct/i);
  });

  // ── #213: E() same-field conversion; cross-field/bare stay refused ──
  it("same-field E() with inner {1<...>} converts to a replace-filter on every surface", async () => {
    const { translator, engine } = await expectConvertibleParity(
      "Sum({<Country=E({1<Year={2023}>}Country)>} Sales)",
    );
    expect(translator.translated).toContain("FILTER(ALL(<TABLE>[Country])");
    expect(translator.translated).toContain("REMOVEFILTERS(), Year = 2023");
    // Flagged for review on both surfaces (converted ≠ unreviewed).
    expect(reasonKeysOf(translator.warnings)).toContain("set_e_function_converted");
    expect(reasonKeysOf(engine.warnings)).toContain("set_e_function_converted");
  });

  it("same-field E() uses the real table name when context is present", async () => {
    const { translator } = await expectConvertibleParity(
      "Sum({<Country=E({1<Year={2023}>}Country)>} Sales)",
      { context: { tableName: "Geo" } },
    );
    expect(translator.translated).toContain("FILTER(ALL(Geo[Country])");
    expect(translator.translated).not.toContain("<TABLE>");
  });

  it("cross-field E() refuses identically everywhere", async () => {
    await expectRefusalParity("Sum({<Country=E({1<Year={2023}>}Region)>} Sales)");
  });

  it("bare E() refuses instead of shipping a string-literal filter", async () => {
    const { translator } = await expectRefusalParity("Sum({<Customer=E()>} Sales)");
    expect(translator.translated).not.toContain('"E()"');
  });

  it("bare P(field) refuses instead of shipping a string-literal filter", async () => {
    const { translator } = await expectRefusalParity("Sum({<Customer=P(Customer)>} Sales)");
    expect(translator.translated).not.toContain('"P(Customer)"');
  });

  // ── Named alternate states: was high-confidence garbage on the engine ──
  it("named alternate state {State1<...>} refuses identically everywhere", async () => {
    const { engine } = await expectRefusalParity("Sum({State1<Year={2024}>} Sales)");
    // The refusal must be honest, not a silently-dropped state.
    expect(engine.confidenceLevel).not.toBe("high");
  });

  // ── Compound expressions: were mangled whole ──
  it("compound {$<...>} expression converts per-occurrence, never mangled whole", async () => {
    const expr = "Sum({$<Year={2024}>} Sales) + Sum({$<Year={2023}>} Sales)";
    const { translator, engine } = await runSurfaces(expr);
    expect(translator.mustRewrite ?? false).toBe(false);
    expect(engine.convertedExpression).toBe(translator.translated);
    // Both occurrences converted; no set-analysis residue, no swallowed `+`.
    // (Compound expressions take the per-occurrence LEGACY path, whose canon
    // is bracketed single-line CALCULATE — parity holds because the engine
    // falls back to the translator for them.)
    expect(translator.translated).toContain("+");
    expect(translator.translated).not.toContain("{$<");
    expect((translator.translated.match(/CALCULATE\(/g) ?? []).length).toBe(2);
    expect(translator.translated).toContain("[Year] = 2024");
    expect(translator.translated).toContain("[Year] = 2023");
  });

  // ── Exclusion `-=`: legacy KEEPFILTERS port must not be silently dropped ──
  it("{$<F-={...}>} exclusion converts via KEEPFILTERS(NOT(...)) with engine parity", async () => {
    const expr = "Sum({$<Region-={'West'}>} Sales)";
    const { translator, engine, interactive } = await runSurfaces(expr);
    expect(translator.mustRewrite ?? false).toBe(false);
    expect(engine.convertedExpression).toBe(translator.translated);
    // The interactive converter takes its authoritative DAX from the primary
    // engine, so the partial-parse fallback must flow through to it too.
    expect(interactive.dax).toBe(translator.translated);
    expect(translator.translated).toContain("KEEPFILTERS(NOT(");
    // Silent-drop guard: the exclusion must not vanish into a plain filter.
    expect(translator.translated).not.toBe("CALCULATE(\n    SUM(Sales),\n    Region = \"West\"\n)");
  });
});

// ── Architect-review regression (#551): dotted fields in avg-family patterns ──
// parseSetFilterList used to tokenize modifiers with an UNANCHORED `(\w+)`
// scan that could start mid-name on dotted Qlik fields: the batch engine's
// set_avg/set_min/set_max/set_count_distinct matched
// `Avg({<Country.Region={'Europe'}>} Price)` but emitted `Region = "Europe"`
// — a filter on a DIFFERENT column — at confidence 90, while the translator
// kept the full name. These rows pin the full dotted name on every surface.
describe("dotted modifier fields in Avg/Min/Max/Count-distinct patterns (Task #551 review)", () => {
  it("Avg keeps the full dotted field name on all surfaces", async () => {
    const { translator } = await expectConvertibleParity(
      "Avg({<Country.Region={'Europe'}>} Price)",
    );
    expect(translator.translated).toContain('Country.Region = "Europe"');
    expect(translator.translated).toContain("AVERAGE(Price)");
  });

  it("Min keeps the full dotted field name on all surfaces", async () => {
    const { translator } = await expectConvertibleParity("Min({<Geo.Zone={'EMEA'}>} Latency)");
    expect(translator.translated).toContain('Geo.Zone = "EMEA"');
    expect(translator.translated).toContain("MIN(Latency)");
  });

  it("Max keeps the full dotted field name on all surfaces", async () => {
    const { translator } = await expectConvertibleParity("Max({<Geo.Zone={'EMEA'}>} Latency)");
    expect(translator.translated).toContain('Geo.Zone = "EMEA"');
    expect(translator.translated).toContain("MAX(Latency)");
  });

  it("Count distinct keeps the full dotted field name on all surfaces", async () => {
    const { translator } = await expectConvertibleParity(
      "Count({<Country.Region={'Europe'}>} distinct Country.Code)",
    );
    expect(translator.translated).toContain('Country.Region = "Europe"');
    expect(translator.translated).toContain("DISTINCTCOUNT(Country.Code)");
  });

  it("an unparseable exclusion token inside Avg falls through, never silently dropped", async () => {
    // Strict-grammar guard: `Product-=` fails the avg-family capture, so the
    // engine must NOT match-and-drop the exclusion; it falls back to the
    // translator's legacy per-occurrence port (KEEPFILTERS(NOT(...))), and
    // parity holds by construction.
    const expr = "Avg({<Region={'East'},Product-={'West'}>} Price)";
    const { translator, engine, interactive } = await runSurfaces(expr);
    expect(engine.convertedExpression).toBe(translator.translated);
    expect(interactive.dax).toBe(translator.translated);
    expect(translator.translated).toContain("NOT(");
    expect(translator.translated).toContain("East");
  });
});
