/**
 * Task #180 — "Finish in Power BI" guided punch list (pure helpers).
 *
 * A Power BI professional who opens a converted PBIX hits the gaps the engine
 * *correctly refused* to auto-complete. This module turns those refusals — read
 * ENTIRELY from the persisted `ConversionReport` (never fabricated) — into an
 * ordered, per-dashboard checklist that names the specific object, why a human
 * is required, and the concrete Power BI / Tabular Editor action to take.
 *
 * Four live-flag signal sources (all persisted by the worker):
 *   A. Manual-rewrite expressions — `buildTranslationReport(job).mustRewriteRows`
 *      (rows whose DAX is a non-runnable `ERROR("MANUAL_REWRITE_REQUIRED …")`).
 *   B. Object-Level Security — `sectionAccessTranslation.perRole[]` where
 *      `branch === "omit"` carries `omittedColumns[]` (OLS cannot be expressed
 *      in DAX — it is model metadata set per role).
 *   C. Workspace-admin assignment — `perRole[]` where `branch === "admin"`
 *      (Section Access ADMIN has no RLS equivalent; these users get workspace
 *      Admin/Member rights, which bypass RLS).
 *   D. Unsupported-visual placeholders — `visualSummary.outcomes[]` where
 *      `status === "placeholder"` (an unsupported Qlik chart fell through to a
 *      placeholder card that must be rebuilt).
 *
 * Because every item is derived from a live flag, an item DISAPPEARS the moment
 * the engine starts handling that pattern (e.g. a visual becomes `translated`,
 * an expression stops being `mustRewrite`). The checklist can never claim more
 * work than the engine actually flagged, and it never hides real work.
 *
 * Discipline (mirrors `translationReport-pure.ts` / `fidelityReport-pure.ts`):
 * this file MUST stay free of Express, the `storage` layer, and any module that
 * transitively imports `server/index.ts`, so it unit-tests without booting the
 * server. The thin route in `punchList.ts` consumes these helpers.
 */
import type { ConversionReport } from "@shared/schema";
import { buildTranslationReport } from "./translationReport-pure";
import { csvField } from "@shared/csv";

/** The four kinds of manual-completion work, in the order an analyst should
 * tackle them: model measures first (they break every dependent visual while
 * they hold `ERROR(...)`), then model security, then the report visuals, then
 * the post-publish workspace step. */
export type PunchListCategory =
  | "expression_rewrite"
  | "visual_measure_rewrite"
  | "object_level_security"
  | "workspace_admin"
  | "unsupported_visual";

export type PunchListTool =
  | "Power BI Desktop"
  | "Tabular Editor"
  | "Power BI Service";

export interface PunchListItem {
  /** 1-based position in the ordered checklist. */
  order: number;
  category: PunchListCategory;
  categoryLabel: string;
  /** The specific object the analyst must touch (measure, column, role, visual). */
  object: string;
  /** Why the engine could not finish this — the honest reason a human is needed. */
  why: string;
  /** The concrete action: which tool + what setting. */
  action: string;
  /** Which Power BI tool the action lives in. */
  tool: PunchListTool;
  /** Machine reason codes (for grouping / future filtering). */
  reasons: string[];
  /** Optional supporting context (e.g. the Qlik source + emitted DAX stub). */
  detail?: string;
}

export interface PunchList {
  jobId: string;
  jobName: string;
  status: string;
  generatedAt: string;
  totalItems: number;
  countsByCategory: Record<PunchListCategory, number>;
  items: PunchListItem[];
  /** Honesty footnote rendered in the UI + exports. */
  note: string;
}

const CATEGORY_LABEL: Record<PunchListCategory, string> = {
  expression_rewrite: "Rewrite measure in DAX",
  visual_measure_rewrite: "Rewrite visual-driven fallback measures in DAX",
  object_level_security: "Configure Object-Level Security",
  unsupported_visual: "Rebuild unsupported visual",
  workspace_admin: "Assign workspace access",
};

