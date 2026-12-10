/**
 * Task #82 — PBIX structural differ.
 *
 * Loads an emitted PBIX buffer, extracts + normalizes the parts a
 * fidelity-regression test cares about (DataModelSchema,
 * Report/Layout, Content_Types theme override, IR count summary),
 * and compares them to a golden snapshot. Returns a focused diff
 * report so a CI failure tells the reviewer exactly which structural
 * dimension drifted (table added, measure DAX changed, page count
 * regressed, theme part filename diverged) rather than a wall of
 * JSON.
 *
 * The normalization deliberately strips:
 *   - Volatile fields (timestamps, GUIDs, pbi-tools whitespace).
 *   - Object-key ordering (sorts arrays by `name` where stable;
 *     stable-sorts JSON keys before stringifying).
 *   - Layout `config` JSON-string wrapping (parses the inner JSON so
 *     theme-collection and report-level config diff cleanly).
 *
 * Round-trip through `summarizeIr` lets us catch count drift even
 * when the deeper structural diff is silenced by the `prebuiltLayout`
 * escape hatch (see ADR-002 §"Translator migration policy").
 */
import JSZip from "jszip";
import type { IrShape } from "../../server/services/pbix/ir";

export interface StructuralDiffEntry {
  /** Stable code so tests / reviewers can assert on specific drift kinds. */
  code:
    | "TABLE_ADDED"
    | "TABLE_REMOVED"
    | "TABLE_RENAMED"
    | "COLUMN_DRIFT"
    | "MEASURE_ADDED"
    | "MEASURE_REMOVED"
    | "MEASURE_DAX_CHANGED"
    | "RELATIONSHIP_DRIFT"
    | "PAGE_COUNT_DRIFT"
    | "VISUAL_COUNT_DRIFT"
    | "THEME_DRIFT"
    | "COMPAT_LEVEL_DRIFT"
    | "IR_COUNT_DRIFT";
  /** JSON-pointer-style path inside the normalized snapshot. */
  path: string;
  expected: unknown;
  actual: unknown;
  message: string;
}

export interface StructuralSnapshot {
  compatibilityLevel: number;
  tables: NormalizedTable[];
  relationships: NormalizedRelationship[];
  measures: NormalizedMeasure[];
  pages: NormalizedPage[];
  theme: { name: string | null; partPath: string | null };
  irShape: IrShape | null;
}

export interface NormalizedTable {
  name: string;
  columnCount: number;
  partitionCount: number;
  columns: { name: string; dataType: string }[];
}

export interface NormalizedRelationship {
  fromTable: string;
  fromColumn: string;
  toTable: string;
  toColumn: string;
}

export interface NormalizedMeasure {
  table: string;
  name: string;
  daxNormalized: string;
}

export interface NormalizedPage {
  name: string;
  displayName: string;
  visualCount: number;
}

export interface StructuralDiffResult {
  ok: boolean;
  diffs: StructuralDiffEntry[];
  snapshot: StructuralSnapshot;
}

/** Strip whitespace runs in a DAX/M expression — pbi-tools normalizes these. */
function normalizeExpression(expr: string | string[] | undefined): string {
  if (expr == null) return "";
  const text = Array.isArray(expr) ? expr.join("\n") : expr;
  return text.replace(/\s+/g, " ").trim();
}

/** Stable JSON.stringify with sorted keys for deterministic comparison. */
export function stableStringify(value: unknown): string {
  const seen = new WeakSet<object>();
  const stringify = (v: unknown): unknown => {
    if (v === null || typeof v !== "object") return v;
    if (seen.has(v as object)) return undefined;
    seen.add(v as object);
    if (Array.isArray(v)) return v.map(stringify);
    const sorted: Record<string, unknown> = {};
    for (const k of Object.keys(v as Record<string, unknown>).sort()) {
      sorted[k] = stringify((v as Record<string, unknown>)[k]);
    }
    return sorted;
  };
  return JSON.stringify(stringify(value), null, 2);
}

