/**
 * Qlik object/sheet parser (Task #24).
 *
 * Extracts a normalized `ParsedQlikSheet[]` from QVF object JSON. QVF files
 * are zip archives containing per-object JSON descriptors under
 * `/objects/<id>.json` (or in the legacy single-document layout, embedded
 * inside the main `app.json` under `qSheets`). This parser accepts both:
 *
 *   1. The Qlik Sense modern object descriptor:
 *      `{ qInfo:{qId,qType}, qMetaDef:{title}, qChildren:[…], … }`
 *   2. The Qlik Sense `appprops` sheet layout:
 *      `{ cells:[{ name, col, row, colspan, rowspan }, …] }`
 *
 * It does NOT attempt to crack open the binary QVF format itself (that's a
 * separate task — see #20). Callers pass an already-extracted JSON object
 * tree (or array of trees), one per Qlik object found in the QVF.
 *
 * Output is intentionally lossy and normalized: only the fields the visual
 * translator needs to make a Power BI emission decision (chart type +
 * subtype, ordered dimensions, ordered measures, position, title, sort).
 * The raw object JSON is NOT round-tripped — that's not the goal. The goal
 * is "produce enough information to emit a Power BI visual that an analyst
 * recognizes and can fine-tune", not "byte-identical Qlik replica".
 */

import JSZip from "jszip";
import type { QlikChartType } from "@shared/schema";
import type { QlikChartSubtype } from "./visualMappingSpec";

export interface ParsedDimension {
  /** Display label as shown on the Qlik axis. */
  label: string;
  /** The underlying field reference (e.g. "Customer" or "Date.Year"). */
  field: string;
  /** True when the dimension is an inline expression (`=Year(Date)`) rather than a field reference. */
  isExpression: boolean;
}

export interface ParsedMeasure {
  /** Display label as shown on the Qlik axis/legend. */
  label: string;
  /** Original Qlik expression (e.g. "Sum(Sales)"). */
  qlikExpression: string;
  /** Optional Qlik number-format string ("0.00%", "$#,##0", …). */
  formatString?: string;
  /**
   * Conditional formatting (Task #24). Qlik measures carry per-row attribute
   * expressions in `qAttrExprDefs[]`; the first slot is conventionally a
   * color expression. We surface them verbatim so the emitter can stamp
   * them as Power BI `objects.dataPoint` color rules + a TODO comment for
   * any analyst rebuild.
   */
  colorExpression?: string;
  /** Background-color expression (Qlik `qAttrExprDefs[1]` by convention). */
  backgroundColorExpression?: string;
}

