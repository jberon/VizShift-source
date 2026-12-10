import JSZip from "jszip";
import type { IrPbix, IrTable, IrPartition, IrMeasure, IrColumn, IrRelationship, IrParameter, IrRefreshPolicy, IrHierarchy } from "../ir";
import { type PbixWriter, PbixWriterError } from "./types";
import { themePartPath } from "../../brandingTheme";

/**
 * Legacy IR→PBIX writer (Task #81). Hand-rolled JSZip emission — the
 * path that has shipped since v1.0, factored out from
 * `server/conversion.ts:generatePBIXFile` so it can be selected by name
 * (`PBIX_WRITER=legacy`) and used as the contractual fallback when the
 * pbi-tools sidecar is unreachable.
 *
 * `generatePBIXFile` is now wired through this writer via the IR — the
 * visual-bearing path uses `IrReport.prebuiltLayout` (escape hatch), and
 * the visual-less path uses canonical empty `pages: []` so it qualifies
 * for the pbi-tools writer in `PBIX_WRITER=auto`. Per-translator IR
 * migration retires the escape hatch progressively per ADR-002
 * §"Translator migration policy".
 */

/**
 * Pinned PBIX `Version` part + minimum Analysis Services compatibility
 * level. Exported so the CI-only schema-drift monitor
 * (`server/services/pbix/schemaDrift.ts`, Task #253) shares a single
 * source of truth with the writer — a bump here is intentionally a
 * drift-monitor signal.
 */
export const PBIX_VERSION = "2.109.801.0";
export const MIN_COMPAT_LEVEL = 1500;

const TYPE_TO_TOM: Record<string, string> = {
  int64: "int64",
  double: "double",
  decimal: "decimal",
  dateTime: "dateTime",
  string: "string",
  boolean: "boolean",
  binary: "binary",
};

function emitColumn(col: IrColumn): Record<string, unknown> {
  const out: Record<string, unknown> = {
    name: col.name,
    dataType: TYPE_TO_TOM[col.dataType] ?? "string",
  };
  if (col.isCalculated) {
    out.type = "calculated";
    out.expression = col.expression ?? "";
  } else if (col.sourceColumn) {
    out.sourceColumn = col.sourceColumn;
  }
  if (col.formatString) out.formatString = col.formatString;
  // Task #196: TOM sort-by-column (e.g. `Month Name` sorts by `Month` number).
  if (col.sortByColumn) out.sortByColumn = col.sortByColumn;
  return out;
}

function emitPartition(p: IrPartition): Record<string, unknown> {
  return {
    name: p.name,
    mode: p.mode,
    source: { type: "m", expression: p.mExpression },
  };
}

function emitMeasure(m: IrMeasure): Record<string, unknown> {
  const out: Record<string, unknown> = {
    name: m.name,
    expression: m.expression,
    formatString: m.formatString ?? "0",
  };
  if (m.description) out.description = m.description;
  if (m.displayFolder) out.displayFolder = m.displayFolder;
  return out;
}

function emitRefreshPolicy(p: IrRefreshPolicy): Record<string, unknown> {
  // Canonical TOM `refreshPolicy` shape Microsoft documents for
  // basic rolling-window incremental refresh. Both Power BI Desktop
  // and the XMLA endpoint accept this verbatim.
  return {
    policyType: p.policyType,
    rollingWindowGranularity: p.rollingWindowGranularity,
    rollingWindowPeriods: p.rollingWindowPeriods,
    incrementalGranularity: p.incrementalGranularity,
    incrementalPeriods: p.incrementalPeriods,
    sourceExpression: p.sourceExpression,
  };
}

function emitTable(t: IrTable): Record<string, unknown> {
  const out: Record<string, unknown> = {
    name: t.name,
    columns: t.columns.map(emitColumn),
    partitions: t.partitions.map(emitPartition),
  };
  if (t.measures && t.measures.length > 0) out.measures = t.measures.map(emitMeasure);
  if (t.description) out.description = t.description;
  // Task #190: mark a Date table via TOM `dataCategory: "Time"` so DAX
  // time-intelligence functions evaluate against it.
  if (t.dataCategory) out.dataCategory = t.dataCategory;
  if (t.refreshPolicy) out.refreshPolicy = emitRefreshPolicy(t.refreshPolicy);
  // Task #199: TOM user hierarchies (named drill paths, e.g. the Date
  // table's Calendar = Year → Quarter → Month) so analysts get one-click
  // drill-down out of the box.
  if (t.hierarchies && t.hierarchies.length > 0) {
    out.hierarchies = t.hierarchies.map(emitHierarchy);
  }
  return out;
}

