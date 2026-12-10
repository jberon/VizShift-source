/**
 * Canonical PBIX intermediate representation (Task #81).
 *
 * The IR is the contract between *translators* (Qlik script → M, Qlik
 * expression → DAX, Qlik sheet → page+visual, Section Access → RLS) and
 * *writers* (today: `legacyWriter` (hand-rolled JSZip), `pbiToolsWriter`
 * (Windows sidecar subprocess that drives `pbi-tools core compile` +
 * Tabular Editor 2)). Translators emit IR. Writers consume IR. They never
 * see each other's internals, which is what lets us swap the writer
 * without rewriting every translator the next time Microsoft revs the
 * Report/Layout schema.
 *
 * Shape is deliberately minimal: only what we currently emit. Every field
 * is strictly typed (no `any`). When a translator needs to add a new
 * surface (bookmarks, calculation groups, drill-through, etc.), extend
 * the IR here first, then teach both writers to honor it.
 *
 * Closes assessment gap **CF1** (PBIX fidelity at the writer boundary —
 * upstream Microsoft schema validation now runs through pbi-tools rather
 * than our own hand-rolled JSON).
 */

/** Canonical Tabular Object Model column data types we emit. */
export type IrDataType =
  | "int64"
  | "double"
  | "decimal"
  | "dateTime"
  | "string"
  | "boolean"
  | "binary";

export interface IrColumn {
  name: string;
  dataType: IrDataType;
  /** Source column in the underlying M expression. Omitted for calculated columns. */
  sourceColumn?: string;
  /** True ⇒ `type: "calculated"` + `expression` set. */
  isCalculated?: boolean;
  /** DAX expression body for calculated columns. */
  expression?: string;
  /** Optional format string (e.g. `"0.00"`, `"#,0"`). */
  formatString?: string;
  /**
   * TOM sort-by-column: the name of another column on the same table whose
   * values order this one (e.g. `Month Name` sorts by the `Month` number so
   * the slicer shows Jan…Dec instead of alphabetical order).
   */
  sortByColumn?: string;
}

export interface IrPartition {
  name: string;
  mode: "import" | "directQuery" | "dual";
  /**
   * Power Query M body. String form is the canonical VizShift shape;
   * `string[]` (one entry per line) is the canonical Power BI Desktop
   * shape — both are accepted by the writer.
   */
  mExpression: string | string[];
}

export interface IrMeasure {
  name: string;
  /** DAX expression body. */
  expression: string;
  description?: string;
  formatString?: string;
  displayFolder?: string;
}

/**
 * Power BI / TOM table-level incremental-refresh policy (Task #132).
 *
 * Emitted under the canonical `refreshPolicy` key on TOM tables. The
 * `sourceExpression` carries the BASE (pre-RangeStart/RangeEnd-wrap)
 * Power Query expression so Power BI Desktop / the XMLA endpoint can
 * re-derive partitioned M at refresh time. Both writers serialize this
 * verbatim — the sidecar's pbi-tools driver knows the TOM shape, and
 * the legacy writer dumps it onto the table object as-is.
 */
export interface IrRefreshPolicy {
  /** Always `"basic"` for the rolling-window pattern Microsoft documents. */
  policyType: "basic";
  /** Rolling-window granularity (year/quarter/month/day). Defaults to year. */
  rollingWindowGranularity: "year" | "quarter" | "month" | "day";
  /** "Store the last N <granularity>" — total history to retain. */
  rollingWindowPeriods: number;
  /** Incremental window granularity. Pinned to "day" in v1. */
  incrementalGranularity: "day";
  /** "Refresh the last N days" — incremental refresh window. */
  incrementalPeriods: number;
  /**
   * Pre-wrap M body (the partition's `mExpression` BEFORE the
   * RangeStart/RangeEnd Table.SelectRows splice). Power BI Desktop
   * expects this so it can re-derive partitioned M at refresh time.
   */
  sourceExpression: string;
}

/**
 * One level of a TOM user hierarchy. `column` names a sibling column on the
 * same table; `ordinal` is the 0-based drill order (top level = 0).
 */
export interface IrHierarchyLevel {
  name: string;
  column: string;
  ordinal: number;
}

/**
 * TOM user hierarchy (Task #199) — a named drill path (e.g. `Calendar`:
 * Year → Quarter → Month) that gives analysts one-click drill-down instead
 * of assembling the hierarchy by hand in every report. Every level's
 * `column` MUST reference a real column on the owning table.
 */
