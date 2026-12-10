/**
 * Single source of truth for reason-code → human label mapping.
 *
 * Every `[reason:KEY]` token or `mustRewriteReason(s)` value emitted by the
 * Qlik→DAX translators (see `server/expressionTranslator.ts` and
 * `server/services/patternLibrary.ts`) lands in
 * `expressionFidelity.flaggedReasons` and is rendered in the conversion
 * report + fidelity pages. This map humanizes those keys.
 *
 * IMPORTANT: this map lives in `shared/` so the server label map
 * (`SET_ANALYSIS_REASON_LABELS`, re-exported from `expressionTranslator.ts`)
 * and every client consumer derive their labels from the SAME object. Adding
 * a new pattern requires editing this file ONCE; the drift guard in
 * `server/reasonLabelParity.test.ts` fails loudly if any client copy hand-rolls
 * a divergent label instead of importing this map.
 */
export const EXPRESSION_REASON_LABELS: Record<string, string> = {
  set_p_function: "P() — possible values",
  set_e_function: "E() — excluded values",
  set_p_e_function: "P()/E() (unrecognized shape)",
  set_alternate_state: "Alternate-state reference",
  set_alternate_state_bracket: "Alternate-state field [State::Field]",
  set_algebra: "Set algebra (+/*/-)",
  set_algebra_union: "Set algebra union (+)",
  set_algebra_intersect: "Set algebra intersect (*)",
  set_algebra_except: "Set algebra difference (-)",
  set_algebra_symmetric_diff: "Set algebra symmetric difference (/)",
  set_aggr: "Aggr() — row-context iteration",
  set_wildcard: "Wildcard search",
  set_top_n_rank: "Top-N rank selector (phantom [RankingMeasure])",
  set_month_to_date: "Month-to-date (phantom Date table)",
  set_quarter_to_date: "Quarter-to-date (phantom Date table)",
  set_year_to_date: "Year-to-date (phantom Date table)",
  set_prior_period_months: "Prior period (months offset) (phantom Date table)",
  set_prior_year: "Prior year (phantom Date table)",
  set_rolling_12_months: "Rolling 12 months (phantom Date table)",
  set_dollar_expansion: "Dollar-expansion aggregation ($(=Max/Min(...)))",
  set_field_addition: "Additive set (Field += {…}) — needs hand-rewrite",
  set_exclude_current: "Full set − current selection ({1-$}) — needs hand-rewrite",
  set_full_set: "Full set {1} — ignore all selections",
  applymap_lookupvalue: "ApplyMap → LOOKUPVALUE (needs column names)",
  literal_agg_countrows: "Sum/Count of a literal → COUNTROWS (needs table name)",
  concat_concatenatex: "Concat → CONCATENATEX (needs table name)",
  peek_previous: "Peek()/Previous() — prior-row / load-order (manual rewrite)",
};

/**
 * Humanize a reason key, falling back to a title-cased version of the raw key
 * so an unregistered key never renders as bare `snake_case`.
 */
export function humanizeReason(key: string): string {
  return (
    EXPRESSION_REASON_LABELS[key] ??
    key.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())
  );
}

/**
 * Executive / plain-language descriptions for the SAME reason keys as
 * `EXPRESSION_REASON_LABELS`. The label map above is the precise, jargon-y
 * engineering wording (P(), DAX, "phantom Date table") that the parity test
 * (`server/reasonLabelParity.test.ts`) guards; THIS map is a separate,
 * business-readable restatement for stakeholders who don't speak Qlik/DAX.
 *
 * Keep this map keyed by the exact same reason keys, but do NOT let it feed the
 * parity test — it is intentionally a *different* wording, not a copy. Every
 * entry says, in plain terms, what the pattern does and that a human should
 * confirm the Power BI result.
 */