function emitHierarchy(h: IrHierarchy): Record<string, unknown> {
  return {
    name: h.name,
    levels: h.levels.map((l) => ({
      name: l.name,
      ordinal: l.ordinal,
      column: l.column,
    })),
  };
}

function emitRelationship(r: IrRelationship): Record<string, unknown> {
  // Emit the TOM split-cardinality shape PBIX expects (matches the
  // legacy `relationshipsToTomBlock` output bit-for-bit so existing
  // PBIX-shape tests keep passing).
  const card = r.cardinality ?? "manyToOne";
  const [from, to] =
    card === "oneToMany"
      ? (["one", "many"] as const)
      : card === "oneToOne"
        ? (["one", "one"] as const)
        : card === "manyToMany"
          ? (["many", "many"] as const)
          : (["many", "one"] as const);
  return {
    name: r.name,
    fromTable: r.fromTable,
    fromColumn: r.fromColumn,
    toTable: r.toTable,
    toColumn: r.toColumn,
    fromCardinality: from,
    toCardinality: to,
    crossFilteringBehavior: r.crossFilteringBehavior ?? "oneDirection",
    isActive: r.isActive ?? true,
  };
}

function emitParameter(p: IrParameter): Record<string, unknown> {
  return {
    name: p.name,
    kind: "m",
    expression: Array.isArray(p.expression) ? p.expression : [p.expression],
  };
}

function validateIrForLegacy(ir: IrPbix): void {
  if (!ir.name) throw new PbixWriterError("IR.name is required", "legacy", false);
  if (ir.compatibilityLevel < MIN_COMPAT_LEVEL) {
    throw new PbixWriterError(
      `IR.compatibilityLevel must be >= ${MIN_COMPAT_LEVEL}`,
      "legacy",
      false,
    );
  }
  if (ir.model.tables.length === 0) {
    throw new PbixWriterError("IR.model.tables[] must contain at least one table", "legacy", false);
  }
  for (const t of ir.model.tables) {
    if (t.columns.length === 0) {
      throw new PbixWriterError(`Table "${t.name}" has no columns`, "legacy", false);
    }
    if (t.partitions.length === 0) {
      throw new PbixWriterError(`Table "${t.name}" has no partitions`, "legacy", false);
    }
  }
}

