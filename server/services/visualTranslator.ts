/**
 * Visual translator orchestrator (Task #24).
 *
 * Glue between the Qlik object parser, the visual mapping spec, and the
 * Power BI Report/Layout emitter. Consumed by `generatePBIXFile` (to
 * populate `Report/Layout`) and by the worker (to stamp per-visual
 * outcomes onto the conversion report and persist `visual_mappings`
 * rows).
 */

import type { InsertVisualMapping } from "@shared/schema";
import type { ParsedMeasure, ParsedQlikObject, ParsedQlikSheet } from "./qlikObjectParser";
import type { VisualMappingSpec } from "./visualMappingSpec";
import { getVisualMapping } from "./visualMappingSpec";
import {
  buildReportLayout,
  type BindingResolver,
  type ReportLayoutJson,
  type VisualExtras,
} from "./reportLayoutEmitter";
import { pbixVisualsV2Enabled } from "./featureFlags";
import { translateColorExpression } from "./qlikColorExpression";

/**
 * A model measure registered by the visual translator. The conversion-side
 * caller flushes these into `DataModelSchema.model.tables[].measures` so
 * the visuals' `Measure.Property` references resolve in Power BI Desktop.
 */
export interface RegisteredVisualMeasure {
  /** Sanitized model-side measure name (`Property` ref target). */
  name: string;
  /** DAX expression (translated when possible, raw Qlik wrapped in a comment otherwise). */
  dax: string;
  /** Original Qlik expression for traceability. */
  sourceExpression: string;
  /** True when `dax` is a verbatim Qlik fallback (not a translated DAX expression). */
  isFallback: boolean;
  /**
   * Discriminator (Task #83). `value` (default) is a numeric KPI / chart
   * measure. `color` is a string-returning conditional-formatting measure
   * registered by the V2 visual translator; the conversion engine flushes
   * both kinds into `model.tables[].measures` but `color` measures should
   * carry `dataType: "string"` and `formatString: ""` downstream.
   */
  kind?: "value" | "color";
}

export interface VisualTranslationOutcome {
  /** Qlik object id from the source descriptor. */
  qlikObjectId: string;
  /** Sheet/page the visual lives on. */
  sheetName: string;
  /** Display title of the Qlik visual. */
  title: string;
  /** Original Qlik chart type. */
  qlikChartType: ParsedQlikObject["chartType"];
  /** Power BI visual type emitted (or "textbox" for placeholders). */
  powerbiVisualType: VisualMappingSpec["powerbiVisualType"];
  /** "translated" when emitted as a real PBI visual; "placeholder" when an unsupported type fell through. */
  status: "translated" | "placeholder";
  /** Confidence score (0-100), driven by the spec's `baseConfidence` and adjusted for missing bindings. */
  confidence: number;
  /** Stable code surfaced when status==="placeholder". */
  reason?: string;
  /** Human-readable notes (missing dimensions, missing measures, …). */
  notes: string[];
  /** Number of dimensions / measures the Qlik object declared. */
  dimensionCount: number;
  measureCount: number;
}

/** Honest visual-measure tally: real DAX vs BLANK() stubs (must-fix #1). */
export interface VisualMeasureFidelity {
  /** Measures bound to real/translated DAX (pre-translated catalogue or non-fallback registrations). */
  real: number;
  /** Measures registered as verbatim Qlik fallbacks that return BLANK(). Never count as translated. */
  blankStub: number;
  /** real + blankStub. */
  total: number;
}

export interface VisualTranslationSummary {
  layout: ReportLayoutJson;
  outcomes: VisualTranslationOutcome[];
  counts: { translated: number; placeholder: number; total: number };
  /**
   * Visual-driven measures the translator registered in the binding resolver.
   * The caller must append these to the model-side
   * `DataModelSchema.model.tables[i].measures` so the projections resolve.
   */
  registeredMeasures: RegisteredVisualMeasure[];
  /**
   * Count of `registeredMeasures` that are verbatim Qlik fallbacks
   * (`isFallback === true` — untranslated placeholders that return BLANK()).
   * Alias of `visualMeasureFidelity.blankStub` kept for older readers.
   * Surfaced to the conversion report so these never ship silently credited
   * as translated; a non-zero value means an analyst must write real DAX.
   */
  fallbackMeasureCount: number;
  /**
   * Explicit real-vs-blank-stub measure fidelity. Blank stubs are NEVER folded
   * into "translated" measure success — a visual can map cleanly while still
   * being backed by BLANK() measures that need manual DAX.
   */
  visualMeasureFidelity: VisualMeasureFidelity;
}