export const EXPRESSION_REASON_PLAIN: Record<string, string> = {
  set_p_function: "Uses Qlik's \u201Cpossible values\u201D selection logic \u2014 needs a manual Power BI rewrite.",
  set_e_function: "Uses Qlik's \u201Cexcluded values\u201D selection logic \u2014 needs a manual Power BI rewrite.",
  set_p_e_function: "Uses an advanced Qlik selection pattern we couldn't fully interpret \u2014 review by hand.",
  set_alternate_state: "Depends on a second, independent Qlik selection (an \u201Calternate state\u201D) \u2014 verify in Power BI.",
  set_alternate_state_bracket: "References a field from a second Qlik selection \u2014 verify in Power BI.",
  set_algebra: "Combines multiple selections with set math \u2014 double-check the result.",
  set_algebra_union: "Combines two selections (either/or) \u2014 double-check the result.",
  set_algebra_intersect: "Keeps only items found in both selections \u2014 double-check the result.",
  set_algebra_except: "Removes one selection from another \u2014 double-check the result.",
  set_algebra_symmetric_diff: "Keeps items in either selection but not both \u2014 double-check the result.",
  set_aggr: "Calculates row-by-row before summarizing \u2014 review the Power BI equivalent.",
  set_wildcard: "Matches values by pattern (wildcards) \u2014 verify the match in Power BI.",
  set_top_n_rank: "Picks the top-N items by rank \u2014 confirm the ranking measure.",
  set_month_to_date: "Month-to-date total \u2014 confirm the date table and period.",
  set_quarter_to_date: "Quarter-to-date total \u2014 confirm the date table and period.",
  set_year_to_date: "Year-to-date total \u2014 confirm the date table and period.",
  set_prior_period_months: "Compares to an earlier month \u2014 confirm the date table and offset.",
  set_prior_year: "Compares to the prior year \u2014 confirm the date table.",
  set_rolling_12_months: "Rolling 12-month total \u2014 confirm the date table.",
  set_dollar_expansion: "Builds part of the formula dynamically from a value \u2014 review by hand.",
  set_field_addition: "Adds extra values on top of a selection \u2014 needs a manual rewrite.",
  set_exclude_current: "Everything except the current selection \u2014 needs a manual rewrite.",
  set_full_set: "Ignores all current filters \u2014 confirm this is intended.",
  applymap_lookupvalue: "Looks up a value from a mapping table \u2014 confirm the source columns.",
  literal_agg_countrows: "Counts rows with a numeric literal \u2014 point COUNTROWS at the owning table.",
  concat_concatenatex: "Joins values into one text string \u2014 point CONCATENATEX at the owning table.",
  peek_previous: "Looks at a prior row during load \u2014 needs a manual Power BI rewrite.",
};

/**
 * Plain-language description for a reason key, for executive-facing surfaces.
 * Falls back to the precise engineering label (then a title-cased key) so an
 * unregistered key still renders something readable.
 */
export function plainReason(key: string): string {
  return EXPRESSION_REASON_PLAIN[key] ?? humanizeReason(key);
}

/**
 * Plain-language descriptions for the Power Query **emitter** reason codes
 * (`EmittedM.reason` in `server/services/powerQueryEmitter.ts`, plus the
 * `parseFailReason` codes forwarded through `emitPlaceholder` from
 * `server/services/loadStatementParser.ts`), which are a SEPARATE namespace
 * from the Set-Analysis `set_*` keys above. These land on
 * `script_transformations.notes` and are shown by the Script Analyzer whenever
 * a statement is not a real conversion. Keep this keyed by the exact emitter
 * slugs so analysts see intent, not raw `snake_case` — a new emitter/parser
 * reason without an entry here still renders via `plainEmitReason`'s
 * title-case/prose-detail fallback, but a curated label reads better.
 */