/** Ordering weight — lower runs first. Model correctness → security → report
 * → deployment. */
const CATEGORY_ORDER: Record<PunchListCategory, number> = {
  expression_rewrite: 0,
  visual_measure_rewrite: 1,
  object_level_security: 2,
  unsupported_visual: 3,
  workspace_admin: 4,
};

/** Per-reason hand-rewrite guidance for `mustRewrite` expressions. Keys are the
 * translator's machine reason codes (see `expressionTranslator`). */
export const EXPRESSION_REASON_HINT: Record<string, string> = {
  set_p_function:
    "Qlik P() (possible values) has no DAX equivalent — rebuild the selection with CALCULATE plus an explicit filter over the intended set.",
  set_e_function:
    "Qlik E() (excluded values) has no DAX equivalent — rebuild with CALCULATE plus an EXCEPT / NOT filter.",
  set_e_function_converted:
    "Same-field E() with an inner {1<...>} modifier — auto-ported as a replace-filter: FILTER(ALL('T'[F]), NOT('T'[F] IN CALCULATETABLE(VALUES('T'[F]), REMOVEFILTERS(), <inner filters>))). Verify the excluded set matches Qlik, and swap in the owning table name if the DAX still shows the <TABLE> placeholder.",
  set_p_e_function:
    "P()/E() element functions have no DAX equivalent — rebuild the selection logic with CALCULATE and explicit filters.",
  set_alternate_state:
    "Alternate-state references have no DAX equivalent — decide the intended slicer context and rewrite with explicit filters.",
  set_alternate_state_bracket:
    "Alternate-state field reference [State::Field] has no DAX equivalent — rewrite against an explicit filter.",
  set_algebra:
    "Qlik set algebra (+ / * / -) has no direct DAX equivalent — express the union / intersection / difference with explicit filter logic.",
  set_algebra_union: "Set union (+) — express as an OR across the two member sets.",
  set_algebra_intersect: "Set intersect (*) — express as an AND across the two member sets.",
  set_algebra_except: "Set difference (-) — express with EXCEPT or a NOT filter.",
  set_algebra_symmetric_diff:
    "Set symmetric difference (/) — rebuild with explicit union-minus-intersection filter logic.",
  set_aggr: "Aggr() row-context iteration — rebuild with SUMX / AVERAGEX over the grouping table.",
  set_field_addition:
    "Additive set modifier (Field += {…}) unions members into the current selection. When the field is NOT a visual dimension, use CALCULATE(SUM('Table'[Measure]), FILTER(ALL('Table'[Field]), 'Table'[Field] IN VALUES('Table'[Field]) || 'Table'[Field] IN {members})). If the field is on the visual axis this is wrong — Qlik adds the members as extra rows a measure cannot reproduce, so rebuild with a disconnected slicer table. (Subtractive -= is auto-translated with KEEPFILTERS.)",
  set_exclude_current:
    "Full set minus current selection (Qlik {1-$}) is the complement of the live selection — rebuild per-dimension with EXCEPT(ALL('Table'[Dim]), VALUES('Table'[Dim])); there is no single DAX form for everything-not-selected across all fields.",
  set_wildcard:
    "Wildcard set search has no DAX equivalent — rebuild with SEARCH / CONTAINSSTRING filters.",
  set_top_n_rank: "Top-N rank selector — rebuild with TOPN / RANKX.",
  set_full_set:
    "Full set {1} ignores ALL selections — ported as CALCULATE(<agg>, REMOVEFILTERS()) (or ALL(table) when the owning table is known). Verify clearing EVERY filter matches the chart's intent; scope it to REMOVEFILTERS('Table') if only one table's selections should be ignored.",
  set_dollar_expansion:
    "Dollar-expansion $(=Max/Min(Field)) evaluates over the CURRENT selection, then filters to that value — a CALCULATE(..., ALL(Field)) form silently ignores the selection and returns the GLOBAL value. Capture the selected value first: VAR _sel = MAX('Table'[Field]) RETURN CALCULATE(SUM('Table'[Measure]), 'Table'[Field] = _sel) — wrap the MAX/MIN in ALLSELECTED('Table') if the selected value should still honor cross-filters. Confirm which selection scope matches the source before shipping (the translator emits a non-runnable ERROR() placeholder here).",
  applymap_lookupvalue:
    "ApplyMap('Map', key) was rewritten to LOOKUPVALUE('Map'[<VALUE_COL>], 'Map'[<KEY_COL>], key) — the DAX is correct in shape but the <KEY_COL>/<VALUE_COL> placeholders must be replaced with the mapping table's real key/value column names (from the Qlik MAPPING LOAD field aliases) before it will run.",
  literal_agg_countrows:
    "Qlik's Sum({<…>} 1) / Count({<…>} 1) idiom counts rows under the set filters, so it was rewritten to CALCULATE(COUNTROWS(<TABLE>), …) — replace <TABLE> with the fact table the original chart aggregated over before publishing.",
  concat_concatenatex:
    "Concat(field, delimiter) was rewritten to CONCATENATEX over a <TABLE> placeholder — replace <TABLE> with the table that owns the field, and verify whether the original relied on per-row or DISTINCT semantics, before publishing.",
};