export interface IrHierarchy {
  name: string;
  levels: IrHierarchyLevel[];
}

export interface IrTable {
  name: string;
  columns: IrColumn[];
  partitions: IrPartition[];
  measures?: IrMeasure[];
  /** Optional table-level description. */
  description?: string;
  /**
   * Task #190: TOM `dataCategory` (e.g. `"Time"` to MARK a Date table so
   * DAX time-intelligence functions evaluate correctly). Omitted for
   * regular fact/dimension tables.
   */
  dataCategory?: string;
  /** Optional incremental-refresh policy (Task #132). */
  refreshPolicy?: IrRefreshPolicy;
  /**
   * Optional TOM user hierarchies (Task #199) — named drill paths across the
   * table's columns (e.g. the Date table's `Calendar` = Year → Quarter →
   * Month). Omitted for tables without a pre-built drill path.
   */
  hierarchies?: IrHierarchy[];
}

export interface IrRelationship {
  /** Stable id (`fromTable.fromColumn->toTable.toColumn`) or caller-supplied uuid. */
  name: string;
  fromTable: string;
  fromColumn: string;
  toTable: string;
  toColumn: string;
  /** Defaults to `"oneDirection"`. */
  crossFilteringBehavior?: "oneDirection" | "bothDirections";
  /** Defaults to true. */
  isActive?: boolean;
  /** Defaults to `"manyToOne"`. */
  cardinality?: "oneToOne" | "oneToMany" | "manyToOne" | "manyToMany";
}

/**
 * Power BI Parameter (model.expressions[]). Not to be confused with a
 * report-level parameter. These materialize as "Manage Parameters" in
 * Power BI Desktop.
 */
export interface IrParameter {
  name: string;
  /** M body — same `string | string[]` accepted shapes. */
  expression: string | string[];
}

export interface IrModel {
  culture: string;
  tables: IrTable[];
  relationships?: IrRelationship[];
  expressions?: IrParameter[];
  /**
   * Task #217: Qlik field name → DAX `'Table'[Column]` resolution map.
   * Keys by BOTH the Qlik source field (`sourceColumn`) and the DAX
   * column name. Consumed by the measure-fidelity comparator's per-tuple
   * sampling to filter the XMLA side by a real column instead of a
   * phantom `table=field` guess. Writers ignore it (it is derived
   * metadata, not part of the TOM/Report payload).
   */
  tablesByField?: Record<string, { table: string; column: string }>;
}

/**
 * Report-layer page. Visuals are intentionally opaque (`unknown`) at the
 * IR boundary — the visual translator emits the canonical Power BI
 * `visualContainers[]` shape directly because Microsoft's schema is
 * extensive and writer-agnostic. Both writers serialize this verbatim
 * into `Report/Layout`.
 */
export interface IrReportPage {
  name: string;
  displayName?: string;
  width?: number;
  height?: number;
  ordinal?: number;
  /** Opaque visual containers (Power BI canonical shape). */
  visualContainers?: unknown[];
  /**
   * Page-level config blob. The legacy writer accepts either the
   * decoded object form OR the canonical PBIX serialized-string form
   * (the visual translator emits string already-stringified). Writer
   * normalizes to string at emission time.
   */
  config?: Record<string, unknown> | string;
  /** Page-level filters (canonical PBIX shape: serialized JSON string, default `"[]"`). */
  filters?: string;
  /** Power BI page sizing mode. Optional; preserved verbatim when present. */
  displayOption?: number;
}

export interface IrReport {
  pages: IrReportPage[];
  /**
   * Top-level Report/Layout config blob. Theme injection mutates this in
   * the writer; translators usually leave it `undefined`. Accepts either
   * decoded object or canonical PBIX serialized string.
   */
  config?: Record<string, unknown> | string;
  /** Optional Report/Layout extension fields the visual translator emits. */
  layoutExtras?: Record<string, unknown>;
  /**
   * @deprecated Retired by Task #131 — escape hatch is no longer used on
   * the production hot path. The visual translator output now flows
   * through `layoutJsonToIrPages()` (in `reportLayoutEmitter.ts`) into
   * `pages[]` + `config` + `layoutExtras`. The field is kept on the IR
   * shape only for backwards compat with stored fixtures + the small
   * number of unit tests that historically poked it directly; both
   * writers honor it on a best-effort basis but new code MUST use
   * `pages[]`. Will be removed in a follow-up once the last fixture is
   * migrated.
   */
  prebuiltLayout?: Record<string, unknown>;
}