/**
 * Sanitize a Qlik identifier into a Power BI-safe name. Mirrors the
 * defensive subset the rest of the converter uses: collapse non-alphanum
 * to `_`, strip leading digits, fall back to a deterministic placeholder.
 * Kept local because the conversion module's existing column projection
 * is `field.targetField` from `dataTypeMapping` — this only fires when no
 * mapping entry exists for a Qlik dim/measure (best-effort defense).
 */
export function sanitizeName(raw: string): string {
  if (!raw) return "Unknown";
  let s = raw.replace(/[^A-Za-z0-9_]/g, "_").replace(/_+/g, "_").replace(/^_+|_+$/g, "");
  if (!s) s = "Unknown";
  if (/^[0-9]/.test(s)) s = `_${s}`;
  return s;
}

/**
 * Build a {@link BindingResolver} that maps parsed Qlik fields/measures to
 * entities in the generated `DataModelSchema`:
 *
 *  - **Fields** are resolved by source name lookup against
 *    `dataTypeMapping` (the same list `generatePBIXFile` uses to build
 *    the table columns). Falls back to a sanitized name when the field
 *    isn't in the map (e.g. a sheet references a column the QVD didn't
 *    declare — shouldn't happen but we don't break the build).
 *  - **Measures** are resolved against the existing `translatedMeasures`
 *    catalogue first (pre-translated by the conversion engine), then
 *    against an internal registry deduped by Qlik expression. New
 *    registrations get a `VM_<n>` name + the raw expression as a
 *    commented DAX fallback so the model still loads. The caller flushes
 *    the registry via `getRegisteredMeasures()`.
 */
export interface VisualBindingResolver extends BindingResolver {
  getRegisteredMeasures(): RegisteredVisualMeasure[];
  /** Honest real-vs-blank-stub tally over unique measure bindings resolved so far. */
  getVisualMeasureFidelity(): VisualMeasureFidelity;
  /**
   * Register a model-side color measure (Task #83). Returns the unique
   * sanitized name actually assigned (deduped across calls — so a single
   * shared CF expression on multiple visuals reuses one measure). The
   * caller is the V2 visual translator; the conversion engine flushes the
   * registry into `DataModelSchema.model.tables[i].measures`.
   */
  registerColorMeasure(opts: {
    parentMeasureName: string;
    sourceExpression: string;
    dax: string;
    /** Model-measure name suffix. "Color" (fill, default) or "BackColor" (background). */
    nameSuffix?: string;
  }): string;
}

