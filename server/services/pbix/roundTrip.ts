import JSZip from "jszip";
import type { IrPbix, IrShape } from "./ir";
import { summarizeIr } from "./ir";

/**
 * Round-trip validator (Task #81). Re-parses a PBIX byte buffer back
 * into an `IrShape` count-summary and compares against the IR the
 * caller wrote. Mismatches surface lossy serialization bugs in either
 * writer (legacy or pbi-tools) before the PBIX leaves the worker.
 *
 * Why count-summary instead of full IR equality:
 *   - pbi-tools normalizes M expression whitespace + reorders
 *     `model.expressions[]` — byte-equality is unstable across
 *     pbi-tools minor versions.
 *   - The legacy writer wraps `source.expression` as `string | string[]`
 *     depending on caller intent — both are valid PBIX.
 *   - The risk we actually need to catch is *count drift* (a partition
 *     dropped, a measure silently coalesced, a relationship lost), which
 *     count-summary catches deterministically and cheaply.
 */

export interface RoundTripIssue {
  code: string;
  message: string;
  expected: number | boolean;
  actual: number | boolean;
}

export interface RoundTripResult {
  ok: boolean;
  expected: IrShape;
  actual: IrShape;
  issues: RoundTripIssue[];
}

async function readPart(zip: JSZip, name: string): Promise<string | null> {
  const f = zip.file(name);
  return f ? await f.async("string") : null;
}

interface DmsModel {
  tables?: Array<{
    name?: unknown;
    columns?: Array<{ name?: unknown; sortByColumn?: unknown }>;
    partitions?: unknown[];
    measures?: unknown[];
    hierarchies?: Array<{ levels?: unknown[] }>;
  }>;
  relationships?: unknown[];
  expressions?: unknown[];
}

interface ReportLayout {
  sections?: Array<{ visualContainers?: unknown[] }>;
}

export async function parsePbixToShape(buf: Buffer): Promise<IrShape> {
  const zip = await JSZip.loadAsync(buf);
  const dmsText = await readPart(zip, "DataModelSchema");
  const layoutText = await readPart(zip, "Report/Layout");

  let tableCount = 0;
  let columnCount = 0;
  const sortBindings: string[] = [];
  let measureCount = 0;
  let partitionCount = 0;
  let relationshipCount = 0;
  let parameterCount = 0;
  let hierarchyCount = 0;
  let hierarchyLevelCount = 0;
  if (dmsText) {
    try {
      const dms = JSON.parse(dmsText) as { model?: DmsModel };
      const model = dms.model ?? {};
      const tables = Array.isArray(model.tables) ? model.tables : [];
      tableCount = tables.length;
      for (const t of tables) {
        columnCount += Array.isArray(t.columns) ? t.columns.length : 0;
        if (Array.isArray(t.columns)) {
          for (const c of t.columns) {
            // Task #551 (#212): a sortByColumn binding survives the round
            // trip only as a non-empty string on the written column JSON.
            // Captured as normalized `Table[Column]→[Target]` so the
            // validator compares CONTENT — a re-targeted or moved binding
            // keeps the count but changes report sorting behavior. A
            // binding on an unnamed table/column is not capturable and thus
            // surfaces as drift (fail-visible, never fail-silent).
            if (
              typeof c.sortByColumn === "string" &&
              c.sortByColumn.length > 0 &&
              typeof c.name === "string" &&
              typeof t.name === "string"
            ) {
              sortBindings.push(`${t.name}[${c.name}]→[${c.sortByColumn}]`);
            }
          }
        }
        partitionCount += Array.isArray(t.partitions) ? t.partitions.length : 0;
        measureCount += Array.isArray(t.measures) ? t.measures.length : 0;
        if (Array.isArray(t.hierarchies)) {
          for (const h of t.hierarchies) {
            hierarchyCount += 1;
            hierarchyLevelCount += Array.isArray(h.levels) ? h.levels.length : 0;
          }
        }
      }
      relationshipCount = Array.isArray(model.relationships) ? model.relationships.length : 0;
      parameterCount = Array.isArray(model.expressions) ? model.expressions.length : 0;
    } catch {
      // DataModelSchema not parseable — leave counts at 0; caller's
      // diff against expected IR will surface this as failure.
    }
  }

  let pageCount = 0;
  let visualCount = 0;
  if (layoutText) {
    try {
      const layout = JSON.parse(layoutText) as ReportLayout;
      const sections = Array.isArray(layout.sections) ? layout.sections : [];
      pageCount = sections.length;
      for (const s of sections) {
        visualCount += Array.isArray(s.visualContainers) ? s.visualContainers.length : 0;
      }
    } catch {
      // ditto
    }
  }

  const hasTheme = Object.keys(zip.files).some((name) =>
    name.startsWith("Report/StaticResources/SharedResources/BaseThemes/"),
  );

  sortBindings.sort();
  return {
    tableCount,
    columnCount,
    sortBindings,
    measureCount,
    partitionCount,
    relationshipCount,
    parameterCount,
    hierarchyCount,
    hierarchyLevelCount,
    pageCount,
    visualCount,
    hasTheme,
  };
}