export interface IrTheme {
  /** Theme display name (becomes the SharedResources part filename). */
  name: string;
  /** Power BI theme JSON (validated upstream by `brandingTheme.validateThemePayload`). */
  json: Record<string, unknown>;
}

/**
 * Canonical PBIX IR. Both writers accept exactly this; both validators
 * compare a re-parsed PBIX back to this shape.
 */
export interface IrPbix {
  /** Dataset name written into DataModelSchema.name. */
  name: string;
  /** Tabular compat level. Must be ≥ 1500. Defaults handled at write time. */
  compatibilityLevel: number;
  model: IrModel;
  report: IrReport;
  theme?: IrTheme;
  /**
   * PBIX `Version` part. Pinned by the writer to a value Power BI
   * Desktop accepts. Translators should leave this undefined.
   */
  version?: string;
}

/**
 * Compact summary used by the round-trip validator and audit log. NOT
 * intended for programmatic equality — counts, plus normalized
 * sort-by-column bindings (content-compared: counts alone cannot see a
 * re-targeted or moved binding).
 */
export interface IrShape {
  tableCount: number;
  columnCount: number;
  // Task #551 (#212): normalized `Table[Column]→[Target]` binding list,
  // sorted. Sort-by-column is behavior-critical (month names sort
  // alphabetically without it) and was invisible to every count — a writer
  // that dropped it round-tripped "clean", and a count would still miss a
  // binding whose TARGET changed or that moved to a different column.
  sortBindings: string[];
  measureCount: number;
  partitionCount: number;
  relationshipCount: number;
  parameterCount: number;
  // Task #208: hierarchy + level counts guard the TOM user hierarchies
  // (Task #199 Calendar drill path) against silent writer drops that the
  // other count-summary fields would miss.
  hierarchyCount: number;
  hierarchyLevelCount: number;
  pageCount: number;
  visualCount: number;
  hasTheme: boolean;
}

interface PrebuiltLayoutSection {
  visualContainers?: unknown[];
}

export function summarizeIr(ir: IrPbix): IrShape {
  let columnCount = 0;
  const sortBindings: string[] = [];
  let measureCount = 0;
  let partitionCount = 0;
  let hierarchyCount = 0;
  let hierarchyLevelCount = 0;
  let visualCount = 0;
  for (const t of ir.model.tables) {
    columnCount += t.columns.length;
    for (const c of t.columns) {
      if (c.sortByColumn) {
        sortBindings.push(`${t.name}[${c.name}]→[${c.sortByColumn}]`);
      }
    }
    partitionCount += t.partitions.length;
    measureCount += t.measures?.length ?? 0;
    for (const h of t.hierarchies ?? []) {
      hierarchyCount += 1;
      hierarchyLevelCount += h.levels.length;
    }
  }

  // Page/visual counts come from `pages[]` for migrated translators, OR
  // from `prebuiltLayout.sections[]` for not-yet-migrated translators
  // shipping canonical Power BI layout JSON via the escape hatch. Without
  // this branch, every visual-bearing conversion on the current hot path
  // produces RT_PAGE_COUNT + RT_VISUAL_COUNT false drift warnings,
  // drowning the operational signal of the round-trip safety net.
  let pageCount = ir.report.pages.length;
  if (ir.report.prebuiltLayout) {
    const sections = ir.report.prebuiltLayout.sections;
    if (Array.isArray(sections)) {
      pageCount = sections.length;
      for (const s of sections as PrebuiltLayoutSection[]) {
        visualCount += Array.isArray(s.visualContainers) ? s.visualContainers.length : 0;
      }
    }
  } else {
    for (const p of ir.report.pages) {
      visualCount += p.visualContainers?.length ?? 0;
    }
  }

  sortBindings.sort();
  return {
    tableCount: ir.model.tables.length,
    columnCount,
    sortBindings,
    measureCount,
    partitionCount,
    relationshipCount: ir.model.relationships?.length ?? 0,
    parameterCount: ir.model.expressions?.length ?? 0,
    hierarchyCount,
    hierarchyLevelCount,
    pageCount,
    visualCount,
    hasTheme: !!ir.theme,
  };
}