export function createBindingResolver(opts: {
  /** Source→target column map from `dataTypeMapping`. */
  fieldMap: Map<string, string>;
  /** Pre-existing model measures keyed by Qlik expression they originate from. */
  measureMap: Map<string, string>;
}): VisualBindingResolver {
  const { fieldMap, measureMap } = opts;
  const registered = new Map<string, RegisteredVisualMeasure>();
  // Names already taken (by either the pre-existing measureMap or earlier
  // visual-driven registrations). Used to disambiguate distinct Qlik
  // expressions whose labels happen to sanitize to the same name — e.g.
  // `Sum(Sales)` labelled "Total" and `Avg(Sales)` also labelled "Total".
  // Without this, the second expression would silently bind to the first
  // measure's DAX (collision-skipped at flush time), shipping wrong
  // values to analysts with no failure signal.
  const takenNames = new Set<string>(measureMap.values());
  let counter = 0;
  // Unique-measure fidelity credits (must-fix #1). Deduped so the same
  // Qlik expression bound by multiple visuals counts once. Blank stubs
  // never credit as "real"/translated.
  const fidelitySeen = new Set<string>();
  let realMeasureCount = 0;
  let blankStubMeasureCount = 0;

  function uniqueName(base: string): string {
    let candidate = base;
    let i = 2;
    while (takenNames.has(candidate)) {
      candidate = `${base}_${i}`;
      i += 1;
    }
    takenNames.add(candidate);
    return candidate;
  }

  function creditMeasureFidelity(key: string, kind: "real" | "blankStub"): void {
    if (fidelitySeen.has(key)) return;
    fidelitySeen.add(key);
    if (kind === "real") realMeasureCount += 1;
    else blankStubMeasureCount += 1;
  }

  return {
    resolveField(qlikField: string): string {
      const direct = fieldMap.get(qlikField);
      if (direct) return direct;
      const ci = Array.from(fieldMap.entries()).find(
        ([k]) => k.toLowerCase() === qlikField.toLowerCase(),
      );
      if (ci) return ci[1];
      return sanitizeName(qlikField);
    },
    resolveMeasure(measure: ParsedMeasure): { name: string } {
      const expr = measure.qlikExpression;
      const existing = measureMap.get(expr);
      if (existing) {
        // Pre-translated catalogue hit — real DAX, not a BLANK() stub.
        creditMeasureFidelity(`expr:${expr}`, "real");
        return { name: existing };
      }
      const already = registered.get(expr);
      if (already) return { name: already.name };
      counter += 1;
      const baseLabel = measure.label && measure.label !== expr ? measure.label : `VisualMeasure_${counter}`;
      const name = uniqueName(sanitizeName(baseLabel));
      const reg: RegisteredVisualMeasure = {
        name,
        // Verbatim fallback: emit the Qlik expression in a DAX comment so the
        // model still loads, with a clear "needs DAX rewrite" marker.
        dax: `/* TODO(analyst): translate from Qlik — ${expr.replace(/\*\//g, "* /")} */ BLANK()`,
        sourceExpression: expr,
        isFallback: true,
      };
      registered.set(expr, reg);
      creditMeasureFidelity(`expr:${expr}`, "blankStub");
      return { name };
    },
    getRegisteredMeasures(): RegisteredVisualMeasure[] {
      return Array.from(registered.values());
    },
    getVisualMeasureFidelity(): VisualMeasureFidelity {
      return {
        real: realMeasureCount,
        blankStub: blankStubMeasureCount,
        total: realMeasureCount + blankStubMeasureCount,
      };
    },
    registerColorMeasure(o): string {
      const suffix = o.nameSuffix ?? "Color";
      // Dedup by (suffix, parent, source expression) so two visuals with an
      // identical CF share one model measure — but a font-color and a
      // background-color rule never collapse into each other even when their
      // source expressions coincide.
      const key = `__color__::${suffix}::${o.parentMeasureName}::${o.sourceExpression}`;
      const already = registered.get(key);
      if (already) return already.name;
      const name = uniqueName(sanitizeName(`${o.parentMeasureName}_${suffix}`));
      const reg: RegisteredVisualMeasure = {
        name,
        dax: o.dax,
        sourceExpression: o.sourceExpression,
        isFallback: false,
        kind: "color",
      };
      registered.set(key, reg);
      // Color measures carry real translated DAX (not BLANK stubs).
      creditMeasureFidelity(key, "real");
      return name;
    },
  };
}

