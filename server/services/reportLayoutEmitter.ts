/**
 * Power BI Report/Layout emitter (Task #24).
 *
 * Builds the JSON shape Power BI Desktop reads from `Report/Layout` inside
 * a `.pbix`. The schema is implicit (Microsoft has not published it; this
 * encoding is observation-derived from PBIX files Desktop accepts), so we
 * keep the shape minimal-but-valid:
 *
 *   {
 *     id: 0,
 *     resourcePackages: [],
 *     sections: [
 *       {
 *         name, displayName, ordinal, width, height,
 *         filters: "[]",                 // serialized JSON
 *         config: "{...}",               // serialized JSON
 *         visualContainers: [
 *           {
 *             x, y, z, width, height,
 *             config: "{...}",          // serialized JSON containing singleVisual
 *             filters: "[]",
 *             query: "{...}",           // serialized JSON projecting roles → DAX refs
 *           },
 *         ],
 *       },
 *     ],
 *     config: "{...}",                  // serialized JSON
 *   }
 *
 * The structural validator in `pbixValidator.ts` only requires that
 * `sections[]` exists; the per-visual contracts here are additionally
 * exercised by `reportLayoutEmitter.test.ts` so any drift in the shape
 * (missing config, malformed query) fails CI.
 */

import type { PowerbiVisualType as PowerBIVisualType } from "@shared/schema";
import type { VisualMappingSpec } from "./visualMappingSpec";
import type {
  ParsedButtonAction,
  ParsedMapLayer,
  ParsedMapMeta,
  ParsedMeasure,
  ParsedQlikObject,
  ParsedQlikSheet,
} from "./qlikObjectParser";

/**
 * Color-measure binding (Task #83). The V2 visual translator translates a
 * Qlik measure-level color expression (`qAttrExprDefs[0]`) into a
 * separate model measure with a DAX `SWITCH(TRUE(), …)` body, then
 * stamps a binding here so the emitter wires the measure into Power BI's
 * `objects.dataPoint.fill` rule for the right projection slot.
 */
export interface ColorMeasureBinding {
  /** Index into `obj.measures[]` whose color this binding paints. */
  measureIndex: number;
  /** Power BI role name the measure was projected into ("Y", "Values", …). */
  measureRole: string;
  /** Registered model-side measure name carrying the color SWITCH. */
  colorMeasureName: string;
  /** Default hex (used when Power BI Desktop falls back to a constant). */
  hexFallback: string;
}

/**
 * Binding resolver (Task #24 fix-up). Maps parsed Qlik field/measure
 * references onto entities that actually exist in the generated
 * `DataModelSchema`. Without this, projections referenced raw Qlik
 * names ("Sales by Region") which the converter sanitizes to
 * `Sales_by_Region` in the model — Power BI Desktop would then refuse
 * to bind the visuals.
 */
export interface BindingResolver {
  /** Map a Qlik field reference to the column name that exists in the model. */
  resolveField(qlikField: string): string;
  /**
   * Resolve a Qlik measure expression to the model measure name that should
   * appear in `query.Select[].Expression.Measure.Property`. The resolver may
   * register a new measure (driving model-side `tables[].measures[]`) — the
   * conversion-side caller flushes the registry into the DataModelSchema
   * after `translateVisuals` returns.
   */
  resolveMeasure(measure: ParsedMeasure): { name: string };
}

/** Default resolver: pass-through (used by existing tests; not safe for prod binding). */
export function passthroughResolver(): BindingResolver {
  return {
    resolveField: (f) => f,
    resolveMeasure: (m) => ({ name: m.label || m.qlikExpression }),
  };
}

// Power BI grid: a sheet is conventionally 1280×720 pixels at 100% zoom.
// Qlik sheets use a 24-col grid; cell row height is approximately 60px.
const PBI_PAGE_WIDTH = 1280;
const PBI_PAGE_HEIGHT = 720;
const QLIK_GRID_COLS = 24;
const QLIK_GRID_CELL_HEIGHT = 60;

/** Translate Qlik (col, row, colspan, rowspan) into Power BI absolute pixels. */
export function gridToPixels(pos: { x: number; y: number; width: number; height: number }): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  const colWidth = PBI_PAGE_WIDTH / QLIK_GRID_COLS;
  return {
    x: Math.round(pos.x * colWidth),
    y: Math.round(pos.y * QLIK_GRID_CELL_HEIGHT),
    width: Math.max(80, Math.round(pos.width * colWidth)),
    height: Math.max(60, Math.round(pos.height * QLIK_GRID_CELL_HEIGHT)),
  };
}

/**
 * Auto-tile visuals across the page when no Qlik position info is available.
 * Produces a 2-column flow that wraps. Stable, deterministic — required
 * for snapshot tests.
 */
export function autoTilePosition(index: number, total: number): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  const cols = total <= 2 ? total : 2;
  const rows = Math.ceil(total / cols);
  const cellW = Math.floor(PBI_PAGE_WIDTH / cols);
  const cellH = Math.max(200, Math.floor(PBI_PAGE_HEIGHT / Math.max(rows, 1)));
  const col = index % cols;
  const row = Math.floor(index / cols);
  return { x: col * cellW, y: row * cellH, width: cellW, height: cellH };
}

export interface VisualContainerJson {
  x: number;
  y: number;
  z: number;
  width: number;
  height: number;
  config: string;
  filters: string;
  query: string;
}

export interface SectionJson {
  name: string;
  displayName: string;
  filters: string;
  ordinal: number;
  visualContainers: VisualContainerJson[];
  config: string;
  width: number;
  height: number;
  displayOption: number;
}

export interface ReportLayoutJson {
  id: number;
  resourcePackages: unknown[];
  sections: SectionJson[];
  config: string;
}

