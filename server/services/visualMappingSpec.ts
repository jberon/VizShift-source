/**
 * Visual mapping spec (Task #24).
 *
 * Source of truth for Qlik chart type → Power BI visual type mapping. The
 * enums on both sides come from `shared/schema.mssql.ts` (`qlik_chart_type`
 * + `powerbi_visual_type`). This module is the single place where the
 * mapping decisions are encoded — the parser produces a normalized
 * `ParsedQlikObject`, the translator looks up `getVisualMapping(...)` here,
 * and the emitter consumes the resulting `VisualMappingSpec` to produce a
 * Power BI `visualContainer`.
 *
 * In-scope (auto-translated):
 *   bar_chart (column or bar variant)        → clusteredColumnChart / clusteredBarChart
 *   bar_chart (stacked variant)              → stackedColumnChart / stackedBarChart
 *   line_chart                               → lineChart
 *   line_chart (area subtype)                → areaChart
 *   combo_chart                              → lineStackedColumnComboChart
 *   pie_chart                                → pieChart
 *   pie_chart (donut subtype)                → donutChart
 *   scatter_chart                            → scatterChart
 *   treemap                                  → treemap
 *   straight_table                           → table
 *   pivot_table                              → matrix
 *   kpi                                      → card
 *   gauge                                    → gauge
 *   text_object                              → textbox
 *   list_box / filter_pane                   → slicer
 *
 * Real translators promoted in Task #134 (2026-05-10):
 *   map         → azureMap (point/heat/chart) or filledMap (area/region)
 *                 by default. When the parser flags the source as ArcGIS
 *                 (provider="arcgis" — detected from the Qlik object's
 *                 provider/mapProvider props or an "arcgis"/"esri" marker
 *                 on the rawType / extension reference), every layer
 *                 routes to arcgisMap (Power BI ArcGIS Maps visual) so
 *                 the customer's licensed ArcGIS bundle carries the data
 *                 instead of the built-in Azure path. Multi-layer + WKT
 *                 preserved (emitter buildMapVisualContainer).
 *   waterfall   → waterfallChart (Category, Breakdown, Y bound natively)
 *   histogram   → clusteredColumnChart with bin metadata stamped on objects
 *
 * Out of scope (placeholder card emitted, manual-rebuild flagged):
 *   boxplot, distribution_plot, container, button (V2-gated translators
 *   exist for container/button), and the two NEVER-automatable types:
 *   mekko_chart (no Power BI native equivalent — recommend stacked bar
 *   or 100% stacked bar rebuild) and custom_extension (Qlik extensions
 *   are JS bundles with no Power BI counterpart — analyst rebuild as a
 *   custom Power BI visual or native equivalent).
 */

import type { QlikChartType, PowerbiVisualType } from "@shared/schema";

type PowerBIVisualType = PowerbiVisualType;

/** Subtype hints the parser surfaces alongside the base chart type. */
export type QlikChartSubtype =
  | "default"
  | "bar"        // bar_chart oriented horizontally
  | "column"     // bar_chart oriented vertically (Qlik default)
  | "stacked"    // bar_chart with stacked grouping
  | "donut"      // pie_chart with hole
  | "area";      // line_chart with area fill

export interface VisualMappingSpec {
  /** The Power BI visual type to emit. */
  powerbiVisualType: PowerBIVisualType;
  /**
   * Ordered data-role projection slots the emitter binds dimensions and
   * measures into. Names match Power BI's internal role identifiers so
   * Desktop renders the visual without requiring user re-binding.
   */
  roles: {
    /** Roles the parser's `dimensions[]` should fill, in order. */
    dimensionRoles: readonly string[];
    /** Roles the parser's `measures[]` should fill, in order. */
    measureRoles: readonly string[];
  };
  /** True when this mapping is auto-translated; false when emitter must produce a placeholder card. */
  supported: boolean;
  /** Default confidence when this mapping is applied without subtype caveats (0-100). */
  baseConfidence: number;
  /** Stable code surfaced in the conversion report when the mapping is a placeholder. */
  unsupportedReason?: string;
}