function adjustConfidence(
  spec: VisualMappingSpec,
  obj: ParsedQlikObject,
  notes: string[],
  extras?: VisualExtras,
): number {
  if (!spec.supported) return 0;
  let score = spec.baseConfidence;
  // Penalize missing bindings — a bar chart with no measure is structurally suspect.
  const wantedDims = spec.roles.dimensionRoles.length;
  const wantedMeas = spec.roles.measureRoles.length;
  if (wantedMeas > 0 && obj.measures.length === 0) {
    score -= 30;
    notes.push("no_measures_bound");
  }
  if (wantedDims > 0 && obj.dimensions.length === 0 && spec.powerbiVisualType !== "card") {
    score -= 20;
    notes.push("no_dimensions_bound");
  }
  // Combo chart needs at least 2 measures (Y + Y2)
  if (spec.powerbiVisualType === "lineStackedColumnComboChart" && obj.measures.length < 2) {
    score -= 10;
    notes.push("combo_chart_missing_secondary_measure");
  }
  // Task #134 — waterfall renders with a single Category dim but Power BI's
  // breakdown band is what makes the visual useful for variance analysis.
  // No second dim ⇒ the visual collapses to a single column per category.
  if (spec.powerbiVisualType === "waterfallChart" && obj.dimensions.length < 2) {
    score -= 15;
    notes.push("waterfall_missing_breakdown_dim");
  }
  // Task #134 — histogram is emitted as clusteredColumnChart with a binning
  // annotation. Without a binWidth the analyst has no way to reproduce
  // the exact Qlik bin grouping in Power Query, so flag it loudly.
  if (
    obj.chartType === "histogram" &&
    !(obj.histogramMeta?.binWidth && obj.histogramMeta.binWidth > 0)
  ) {
    score -= 15;
    notes.push("histogram_missing_bin_width_manual_binning_required");
  }
  // Task #134 — multi-layer maps render correctly but the analyst should
  // know the visual was decomposed into stacked Power BI map visuals
  // (one per Qlik layer) rather than a single carry-over.
  if (
    obj.chartType === "map" &&
    obj.mapMeta?.layers &&
    obj.mapMeta.layers.length > 1
  ) {
    notes.push(`map_multilayer_decomposed_into_${obj.mapMeta.layers.length}_visuals`);
  }
  // Task #24 / G-CNV-06 — Qlik conditional-formatting carry-over. When the
  // V2 translator successfully turns a color/background expression into a
  // working Power BI measure-rule binding (see translateObjectColorExpressions),
  // that expression is NOT annotation-only and must not be penalized — the
  // old code always fired the note whenever any CF was present, which lied
  // about the (common) case where V2 actually translated it. We only push
  // the note + penalty when at least one CF expression fell through to the
  // annotation-only path (legacy mode, or a too-complex/distinct-aggregation
  // expression the conservative translator refused). Honest either way.
  const fillTranslated = new Set(
    (extras?.colorMeasureBindings ?? []).map((b) => b.measureIndex),
  );
  const bgTranslated = new Set(
    (extras?.backgroundColorMeasureBindings ?? []).map((b) => b.measureIndex),
  );
  let cfUntranslated = 0;
  obj.measures.forEach((m, i) => {
    if (m.colorExpression && !fillTranslated.has(i)) cfUntranslated += 1;
    if (m.backgroundColorExpression && !bgTranslated.has(i)) cfUntranslated += 1;
  });
  if (cfUntranslated > 0) {
    score -= 10;
    notes.push("conditional_formatting_annotation_only");
  }
  return Math.max(0, Math.min(100, score));
}

/**
 * Flatten a Qlik container into header + children (Task #83). Containers
 * with no resolved children pass through unchanged so the emitter still
 * gets a chance to surface them as a placeholder card. Children inherit
 * the container's position grid coordinates (offset by ordinal) so they
 * cluster on the same area of the page they did in Qlik. Pure function —
 * does not mutate the input sheet.
 */