/** Per-reason rebuild recommendation for placeholder visuals. Keys are the
 * `visualMappingSpec` unsupported-reason codes. */
const VISUAL_REASON_HINT: Record<string, string> = {
  never_automatable_no_powerbi_native_equivalent_rebuild_as_stacked_bar:
    "No native Power BI equivalent for a Marimekko / Mekko chart — rebuild as a 100% stacked bar (or stacked column) chart.",
  never_automatable_qlik_extension_is_js_bundle_rebuild_as_custom_visual:
    "This is a Qlik JavaScript extension with no Power BI equivalent — import a certified custom visual from AppSource or rebuild the interaction natively.",
  no_powerbi_native_equivalent:
    "No native Power BI equivalent — rebuild manually or source a certified custom visual from AppSource.",
  powerbi_box_whisker_in_preview_only:
    "Power BI's box-and-whisker is a custom/preview visual — add the certified Box & Whisker visual from AppSource and re-map the fields.",
  qlik_button_no_powerbi_equivalent:
    "Rebuild the Qlik button as a Power BI bookmark or action button.",
  qlik_container_requires_layout_rebuild:
    "Rebuild the Qlik container layout with a Power BI grouping / page-navigation pattern.",
  qlik_chart_type_not_yet_mapped:
    "This Qlik chart type is not mapped yet — rebuild the visual manually in Power BI Desktop.",
};