/**
 * Task #131 — adapter that maps the canonical Power BI `ReportLayoutJson`
 * shape (still emitted by the visual translator + this emitter today)
 * into the IR's `pages[]` + `config` + `layoutExtras` triple. Pure
 * function — no I/O, deterministic, byte-stable.
 *
 * The IR's writer (`legacyWriter` pages-branch, `pbiToolsWriter`) MUST
 * reassemble a byte-equivalent `ReportLayoutJson` from this triple.
 * That guarantee is what lets us retire the `prebuiltLayout` escape
 * hatch on the production hot path: every existing fixture round-trips
 * through `layoutJsonToIrPages → writer` with no observable diff.
 *
 * Mapping rules:
 *  - `sections[]` → `pages[]`. Every section field is preserved on the
 *    IR page (including `filters`, `displayOption`, the stringified
 *    `config`, `width`, `height`, `ordinal`, `name`, `displayName`,
 *    `visualContainers`).
 *  - Top-level `config` (string) → IR `config` (passed through; writer
 *    does NOT re-encode strings).
 *  - Top-level `id` and `resourcePackages` survive in `layoutExtras`,
 *    as does any other top-level key (`layoutOptimization`, etc.) so
 *    forward-compatible fields the emitter starts producing later are
 *    propagated automatically.
 */