export async function buildStructuralSnapshot(
  pbixBuffer: Buffer,
): Promise<StructuralSnapshot> {
  const zip = await JSZip.loadAsync(pbixBuffer);
  const dmsText = await zip.file("DataModelSchema")!.async("string");
  const dms = JSON.parse(dmsText) as {
    compatibilityLevel: number;
    model: {
      tables: Array<{
        name: string;
        columns?: Array<{ name: string; dataType?: string }>;
        partitions?: unknown[];
        measures?: Array<{ name: string; expression?: string | string[] }>;
      }>;
      relationships?: Array<{
        fromTable: string;
        fromColumn: string;
        toTable: string;
        toColumn: string;
      }>;
      expressions?: unknown[];
    };
  };

  const tables: NormalizedTable[] = (dms.model.tables ?? [])
    .map((t) => ({
      name: t.name,
      columnCount: t.columns?.length ?? 0,
      partitionCount: t.partitions?.length ?? 0,
      columns: (t.columns ?? [])
        .map((c) => ({ name: c.name, dataType: c.dataType ?? "string" }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const measures: NormalizedMeasure[] = [];
  for (const t of dms.model.tables ?? []) {
    for (const m of t.measures ?? []) {
      measures.push({
        table: t.name,
        name: m.name,
        daxNormalized: normalizeExpression(m.expression),
      });
    }
  }
  measures.sort((a, b) =>
    (a.table + ":" + a.name).localeCompare(b.table + ":" + b.name),
  );

  const relationships: NormalizedRelationship[] = (dms.model.relationships ?? [])
    .map((r) => ({
      fromTable: r.fromTable,
      fromColumn: r.fromColumn,
      toTable: r.toTable,
      toColumn: r.toColumn,
    }))
    .sort((a, b) =>
      (a.fromTable + a.fromColumn + a.toTable + a.toColumn).localeCompare(
        b.fromTable + b.fromColumn + b.toTable + b.toColumn,
      ),
    );

  const layoutText = await zip.file("Report/Layout")!.async("string");
  const layoutWrap = JSON.parse(layoutText) as {
    sections?: Array<{ name?: string; displayName?: string; visualContainers?: unknown[] }>;
  };
  const pages: NormalizedPage[] = (layoutWrap.sections ?? [])
    .map((s, i) => ({
      name: s.name ?? `page-${i}`,
      displayName: s.displayName ?? s.name ?? `page-${i}`,
      visualCount: s.visualContainers?.length ?? 0,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const themeFiles = zip.file(/^Report\/StaticResources\/SharedResources\/BaseThemes\//);
  const themePath = themeFiles[0]?.name ?? null;
  let themeName: string | null = null;
  if (themeFiles[0]) {
    try {
      const themeJson = JSON.parse(await themeFiles[0].async("string")) as { name?: string };
      themeName = themeJson.name ?? null;
    } catch {
      themeName = null;
    }
  }

  // Derive IrShape directly from the emitted PBIX (no IR threading
  // needed). This is the same shape `summarizeIr` produces over an
  // IrPbix, computed from the round-tripped DMS+layout so a regression
  // anywhere in the IR→writer→PBIX→re-parse chain shows up as
  // `IR_COUNT_DRIFT`. Total parameters = `model.expressions[]` length.
  const totalColumns = tables.reduce((acc, t) => acc + t.columnCount, 0);
  const totalPartitions = tables.reduce((acc, t) => acc + t.partitionCount, 0);
  const totalVisuals = pages.reduce((acc, p) => acc + p.visualCount, 0);
  const irShape: IrShape = {
    tables: tables.length,
    columns: totalColumns,
    measures: measures.length,
    partitions: totalPartitions,
    relationships: relationships.length,
    parameters: Array.isArray(dms.model.expressions) ? dms.model.expressions.length : 0,
    pages: pages.length,
    visuals: totalVisuals,
    theme: themeName !== null,
  };

  return {
    compatibilityLevel: dms.compatibilityLevel,
    tables,
    relationships,
    measures,
    pages,
    theme: { name: themeName, partPath: themePath },
    irShape,
  };
}

export function diffSnapshots(
  expected: StructuralSnapshot,
  actual: StructuralSnapshot,
): StructuralDiffResult {
  const diffs: StructuralDiffEntry[] = [];

  if (expected.compatibilityLevel !== actual.compatibilityLevel) {
    diffs.push({
      code: "COMPAT_LEVEL_DRIFT",
      path: "compatibilityLevel",
      expected: expected.compatibilityLevel,
      actual: actual.compatibilityLevel,
      message: `compatibilityLevel changed (${expected.compatibilityLevel} → ${actual.compatibilityLevel})`,
    });
  }

  // Tables — by-name set diff, then per-table column drift.
  const expTablesByName = new Map(expected.tables.map((t) => [t.name, t]));
  const actTablesByName = new Map(actual.tables.map((t) => [t.name, t]));
  for (const t of expected.tables) {
    if (!actTablesByName.has(t.name)) {
      diffs.push({
        code: "TABLE_REMOVED",
        path: `tables.${t.name}`,
        expected: t,
        actual: null,
        message: `Table '${t.name}' is missing from emitted PBIX`,
      });
    }
  }
  for (const t of actual.tables) {
    const exp = expTablesByName.get(t.name);
    if (!exp) {
      diffs.push({
        code: "TABLE_ADDED",
        path: `tables.${t.name}`,
        expected: null,
        actual: t,
        message: `Table '${t.name}' appeared in emitted PBIX (not in golden)`,
      });
      continue;
    }
    if (
      exp.columnCount !== t.columnCount ||
      stableStringify(exp.columns) !== stableStringify(t.columns)
    ) {
      diffs.push({
        code: "COLUMN_DRIFT",
        path: `tables.${t.name}.columns`,
        expected: exp.columns,
        actual: t.columns,
        message: `Table '${t.name}' columns drifted`,
      });
    }
  }

  // Measures — by (table, name).
  const measureKey = (m: NormalizedMeasure) => `${m.table}:${m.name}`;
  const expMeasures = new Map(expected.measures.map((m) => [measureKey(m), m]));
  const actMeasures = new Map(actual.measures.map((m) => [measureKey(m), m]));
  for (const [k, m] of expMeasures) {
    if (!actMeasures.has(k)) {
      diffs.push({
        code: "MEASURE_REMOVED",
        path: `measures.${k}`,
        expected: m,
        actual: null,
        message: `Measure '${k}' missing from emitted PBIX`,
      });
    }
  }
  for (const [k, m] of actMeasures) {
    const exp = expMeasures.get(k);
    if (!exp) {
      diffs.push({
        code: "MEASURE_ADDED",
        path: `measures.${k}`,
        expected: null,
        actual: m,
        message: `Measure '${k}' appeared in emitted PBIX (not in golden)`,
      });
      continue;
    }
    if (exp.daxNormalized !== m.daxNormalized) {
      diffs.push({
        code: "MEASURE_DAX_CHANGED",
        path: `measures.${k}.dax`,
        expected: exp.daxNormalized,
        actual: m.daxNormalized,
        message: `Measure '${k}' DAX drifted`,
      });
    }
  }

  if (
    stableStringify(expected.relationships) !==
    stableStringify(actual.relationships)
  ) {
    diffs.push({
      code: "RELATIONSHIP_DRIFT",
      path: "relationships",
      expected: expected.relationships,
      actual: actual.relationships,
      message: `Relationships drifted (${expected.relationships.length} → ${actual.relationships.length})`,
    });
  }

  // Pages: keyed-by-name diff so renames + reorders surface, plus
  // per-page displayName + visualCount drift.
  const expPagesByName = new Map(expected.pages.map((p) => [p.name, p]));
  const actPagesByName = new Map(actual.pages.map((p) => [p.name, p]));
  if (expected.pages.length !== actual.pages.length) {
    diffs.push({
      code: "PAGE_COUNT_DRIFT",
      path: "pages.length",
      expected: expected.pages.length,
      actual: actual.pages.length,
      message: `Page count drifted (${expected.pages.length} → ${actual.pages.length})`,
    });
  }
  for (const e of expected.pages) {
    const a = actPagesByName.get(e.name);
    if (!a) {
      diffs.push({
        code: "PAGE_COUNT_DRIFT",
        path: `pages.${e.name}`,
        expected: e,
        actual: null,
        message: `Page '${e.name}' missing from emitted PBIX (renamed or removed)`,
      });
      continue;
    }
    if (e.displayName !== a.displayName) {
      diffs.push({
        code: "PAGE_COUNT_DRIFT",
        path: `pages.${e.name}.displayName`,
        expected: e.displayName,
        actual: a.displayName,
        message: `Page '${e.name}' displayName drifted ('${e.displayName}' → '${a.displayName}')`,
      });
    }
    if (e.visualCount !== a.visualCount) {
      diffs.push({
        code: "VISUAL_COUNT_DRIFT",
        path: `pages.${e.name}.visualCount`,
        expected: e.visualCount,
        actual: a.visualCount,
        message: `Visual count on page '${e.name}' drifted (${e.visualCount} → ${a.visualCount})`,
      });
    }
  }
  for (const a of actual.pages) {
    if (!expPagesByName.has(a.name)) {
      diffs.push({
        code: "PAGE_COUNT_DRIFT",
        path: `pages.${a.name}`,
        expected: null,
        actual: a,
        message: `Page '${a.name}' appeared in emitted PBIX (not in golden)`,
      });
    }
  }

  if (
    expected.theme.name !== actual.theme.name ||
    expected.theme.partPath !== actual.theme.partPath
  ) {
    diffs.push({
      code: "THEME_DRIFT",
      path: "theme",
      expected: expected.theme,
      actual: actual.theme,
      message: `Theme drifted (name '${expected.theme.name}' → '${actual.theme.name}', part '${expected.theme.partPath}' → '${actual.theme.partPath}')`,
    });
  }

  if (expected.irShape && actual.irShape) {
    if (stableStringify(expected.irShape) !== stableStringify(actual.irShape)) {
      diffs.push({
        code: "IR_COUNT_DRIFT",
        path: "irShape",
        expected: expected.irShape,
        actual: actual.irShape,
        message: "IR count summary drifted",
      });
    }
  }

  return { ok: diffs.length === 0, diffs, snapshot: actual };
}