const SUPPORTED: Record<string, VisualMappingSpec> = {
  // bar_chart variants — orientation + stacking decided by subtype
  "bar_chart:column": {
    powerbiVisualType: "clusteredColumnChart",
    roles: { dimensionRoles: ["Category", "Series"], measureRoles: ["Y"] },
    supported: true,
    baseConfidence: 90,
  },
  "bar_chart:bar": {
    powerbiVisualType: "clusteredBarChart",
    roles: { dimensionRoles: ["Category", "Series"], measureRoles: ["Y"] },
    supported: true,
    baseConfidence: 90,
  },
  "bar_chart:stacked": {
    powerbiVisualType: "stackedColumnChart",
    roles: { dimensionRoles: ["Category", "Series"], measureRoles: ["Y"] },
    supported: true,
    baseConfidence: 85,
  },
  "bar_chart:default": {
    powerbiVisualType: "clusteredColumnChart",
    roles: { dimensionRoles: ["Category", "Series"], measureRoles: ["Y"] },
    supported: true,
    baseConfidence: 85,
  },
  "line_chart:default": {
    powerbiVisualType: "lineChart",
    roles: { dimensionRoles: ["Category", "Series"], measureRoles: ["Y"] },
    supported: true,
    baseConfidence: 90,
  },
  "line_chart:area": {
    powerbiVisualType: "areaChart",
    roles: { dimensionRoles: ["Category", "Series"], measureRoles: ["Y"] },
    supported: true,
    baseConfidence: 88,
  },
  "combo_chart:default": {
    powerbiVisualType: "lineStackedColumnComboChart",
    roles: { dimensionRoles: ["Category", "Series"], measureRoles: ["Y", "Y2"] },
    supported: true,
    baseConfidence: 80,
  },
  "pie_chart:default": {
    powerbiVisualType: "pieChart",
    roles: { dimensionRoles: ["Category"], measureRoles: ["Y"] },
    supported: true,
    baseConfidence: 92,
  },
  "pie_chart:donut": {
    powerbiVisualType: "donutChart",
    roles: { dimensionRoles: ["Category"], measureRoles: ["Y"] },
    supported: true,
    baseConfidence: 92,
  },
  "scatter_chart:default": {
    powerbiVisualType: "scatterChart",
    roles: { dimensionRoles: ["Category"], measureRoles: ["X", "Y", "Size"] },
    supported: true,
    baseConfidence: 80,
  },
  "treemap:default": {
    powerbiVisualType: "treemap",
    roles: { dimensionRoles: ["Group", "Details"], measureRoles: ["Values"] },
    supported: true,
    baseConfidence: 88,
  },
  "straight_table:default": {
    powerbiVisualType: "table",
    roles: { dimensionRoles: ["Values"], measureRoles: ["Values"] },
    supported: true,
    baseConfidence: 95,
  },
  "pivot_table:default": {
    powerbiVisualType: "matrix",
    roles: { dimensionRoles: ["Rows", "Columns"], measureRoles: ["Values"] },
    supported: true,
    baseConfidence: 88,
  },
  "kpi:default": {
    powerbiVisualType: "card",
    roles: { dimensionRoles: [], measureRoles: ["Values"] },
    supported: true,
    baseConfidence: 92,
  },
  "gauge:default": {
    powerbiVisualType: "gauge",
    roles: { dimensionRoles: [], measureRoles: ["Y", "MinValue", "MaxValue", "TargetValue"] },
    supported: true,
    baseConfidence: 80,
  },
  "text_object:default": {
    powerbiVisualType: "textbox",
    roles: { dimensionRoles: [], measureRoles: [] },
    supported: true,
    baseConfidence: 95,
  },
  "list_box:default": {
    powerbiVisualType: "slicer",
    roles: { dimensionRoles: ["Field"], measureRoles: [] },
    supported: true,
    baseConfidence: 90,
  },
  "filter_pane:default": {
    powerbiVisualType: "slicer",
    roles: { dimensionRoles: ["Field"], measureRoles: [] },
    supported: true,
    baseConfidence: 85,
  },
  // Task #134 — real translators (no V2 flag required).
  // Map: emitter's buildMapVisualContainer inspects mapMeta and swaps to
  // filledMap when mapType === "area" (and stacks one visual per layer
  // when mapMeta.layers carries more than one). The role list below is
  // the point-map default; the emitter overrides it for filledMap.
  "map:default": {
    powerbiVisualType: "azureMap",
    roles: { dimensionRoles: ["Latitude", "Longitude"], measureRoles: ["Size"] },
    supported: true,
    baseConfidence: 75,
  },
  // Waterfall: Power BI native waterfallChart binds dim 0 → Category, dim 1
  // → Breakdown (optional), measure 0 → Y. The translator surfaces a
  // confidence note when the breakdown dim is missing (visual still
  // renders but is single-bucket).
  "waterfall:default": {
    powerbiVisualType: "waterfallChart",
    roles: { dimensionRoles: ["Category", "Breakdown"], measureRoles: ["Y"] },
    supported: true,
    baseConfidence: 80,
  },
  // Histogram: Power BI has no first-party histogram visual, so we emit
  // a clusteredColumnChart bound to the binned dimension + count
  // measure. The emitter stamps `objects.general.qlikHistogramBin`
  // carrying the binWidth / binCount the parser pulled from the Qlik
  // object so the analyst can reproduce the binning rule with a Power
  // Query group-by-bin step (DAX has no native binning).
  "histogram:default": {
    powerbiVisualType: "clusteredColumnChart",
    roles: { dimensionRoles: ["Category"], measureRoles: ["Y"] },
    supported: true,
    baseConfidence: 70,
  },
};