export function layoutJsonToIrPages(layout: ReportLayoutJson | Record<string, unknown>): {
  pages: import("./pbix/ir").IrReportPage[];
  config?: string;
  layoutExtras?: Record<string, unknown>;
} {
  const l = layout as Record<string, unknown> & { sections?: unknown };
  const sections = Array.isArray(l.sections) ? (l.sections as SectionJson[]) : [];
  const pages: import("./pbix/ir").IrReportPage[] = sections.map((s, idx) => ({
    name: s.name,
    displayName: s.displayName ?? s.name,
    ordinal: typeof s.ordinal === "number" ? s.ordinal : idx,
    width: s.width,
    height: s.height,
    displayOption: typeof s.displayOption === "number" ? s.displayOption : undefined,
    filters: typeof s.filters === "string" ? s.filters : "[]",
    visualContainers: Array.isArray(s.visualContainers) ? s.visualContainers : [],
    // Page-level `config` arrives already stringified from the emitter;
    // pass it through unchanged so the writer can ship it byte-stable.
    config: typeof s.config === "string" ? s.config : undefined,
  }));

  // Pull `config` out as a string (canonical PBIX form). Anything that
  // isn't `id`/`resourcePackages`/`sections`/`config` survives in
  // `layoutExtras` so the writer can splat it back at the top level.
  const topConfig = typeof l.config === "string" ? l.config : undefined;
  const layoutExtras: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(l)) {
    if (k === "sections" || k === "config") continue;
    layoutExtras[k] = v;
  }
  // Ensure `id` and `resourcePackages` carry default values so the
  // writer always emits a valid Report/Layout shell.
  if (!("id" in layoutExtras)) layoutExtras.id = 0;
  if (!("resourcePackages" in layoutExtras)) layoutExtras.resourcePackages = [];

  return {
    pages,
    ...(topConfig !== undefined ? { config: topConfig } : {}),
    layoutExtras,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Visual container builders
// ─────────────────────────────────────────────────────────────────────────────

/** Power BI projection: { Role: [{ queryRef: "Table.Column" | "Table.MeasureName" }, …]. */
function buildProjections(
  spec: VisualMappingSpec,
  obj: ParsedQlikObject,
  tableName: string,
  resolver: BindingResolver,
): Record<string, Array<{ queryRef: string }>> {
  const out: Record<string, Array<{ queryRef: string }>> = {};
  // straight_table is special — both dimensions and measures pour into the
  // single "Values" role in declared order.
  if (spec.powerbiVisualType === "table") {
    const all: Array<{ queryRef: string }> = [];
    obj.dimensions.forEach((d) => all.push({ queryRef: `${tableName}.${resolver.resolveField(d.field)}` }));
    obj.measures.forEach((m) => all.push({ queryRef: `${tableName}.${resolver.resolveMeasure(m).name}` }));
    if (all.length > 0) out["Values"] = all;
    return out;
  }
  // Default: bind dimensions[] into spec.roles.dimensionRoles in order; same for measures.
  spec.roles.dimensionRoles.forEach((role, i) => {
    const d = obj.dimensions[i];
    if (!d) return;
    if (!out[role]) out[role] = [];
    out[role].push({ queryRef: `${tableName}.${resolver.resolveField(d.field)}` });
  });
  spec.roles.measureRoles.forEach((role, i) => {
    const m = obj.measures[i];
    if (!m) return;
    if (!out[role]) out[role] = [];
    out[role].push({ queryRef: `${tableName}.${resolver.resolveMeasure(m).name}` });
  });
  return out;
}

/**
 * Per-visual extras the V2 translator stashes alongside an object before
 * handing it to the emitter. Kept as a separate map (keyed by
 * `qlikObjectId`) so we don't mutate the immutable `ParsedQlikObject`
 * shape — the parser surface stays pure and the emitter remains a
 * single-purpose builder.
 */
export interface VisualExtras {
  /** Font/mark color bindings → `objects.dataPoint.fill` (Task #83). */
  colorMeasureBindings?: ColorMeasureBinding[];
  /**
   * Background color bindings → `objects.values.backColor` (G-CNV-06). Qlik
   * `backgroundColorExpression` maps to Power BI's table/matrix cell
   * background conditional-formatting rule, which lives on the `values`
   * object rather than `dataPoint`.
   */
  backgroundColorMeasureBindings?: ColorMeasureBinding[];
  /** Reason annotation surfaced for V2 visuals that translated with caveats. */
  v2Notes?: string[];
  /**
   * Bookmark-navigator tabs (Task #83 review). When the V2 container
   * translator detects a multi-child container, it converts the container
   * itself into a bookmarkNavigator visual carrying one tab per child.
   * The children are spliced onto the same sheet at the container's
   * position so the tabs visually swap them in/out via bookmarks.
   */
  navigatorTabs?: Array<{
    /** The (suffixed) qlikObjectId of the spliced child this tab activates. */
    childObjectId: string;
    /** Display label (defaults to the child's title). */
    label: string;
    /** True for the first tab so Power BI loads with one tab visible. */
    defaultActive: boolean;
    /** Qlik qShowCondition expression carried through verbatim (Task #83 review). */
    visibilityCondition?: string;
  }>;
}

/** Title, sort, and conditional-formatting properties. */
function buildVisualObjects(
  obj: ParsedQlikObject,
  extras?: VisualExtras,
  tableName?: string,
  resolver?: BindingResolver,
): Record<string, unknown> {
  const objects: Record<string, unknown> = {};
  if (obj.title) {
    objects.title = [
      {
        properties: {
          text: { expr: { Literal: { Value: `'${obj.title.replace(/'/g, "''")}'` } } },
        },
      },
    ];
  }
  if (obj.textContent) {
    objects.general = [
      {
        properties: {
          paragraphs: { expr: { Literal: { Value: `'${obj.textContent.replace(/'/g, "''")}'` } } },
        },
      },
    ];
  }
  // Task #134 — preserve Qlik histogram bin metadata as a non-load-bearing
  // annotation on the emitted clusteredColumnChart. Power BI Desktop has
  // no native histogram visual and DAX has no native binning, so we
  // record binWidth / binCount the analyst supplied to Qlik on the
  // visual's `objects.general.qlikHistogramBin` slot — surfaced verbatim
  // in the conversion report and discoverable via Power BI's Format pane
  // when the analyst recreates the binning rule via Power Query.
  if (obj.chartType === "histogram" && obj.histogramMeta) {
    const { binWidth, binCount } = obj.histogramMeta;
    const parts: string[] = [];
    if (binWidth !== undefined) parts.push(`binWidth=${binWidth}`);
    if (binCount !== undefined) parts.push(`binCount=${binCount}`);
    if (parts.length > 0) {
      const annotation = `Qlik histogram bin: ${parts.join("; ")}. Rebuild in Power Query: add a "Bin" custom column = Number.RoundDown([Value] / ${binWidth ?? "<binWidth>"}) * ${binWidth ?? "<binWidth>"} then group by it.`;
      const generalEntry = {
        properties: {
          qlikHistogramBin: {
            expr: { Literal: { Value: `'${annotation.replace(/'/g, "''")}'` } },
          },
        },
      };
      if (Array.isArray(objects.general)) {
        (objects.general as unknown[]).push(generalEntry);
      } else {
        objects.general = [generalEntry];
      }
    }
  }
  // Task #24 — conditional-formatting carry-over. Qlik color expressions
  // can't be evaluated client-side in Power BI, so we don't try to translate
  // them automatically (a misleading half-translation would be worse than
  // none). We DO stamp the original expression onto `objects.dataPoint`'s
  // `qlikColorExpression` slot — non-load-bearing for Desktop, but
  // round-trippable so a custom theme/transform tool can pick it up, and
  // surfaced verbatim for analyst review.
  const cf: Array<{ measure: string; colorExpression?: string; backgroundColorExpression?: string }> = [];
  for (const m of obj.measures) {
    if (m.colorExpression || m.backgroundColorExpression) {
      cf.push({
        measure: m.qlikExpression,
        ...(m.colorExpression ? { colorExpression: m.colorExpression } : {}),
        ...(m.backgroundColorExpression ? { backgroundColorExpression: m.backgroundColorExpression } : {}),
      });
    }
  }
  if (cf.length > 0) {
    const cfText = `Manual review: Qlik conditional formatting preserved verbatim. ${cf
      .map((c) =>
        [
          `[${c.measure}]`,
          c.colorExpression ? `color=${c.colorExpression}` : "",
          c.backgroundColorExpression ? `bg=${c.backgroundColorExpression}` : "",
        ]
          .filter(Boolean)
          .join(" "),
      )
      .join("; ")}`;
    objects.dataPoint = [
      {
        properties: {
          qlikColorExpression: { expr: { Literal: { Value: `'${cfText.replace(/'/g, "''")}'` } } },
        },
      },
    ];
  }

  // Task #83 — V2 conditional-formatting bindings. When the translator
  // registered a color measure for one of this object's measures, wire it
  // into Power BI's `objects.dataPoint.fill` as a measure-rule. Power BI
  // Desktop binds the rule to the measure projection in the matching role
  // (Y / Values / etc.). This *replaces* the legacy annotation-only
  // `qlikColorExpression` slot above when both apply.
  if (extras?.colorMeasureBindings && extras.colorMeasureBindings.length > 0 && tableName) {
    // Selector metadata MUST match the projected measure ref (resolver.resolveMeasure().name),
    // not the raw label/expression — measureMap rename would otherwise break CF binding.
    const r = resolver ?? passthroughResolver();
    const fillEntries = extras.colorMeasureBindings.map((b) => {
      const m = obj.measures[b.measureIndex];
      const measureName = m ? r.resolveMeasure(m).name : "";
      return {
      selector: { metadata: `${tableName}.${measureName}` },
      properties: {
        fill: {
          solid: {
            color: {
              expr: {
                Measure: {
                  Expression: { SourceRef: { Source: tableName } },
                  Property: b.colorMeasureName,
                },
              },
            },
          },
        },
        // Constant fallback hex: Power BI ignores when the measure binds,
        // but if for any reason the measure ref doesn't resolve at load,
        // the constant keeps the visual coloured deterministically.
        fillFallback: {
          solid: { color: { expr: { Literal: { Value: `'${b.hexFallback}'` } } } },
        },
      },
      };
    });
    objects.dataPoint = fillEntries;
  }

  // G-CNV-06 — V2 background conditional-formatting bindings. Qlik
  // `backgroundColorExpression` translates into Power BI's table/matrix cell
  // background rule, which lives on `objects.values.backColor` (NOT
  // `dataPoint`, which paints the mark/font colour). Mirrors the fill block
  // above but targets the background property.
  if (
    extras?.backgroundColorMeasureBindings &&
    extras.backgroundColorMeasureBindings.length > 0 &&
    tableName
  ) {
    const r = resolver ?? passthroughResolver();
    const backEntries = extras.backgroundColorMeasureBindings.map((b) => {
      const m = obj.measures[b.measureIndex];
      const measureName = m ? r.resolveMeasure(m).name : "";
      return {
        selector: { metadata: `${tableName}.${measureName}` },
        properties: {
          backColor: {
            solid: {
              color: {
                expr: {
                  Measure: {
                    Expression: { SourceRef: { Source: tableName } },
                    Property: b.colorMeasureName,
                  },
                },
              },
            },
          },
          // Constant fallback hex — Power BI ignores it when the measure
          // binds, but keeps the cell background deterministic if the ref
          // fails to resolve at load.
          backColorFallback: {
            solid: { color: { expr: { Literal: { Value: `'${b.hexFallback}'` } } } },
          },
        },
      };
    });
    objects.values = backEntries;
  }
  return objects;
}

/** Build the Power BI `query` JSON: maps role → DAX projection (Select-style). */
function buildQuery(
  spec: VisualMappingSpec,
  obj: ParsedQlikObject,
  tableName: string,
  resolver: BindingResolver,
): { Commands: Array<{ SemanticQueryDataShapeCommand: unknown }> } {
  const select: Array<{ Name: string; Type: number; Expression: unknown }> = [];

  // straight_table mirrors projection order (dims first, then measures).
  if (spec.powerbiVisualType === "table") {
    obj.dimensions.forEach((d) => {
      const col = resolver.resolveField(d.field);
      select.push({
        Name: `${tableName}.${col}`,
        Type: 0,
        Expression: { Column: { Expression: { SourceRef: { Source: tableName } }, Property: col } },
      });
    });
    obj.measures.forEach((m) => {
      const mname = resolver.resolveMeasure(m).name;
      select.push({
        Name: `${tableName}.${mname}`,
        Type: 1,
        Expression: { Measure: { Expression: { SourceRef: { Source: tableName } }, Property: mname } },
      });
    });
  } else {
    spec.roles.dimensionRoles.forEach((role, i) => {
      const d = obj.dimensions[i];
      if (!d) return;
      const col = resolver.resolveField(d.field);
      select.push({
        Name: `${tableName}.${col}`,
        Type: 0,
        Expression: { Column: { Expression: { SourceRef: { Source: tableName } }, Property: col } },
      });
    });
    spec.roles.measureRoles.forEach((role, i) => {
      const m = obj.measures[i];
      if (!m) return;
      const mname = resolver.resolveMeasure(m).name;
      select.push({
        Name: `${tableName}.${mname}`,
        Type: 1,
        Expression: { Measure: { Expression: { SourceRef: { Source: tableName } }, Property: mname } },
      });
    });
  }

  return {
    Commands: [
      {
        SemanticQueryDataShapeCommand: {
          Query: {
            Version: 2,
            From: [{ Name: tableName, Entity: tableName, Type: 0 }],
            Select: select,
          },
          Binding: { Primary: { Groupings: [{ Projections: select.map((_, i) => i) }] }, DataReduction: { DataVolume: 4 } },
        },
      },
    ],
  };
}

/**
 * Build the visualContainer JSON for a *supported* mapping. Caller is
 * responsible for already having checked `spec.supported === true`; for
 * unsupported objects use {@link buildPlaceholderVisualContainer}.
 */
export function buildVisualContainer(opts: {
  obj: ParsedQlikObject;
  spec: VisualMappingSpec;
  tableName: string;
  position: { x: number; y: number; width: number; height: number };
  z: number;
  resolver?: BindingResolver;
  extras?: VisualExtras;
}): VisualContainerJson {
  const { obj, spec, tableName, position, z, extras } = opts;
  const resolver = opts.resolver ?? passthroughResolver();
  const projections = buildProjections(spec, obj, tableName, resolver);
  const visualObjects = buildVisualObjects(obj, extras, tableName, resolver);
  const sortByDescriptors = obj.sortOrder.slice(0, 1).map((s) => ({
    queryRef: `${tableName}.${resolver.resolveField(s.field)}`,
    direction: s.direction === "asc" ? 1 : 2,
  }));

  const config = {
    name: obj.qlikObjectId,
    layouts: [
      {
        id: 0,
        position: { x: position.x, y: position.y, z, width: position.width, height: position.height },
      },
    ],
    singleVisual: {
      visualType: spec.powerbiVisualType,
      projections,
      drillFilterOtherVisuals: true,
      objects: visualObjects,
      sortByDescriptors,
    },
  };

  return {
    x: position.x,
    y: position.y,
    z,
    width: position.width,
    height: position.height,
    config: JSON.stringify(config),
    filters: "[]",
    query: JSON.stringify(buildQuery(spec, obj, tableName, resolver)),
  };
}

/**
 * Build a placeholder card for an unsupported Qlik chart type. Renders as
 * a Power BI textbox with a clear "manual rebuild required" message and
 * preserves the original chart type in the body so the analyst knows what
 * to recreate.
 */
export function buildPlaceholderVisualContainer(opts: {
  obj: ParsedQlikObject;
  reason: string;
  position: { x: number; y: number; width: number; height: number };
  z: number;
}): VisualContainerJson {
  const { obj, reason, position, z } = opts;
  const body =
    `Manual rebuild required\n` +
    `Original Qlik chart type: ${obj.rawType} (${obj.chartType})\n` +
    `Title: ${obj.title}\n` +
    `Reason: ${reason}`;
  const config = {
    name: `${obj.qlikObjectId}-placeholder`,
    layouts: [
      {
        id: 0,
        position: { x: position.x, y: position.y, z, width: position.width, height: position.height },
      },
    ],
    singleVisual: {
      visualType: "textbox" as PowerBIVisualType,
      projections: {},
      drillFilterOtherVisuals: false,
      objects: {
        general: [
          {
            properties: {
              paragraphs: { expr: { Literal: { Value: `'${body.replace(/'/g, "''")}'` } } },
            },
          },
        ],
      },
    },
  };
  return {
    x: position.x,
    y: position.y,
    z,
    width: position.width,
    height: position.height,
    config: JSON.stringify(config),
    filters: "[]",
    query: JSON.stringify({ Commands: [] }),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// V2 specialized builders (Task #83)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Map a Qlik button action to Power BI's `objects.visualLink` action JSON.
 * Returns null when the action has no Power BI equivalent — caller emits a
 * disabled-looking shape in that case so the analyst sees a hint that the
 * button was rebuilt but the action is unsupported.
 */
function buttonActionToVisualLink(action: ParsedButtonAction | undefined): {
  type: "Bookmark" | "PageNavigation" | "ClearFilters" | "DrillThrough" | "SetSlicer" | "None";
  bookmark?: string;
  page?: string;
  /** For SetSlicer: the field the action filters on. */
  slicerField?: string;
  /** For SetSlicer: the values asserted on the field. */
  slicerValues?: string[];
  rawType: string;
} {
  if (!action) return { type: "None", rawType: "noop" };
  switch (action.kind) {
    case "applyBookmark":
      return { type: "Bookmark", bookmark: action.targetBookmark, rawType: action.rawType };
    case "goToSheet":
      return { type: "PageNavigation", page: action.targetSheet, rawType: action.rawType };
    case "drillThrough":
      // Power BI drill-through == page navigation with a row-context filter
      // bound at click time. We map to PageNavigation (the action.type Power
      // BI's actionButton actually accepts) and carry the target page; the
      // row-context filter is left for the analyst to bind on the target
      // page (Power BI handles the click-time row filter natively when the
      // target page declares a drill-through filter).
      return { type: "PageNavigation", page: action.targetSheet, rawType: action.rawType };
    case "applyFilter":
      return {
        type: "SetSlicer",
        slicerField: action.targetField,
        slicerValues: action.targetValues,
        rawType: action.rawType,
      };
    case "clearSelections":
      return { type: "ClearFilters", rawType: action.rawType };
    default:
      return { type: "None", rawType: action.rawType };
  }
}

/**
 * Build a Power BI `actionButton` visual container from a Qlik button.
 * Power BI buttons carry zero data projections — the visual is shape +
 * text + an action target. Multiple Qlik actions on the same button
 * collapse to the *first* mapped action; remaining actions surface as a
 * note in `objects.general.qlikUnmappedActions` for the analyst.
 */
export function buildButtonVisualContainer(opts: {
  obj: ParsedQlikObject;
  position: { x: number; y: number; width: number; height: number };
  z: number;
}): VisualContainerJson {
  const { obj, position, z } = opts;
  const actions = obj.buttonActions ?? [];
  // Pick the first action with a mapped kind (other than "unknown") as
  // primary; fall back to the first action regardless.
  const primary =
    actions.find((a) => a.kind !== "unknown" && a.kind !== "back" && a.kind !== "forward") ??
    actions[0];
  const link = buttonActionToVisualLink(primary);
  const label = (primary?.label || obj.title || "Button").toString();

  const visualLinkProps: Record<string, unknown> = {
    type: { expr: { Literal: { Value: `'${link.type}'` } } },
  };
  if (link.bookmark) {
    visualLinkProps.bookmark = { expr: { Literal: { Value: `'${link.bookmark}'` } } };
  }
  if (link.page) {
    visualLinkProps.navigationSection = { expr: { Literal: { Value: `'${link.page}'` } } };
  }
  if (link.slicerField) {
    // Power BI's actionButton accepts a `setSlicer` payload pointing at a
    // target slicer + the values to assert. Without an existing slicer
    // visual id we surface the field + values payload so the analyst can
    // bind it (the alternative — silently dropping — is worse).
    visualLinkProps.setSlicer = {
      expr: {
        Literal: {
          Value: `'${(link.slicerField + "=" + (link.slicerValues ?? []).join("|")).replace(/'/g, "''")}'`,
        },
      },
    };
  }

  const objects: Record<string, unknown> = {
    shape: [{ properties: { shapeType: { expr: { Literal: { Value: "'rectangle'" } } } } }],
    text: [
      {
        properties: {
          text: { expr: { Literal: { Value: `'${label.replace(/'/g, "''")}'` } } },
        },
      },
    ],
    visualLink: [{ properties: visualLinkProps }],
  };

  // Surface any extra/unmapped actions inline so the analyst sees them.
  if (actions.length > 1 || (primary && primary.kind === "unknown")) {
    const summary = actions
      .map((a) => `${a.rawType}${a.targetBookmark ? `→${a.targetBookmark}` : ""}${a.targetSheet ? `→${a.targetSheet}` : ""}`)
      .join("; ");
    objects.general = [
      {
        properties: {
          qlikUnmappedActions: { expr: { Literal: { Value: `'${summary.replace(/'/g, "''")}'` } } },
        },
      },
    ];
  }

  const config = {
    name: obj.qlikObjectId,
    layouts: [
      {
        id: 0,
        position: { x: position.x, y: position.y, z, width: position.width, height: position.height },
      },
    ],
    singleVisual: {
      visualType: "actionButton" as PowerBIVisualType,
      projections: {},
      drillFilterOtherVisuals: false,
      objects,
    },
  };
  return {
    x: position.x,
    y: position.y,
    z,
    width: position.width,
    height: position.height,
    config: JSON.stringify(config),
    filters: "[]",
    query: JSON.stringify({ Commands: [] }),
  };
}

/**
 * Choose the Power BI visual type from a map layer kind. Area / region /
 * filled layers → `filledMap`; everything else (point/heat/chart/unknown) →
 * `azureMap`. Returns the chosen type plus a synthesized role list the
 * default `buildProjections` path would otherwise need to know about.
 */
function mapVisualKindForLayerType(
  layerType: ParsedMapLayer["layerType"] | undefined,
  provider: ParsedMapMeta["provider"] = "azure",
): {
  powerbiVisualType: PowerBIVisualType;
  roles: { dimensionRoles: string[]; measureRoles: string[] };
} {
  // Task #134 — ArcGIS Maps for Power BI is one visual that handles BOTH
  // point and area layers (the role list differs per layer kind). When
  // the parser flagged the source as ArcGIS, route every layer to
  // arcgisMap so the customer's licensed ArcGIS visual carries the data
  // instead of falling back to the built-in Azure / filledMap pair.
  if (provider === "arcgis") {
    return layerType === "area"
      ? {
          powerbiVisualType: "arcgisMap",
          roles: { dimensionRoles: ["Location"], measureRoles: ["Color"] },
        }
      : {
          powerbiVisualType: "arcgisMap",
          roles: { dimensionRoles: ["Latitude", "Longitude"], measureRoles: ["Size"] },
        };
  }
  if (layerType === "area") {
    return {
      powerbiVisualType: "filledMap",
      roles: { dimensionRoles: ["Location"], measureRoles: ["Color Saturation"] },
    };
  }
  return {
    powerbiVisualType: "azureMap",
    roles: { dimensionRoles: ["Latitude", "Longitude"], measureRoles: ["Size"] },
  };
}

function mapVisualKindFor(meta: ParsedMapMeta | undefined): {
  powerbiVisualType: PowerBIVisualType;
  roles: { dimensionRoles: string[]; measureRoles: string[] };
} {
  return mapVisualKindForLayerType(meta?.mapType, meta?.provider);
}

/**
 * Build a map visual container. The Qlik `mapMeta` drives both the visual
 * type (azureMap vs filledMap) and the dimension projections — we project
 * `latField`/`lonField` (or `geoField`) instead of whatever happens to be
 * in `obj.dimensions[]`, because Qlik map dim ordering is not always
 * preserved through the parser.
 */
export function buildMapVisualContainer(opts: {
  obj: ParsedQlikObject;
  spec: VisualMappingSpec;
  tableName: string;
  position: { x: number; y: number; width: number; height: number };
  z: number;
  resolver?: BindingResolver;
  extras?: VisualExtras;
}): {
  /** Stacked containers, bottom-most first (matches Qlik layer order). */
  containers: VisualContainerJson[];
  /** Primary (top-most) visual type; used for the visual_mappings audit row. */
  powerbiVisualType: PowerBIVisualType;
} {
  const { obj, tableName, position, z, extras } = opts;
  const resolver = opts.resolver ?? passthroughResolver();

  // Multi-layer (Task #83 review). Each layer becomes its own Power BI
  // map visual at the same position with increasing z so stacking order
  // is preserved. Layer index 0 = bottom; the last index renders on top
  // and is what we report as the "primary" visual type.
  const layers = obj.mapMeta?.layers && obj.mapMeta.layers.length > 0
    ? obj.mapMeta.layers
    : [{
        layerType: obj.mapMeta?.mapType ?? "point",
        latField: obj.mapMeta?.latField,
        lonField: obj.mapMeta?.lonField,
        geoField: obj.mapMeta?.geoField,
      } satisfies ParsedMapLayer];

  const containers: VisualContainerJson[] = [];
  let topType: PowerBIVisualType = "azureMap";

  layers.forEach((layer, layerIdx) => {
    const kind = mapVisualKindForLayerType(layer.layerType, obj.mapMeta?.provider);
    topType = kind.powerbiVisualType;
    // Task #134 — both `filledMap` and `arcgisMap`-with-area-layer use
    // the geo/WKT projection path; only point/heat ArcGIS layers fall
    // through to the lat/lon path with the rest of azureMap.
    const isAreaLikeKind =
      kind.powerbiVisualType === "filledMap" ||
      (kind.powerbiVisualType === "arcgisMap" && layer.layerType === "area");
    const synthesizedDims =
      isAreaLikeKind
        // Task #83 review — WKT geometry preferred over geoField when
        // present. Power BI filledMap accepts a WKT polygon column
        // directly in the Location role; using the WKT avoids needing
        // a geo-lookup table on the Power BI side.
        ? layer.wktField
          ? [{ label: layer.wktField, field: layer.wktField, isExpression: false }]
          : obj.mapMeta?.wktField
            ? [{ label: obj.mapMeta.wktField, field: obj.mapMeta.wktField, isExpression: false }]
            : layer.geoField
              ? [{ label: layer.geoField, field: layer.geoField, isExpression: false }]
              : obj.mapMeta?.geoField
                ? [{ label: obj.mapMeta.geoField, field: obj.mapMeta.geoField, isExpression: false }]
                : []
        : layer.latField && layer.lonField
          ? [
              { label: layer.latField, field: layer.latField, isExpression: false },
              { label: layer.lonField, field: layer.lonField, isExpression: false },
            ]
          : obj.mapMeta?.latField && obj.mapMeta?.lonField
            ? [
                { label: obj.mapMeta.latField, field: obj.mapMeta.latField, isExpression: false },
                { label: obj.mapMeta.lonField, field: obj.mapMeta.lonField, isExpression: false },
              ]
            : obj.dimensions.slice(0, 2);
    const objForProjection: ParsedQlikObject = {
      ...obj,
      // Suffix layered visuals so two layers don't collide on qlikObjectId.
      qlikObjectId: layers.length > 1 ? `${obj.qlikObjectId}__layer_${layerIdx}` : obj.qlikObjectId,
      dimensions: synthesizedDims,
    };
    const synthesizedSpec: VisualMappingSpec = {
      ...opts.spec,
      powerbiVisualType: kind.powerbiVisualType,
      roles: kind.roles,
    };
    const projections = buildProjections(synthesizedSpec, objForProjection, tableName, resolver);
    // Color bindings only attach to the top layer (last index) so we don't
    // multi-paint stacked layers with the same CF rule.
    const isTopLayer = layerIdx === layers.length - 1;
    const visualObjects = buildVisualObjects(obj, isTopLayer ? extras : undefined, tableName, resolver);

    const layerZ = z + layerIdx;
    const config = {
      name: objForProjection.qlikObjectId,
      layouts: [
        {
          id: 0,
          position: { x: position.x, y: position.y, z: layerZ, width: position.width, height: position.height },
        },
      ],
      singleVisual: {
        visualType: kind.powerbiVisualType,
        projections,
        drillFilterOtherVisuals: true,
        objects: visualObjects,
      },
    };
    containers.push({
      x: position.x,
      y: position.y,
      z: layerZ,
      width: position.width,
      height: position.height,
      config: JSON.stringify(config),
      filters: "[]",
      query: JSON.stringify(buildQuery(synthesizedSpec, objForProjection, tableName, resolver)),
    });
  });

  return { containers, powerbiVisualType: topType };
}

/**
 * Build a Power BI `bookmarkNavigator` visual container (Task #83 review).
 * Emitted by the V2 container flattener for multi-child Qlik containers
 * — the navigator sits at the container's original position; the spliced
 * children overlap behind it. One bookmark per tab is recorded inline on
 * `objects.bookmarks` so an analyst can promote them to real
 * report-level bookmarks (Power BI Desktop honors a navigator with
 * inline-declared bookmarks; the inline declaration survives a save +
 * reopen as canonical bookmark records).
 */
export function buildBookmarkNavigatorContainer(opts: {
  obj: ParsedQlikObject;
  tabs: NonNullable<VisualExtras["navigatorTabs"]>;
  position: { x: number; y: number; width: number; height: number };
  z: number;
}): VisualContainerJson {
  const { obj, tabs, position, z } = opts;
  const bookmarkEntries = tabs.map((t) => {
    const props: Record<string, unknown> = {
      id: { expr: { Literal: { Value: `'${t.childObjectId.replace(/'/g, "''")}'` } } },
      displayName: { expr: { Literal: { Value: `'${t.label.replace(/'/g, "''")}'` } } },
      defaultActive: { expr: { Literal: { Value: t.defaultActive ? "true" : "false" } } },
    };
    // Task #83 review — preserve per-tab visibility condition. Power BI
    // doesn't natively bind a Qlik expression to bookmark visibility,
    // so we record it as an annotation; the analyst rebuilds the
    // conditional show/hide via Power BI's selection-pane state.
    if (t.visibilityCondition) {
      props.qlikVisibilityCondition = {
        expr: { Literal: { Value: `'${t.visibilityCondition.replace(/'/g, "''")}'` } },
      };
    }
    return { properties: props };
  });
  const objects: Record<string, unknown> = {
    bookmarks: bookmarkEntries,
    general: [
      {
        properties: {
          // Tab labels surfaced for analyst reference (mirrors actionButton's
          // qlikUnmappedActions slot — non-load-bearing but auditable).
          qlikContainerTabs: {
            expr: {
              Literal: {
                Value: `'${tabs.map((t) => `${t.label}${t.defaultActive ? "*" : ""}`).join("|").replace(/'/g, "''")}'`,
              },
            },
          },
        },
      },
    ],
  };
  if (obj.title) {
    objects.title = [
      {
        properties: {
          text: { expr: { Literal: { Value: `'${obj.title.replace(/'/g, "''")}'` } } },
        },
      },
    ];
  }
  const config = {
    name: obj.qlikObjectId,
    layouts: [
      {
        id: 0,
        position: { x: position.x, y: position.y, z, width: position.width, height: position.height },
      },
    ],
    singleVisual: {
      visualType: "bookmarkNavigator" as PowerBIVisualType,
      projections: {},
      drillFilterOtherVisuals: false,
      objects,
    },
  };
  return {
    x: position.x,
    y: position.y,
    z,
    width: position.width,
    height: position.height,
    config: JSON.stringify(config),
    filters: "[]",
    query: JSON.stringify({ Commands: [] }),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Section / page builder
// ─────────────────────────────────────────────────────────────────────────────

export interface BuiltSection {
  section: SectionJson;
  /** Per-visual translation outcomes, in the order they were placed. */
  results: Array<{
    qlikObjectId: string;
    powerbiVisualType: PowerBIVisualType;
    supported: boolean;
    reason?: string;
    /**
     * Translator-emitted notes (Task #83 review). Surfaces analyst-actionable
     * warnings that aren't a hard placeholder fallback — e.g. button actions
     * with no Power BI equivalent (`back`, `forward`, `unknown`) on an
     * otherwise-supported actionButton. The visualTranslator merges these
     * onto the outcome's `notes[]` so they reach the Conversion Report UI.
     */
    notes?: string[];
  }>;
}

/**
 * Build a Power BI page (Report/Layout section) from a parsed Qlik sheet,
 * driven by a visual-mapping resolver. The resolver is supplied by the
 * translator so the spec lookup stays decoupled from the layout maths.
 */
export function buildSectionFromSheet(opts: {
  sheet: ParsedQlikSheet;
  ordinal: number;
  tableName: string;
  resolveSpec: (obj: ParsedQlikObject) => VisualMappingSpec;
  resolver?: BindingResolver;
  /** Per-object extras keyed by `qlikObjectId` (Task #83). */
  extrasByObjectId?: Map<string, VisualExtras>;
}): BuiltSection {
  const { sheet, ordinal, tableName, resolveSpec, extrasByObjectId } = opts;
  const resolver = opts.resolver ?? passthroughResolver();
  const containers: VisualContainerJson[] = [];
  const results: BuiltSection["results"] = [];

  let zCursor = 0;
  sheet.objects.forEach((obj, i) => {
    const spec = resolveSpec(obj);
    const position = obj.position
      ? gridToPixels(obj.position)
      : autoTilePosition(i, sheet.objects.length);
    const z = zCursor;
    const extras = extrasByObjectId?.get(obj.qlikObjectId);
    if (spec.supported) {
      // Task #83 — V2 specialized translators. Buttons emit an actionButton
      // (no projections; bookmark / page-nav metadata only). Maps inspect
      // mapMeta.mapType to choose azureMap vs filledMap. Anything else
      // takes the default standard-visual path.
      if (obj.chartType === "button" && spec.powerbiVisualType === "actionButton") {
        containers.push(buildButtonVisualContainer({ obj, position, z }));
        // Task #83 review — emit warning notes for any button action that
        // didn't map to a real Power BI link type. These don't downgrade
        // the visual to placeholder (the actionButton still renders) but
        // the analyst needs to know the click behavior is missing.
        const notes: string[] = [];
        const acts = obj.buttonActions ?? [];
        const primary =
          acts.find((a) => a.kind !== "unknown" && a.kind !== "back" && a.kind !== "forward") ??
          acts[0];
        if (!primary) {
          notes.push("button_action_unmappable_noop");
        } else if (primary.kind === "back" || primary.kind === "forward" || primary.kind === "unknown") {
          notes.push(`button_action_unmappable_${primary.rawType}`);
        }
        results.push({
          qlikObjectId: obj.qlikObjectId,
          powerbiVisualType: "actionButton",
          supported: true,
          ...(notes.length > 0 ? { notes } : {}),
        });
      } else if (obj.chartType === "map") {
        const built = buildMapVisualContainer({ obj, spec, tableName, position, z, resolver, extras });
        for (const c of built.containers) containers.push(c);
        // Multi-layer map consumes z..z+N-1; reserve the extra layer
        // slots so the next object's z doesn't collide.
        if (built.containers.length > 1) zCursor += built.containers.length - 1;
        // Note: container splice (bookmarkNavigator path) places spliced
        // children on the same z as the navigator — they're meant to
        // overlap and be swapped via bookmarks, not stacked, so no extra
        // z reservation is needed there.
        results.push({
          qlikObjectId: obj.qlikObjectId,
          powerbiVisualType: built.powerbiVisualType,
          supported: true,
        });
      } else if (
        obj.chartType === "container" &&
        spec.powerbiVisualType === "bookmarkNavigator" &&
        extras?.navigatorTabs &&
        extras.navigatorTabs.length > 0
      ) {
        containers.push(buildBookmarkNavigatorContainer({ obj, tabs: extras.navigatorTabs, position, z }));
        results.push({
          qlikObjectId: obj.qlikObjectId,
          powerbiVisualType: "bookmarkNavigator",
          supported: true,
        });
      } else {
        containers.push(buildVisualContainer({ obj, spec, tableName, position, z, resolver, extras }));
        results.push({
          qlikObjectId: obj.qlikObjectId,
          powerbiVisualType: spec.powerbiVisualType,
          supported: true,
        });
      }
    } else {
      const reason = spec.unsupportedReason || "qlik_chart_type_not_supported";
      containers.push(buildPlaceholderVisualContainer({ obj, reason, position, z }));
      results.push({
        qlikObjectId: obj.qlikObjectId,
        powerbiVisualType: "textbox",
        supported: false,
        reason,
      });
    }
    zCursor++;
  });

  const safeName = `ReportSection${ordinal}`;
  const section: SectionJson = {
    name: safeName,
    displayName: sheet.title,
    filters: "[]",
    ordinal,
    visualContainers: containers,
    config: JSON.stringify({ name: safeName }),
    width: PBI_PAGE_WIDTH,
    height: PBI_PAGE_HEIGHT,
    displayOption: 1,
  };
  return { section, results };
}

/** Build the top-level `Report/Layout` JSON from a list of parsed sheets. */
export function buildReportLayout(opts: {
  sheets: ParsedQlikSheet[];
  tableName: string;
  resolveSpec: (obj: ParsedQlikObject) => VisualMappingSpec;
  resolver?: BindingResolver;
  /** Per-object extras keyed by `qlikObjectId` (Task #83). */
  extrasByObjectId?: Map<string, VisualExtras>;
}): { layout: ReportLayoutJson; results: Array<BuiltSection["results"][number] & { sheetName: string }> } {
  const { sheets, tableName, resolveSpec, resolver, extrasByObjectId } = opts;
  const sections: SectionJson[] = [];
  const allResults: Array<BuiltSection["results"][number] & { sheetName: string }> = [];

  if (sheets.length === 0) {
    sections.push({
      name: "ReportSection",
      displayName: "Page 1",
      filters: "[]",
      ordinal: 0,
      visualContainers: [],
      config: JSON.stringify({ name: "ReportSection" }),
      width: PBI_PAGE_WIDTH,
      height: PBI_PAGE_HEIGHT,
      displayOption: 1,
    });
  } else {
    sheets.forEach((sheet, i) => {
      const built = buildSectionFromSheet({ sheet, ordinal: i, tableName, resolveSpec, resolver, extrasByObjectId });
      sections.push(built.section);
      built.results.forEach((r) => allResults.push({ ...r, sheetName: sheet.title }));
    });
  }

  const layout: ReportLayoutJson = {
    id: 0,
    resourcePackages: [],
    sections,
    config: JSON.stringify({
      version: "5.43",
      themeCollection: { baseTheme: { name: "CY24SU06" } },
      activeSectionIndex: 0,
    }),
  };
  return { layout, results: allResults };
}