/** Humanize a snake_case machine code into Title Case as a last resort. */
function titleize(key: string): string {
  return key.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function humanizeExpressionReasons(reasons: string[]): string {
  const hints = reasons
    .map((r) => EXPRESSION_REASON_HINT[r])
    .filter((h): h is string => Boolean(h));
  if (hints.length > 0) return Array.from(new Set(hints)).join(" ");
  if (reasons.length > 0) {
    return `Qlik pattern the translator cannot faithfully express in DAX (${reasons
      .map(titleize)
      .join(", ")}).`;
  }
  return "The engine emitted a non-runnable placeholder rather than risk a plausible-but-wrong DAX translation.";
}

/** First non-empty line, trimmed to `max` chars, for use as a stable object label. */
function shorten(text: string, max = 72): string {
  const firstLine = String(text).split(/\r?\n/, 1)[0].trim();
  return firstLine.length > max ? `${firstLine.slice(0, max - 1)}…` : firstLine;
}

export function buildPunchList(job: {
  id: string;
  name: string;
  status?: string;
  conversionReport: unknown;
}): PunchList {
  const report = (job.conversionReport ?? null) as ConversionReport | null;
  const items: PunchListItem[] = [];

  // ── A. Manual-rewrite expressions ──────────────────────────────────────────
  // Reuse the translation-report builder so the punch list can NEVER disagree
  // with the fidelity report about what "must rewrite" means.
  const tr = buildTranslationReport({
    id: job.id,
    name: job.name,
    conversionReport: report,
  });
  for (const row of tr.mustRewriteRows) {
    items.push({
      order: 0,
      category: "expression_rewrite",
      categoryLabel: CATEGORY_LABEL.expression_rewrite,
      object: shorten(row.original),
      why: humanizeExpressionReasons(row.mustRewriteReasons),
      action:
        'In Power BI Desktop → Model view, find the measure whose DAX is `ERROR("MANUAL_REWRITE_REQUIRED …")` and rewrite it by hand, then verify the result against the Qlik source.',
      tool: "Power BI Desktop",
      reasons: row.mustRewriteReasons,
      detail: `Qlik source:\n${row.original}\n\nEmitted placeholder (non-runnable):\n${row.translated}`,
    });
  }

  // ── A2. Visual-driven fallback measures (BLANK() placeholders) ──────────────
  // A visual can map cleanly ("translated") yet still be backed by an
  // untranslated fallback measure that returns BLANK(). Only an aggregate count
  // is persisted (no per-measure names), so this surfaces as a single item that
  // disappears the moment the count returns to zero.
  const fallbackMeasures = report?.visualSummary?.fallbackMeasureCount ?? 0;
  if (fallbackMeasures > 0) {
    items.push({
      order: 0,
      category: "visual_measure_rewrite",
      categoryLabel: CATEGORY_LABEL.visual_measure_rewrite,
      object: `${fallbackMeasures} visual-driven measure${fallbackMeasures === 1 ? "" : "s"}`,
      why: "These measures were registered as verbatim Qlik fallbacks and currently return BLANK() — the engine could not translate them to DAX. A visual can map cleanly yet still be backed by an untranslated fallback measure, so this work is invisible in the visual counts.",
      action:
        "In Power BI Desktop → Model view, find the measures whose DAX is a `BLANK()` fallback and rewrite each one by hand, verifying the result against the Qlik source expression.",
      tool: "Power BI Desktop",
      reasons: ["visual_fallback_measure"],
    });
  }

  // ── B/C. Section Access → OLS + workspace admin ─────────────────────────────
  const perRole = report?.sectionAccessTranslation?.perRole ?? [];
  for (const role of perRole) {
    // B. OLS for OMIT columns. The real signal is "there are columns to hide";
    // if a future engine version auto-emits OLS it will mark the role
    // `converted`, so gate on that to stay self-updating.
    if (
      role.branch === "omit" &&
      role.conversionStatus !== "converted" &&
      role.omittedColumns.length > 0
    ) {
      for (const col of role.omittedColumns) {
        items.push({
          order: 0,
          category: "object_level_security",
          categoryLabel: CATEGORY_LABEL.object_level_security,
          object: `${col.table}[${col.column}] — role "${role.roleName}"`,
          why: "Qlik Section Access OMIT hides a column for this role. Power BI Object-Level Security (OLS) cannot be expressed in DAX — it is model metadata that must be set per role.",
          action: `In Tabular Editor, open the model → Roles → "${role.roleName}" → set Object-Level Security on ${col.table}[${col.column}] to None (hidden), then save the model back to Power BI.`,
          tool: "Tabular Editor",
          reasons: ["section_access_omit"],
        });
      }
    }

    // C. Workspace admin assignment for ADMIN branch.
    if (role.branch === "admin" && role.conversionStatus !== "converted") {
      items.push({
        order: 0,
        category: "workspace_admin",
        categoryLabel: CATEGORY_LABEL.workspace_admin,
        object: `role "${role.roleName}"`,
        why: "Qlik Section Access ADMIN grants unrestricted access (it bypasses data reduction). Power BI has no RLS role for this — these users must be given workspace access, which bypasses RLS.",
        action: `In the Power BI Service → workspace → Access, add "${role.roleName}" as Admin or Member. Do NOT map them to an RLS role — RLS roles restrict rather than elevate.`,
        tool: "Power BI Service",
        reasons: ["section_access_admin"],
      });
    }
  }

  // ── D. Unsupported-visual placeholders ──────────────────────────────────────
  const outcomes = report?.visualSummary?.outcomes ?? [];
  for (const v of outcomes) {
    if (v.status !== "placeholder") continue;
    const code = v.reason ?? "";
    const hint = VISUAL_REASON_HINT[code];
    const why = hint
      ? hint
      : code
        ? `No automatic Power BI mapping for this Qlik visual (${titleize(code)}).`
        : "This Qlik visual has no automatic Power BI mapping.";
    items.push({
      order: 0,
      category: "unsupported_visual",
      categoryLabel: CATEGORY_LABEL.unsupported_visual,
      object: `${v.sheetName} › ${v.title || v.qlikChartType} (${v.qlikChartType})`,
      why,
      action: hint
        ? `On page "${v.sheetName}" in Power BI Desktop, delete the placeholder card and ${hint.charAt(0).toLowerCase()}${hint.slice(1)}`
        : `On page "${v.sheetName}" in Power BI Desktop, delete the placeholder card and rebuild this visual manually.`,
      tool: "Power BI Desktop",
      reasons: code ? [code] : [],
    });
  }

  // Stable ordering: category weight first, then original discovery order.
  items.sort((a, b) => CATEGORY_ORDER[a.category] - CATEGORY_ORDER[b.category]);
  items.forEach((it, i) => {
    it.order = i + 1;
  });

  const countsByCategory: Record<PunchListCategory, number> = {
    expression_rewrite: 0,
    visual_measure_rewrite: 0,
    object_level_security: 0,
    unsupported_visual: 0,
    workspace_admin: 0,
  };
  for (const it of items) countsByCategory[it.category] += 1;

  const note =
    items.length === 0
      ? "The engine finished this dashboard with no outstanding manual steps. This checklist reads the conversion's live flags — nothing was hidden."
      : "Every item above is derived from a flag the engine actually raised while converting this dashboard. As engine coverage improves, items disappear automatically — the list only ever shows the irreducible manual remainder. Items are recomputed with the current translator over the stored Qlik source, so wording may differ from a PBIX produced by an earlier translator version.";

  return {
    jobId: job.id,
    jobName: job.name,
    status: job.status ?? "unknown",
    generatedAt: new Date().toISOString(),
    totalItems: items.length,
    countsByCategory,
    items,
    note,
  };
}

export function punchListToCsv(pl: PunchList): string {
  const header = ["order", "category", "object", "why", "tool", "action", "reasons"];
  const lines = [header.join(",")];
  for (const it of pl.items) {
    lines.push(
      [
        it.order,
        it.category,
        csvField(it.object),
        csvField(it.why),
        csvField(it.tool),
        csvField(it.action),
        csvField(it.reasons.join(" | ")),
      ].join(","),
    );
  }
  return lines.join("\r\n") + "\r\n";
}

/**
 * Markdown checklist (GitHub-style `- [ ]` tasks) so an analyst can print it,
 * drop it into a ticket, or work through it offline while inside Power BI. Also
 * appended to the per-job README export.
 */
export function punchListToMarkdown(pl: PunchList): string {
  let md = `## Finish in Power BI — ${pl.jobName}\n\n`;
  if (pl.totalItems === 0) {
    md += `${pl.note}\n`;
    return md;
  }
  md += `${pl.totalItems} manual step${pl.totalItems === 1 ? "" : "s"} the engine correctly left for a human:\n\n`;
  for (const it of pl.items) {
    md += `- [ ] **${it.categoryLabel}: ${it.object}**\n`;
    md += `  - _Why:_ ${it.why}\n`;
    md += `  - _Do (${it.tool}):_ ${it.action}\n`;
  }
  md += `\n> ${pl.note}\n`;
  return md;
}