export const POWERQUERY_EMIT_REASON_PLAIN: Record<string, string> = {
  // Non-real emissions (manual_required / not_supported) — the ones users see.
  resident_where_unsupported:
    "The WHERE filter on this RESIDENT load couldn't be safely translated — the original condition is preserved in the code as a TODO for you to rewrite in Power Query.",
  where_untranslated:
    "The WHERE filter couldn't be safely translated to Power Query, so this query currently returns UNFILTERED rows — the original condition is preserved in the code as a TODO; add the Table.SelectRows filter before trusting the output.",
  binary_load_manual_review:
    "BINARY load has no direct Power BI equivalent — migrate the upstream Qlik app first (as a shared semantic model) or re-bind each table to its underlying source. The generated comments spell out both paths.",
  unparseable_load:
    "This statement couldn't be parsed, so no Power Query source could be inferred — the original Qlik is preserved for manual reconstruction.",
  unknown_source_kind:
    "The data source type here isn't recognized, so no connector could be inferred — rebuild the source binding by hand",
  mapping_arity_invalid:
    "A MAPPING LOAD must declare exactly two columns (a key and a value); this one doesn't, so it can't be turned into a lookup automatically.",
  // Task #296 — transform-load prefixes with no safe automatic translation.
  // Each generated query carries the concrete rebuild recipe as comments;
  // the full walkthrough lives in docs/conversion-engine.md § "Manual
  // rewrite playbook".
  intervalmatch_load_unsupported:
    "INTERVALMATCH (range join) has no Power BI equivalent — rebuild it as an inequality merge in Power Query or a DAX bridge table. The generated query's comments and the manual-rewrite playbook (docs/conversion-engine.md) spell out both recipes.",
  generic_load_unsupported:
    "GENERIC load (attribute/value pivot into per-attribute tables) has no Power BI equivalent — rebuild it with Table.Pivot in Power Query, one query per attribute. See the manual-rewrite playbook (docs/conversion-engine.md).",
  hierarchy_load_unsupported:
    "HIERARCHY load (parent/child expansion into level columns) has no Power BI equivalent — load the raw adjacent-nodes table and add DAX PATH()/PATHITEM() calculated columns. See the manual-rewrite playbook (docs/conversion-engine.md).",
  hierarchybelongsto_load_unsupported:
    "HIERARCHYBELONGSTO load (ancestor bridge table) has no Power BI equivalent — rebuild it with DAX PATH() + PATHCONTAINS() or a self-join expansion. See the manual-rewrite playbook (docs/conversion-engine.md).",
  crosstable_load_unsupported:
    "CROSSTABLE load (unpivot) needs a manual rebuild — use Table.UnpivotOtherColumns in Power Query, keeping the qualifier columns fixed. See the manual-rewrite playbook (docs/conversion-engine.md).",
  // Parser-side placeholders (parseFailReason, forwarded via emitPlaceholder).
  inline_table_unsupported:
    "This INLINE table literal is malformed (empty body, blank header cell, or a row wider than its header), so it couldn't be converted automatically — fix the literal or paste the values into a query by hand.",
  preceding_load_unsupported:
    "Preceding load (LOAD over LOAD) — flatten the stacked loads into a single query by hand.",
  sql_select_no_from:
    "SQL SELECT with no FROM clause — there's no source table to bind, so rebuild the query manually.",
  load_no_from_clause:
    "LOAD with no FROM clause (usually a preceding load) — resolve it against its source by hand.",
  binary_load_unsupported:
    "BINARY load — Power BI has no model-import equivalent; re-point the upstream Qlik app's data sources directly, or migrate that app first as a shared semantic model.",
  resident_load_unsupported:
    "RESIDENT load from an in-memory table the parser couldn't resolve — model the upstream source instead.",
  mapping_load_unsupported:
    "MAPPING LOAD — convert it to a Power Query merge or a DAX RELATED()/LOOKUPVALUE().",
  could_not_extract_source_table:
    "The source table couldn't be identified from this statement — set the source binding by hand.",
  // Real emissions (converted) — included for traceability / compound reasons.
  resident_reference:
    "Loaded from an existing in-memory table (RESIDENT) — confirm the upstream query name.",
  mapping_helper:
    "Emitted as a 2-column lookup helper — consume it with a merge (the Power Query equivalent of ApplyMap).",
  preceding_passthrough: "Preceding LOAD passed through with no extra transforms.",
  preceding_folded: "Preceding LOAD's projections were folded onto the inner load.",
  concatenate_implicit:
    "Qlik appended these rows to a table matched by field set — Power Query has no implicit equivalent, so combine on the target side manually.",
  concatenate_into: "Appended to the target table via an executable Table.Combine step.",
  incremental_refresh: "Includes an incremental-refresh pattern — confirm the range parameters.",
  inline_table_literal:
    "INLINE values were converted to a literal Power Query table (Table.FromRows) — values import as text; add type transforms if numeric/date typing is needed.",
};

/**
 * Humanize a Power Query emitter reason code for display. Handles the three
 * shapes the emitter produces: compound reasons joined with `+`
 * (e.g. `base+concatenate_implicit`), dynamic-suffix slugs of the form
 * `key:detail` (e.g. `unknown_source_kind:excel`, `mapping_arity_invalid: …`),
 * and plain slugs. Unknown keys fall back to a title-cased version so a raw
 * `snake_case` code never reaches the analyst.
 */
export function plainEmitReason(reason: string | null | undefined): string {
  if (!reason) return "";
  return reason
    .split("+")
    .map((partRaw) => {
      const part = partRaw.trim();
      const colonIdx = part.indexOf(":");
      const key = colonIdx >= 0 ? part.slice(0, colonIdx).trim() : part;
      const detail = colonIdx >= 0 ? part.slice(colonIdx + 1).trim() : "";
      const label = POWERQUERY_EMIT_REASON_PLAIN[key];
      if (label) {
        // Append only short, token-like details (e.g. a source kind); prose
        // details are already covered by the label.
        return detail && !/\s/.test(detail)
          ? `${label.replace(/\.$/, "")} (${detail}).`
          : label;
      }
      // No mapped label: prefer a prose detail, else title-case the whole part.
      if (detail && /\s/.test(detail)) return detail;
      return humanizeReason(part);
    })
    .join(" · ");
}