function flattenContainers(
  sheet: ParsedQlikSheet,
  navigatorExtras?: Map<string, VisualExtras>,
): ParsedQlikSheet {
  let touched = false;
  const out: ParsedQlikObject[] = [];
  for (const obj of sheet.objects) {
    if (obj.chartType !== "container" || !obj.containerChildren || obj.containerChildren.length === 0) {
      out.push(obj);
      continue;
    }
    touched = true;
    if (obj.containerChildren.length === 1) {
      // Single-child container: degrade to a plain textbox header followed
      // by the child. There's nothing to "tab between" — emitting a
      // navigator with one tab would be visual noise.
      const header: ParsedQlikObject = {
        ...obj,
        chartType: "text_object",
        subtype: "default",
        textContent: `Container: ${obj.title}`,
        containerChildren: undefined,
      };
      out.push(header);
      const c = obj.containerChildren[0];
      out.push({ ...c, qlikObjectId: `${obj.qlikObjectId}__child_0_${c.qlikObjectId}` });
      continue;
    }
    // Multi-child container — Bookmark Navigator pattern (Task #83 review).
    // The container itself becomes the navigator visual at the container's
    // own position; each child is spliced into the same sheet AT THE SAME
    // POSITION so the bookmarks visually swap them in/out. Tab labels +
    // default-active are stashed via VisualExtras keyed by the container
    // id so the emitter knows to call buildBookmarkNavigatorContainer.
    const tabs: NonNullable<VisualExtras["navigatorTabs"]> = [];
    obj.containerChildren.forEach((child, i) => {
      const childId = `${obj.qlikObjectId}__child_${i}_${child.qlikObjectId}`;
      tabs.push({
        childObjectId: childId,
        label: child.title || `Tab ${i + 1}`,
        defaultActive: i === 0,
        ...(child.visibilityCondition ? { visibilityCondition: child.visibilityCondition } : {}),
      });
      // Children inherit the container's position so they overlap; z-order
      // increases with i so later tabs render above earlier ones (Power BI
      // shows whichever is selected via the bookmark anyway).
      out.push({ ...child, qlikObjectId: childId, position: obj.position });
    });
    if (navigatorExtras) {
      navigatorExtras.set(obj.qlikObjectId, { navigatorTabs: tabs });
    }
    // Keep the original container object as the navigator carrier — the
    // section builder maps obj.chartType==="container" + extras.navigatorTabs
    // to a bookmarkNavigator visual at obj.position. We leave the object's
    // children attached so a downstream pass that iterates the IR can still
    // walk them (the splice list above is what the emitter uses).
    out.push(obj);
  }
  if (!touched) return sheet;
  return { ...sheet, objects: out };
}

/**
 * Translate every measure-level color expression on `obj` into a
 * registered model color measure + a binding the emitter consumes
 * (Task #83). Returns the per-object binding list (possibly empty).
 *
 * Conditional formatting on Qlik measures is read from
 * `qAttrExprDefs[0].qExpression`. Each successfully translated expression
 * becomes a `<parent>_Color` model measure; the binding tells the
 * emitter to wire it onto Power BI's `objects.dataPoint.fill` rule for
 * that measure's projection slot. Failures pass through to the legacy
 * annotation-only path (which still triggers
 * `conditional_formatting_annotation_only` in `adjustConfidence`).
 */
type ColorBinding = { measureIndex: number; measureRole: string; colorMeasureName: string; hexFallback: string };

function translateObjectColorExpressions(
  obj: ParsedQlikObject,
  resolver: VisualBindingResolver,
  opts: { allowBackground: boolean },
): { fill: ColorBinding[]; background: ColorBinding[] } {
  const fill: ColorBinding[] = [];
  const background: ColorBinding[] = [];

  // Translate one CF expression (font-color OR background-color) into a
  // registered model color measure + binding. `suffix` distinguishes the two
  // so the emitted measure names don't collide. Returns null on any
  // conservative-translator refusal (unparseable / too complex / distinct
  // aggregation) — the caller leaves it on the annotation-only path.
  const one = (m: ParsedMeasure, i: number, parentName: string, expression: string, suffix: string): ColorBinding | null => {
    const t = translateColorExpression({
      expression,
      parentMeasureName: parentName,
      parentMeasureExpression: m.qlikExpression,
    });
    if (!t.ok) return null;
    const colorName = resolver.registerColorMeasure({
      parentMeasureName: parentName,
      sourceExpression: expression,
      dax: t.dax,
      nameSuffix: suffix,
    });
    // Role name we ASSUME the projection used. The emitter currently
    // projects measures into the spec's first measure role; we surface
    // the role for forward compatibility but the binding selector keys
    // off the measure name (`tableName.measureName`) so role-name drift
    // doesn't break the binding.
    return { measureIndex: i, measureRole: "Y", colorMeasureName: colorName, hexFallback: t.hexFallback };
  };

  obj.measures.forEach((m, i) => {
    if (!m.colorExpression && !m.backgroundColorExpression) return;
    // Resolve the parent measure once so both color expressions' `[parent]`
    // refs point at the correct model-side name.
    const { name: parentName } = resolver.resolveMeasure(m);
    if (m.colorExpression) {
      const b = one(m, i, parentName, m.colorExpression, "Color");
      if (b) fill.push(b);
    }
    // Background CF lands on `objects.values.backColor`, which Power BI honors
    // ONLY for table/matrix cell shading. On any other visual type the block
    // is silently ignored, so we DON'T translate/register it here — the
    // expression falls through to the honest annotation-only path instead of
    // being falsely credited as "translated".
    if (opts.allowBackground && m.backgroundColorExpression) {
      const b = one(m, i, parentName, m.backgroundColorExpression, "BackColor");
      if (b) background.push(b);
    }
  });
  return { fill, background };
}