export async function writePbixFromIrLegacy(ir: IrPbix): Promise<Buffer> {
  validateIrForLegacy(ir);

  const zip = new JSZip();
  const themeName = ir.theme?.name;
  // Mirror the existing `brandingTheme` part-name convention so a PBIX
  // round-trips identically through both writers.
  const themePath = themeName ? themePartPath(themeName) : null;

  const themeOverride = themePath
    ? `\n  <Override PartName="/${themePath}" ContentType="application/json"/>`
    : "";
  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="json" ContentType="application/json"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/DataModelSchema" ContentType="application/json"/>
  <Override PartName="/DiagramLayout" ContentType="application/json"/>
  <Override PartName="/Report/Layout" ContentType="application/json"/>
  <Override PartName="/Settings" ContentType="application/json"/>
  <Override PartName="/Metadata" ContentType="application/json"/>
  <Override PartName="/Version" ContentType="text/plain"/>${themeOverride}
</Types>`;
  zip.file("[Content_Types].xml", contentTypesXml);

  const dms: Record<string, unknown> = {
    name: ir.name,
    compatibilityLevel: ir.compatibilityLevel,
    model: {
      culture: ir.model.culture,
      tables: ir.model.tables.map(emitTable),
      ...(ir.model.relationships && ir.model.relationships.length > 0
        ? { relationships: ir.model.relationships.map(emitRelationship) }
        : {}),
      ...(ir.model.expressions && ir.model.expressions.length > 0
        ? { expressions: ir.model.expressions.map(emitParameter) }
        : {}),
    },
  };
  zip.file("DataModelSchema", JSON.stringify(dms, null, 2));

  // Report/Layout. Task #131 retired the `prebuiltLayout` escape hatch
  // on the production hot path; both visual-bearing and visual-less
  // conversions now flow through `pages[]` (visual-bearing IRs are
  // produced by `layoutJsonToIrPages()` in `reportLayoutEmitter.ts`).
  // The legacy `prebuiltLayout` field is still honored on a best-effort
  // basis for stored fixtures + the few unit tests that historically
  // poked it directly — but new code MUST use `pages[]`.
  let layout: Record<string, unknown>;
  if (ir.report.prebuiltLayout) {
    layout = { ...ir.report.prebuiltLayout };
    if (ir.theme) {
      try {
        const cfg = JSON.parse(String(layout.config ?? "{}")) as Record<string, unknown>;
        cfg.themeCollection = {
          ...(cfg.themeCollection as Record<string, unknown> | undefined),
          baseTheme: { name: ir.theme.name, version: "1.0", type: 2 },
        };
        layout.config = JSON.stringify(cfg);
      } catch {
        // Prebuilt layout config wasn't parseable — leave untouched.
      }
    }
  } else {
    const sections = ir.report.pages.map((page, idx) => {
      // Page-level config: accept either decoded object (legacy
      // translators) or canonical PBIX-stringified form (the
      // post-#131 visual translator path via `layoutJsonToIrPages`).
      // Always emit as string so Report/Layout is byte-stable.
      const pageConfigStr =
        typeof page.config === "string"
          ? page.config
          : JSON.stringify(page.config ?? {});
      const section: Record<string, unknown> = {
        name: page.name,
        displayName: page.displayName ?? page.name,
        filters: page.filters ?? "[]",
        ordinal: page.ordinal ?? idx,
        visualContainers: page.visualContainers ?? [],
        config: pageConfigStr,
      };
      if (page.width !== undefined) section.width = page.width;
      if (page.height !== undefined) section.height = page.height;
      if (page.displayOption !== undefined) section.displayOption = page.displayOption;
      return section;
    });
    // Top-level config: same string-or-object dual shape. Theme stamp
    // is overlaid in either case.
    const topConfigStr = (() => {
      const raw = ir.report.config;
      let obj: Record<string, unknown>;
      if (typeof raw === "string") {
        try {
          obj = JSON.parse(raw) as Record<string, unknown>;
        } catch {
          obj = {};
        }
      } else {
        obj = { ...(raw ?? {}) };
      }
      if (ir.theme) {
        obj.themeCollection = {
          ...(obj.themeCollection as Record<string, unknown> | undefined),
          baseTheme: { name: ir.theme.name, version: "1.0", type: 2 },
        };
      }
      return JSON.stringify(obj);
    })();
    // `layoutExtras` carries forward-compat top-level keys
    // (`id`, `resourcePackages`, `layoutOptimization`, …) that the
    // adapter pulled off the canonical layout JSON verbatim. The
    // adapter ALREADY guarantees `id` + `resourcePackages` defaults,
    // so the writer must NOT re-introduce them here — doing so would
    // both reorder keys and risk shipping a `layoutOptimization: 0`
    // that the source never carried (a Report/Layout byte-mismatch
    // vs the previous `prebuiltLayout` verbatim path). Only fall
    // back to a hard-coded shell when no layoutExtras was provided
    // (visual-less + legacy callers that build IR by hand).
    const extras = ir.report.layoutExtras;
    layout = extras
      ? { ...extras, sections, config: topConfigStr }
      : { id: 0, resourcePackages: [], sections, config: topConfigStr };
  }
  zip.file("Report/Layout", JSON.stringify(layout, null, 2));

  if (ir.theme && themePath) {
    zip.file(themePath, JSON.stringify(ir.theme.json, null, 2));
  }

  zip.file(
    "Settings",
    JSON.stringify({ version: "1.0", settings: { "Model.RetainedStorageMode": 1 } }, null, 2),
  );
  zip.file("Metadata", JSON.stringify({ version: "1.0", dataModelVersion: "1.0" }, null, 2));
  zip.file("Version", ir.version ?? PBIX_VERSION);
  zip.file("DiagramLayout", JSON.stringify({ ordinal: 0, diagrams: [] }, null, 2));

  try {
    return await zip.generateAsync({
      type: "nodebuffer",
      compression: "DEFLATE",
      compressionOptions: { level: 9 },
    });
  } catch (err) {
    throw new PbixWriterError(
      `Legacy writer failed during ZIP serialization: ${(err as Error).message}`,
      "legacy",
      false,
      err,
    );
  }
}

export const legacyWriter: PbixWriter = {
  name: "legacy",
  async isAvailable() {
    return true;
  },
  write(ir) {
    return writePbixFromIrLegacy(ir);
  },
};