export interface ParsedPosition {
  /** Grid coordinates as Qlik stores them (col/row in a 24-col grid). */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ParsedSort {
  field: string;
  direction: "asc" | "desc";
}

/**
 * A Qlik button action declaration (Task #83). Qlik buttons attach an
 * ordered list of actions that fire on click. We only normalize the
 * shapes that have a Power BI equivalent; everything else degrades to
 * `kind: "unknown"` so the emitter can either skip or annotate.
 */
export interface ParsedButtonAction {
  /**
   * Normalized action kind:
   *   - `applyBookmark` → Power BI bookmark navigation
   *   - `goToSheet`     → Power BI page navigation (target sheet by id)
   *   - `clearSelections` → Power BI "Clear all slicers" button preset
   *   - `drillThrough`  → Power BI drill-through page navigation (Task #83 review)
   *   - `applyFilter`   → Power BI "set slicer values" preset (Task #83 review)
   *   - `back` / `forward` → no Power BI button equivalent today (annotated)
   *   - `unknown`       → unsupported, annotated only
   */
  kind:
    | "applyBookmark"
    | "goToSheet"
    | "clearSelections"
    | "drillThrough"
    | "applyFilter"
    | "back"
    | "forward"
    | "unknown";
  /** Bookmark id (when `kind === "applyBookmark"`). */
  targetBookmark?: string;
  /** Target sheet id (when `kind === "goToSheet"` or `"drillThrough"`). */
  targetSheet?: string;
  /** Field selected on (when `kind === "applyFilter"`). */
  targetField?: string;
  /** Values to assert on the target field (when `kind === "applyFilter"`). */
  targetValues?: string[];
  /** Original Qlik action type string for traceability. */
  rawType: string;
  /** Optional human label declared on the button itself (button text). */
  label?: string;
}

/**
 * Parsed Qlik map metadata (Task #83). Qlik map objects can render points
 * (lat/lon), area shapes (geo regions), heatmaps, or chart-on-map. We
 * surface the *minimum* the emitter needs to choose between Power BI's
 * `azureMap` (point + bubble) and `filledMap` (region) visuals.
 */
export interface ParsedMapLayer {
  /** Coarse layer kind, normalized like `mapType`. */
  layerType: "point" | "area" | "heat" | "chart";
  latField?: string;
  lonField?: string;
  geoField?: string;
  /** WKT polygon field — preferred over geoField by the filledMap emitter. */
  wktField?: string;
}

export interface ParsedMapMeta {
  /** Coarse PRIMARY-LAYER map kind. `point` → azureMap; `area` → filledMap; `heat`/`chart` → azureMap with note. */
  mapType: "point" | "area" | "heat" | "chart";
  /** Latitude field reference (`point`/`heat` maps). */
  latField?: string;
  /** Longitude field reference (`point`/`heat` maps). */
  lonField?: string;
  /** Geo dimension field — region/country/postal-code (`area` maps). */
  geoField?: string;
  /** Primary-layer WKT polygon field. */
  wktField?: string;
  /** Ordered layers (index 0 = bottom). V2 emitter stacks one visual per layer. */
  layers?: ParsedMapLayer[];
  /**
   * Map provider (Task #134). Detected from the Qlik object's
   * `provider` / `mapProvider` properties or from an "arcgis"/"esri"
   * marker on the rawType / extension reference. `azure` (default) →
   * Power BI azureMap / filledMap; `arcgis` → Power BI ArcGIS Maps
   * visual (`arcgisMap`). Defaults to `azure` when no signal is present
   * — the safer choice because azureMap ships with every PBI tenant
   * while ArcGIS Maps requires a separate licensed bundle that not
   * every tenant has enabled.
   */
  provider?: "azure" | "arcgis";
}

export interface ParsedQlikObject {
  /** Qlik object id (`qInfo.qId`); used for traceability + dedup. */
  qlikObjectId: string;
  /** Normalized chart type. `custom_extension` for anything we don't recognize. */
  chartType: QlikChartType;
  /** Subtype hint that disambiguates (column vs bar, donut vs pie, etc.). */
  subtype: QlikChartSubtype;
  /** Display title; falls back to a friendly default when the source has none. */
  title: string;
  dimensions: ParsedDimension[];
  measures: ParsedMeasure[];
  /** Position on the parent sheet (Qlik 24-col grid). Undefined when not specified. */
  position?: ParsedPosition;
  /** Sort spec, in priority order. */
  sortOrder: ParsedSort[];
  /** Embedded body text (text_object only). */
  textContent?: string;
  /**
   * Container children (Task #83). When `chartType === "container"` and
   * the QVF inlined the children, this carries them already-parsed so the
   * V2 translator can flatten the container into the parent sheet.
   */
  containerChildren?: ParsedQlikObject[];
  /**
   * Per-tab `qShowCondition` from Qlik containers — pass-through only;
   * surfaced as an annotation on the emitted bookmark for analyst rebuild.
   */
  visibilityCondition?: string;
  /**
   * Button actions (Task #83). `chartType === "button"` only; the V2
   * translator emits a Power BI `actionButton` per action (or annotates
   * when the action has no PBI equivalent).
   */
  buttonActions?: ParsedButtonAction[];
  /** Map metadata (Task #83). `chartType === "map"` only. */
  mapMeta?: ParsedMapMeta;
  /**
   * Histogram bin metadata (Task #134). `chartType === "histogram"` only.
   * Surfaces the binWidth / binCount the Qlik object declared so the
   * Power BI emitter can stamp them onto the visual's `objects.general`
   * slot — Power BI Desktop has no native histogram visual and DAX has
   * no native binning, so the analyst rebuilds the binning rule via a
   * Power Query group-by-bin step using these numbers.
   */
  histogramMeta?: { binWidth?: number; binCount?: number };
  /**
   * Original raw object type string from the QVF (e.g. "barchart", "linechart",
   * "qlik-sense-extension-foo"). Preserved for the audit trail when the
   * normalization decision is non-obvious.
   */
  rawType: string;
}

export interface ParsedQlikSheet {
  /** Sheet id (`qInfo.qId` of the sheet object). */
  sheetId: string;
  /** Display title. */
  title: string;
  /** Order in which sheets should become Power BI pages. */
  ordinal: number;
  /** Parsed objects on this sheet. */
  objects: ParsedQlikObject[];
}

// ─────────────────────────────────────────────────────────────────────────────
// Type normalization: map Qlik's wire-format chart type strings onto our
// `QlikChartType` enum + `QlikChartSubtype` hint.
// ─────────────────────────────────────────────────────────────────────────────

interface NormalizedType {
  chartType: QlikChartType;
  subtype: QlikChartSubtype;
}

const TYPE_MAP: Record<string, NormalizedType> = {
  barchart: { chartType: "bar_chart", subtype: "column" },
  "bar-chart": { chartType: "bar_chart", subtype: "column" },
  linechart: { chartType: "line_chart", subtype: "default" },
  "line-chart": { chartType: "line_chart", subtype: "default" },
  combochart: { chartType: "combo_chart", subtype: "default" },
  "combo-chart": { chartType: "combo_chart", subtype: "default" },
  piechart: { chartType: "pie_chart", subtype: "default" },
  "pie-chart": { chartType: "pie_chart", subtype: "default" },
  scatterplot: { chartType: "scatter_chart", subtype: "default" },
  "scatter-plot": { chartType: "scatter_chart", subtype: "default" },
  treemap: { chartType: "treemap", subtype: "default" },
  pivottable: { chartType: "pivot_table", subtype: "default" },
  "pivot-table": { chartType: "pivot_table", subtype: "default" },
  table: { chartType: "straight_table", subtype: "default" },
  straighttable: { chartType: "straight_table", subtype: "default" },
  "straight-table": { chartType: "straight_table", subtype: "default" },
  kpi: { chartType: "kpi", subtype: "default" },
  gauge: { chartType: "gauge", subtype: "default" },
  text: { chartType: "text_object", subtype: "default" },
  "text-image": { chartType: "text_object", subtype: "default" },
  textimage: { chartType: "text_object", subtype: "default" },
  textobject: { chartType: "text_object", subtype: "default" },
  listbox: { chartType: "list_box", subtype: "default" },
  "list-box": { chartType: "list_box", subtype: "default" },
  filterpane: { chartType: "filter_pane", subtype: "default" },
  "filter-pane": { chartType: "filter_pane", subtype: "default" },
  button: { chartType: "button", subtype: "default" },
  container: { chartType: "container", subtype: "default" },
  map: { chartType: "map", subtype: "default" },
  waterfallchart: { chartType: "waterfall", subtype: "default" },
  boxplot: { chartType: "boxplot", subtype: "default" },
  distributionplot: { chartType: "distribution_plot", subtype: "default" },
  histogram: { chartType: "histogram", subtype: "default" },
  mekkochart: { chartType: "mekko_chart", subtype: "default" },
};

/**
 * Normalize a raw Qlik object type string. Unknown types collapse to
 * `custom_extension` so the caller can emit a placeholder card instead of
 * dropping the object.
 */
export function normalizeChartType(rawType: string | undefined | null): NormalizedType {
  if (!rawType) return { chartType: "custom_extension", subtype: "default" };
  const key = String(rawType).toLowerCase().trim();
  const direct = TYPE_MAP[key];
  if (direct) return direct;
  // Strip common Qlik prefix
  if (key.startsWith("sn-")) {
    const stripped = TYPE_MAP[key.slice(3)];
    if (stripped) return stripped;
  }
  return { chartType: "custom_extension", subtype: "default" };
}

/** Apply Qlik object-property hints that override the base subtype (orientation, donut hole, area fill, stacking). */
function applySubtypeHints(base: NormalizedType, props: Record<string, unknown> | undefined): NormalizedType {
  if (!props) return base;
  const out: NormalizedType = { ...base };
  if (base.chartType === "bar_chart") {
    const orientation = (props.orientation || props.barOrientation) as string | undefined;
    if (typeof orientation === "string") {
      const o = orientation.toLowerCase();
      if (o === "horizontal" || o === "bar") out.subtype = "bar";
      else if (o === "vertical" || o === "column") out.subtype = "column";
    }
    const grouping = (props.barGrouping || props.grouping) as string | undefined;
    if (typeof grouping === "string" && grouping.toLowerCase() === "stacked") {
      out.subtype = "stacked";
    }
  } else if (base.chartType === "pie_chart") {
    const innerRadius = props.innerRadius ?? props.holeRadius;
    if (typeof innerRadius === "number" && innerRadius > 0) out.subtype = "donut";
    const showAsDonut = props.showAsDonut;
    if (showAsDonut === true) out.subtype = "donut";
  } else if (base.chartType === "line_chart") {
    const lineType = (props.chartType || props.lineType) as string | undefined;
    if (typeof lineType === "string" && lineType.toLowerCase().includes("area")) {
      out.subtype = "area";
    }
  }
  return out;
}

// ─────────────────────────────────────────────────────────────────────────────
// Object normalization
// ─────────────────────────────────────────────────────────────────────────────

interface RawAction {
  actionType?: string;
  actionLabel?: string;
  bookmark?: string;
  bookmarkId?: string;
  sheet?: string;
  sheetId?: string;
  [key: string]: unknown;
}

interface RawMapLayer {
  layerType?: string; // "point" | "area" | "heat" | "chart"
  type?: string;
  dimensions?: Array<{ qDef?: { qFieldDefs?: string[] } }>;
  qHyperCubeDef?: {
    qDimensions?: Array<{ qDef?: { qFieldDefs?: string[] } }>;
  };
  latField?: string;
  lonField?: string;
  locationField?: string;
}

interface RawObject {
  qInfo?: { qId?: string; qType?: string };
  qMetaDef?: { title?: string };
  visualization?: string;
  title?: string;
  qHyperCubeDef?: {
    qDimensions?: Array<{ qDef?: { qFieldDefs?: string[]; qFieldLabels?: string[]; qSortCriterias?: Array<{ qSortByAscii?: number }> } }>;
    qMeasures?: Array<{
      qDef?: {
        qDef?: string;
        qLabel?: string;
        qNumFormat?: { qFmt?: string };
        qAttrExprDefs?: Array<{ qExpression?: string; qLibraryId?: string; qAttribute?: boolean }>;
      };
    }>;
    qInterColumnSortOrder?: number[];
  };
  qListObjectDef?: {
    qDef?: { qFieldDefs?: string[]; qFieldLabels?: string[] };
  };
  qChildren?: RawObject[];
  /** Container children list (Qlik Sense `qChildList.qItems[]` or inline `children`). */
  qChildList?: { qItems?: Array<{ qInfo?: { qId?: string }; object?: RawObject }> };
  children?: RawObject[];
  /** Button actions (`actions[]` on a Qlik button object). */
  actions?: RawAction[];
  buttonText?: string;
  /** Map layers + flat-mode hints. */
  layers?: RawMapLayer[];
  mapType?: string;
  text?: string;
  paragraphs?: Array<{ Children?: Array<{ text?: string }> }>;
  [key: string]: unknown;
}

function extractDimensions(obj: RawObject): ParsedDimension[] {
  const out: ParsedDimension[] = [];
  const cubeDims = obj.qHyperCubeDef?.qDimensions || [];
  for (const d of cubeDims) {
    const fieldDef = d.qDef?.qFieldDefs?.[0];
    const fieldLabel = d.qDef?.qFieldLabels?.[0];
    if (!fieldDef) continue;
    const isExpression = fieldDef.startsWith("=");
    out.push({
      label: fieldLabel || (isExpression ? fieldDef.slice(1) : fieldDef),
      field: isExpression ? fieldDef.slice(1) : fieldDef,
      isExpression,
    });
  }
  // list_box / filter_pane use qListObjectDef
  if (out.length === 0 && obj.qListObjectDef?.qDef?.qFieldDefs?.length) {
    const f = obj.qListObjectDef.qDef.qFieldDefs[0];
    out.push({
      label: obj.qListObjectDef.qDef.qFieldLabels?.[0] || f,
      field: f,
      isExpression: f.startsWith("="),
    });
  }
  return out;
}

function extractMeasures(obj: RawObject): ParsedMeasure[] {
  const out: ParsedMeasure[] = [];
  const cubeMeasures = obj.qHyperCubeDef?.qMeasures || [];
  for (const m of cubeMeasures) {
    const expr = m.qDef?.qDef;
    if (!expr) continue;
    const attrs = m.qDef?.qAttrExprDefs || [];
    const colorExpr = attrs[0]?.qExpression?.trim();
    const bgExpr = attrs[1]?.qExpression?.trim();
    out.push({
      label: m.qDef?.qLabel || expr,
      qlikExpression: expr,
      formatString: m.qDef?.qNumFormat?.qFmt,
      ...(colorExpr ? { colorExpression: colorExpr } : {}),
      ...(bgExpr ? { backgroundColorExpression: bgExpr } : {}),
    });
  }
  return out;
}

function extractText(obj: RawObject): string | undefined {
  if (typeof obj.text === "string" && obj.text.trim()) return obj.text;
  if (Array.isArray(obj.paragraphs)) {
    const lines = obj.paragraphs
      .map((p) => (p.Children || []).map((c) => c.text || "").join(""))
      .filter((l) => l.trim().length > 0);
    if (lines.length > 0) return lines.join("\n");
  }
  return undefined;
}

function extractSort(obj: RawObject): ParsedSort[] {
  // We don't have a Qlik schema rich enough to reliably build a typed sort
  // spec across every object shape; the worst case is no sort, which Power
  // BI handles fine. For the dimensions whose qSortCriterias[0].qSortByAscii
  // is set, surface a single asc/desc entry.
  const out: ParsedSort[] = [];
  const dims = obj.qHyperCubeDef?.qDimensions || [];
  for (const d of dims) {
    const sortCrit = d.qDef?.qSortCriterias?.[0];
    const fieldDef = d.qDef?.qFieldDefs?.[0];
    if (!sortCrit || !fieldDef) continue;
    if (typeof sortCrit.qSortByAscii !== "number") continue;
    const field = fieldDef.startsWith("=") ? fieldDef.slice(1) : fieldDef;
    out.push({ field, direction: sortCrit.qSortByAscii >= 0 ? "asc" : "desc" });
  }
  return out;
}

function normalizeButtonActionType(raw: string | undefined): ParsedButtonAction["kind"] {
  const t = (raw || "").toLowerCase().replace(/[\s_-]/g, "");
  if (!t) return "unknown";
  if (t.includes("bookmark") && (t.startsWith("apply") || t.startsWith("set") || t === "bookmark")) return "applyBookmark";
  // drillThrough must precede goToSheet because both contain "sheet"-ish tokens.
  if (t.includes("drill") || t === "drillto" || t === "drilldown" || t === "drillthrough") return "drillThrough";
  if (t.includes("sheet") && (t.startsWith("goto") || t.startsWith("navigate") || t === "sheet")) return "goToSheet";
  if (t.includes("clear") && (t.includes("selection") || t.includes("all"))) return "clearSelections";
  // Apply-filter family: `selectField`, `selectValues`, `applyFilter`, `setVariable` (filter-shaped).
  if (
    t === "selectfield" ||
    t === "selectvalues" ||
    t === "applyfilter" ||
    t === "selectinfield" ||
    t === "selectvaluesinfield"
  ) {
    return "applyFilter";
  }
  if (t === "back" || t === "navigateback") return "back";
  if (t === "forward" || t === "navigateforward") return "forward";
  return "unknown";
}

function extractButtonActions(raw: RawObject): ParsedButtonAction[] | undefined {
  if (!Array.isArray(raw.actions) || raw.actions.length === 0) return undefined;
  const label = (raw.buttonText || raw.qMetaDef?.title || raw.title) as string | undefined;
  return raw.actions.map((a) => {
    const kind = normalizeButtonActionType(a.actionType);
    const out: ParsedButtonAction = { kind, rawType: (a.actionType || "unknown").toString() };
    if (label) out.label = label.toString();
    if (kind === "applyBookmark") {
      const b = a.bookmarkId || a.bookmark;
      if (typeof b === "string") out.targetBookmark = b;
    } else if (kind === "goToSheet" || kind === "drillThrough") {
      const s = a.sheetId || a.sheet;
      if (typeof s === "string") out.targetSheet = s;
    } else if (kind === "applyFilter") {
      const field = (a as RawAction & { field?: string; fieldName?: string }).field
        || (a as RawAction & { field?: string; fieldName?: string }).fieldName;
      if (typeof field === "string") out.targetField = field;
      const values = (a as RawAction & { values?: unknown }).values;
      if (Array.isArray(values)) {
        out.targetValues = values
          .filter((v): v is string | number | boolean => v !== null && v !== undefined)
          .map((v) => v.toString());
      } else if (typeof values === "string") {
        // Qlik often serializes a single value as a comma-or-semicolon-delimited string.
        out.targetValues = values.split(/[,;]/).map((v) => v.trim()).filter(Boolean);
      }
    }
    return out;
  });
}

function classifyLayerKind(raw: string | undefined): ParsedMapLayer["layerType"] {
  const k = (raw || "").toLowerCase();
  if (k.includes("area") || k.includes("region") || k.includes("filled")) return "area";
  if (k.includes("heat")) return "heat";
  if (k.includes("chart")) return "chart";
  return "point";
}

function extractMapMeta(raw: RawObject): ParsedMapMeta | undefined {
  const rawLayers = Array.isArray(raw.layers) ? raw.layers : [];
  const layer = rawLayers[0];
  // Coarse type: prefer explicit `layerType` on the layer, then top-level `mapType`.
  const rawKind = (layer?.layerType || layer?.type || raw.mapType || "").toString().toLowerCase();
  let mapType: ParsedMapMeta["mapType"] = "point";
  if (rawKind.includes("area") || rawKind.includes("region") || rawKind.includes("filled")) mapType = "area";
  else if (rawKind.includes("heat")) mapType = "heat";
  else if (rawKind.includes("chart")) mapType = "chart";
  else if (rawKind.includes("point") || rawKind.includes("bubble") || rawKind === "") mapType = "point";

  const meta: ParsedMapMeta = { mapType };
  // Task #134 — provider detection. Qlik exposes the map provider via a
  // `provider` / `mapProvider` string on the layer or root, and ArcGIS
  // Sense extensions surface as a `qlik-sense-extension-arcgis-...` /
  // `esri-...` rawType / extension reference. Anything else (including
  // "qlik", "open street map", "OSM", or absent) maps to azure.
  const providerHints: Array<unknown> = [
    (layer as { provider?: unknown; mapProvider?: unknown } | undefined)?.provider,
    (layer as { provider?: unknown; mapProvider?: unknown } | undefined)?.mapProvider,
    (raw as { provider?: unknown; mapProvider?: unknown }).provider,
    (raw as { provider?: unknown; mapProvider?: unknown }).mapProvider,
    (raw as { extensionReference?: unknown }).extensionReference,
    (raw as { qInfo?: { qType?: unknown } }).qInfo?.qType,
    raw.visualization,
  ];
  const providerString = providerHints
    .filter((v): v is string => typeof v === "string")
    .join(" ")
    .toLowerCase();
  if (providerString.includes("arcgis") || providerString.includes("esri")) {
    meta.provider = "arcgis";
  }
  // Direct hints on the layer
  if (typeof layer?.latField === "string") meta.latField = layer.latField;
  if (typeof layer?.lonField === "string") meta.lonField = layer.lonField;
  if (typeof layer?.locationField === "string") meta.geoField = layer.locationField;
  // WKT pass-through (variants: wktField / qWKTField / geometryField).
  const wktTop = (layer as { wktField?: string; qWKTField?: string; geometryField?: string } | undefined);
  const wkt = wktTop?.wktField ?? wktTop?.qWKTField ?? wktTop?.geometryField
    ?? (raw as { wktField?: string; qWKTField?: string }).wktField
    ?? (raw as { wktField?: string; qWKTField?: string }).qWKTField;
  if (typeof wkt === "string") meta.wktField = wkt;
  // Preserve full layer order for multi-layer stacking.
  if (rawLayers.length > 0) {
    meta.layers = rawLayers.map((l) => {
      const layerKind = classifyLayerKind(l?.layerType || l?.type);
      const out: ParsedMapLayer = { layerType: layerKind };
      if (typeof l?.latField === "string") out.latField = l.latField;
      if (typeof l?.lonField === "string") out.lonField = l.lonField;
      if (typeof l?.locationField === "string") out.geoField = l.locationField;
      const lWkt = (l as { wktField?: string; qWKTField?: string; geometryField?: string } | undefined);
      const lwkt = lWkt?.wktField ?? lWkt?.qWKTField ?? lWkt?.geometryField;
      if (typeof lwkt === "string") out.wktField = lwkt;
      return out;
    });
  }
  // Pull dim fields when not directly provided. For point/heat: assume the
  // first two dims are lat/lon; for area: first dim is the geo dim.
  const dims = layer?.qHyperCubeDef?.qDimensions ?? layer?.dimensions ?? [];
  const dimFields = dims
    .map((d) => d?.qDef?.qFieldDefs?.[0])
    .filter((f): f is string => typeof f === "string" && f.length > 0);
  if ((mapType === "point" || mapType === "heat") && !meta.latField && dimFields[0]) meta.latField = dimFields[0];
  if ((mapType === "point" || mapType === "heat") && !meta.lonField && dimFields[1]) meta.lonField = dimFields[1];
  if (mapType === "area" && !meta.geoField && dimFields[0]) meta.geoField = dimFields[0];
  // Last-ditch: parent qHyperCubeDef
  if ((mapType === "point" || mapType === "heat") && (!meta.latField || !meta.lonField)) {
    const parentDims = (raw.qHyperCubeDef?.qDimensions ?? [])
      .map((d) => d?.qDef?.qFieldDefs?.[0])
      .filter((f): f is string => typeof f === "string");
    if (!meta.latField && parentDims[0]) meta.latField = parentDims[0];
    if (!meta.lonField && parentDims[1]) meta.lonField = parentDims[1];
  }
  if (mapType === "area" && !meta.geoField) {
    const parentDim = raw.qHyperCubeDef?.qDimensions?.[0]?.qDef?.qFieldDefs?.[0];
    if (typeof parentDim === "string") meta.geoField = parentDim;
  }
  return meta;
}

/** Parse one raw Qlik object descriptor into our normalized shape. */
export function parseQlikObject(raw: RawObject, position?: ParsedPosition): ParsedQlikObject {
  const rawType = (raw.visualization || raw.qInfo?.qType || "unknown").toString();
  const baseType = normalizeChartType(rawType);
  // Merge the top-level object props for subtype hints (orientation, donut, etc.)
  const finalType = applySubtypeHints(baseType, raw as Record<string, unknown>);
  const title = (raw.qMetaDef?.title || raw.title || `Untitled ${baseType.chartType}`).toString();
  const dimensions = extractDimensions(raw);
  const measures = extractMeasures(raw);
  const sortOrder = extractSort(raw);
  const textContent = baseType.chartType === "text_object" ? extractText(raw) : undefined;

  // Container children (Task #83). Accept either `qChildList.qItems[].object`
  // (modern Qlik Sense layout) or the simpler `children[]` form some
  // synthetic / legacy exports use. Children parsed recursively so the
  // V2 translator can flatten them into the parent sheet.
  let containerChildren: ParsedQlikObject[] | undefined;
  if (finalType.chartType === "container") {
    const collected: ParsedQlikObject[] = [];
    const items = raw.qChildList?.qItems ?? [];
    for (const item of items) {
      if (item.object) {
        const child = parseQlikObject(item.object);
        // qShowCondition → emitted as bookmark annotation.
        const cond = (item as { qShowCondition?: string; showCondition?: string }).qShowCondition
          ?? (item as { qShowCondition?: string; showCondition?: string }).showCondition
          ?? (item.object as { qShowCondition?: string; showCondition?: string }).qShowCondition
          ?? (item.object as { qShowCondition?: string; showCondition?: string }).showCondition;
        if (typeof cond === "string" && cond.length > 0) child.visibilityCondition = cond;
        collected.push(child);
      }
    }
    if (collected.length === 0 && Array.isArray(raw.children)) {
      for (const c of raw.children) {
        const child = parseQlikObject(c);
        const cond = (c as { qShowCondition?: string; showCondition?: string }).qShowCondition
          ?? (c as { qShowCondition?: string; showCondition?: string }).showCondition;
        if (typeof cond === "string" && cond.length > 0) child.visibilityCondition = cond;
        collected.push(child);
      }
    }
    if (collected.length > 0) containerChildren = collected;
  }

  const buttonActions = finalType.chartType === "button" ? extractButtonActions(raw) : undefined;
  const mapMeta = finalType.chartType === "map" ? extractMapMeta(raw) : undefined;
  const histogramMeta =
    finalType.chartType === "histogram" ? extractHistogramMeta(raw) : undefined;

  return {
    qlikObjectId: raw.qInfo?.qId || `obj-${Math.random().toString(36).slice(2, 10)}`,
    chartType: finalType.chartType,
    subtype: finalType.subtype,
    title,
    dimensions,
    measures,
    position,
    sortOrder,
    textContent,
    ...(containerChildren ? { containerChildren } : {}),
    ...(buttonActions ? { buttonActions } : {}),
    ...(mapMeta ? { mapMeta } : {}),
    ...(histogramMeta ? { histogramMeta } : {}),
    rawType,
  };
}

/**
 * Extract histogram bin metadata (Task #134). Qlik histogram objects
 * surface the bin parameter in a few different shapes depending on the
 * exporter; we look at the common ones and return whichever positive
 * numeric value we find. The emitter stamps these onto the Power BI
 * visual's `objects.general.qlikHistogramBin` slot for analyst rebuild.
 */
function extractHistogramMeta(raw: RawObject): { binWidth?: number; binCount?: number } | undefined {
  const r = raw as Record<string, unknown> & {
    histogram?: { binSize?: number; binWidth?: number; binCount?: number; maxBinCount?: number };
    binSize?: number;
    binWidth?: number;
    binCount?: number;
    maxBinCount?: number;
  };
  const h = r.histogram ?? {};
  const widthCandidates = [h.binWidth, h.binSize, r.binWidth, r.binSize];
  const countCandidates = [h.binCount, h.maxBinCount, r.binCount, r.maxBinCount];
  const binWidth = widthCandidates.find((v): v is number => typeof v === "number" && v > 0);
  const binCount = countCandidates.find((v): v is number => typeof v === "number" && v > 0);
  if (binWidth === undefined && binCount === undefined) return undefined;
  return {
    ...(binWidth !== undefined ? { binWidth } : {}),
    ...(binCount !== undefined ? { binCount } : {}),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Sheet parsing
// ─────────────────────────────────────────────────────────────────────────────

interface RawSheetCell {
  name?: string;        // qId of the embedded object
  col?: number;
  row?: number;
  colspan?: number;
  rowspan?: number;
  /** When the sheet payload nests the object descriptor inline. */
  object?: RawObject;
}

interface RawSheet {
  qInfo?: { qId?: string; qType?: string };
  qMetaDef?: { title?: string };
  title?: string;
  cells?: RawSheetCell[];
  qChildren?: RawObject[];
}

function cellPosition(cell: RawSheetCell): ParsedPosition | undefined {
  if (
    typeof cell.col !== "number" ||
    typeof cell.row !== "number" ||
    typeof cell.colspan !== "number" ||
    typeof cell.rowspan !== "number"
  ) {
    return undefined;
  }
  return { x: cell.col, y: cell.row, width: cell.colspan, height: cell.rowspan };
}

/**
 * Parse a single sheet descriptor + a lookup table mapping object qId →
 * raw object. (When QVF objects live in separate /objects/<id>.json files,
 * the caller passes the lookup; when they're inlined under cells[i].object
 * the lookup can be empty.)
 */
export function parseQlikSheet(
  raw: RawSheet,
  ordinal: number,
  objectsById: Map<string, RawObject>,
): ParsedQlikSheet {
  const sheetId = raw.qInfo?.qId || `sheet-${ordinal}`;
  const title = (raw.qMetaDef?.title || raw.title || `Sheet ${ordinal + 1}`).toString();
  const objects: ParsedQlikObject[] = [];

  if (Array.isArray(raw.cells)) {
    for (const cell of raw.cells) {
      const pos = cellPosition(cell);
      const ref = cell.object || (cell.name ? objectsById.get(cell.name) : undefined);
      if (ref) {
        objects.push(parseQlikObject(ref, pos));
      }
    }
  }

  // Some Qlik exports nest objects directly under qChildren rather than via cells
  if (objects.length === 0 && Array.isArray(raw.qChildren)) {
    raw.qChildren.forEach((child) => objects.push(parseQlikObject(child)));
  }

  return { sheetId, title, ordinal, objects };
}

/**
 * Convenience: parse a whole QVF descriptor bundle. `sheets` is the list of
 * raw sheet descriptors in display order; `objects` is the flat list of
 * raw object descriptors that the sheets reference by qId. Either can be
 * empty.
 */
export function parseQlikQvfBundle(input: {
  sheets: RawSheet[];
  objects: RawObject[];
}): ParsedQlikSheet[] {
  const lookup = new Map<string, RawObject>();
  for (const obj of input.objects) {
    const id = obj.qInfo?.qId;
    if (id) lookup.set(id, obj);
  }
  return input.sheets.map((s, i) => parseQlikSheet(s, i, lookup));
}

/**
 * Best-effort QVF zip extraction. QVF files (Qlik Sense apps) are zip
 * archives containing per-sheet/per-object JSON descriptors under
 * `sheets/<id>.json` and `objects/<id>.json`. Returns `[]` (not an
 * exception) when the buffer is not a zip, contains no descriptors, or
 * is the legacy QVD/QVW binary format — the caller treats "no sheets"
 * as "produce an empty Report/Layout" so this is safe to call
 * unconditionally on any inbound buffer.
 */
export async function tryParseQvfSheetsFromZip(buffer: Buffer): Promise<ParsedQlikSheet[]> {
  if (!buffer || buffer.length < 4) return [];
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    return [];
  }

  const sheets: RawSheet[] = [];
  const objects: RawObject[] = [];

  for (const name of Object.keys(zip.files)) {
    const file = zip.files[name];
    if (file.dir) continue;
    const lower = name.toLowerCase();
    const isSheet = /(^|\/)sheets?\/[^/]+\.json$/.test(lower) || /(^|\/)sheet-[^/]+\.json$/.test(lower);
    const isObject = /(^|\/)objects?\/[^/]+\.json$/.test(lower) || /(^|\/)object-[^/]+\.json$/.test(lower);
    if (!isSheet && !isObject) continue;
    let text: string;
    try {
      text = await file.async("string");
    } catch {
      continue;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      continue;
    }
    if (!parsed || typeof parsed !== "object") continue;
    if (isSheet) sheets.push(parsed as RawSheet);
    else objects.push(parsed as RawObject);
  }

  if (sheets.length === 0) return [];
  return parseQlikQvfBundle({ sheets, objects });
}