/**
 * Translate every Qlik object across every parsed sheet into a Power BI
 * `Report/Layout` plus per-visual outcomes. Pure function — no DB writes.
 * Caller (the worker) is responsible for persisting outcomes via
 * `storage.createVisualMapping`.
 */
export function translateVisuals(opts: {
  sheets: ParsedQlikSheet[];
  /** Power BI table name the visuals project against (typically the converted QVD/QVF table). */
  tableName: string;
  /** Source→target field map from `dataTypeMapping`. Optional for legacy callers. */
  fieldMap?: Map<string, string>;
  /** Qlik-expression→DAX-measure-name map for already-translated measures. Optional. */
  measureMap?: Map<string, string>;
  /**
   * Force the V2 visual translators (Task #83). Default is to read the
   * `PBIX_VISUALS_V2` env flag. Tests pass an explicit boolean.
   */
  v2?: boolean;
}): VisualTranslationSummary {
  const { sheets, tableName } = opts;
  const v2 = opts.v2 ?? pbixVisualsV2Enabled();
  const outcomes: VisualTranslationOutcome[] = [];

  const resolveSpec = (obj: ParsedQlikObject): VisualMappingSpec => {
    return getVisualMapping(obj.chartType, obj.subtype, { v2 });
  };

  const resolver = createBindingResolver({
    fieldMap: opts.fieldMap ?? new Map(),
    measureMap: opts.measureMap ?? new Map(),
  });

  // Task #83 — pre-process sheets when V2 is enabled:
  //   1. Flatten `container` objects: replace each container with a small
  //      header textbox carrying the container title + its already-parsed
  //      children spliced into the parent sheet at the same z-order. The
  //      header textbox keeps the container's `qlikObjectId` so audit
  //      tracebacks still resolve.
  //   2. Translate measure-level color expressions into model-side color
  //      measures and stash a `colorMeasureBindings` map keyed by
  //      `qlikObjectId`. The emitter consumes the map per visual.
  const extrasByObjectId = new Map<string, VisualExtras>();
  const processedSheets: ParsedQlikSheet[] = v2
    ? sheets.map((s) => flattenContainers(s, extrasByObjectId))
    : sheets;

  if (v2) {
    for (const sheet of processedSheets) {
      for (const obj of sheet.objects) {
        // Background CF is only a valid Power BI target on table/matrix cell
        // shading; gate it on the resolved visual type so non-tabular visuals
        // stay honest (annotation-only) rather than emitting an ignored block.
        const pbType = resolveSpec(obj).powerbiVisualType;
        const allowBackground = pbType === "table" || pbType === "matrix";
        const { fill, background } = translateObjectColorExpressions(obj, resolver, { allowBackground });
        if (fill.length > 0 || background.length > 0) {
          // Merge with any pre-stamped extras (e.g. navigatorTabs from the
          // container flattener) so we don't clobber that side-channel.
          const prior = extrasByObjectId.get(obj.qlikObjectId);
          extrasByObjectId.set(obj.qlikObjectId, {
            ...(prior ?? {}),
            ...(fill.length > 0 ? { colorMeasureBindings: fill } : {}),
            ...(background.length > 0 ? { backgroundColorMeasureBindings: background } : {}),
          });
        }
      }
    }
  }

  const { layout, results } = buildReportLayout({
    sheets: processedSheets,
    tableName,
    resolveSpec,
    resolver,
    extrasByObjectId,
  });

  // The emitter returns flat per-visual results; align them with the parsed
  // objects so we can produce the rich outcome shape the worker stamps onto
  // the conversion report.
  const objectIndex = new Map<string, { obj: ParsedQlikObject; sheetName: string }>();
  for (const sheet of processedSheets) {
    for (const obj of sheet.objects) {
      objectIndex.set(obj.qlikObjectId, { obj, sheetName: sheet.title });
    }
  }

  for (const r of results) {
    const indexed = objectIndex.get(r.qlikObjectId);
    if (!indexed) continue;
    const { obj, sheetName } = indexed;
    const spec = resolveSpec(obj);
    const notes: string[] = [];
    const confidence = adjustConfidence(spec, obj, notes, extrasByObjectId.get(r.qlikObjectId));
    // Task #83 review — fold any emitter-emitted warning notes into the
    // outcome (e.g. button_action_unmappable_back).
    if (r.notes && r.notes.length > 0) notes.push(...r.notes);
    outcomes.push({
      qlikObjectId: r.qlikObjectId,
      sheetName,
      title: obj.title,
      qlikChartType: obj.chartType,
      powerbiVisualType: r.powerbiVisualType,
      status: r.supported ? "translated" : "placeholder",
      confidence,
      reason: r.reason,
      notes,
      dimensionCount: obj.dimensions.length,
      measureCount: obj.measures.length,
    });
  }

  const translated = outcomes.filter((o) => o.status === "translated").length;
  const placeholder = outcomes.filter((o) => o.status === "placeholder").length;
  const registeredMeasures = resolver.getRegisteredMeasures();
  const visualMeasureFidelity = resolver.getVisualMeasureFidelity();
  // Must-fix #1: chart-type status can stay "translated" (layout mapped) while
  // the visual is still backed by a BLANK() stub. Stamp a note so job reports
  // do not look like measure success.
  const stubExprs = new Set(
    registeredMeasures.filter((m) => m.isFallback).map((m) => m.sourceExpression),
  );
  if (stubExprs.size > 0) {
    for (const o of outcomes) {
      const indexed = objectIndex.get(o.qlikObjectId);
      if (!indexed) continue;
      if (indexed.obj.measures.some((m) => stubExprs.has(m.qlikExpression))) {
        o.notes.push("visual_measure_blank_stub");
      }
    }
  }
  return {
    layout,
    outcomes,
    counts: { translated, placeholder, total: outcomes.length },
    registeredMeasures,
    // Keep alias in lockstep with blankStub so older consumers stay honest.
    fallbackMeasureCount: visualMeasureFidelity.blankStub,
    visualMeasureFidelity,
  };
}