function checkNumber(
  issues: RoundTripIssue[],
  code: string,
  label: string,
  expected: number,
  actual: number,
): void {
  if (expected !== actual) {
    issues.push({
      code,
      message: `${label} drifted: expected ${expected}, got ${actual}`,
      expected,
      actual,
    });
  }
}

/**
 * Task #551 (#212, completion-review hardening): sort-by-column bindings are
 * compared by normalized CONTENT (`Table[Column]→[Target]`), never by count.
 * A writer that re-targets `MonthName.sortByColumn` from `MonthNo` to another
 * column, swaps bindings between columns, or drops one while adding another
 * preserves the count yet silently changes report sorting behavior.
 * `expected`/`actual` on the issue carry the totals; the message names the
 * drifted bindings (bounded).
 */
function checkSortBindings(
  issues: RoundTripIssue[],
  expectedBindings: string[],
  actualBindings: string[],
): void {
  const act = new Set(actualBindings);
  const exp = new Set(expectedBindings);
  const missing = expectedBindings.filter((b) => !act.has(b));
  const unexpected = actualBindings.filter((b) => !exp.has(b));
  if (missing.length === 0 && unexpected.length === 0) return;
  const bounded = (list: string[]): string =>
    list.slice(0, 5).join(", ") + (list.length > 5 ? ` (+${list.length - 5} more)` : "");
  const parts: string[] = [];
  if (missing.length > 0) parts.push(`missing ${bounded(missing)}`);
  if (unexpected.length > 0) parts.push(`unexpected ${bounded(unexpected)}`);
  issues.push({
    code: "RT_SORTBY_BINDINGS",
    message: `sort-by-column bindings drifted: ${parts.join("; ")}`,
    expected: expectedBindings.length,
    actual: actualBindings.length,
  });
}

export async function validatePbixRoundTrip(
  buf: Buffer,
  expectedIr: IrPbix,
): Promise<RoundTripResult> {
  const expected = summarizeIr(expectedIr);
  const actual = await parsePbixToShape(buf);
  const issues: RoundTripIssue[] = [];
  checkNumber(issues, "RT_TABLE_COUNT", "table count", expected.tableCount, actual.tableCount);
  checkNumber(issues, "RT_COLUMN_COUNT", "column count", expected.columnCount, actual.columnCount);
  checkSortBindings(issues, expected.sortBindings, actual.sortBindings);
  checkNumber(issues, "RT_MEASURE_COUNT", "measure count", expected.measureCount, actual.measureCount);
  checkNumber(
    issues,
    "RT_PARTITION_COUNT",
    "partition count",
    expected.partitionCount,
    actual.partitionCount,
  );
  checkNumber(
    issues,
    "RT_RELATIONSHIP_COUNT",
    "relationship count",
    expected.relationshipCount,
    actual.relationshipCount,
  );
  checkNumber(
    issues,
    "RT_PARAMETER_COUNT",
    "parameter count",
    expected.parameterCount,
    actual.parameterCount,
  );
  checkNumber(
    issues,
    "RT_HIERARCHY_COUNT",
    "hierarchy count",
    expected.hierarchyCount,
    actual.hierarchyCount,
  );
  checkNumber(
    issues,
    "RT_HIERARCHY_LEVEL_COUNT",
    "hierarchy level count",
    expected.hierarchyLevelCount,
    actual.hierarchyLevelCount,
  );
  checkNumber(issues, "RT_PAGE_COUNT", "page count", expected.pageCount, actual.pageCount);
  checkNumber(issues, "RT_VISUAL_COUNT", "visual count", expected.visualCount, actual.visualCount);
  if (expected.hasTheme !== actual.hasTheme) {
    issues.push({
      code: "RT_THEME_PRESENCE",
      message: `theme presence drifted: expected ${expected.hasTheme}, got ${actual.hasTheme}`,
      expected: expected.hasTheme,
      actual: actual.hasTheme,
    });
  }
  return { ok: issues.length === 0, expected, actual, issues };
}