/**
 * V2 mappings (Task #83). Surfaced when `getVisualMapping(..., { v2: true })`
 * is called — i.e. when `PBIX_VISUALS_V2` is enabled. These translators
 * actually emit a working Power BI visual instead of a placeholder card.
 *
 *   container — emitted as group "header" textbox; the V2 translator
 *               additionally splices the container's children up into
 *               the parent sheet, so the section ends with [header,
 *               …children]. The mapping below covers the residual
 *               header textbox; children get their own spec lookup.
 *   button    — emitted as Power BI `actionButton` with the Qlik action
 *               translated into a bookmark / page-navigation / clear-
 *               selections target. No projections.
 *
 * (Map was a V2 override pre-Task-#134; it is now first-class in
 * `SUPPORTED` so it works regardless of the V2 flag.)
 */
const V2_OVERRIDES: Record<string, VisualMappingSpec> = {
  "container:default": {
    // V2 expands a multi-child container as a Power BI bookmarkNavigator +
    // overlapping spliced children (one bookmark per tab). Single-child
    // containers degrade to a plain textbox header upstream so the spec
    // type here matches the multi-child common case.
    powerbiVisualType: "bookmarkNavigator",
    roles: { dimensionRoles: [], measureRoles: [] },
    supported: true,
    baseConfidence: 70,
  },
  "button:default": {
    powerbiVisualType: "actionButton",
    roles: { dimensionRoles: [], measureRoles: [] },
    supported: true,
    baseConfidence: 75,
  },
};

const UNSUPPORTED_REASONS: Record<QlikChartType, string> = {
  bar_chart: "",
  line_chart: "",
  combo_chart: "",
  pie_chart: "",
  scatter_chart: "",
  treemap: "",
  pivot_table: "",
  straight_table: "",
  kpi: "",
  gauge: "",
  text_object: "",
  list_box: "",
  filter_pane: "",
  button: "qlik_button_no_powerbi_equivalent",
  container: "qlik_container_requires_layout_rebuild",
  // Task #134 — these three are now translated; the entries are kept
  // (empty string ⇒ "supported, no fallback reason needed") so the
  // record's exhaustive Record<QlikChartType, string> type still
  // type-checks against the chart-type enum.
  map: "",
  waterfall: "",
  histogram: "",
  boxplot: "powerbi_box_whisker_in_preview_only",
  distribution_plot: "no_powerbi_native_equivalent",
  // Task #134 — explicitly tagged as NEVER automatable. The conversion
  // report surfaces these reasons + a fallback recommendation so the
  // analyst doesn't waste time looking for an in-engine translator.
  mekko_chart: "never_automatable_no_powerbi_native_equivalent_rebuild_as_stacked_bar",
  custom_extension: "never_automatable_qlik_extension_is_js_bundle_rebuild_as_custom_visual",
};

/**
 * Look up the mapping for a given Qlik chart type + subtype. Returns a
 * `supported: false` placeholder spec when no mapping is defined — caller
 * should emit a placeholder card and surface the `unsupportedReason` in
 * the conversion report.
 *
 * Pass `{ v2: true }` (Task #83) to surface real translators for
 * container/button/map. V2 is gated by `PBIX_VISUALS_V2=on` upstream.
 */
export function getVisualMapping(
  chartType: QlikChartType,
  subtype: QlikChartSubtype = "default",
  opts?: { v2?: boolean },
): VisualMappingSpec {
  const key = `${chartType}:${subtype}`;
  if (opts?.v2) {
    const v2direct = V2_OVERRIDES[key];
    if (v2direct) return v2direct;
    const v2fallback = V2_OVERRIDES[`${chartType}:default`];
    if (v2fallback) return v2fallback;
  }
  const direct = SUPPORTED[key];
  if (direct) return direct;
  const fallback = SUPPORTED[`${chartType}:default`];
  if (fallback) return fallback;
  return {
    powerbiVisualType: "shape", // emitter treats "shape" + supported=false as placeholder card
    roles: { dimensionRoles: [], measureRoles: [] },
    supported: false,
    baseConfidence: 0,
    unsupportedReason: UNSUPPORTED_REASONS[chartType] || "qlik_chart_type_not_yet_mapped",
  };
}

/** Whether a Qlik chart type has at least one supported subtype mapping. */
export function isSupportedChartType(chartType: QlikChartType): boolean {
  return Object.keys(SUPPORTED).some((k) => k.startsWith(`${chartType}:`));
}