/**
 * Convert per-visual outcomes into `InsertVisualMapping` rows for the
 * worker to persist. Pure helper — no DB access. The schema's
 * `qlik_chart_type` and `powerbi_visual_type` enums match our internal
 * types exactly so this is a 1:1 projection.
 */
export function outcomesToVisualMappingInserts(
  outcomes: VisualTranslationOutcome[],
  jobId: string,
): InsertVisualMapping[] {
  return outcomes.map((o) => {
    // The visual_mappings schema doesn't carry a `confidence` column yet
    // (would require a migration), but the per-visual confidence is
    // load-bearing for the analyst review UI. Encode it into the front
    // of `conversionNotes` as a structured `[confidence=NN; status=…]`
    // prefix so the dialog can parse it without a schema change while a
    // proper column lands. The trailing reason/notes preserve the
    // existing wire shape.
    const tail = [o.reason, ...o.notes].filter(Boolean).join("; ");
    const head = `[confidence=${o.confidence}; status=${o.status}]`;
    return {
      jobId,
      qlikObjectId: o.qlikObjectId,
      qlikChartType: o.qlikChartType,
      powerbiVisualType: o.powerbiVisualType,
      title: o.title,
      sheetName: o.sheetName,
      requiresCustomVisual: o.status === "placeholder" ? 1 : 0,
      conversionNotes: tail ? `${head} ${tail}` : head,
    };
  });
}
