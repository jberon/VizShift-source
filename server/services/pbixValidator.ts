import JSZip from "jszip";

/**
 * Structural PBIX validator (Task #21, Linux-side).
 *
 * Power BI Desktop is the only authoritative loader and is Windows-only,
 * so a true round-trip can't run inside our Linux CI. This validator
 * encodes the structural contract that PBIX requires, derived from the
 * MS-PBIX / Tabular Model spec + observation of files Desktop accepts:
 *
 *   1. The container is a valid ZIP.
 *   2. All seven required parts are present (Content_Types,
 *      DataModelSchema, DiagramLayout, Report/Layout, Settings,
 *      Metadata, Version).
 *   3. DataModelSchema parses as JSON, declares a `compatibilityLevel`
 *      ≥ 1500, and exposes at least one `model.tables[]` entry.
 *   4. Every table has at least one column and one partition; every
 *      partition's `source.expression` is a non-empty M string starting
 *      with `let` / `(` / `=` / `#` (the four legal M expression
 *      heads).
 *   5. Any `model.expressions[]` (Power BI Parameters) entries have a
 *      non-empty M body and a non-empty `name`.
 *   6. Report/Layout parses as JSON and declares `sections[]`.
 *
 * It does NOT verify that Power BI Desktop will *render* the model —
 * that requires a Windows host running PBI. It catches the PBIX-level
 * regressions a generator can plausibly introduce: missing parts,
 * malformed JSON, empty M, a partition that lost its M body, a
 * parameter rendered without an expression body, etc. Every PBIX-
 * generation test in the suite calls this, so a regression in
 * generatePBIXFile that breaks the structural contract fails CI before
 * it ships to the customer.
 */

export interface PbixValidationIssue {
  severity: "error" | "warning";
  /** Stable code so callers / tests can assert on specific failures. */
  code: string;
  message: string;
  /** Optional path inside DataModelSchema (e.g. "model.tables[0].partitions[0]"). */
  path?: string;
}

export interface PbixValidationResult {
  ok: boolean;
  issues: PbixValidationIssue[];
  /** Parsed DataModelSchema for callers that want to assert further. Undefined when unparseable. */
  dataModelSchema?: unknown;
  /** Parsed Report/Layout. Undefined when unparseable. */
  reportLayout?: unknown;
}

/**
 * Task #81 — IR-aware wrapper. Runs the structural validator AND the
 * IR round-trip count-summary validator against the same buffer,
 * merging the issues. Callers that have the IR in hand (the
 * post-Task-#81 `generatePBIXFile` hot path, the writer test suites)
 * use this; callers that only have a buffer (forensic re-checks of
 * stored PBIXes) keep using `validatePbixBuffer`.
 */
export async function validatePbixBufferWithIr(
  buf: Buffer,
  ir: import("./pbix/ir").IrPbix,
): Promise<PbixValidationResult> {
  const structural = await validatePbixBuffer(buf);
  const { validatePbixRoundTrip } = await import("./pbix/roundTrip");
  const roundTrip = await validatePbixRoundTrip(buf, ir);
  const merged: PbixValidationIssue[] = [
    ...structural.issues,
    ...roundTrip.issues.map(
      (i): PbixValidationIssue => ({
        severity: "error",
        code: `roundtrip_${i.code}`,
        message: i.message,
      }),
    ),
  ];
  return {
    ok: structural.ok && roundTrip.ok,
    issues: merged,
    dataModelSchema: structural.dataModelSchema,
    reportLayout: structural.reportLayout,
  };
}

const REQUIRED_PARTS = [
  "[Content_Types].xml",
  "DataModelSchema",
  "DiagramLayout",
  "Report/Layout",
  "Settings",
  "Metadata",
  "Version",
] as const;

const MIN_COMPAT_LEVEL = 1500;

/**
 * Legal M expression heads per the Power Query Language spec — covers
 * `let`-bindings, `shared`/`section` document forms, function literals
 * `(x) => …`, raw values starting with `=`, identifier prefixes `#"…"` /
 * `#date(...)` / `#shared`, and record/list literals `{…}`.
 */
const M_EXPR_HEADS = ["let ", "let\n", "let\t", "shared ", "section ", "(", "=", "#", "{"];

/**
 * Strip leading whitespace, `//` line comments, and `/* … *\/` block comments
 * from the head of an M expression. Per the Power Query M language spec,
 * comments and whitespace may legally precede the document expression (e.g. a
 * `let … in` shell), so the head check below must look past them. Without this,
 * an otherwise-valid placeholder that documents its provenance in a leading
 * comment (e.g. the unregistered-QVD stand-in) would be wrongly rejected as
 * `PARTITION_M_MALFORMED`.
 */
function stripLeadingCommentsAndWs(expr: string): string {
  let s = expr;
  for (;;) {
    const before = s;
    s = s.replace(/^\s+/, "");
    if (s.startsWith("//")) {
      const nl = s.indexOf("\n");
      s = nl === -1 ? "" : s.slice(nl + 1);
    } else if (s.startsWith("/*")) {
      const end = s.indexOf("*/");
      s = end === -1 ? "" : s.slice(end + 2);
    }
    if (s === before) break;
  }
  return s;
}

function looksLikeMExpression(expr: string): boolean {
  const trimmed = stripLeadingCommentsAndWs(expr).trim();
  if (!trimmed) return false;
  // Allow bare "let" if the whole expression is just that prefix variant.
  if (trimmed === "let" || trimmed.startsWith("let")) {
    const next = trimmed.charAt(3);
    if (next === "" || /\s/.test(next)) return true;
  }
  return M_EXPR_HEADS.some((head) => trimmed.startsWith(head));
}

function readPart(zip: JSZip, name: string): Promise<string | null> {
  const f = zip.file(name);
  if (!f) return Promise.resolve(null);
  return f.async("string");
}

export async function validatePbixBuffer(buf: Buffer): Promise<PbixValidationResult> {
  const issues: PbixValidationIssue[] = [];
  const result: PbixValidationResult = { ok: false, issues };

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buf);
  } catch (err) {
    issues.push({
      severity: "error",
      code: "ZIP_INVALID",
      message: `PBIX is not a valid ZIP archive: ${(err as Error).message}`,
    });
    return result;
  }

  for (const part of REQUIRED_PARTS) {
    if (!zip.file(part)) {
      issues.push({
        severity: "error",
        code: "PART_MISSING",
        message: `Required PBIX part missing: ${part}`,
        path: part,
      });
    }
  }

  const dmsText = await readPart(zip, "DataModelSchema");
  if (dmsText !== null) {
    let dms: unknown;
    try {
      dms = JSON.parse(dmsText);
      result.dataModelSchema = dms;
    } catch (err) {
      issues.push({
        severity: "error",
        code: "DMS_NOT_JSON",
        message: `DataModelSchema is not valid JSON: ${(err as Error).message}`,
        path: "DataModelSchema",
      });
    }
    if (dms && typeof dms === "object") {
      validateDataModelSchema(dms as Record<string, unknown>, issues);
    }
  }

  const layoutText = await readPart(zip, "Report/Layout");
  if (layoutText !== null) {
    try {
      const layout = JSON.parse(layoutText);
      result.reportLayout = layout;
      if (!layout || !Array.isArray((layout as { sections?: unknown[] }).sections)) {
        issues.push({
          severity: "error",
          code: "LAYOUT_NO_SECTIONS",
          message: "Report/Layout must contain a sections[] array",
          path: "Report/Layout",
        });
      }
    } catch (err) {
      issues.push({
        severity: "error",
        code: "LAYOUT_NOT_JSON",
        message: `Report/Layout is not valid JSON: ${(err as Error).message}`,
        path: "Report/Layout",
      });
    }
  }

  result.ok = !issues.some((i) => i.severity === "error");
  return result;
}

function validateDataModelSchema(dms: Record<string, unknown>, issues: PbixValidationIssue[]): void {
  const compat = dms["compatibilityLevel"];
  if (typeof compat !== "number" || compat < MIN_COMPAT_LEVEL) {
    issues.push({
      severity: "error",
      code: "DMS_COMPAT_LEVEL",
      message: `compatibilityLevel must be a number >= ${MIN_COMPAT_LEVEL} (got ${JSON.stringify(compat)})`,
      path: "compatibilityLevel",
    });
  }

  const model = dms["model"] as Record<string, unknown> | undefined;
  if (!model || typeof model !== "object") {
    issues.push({
      severity: "error",
      code: "DMS_NO_MODEL",
      message: "DataModelSchema.model is missing",
      path: "model",
    });
    return;
  }

  const tables = model["tables"];
  if (!Array.isArray(tables) || tables.length === 0) {
    issues.push({
      severity: "error",
      code: "DMS_NO_TABLES",
      message: "model.tables[] must contain at least one table",
      path: "model.tables",
    });
  } else {
    tables.forEach((t, i) => validateTable(t, i, issues));
  }

  const expressions = model["expressions"];
  if (expressions !== undefined) {
    if (!Array.isArray(expressions)) {
      issues.push({
        severity: "error",
        code: "DMS_EXPRESSIONS_NOT_ARRAY",
        message: "model.expressions must be an array when present",
        path: "model.expressions",
      });
    } else {
      expressions.forEach((e, i) => validateExpression(e, i, issues));
    }
  }
}

function validateTable(table: unknown, idx: number, issues: PbixValidationIssue[]): void {
  const path = `model.tables[${idx}]`;
  if (!table || typeof table !== "object") {
    issues.push({ severity: "error", code: "TABLE_INVALID", message: `Table at ${path} is not an object`, path });
    return;
  }
  const t = table as Record<string, unknown>;
  if (typeof t["name"] !== "string" || !t["name"]) {
    issues.push({ severity: "error", code: "TABLE_NO_NAME", message: `Table at ${path} has no name`, path });
  }
  const cols = t["columns"];
  if (!Array.isArray(cols) || cols.length === 0) {
    issues.push({
      severity: "error",
      code: "TABLE_NO_COLUMNS",
      message: `Table ${t["name"] ?? `#${idx}`} has no columns`,
      path: `${path}.columns`,
    });
  }
  const partitions = t["partitions"];
  if (!Array.isArray(partitions) || partitions.length === 0) {
    issues.push({
      severity: "error",
      code: "TABLE_NO_PARTITIONS",
      message: `Table ${t["name"] ?? `#${idx}`} has no partitions`,
      path: `${path}.partitions`,
    });
  } else {
    partitions.forEach((p, j) => validatePartition(p, idx, j, issues));
  }
}

function validatePartition(part: unknown, tableIdx: number, partIdx: number, issues: PbixValidationIssue[]): void {
  const path = `model.tables[${tableIdx}].partitions[${partIdx}]`;
  if (!part || typeof part !== "object") {
    issues.push({ severity: "error", code: "PARTITION_INVALID", message: `Partition at ${path} is not an object`, path });
    return;
  }
  const p = part as Record<string, unknown>;
  const source = p["source"] as Record<string, unknown> | undefined;
  if (!source || typeof source !== "object") {
    issues.push({ severity: "error", code: "PARTITION_NO_SOURCE", message: `Partition ${path} has no source`, path: `${path}.source` });
    return;
  }
  if (source["type"] !== "m") {
    issues.push({
      severity: "error",
      code: "PARTITION_SOURCE_TYPE",
      message: `Partition ${path}.source.type must be "m" (got ${JSON.stringify(source["type"])})`,
      path: `${path}.source.type`,
    });
  }
  // PBIX accepts source.expression as either a string (canonical
  // VizShift-emitted shape) or string[] (canonical Power BI Desktop-emitted
  // shape — one entry per line). Validate both.
  const expr = source["expression"];
  let exprText: string | undefined;
  if (typeof expr === "string") {
    exprText = expr;
  } else if (Array.isArray(expr)) {
    if (expr.every((line) => typeof line === "string")) {
      exprText = expr.join("\n");
    } else {
      issues.push({
        severity: "error",
        code: "PARTITION_M_BAD_ARRAY",
        message: `Partition ${path}.source.expression array contains non-string entries`,
        path: `${path}.source.expression`,
      });
      return;
    }
  } else {
    issues.push({
      severity: "error",
      code: "PARTITION_M_BAD_TYPE",
      message: `Partition ${path}.source.expression must be a string or string[] (got ${typeof expr})`,
      path: `${path}.source.expression`,
    });
    return;
  }
  if (!exprText.trim()) {
    issues.push({
      severity: "error",
      code: "PARTITION_EMPTY_M",
      message: `Partition ${path}.source.expression is empty`,
      path: `${path}.source.expression`,
    });
  } else if (!looksLikeMExpression(exprText)) {
    issues.push({
      severity: "error",
      code: "PARTITION_M_MALFORMED",
      message: `Partition ${path}.source.expression does not start with a legal M head (let/shared/section/(/=/#/{)`,
      path: `${path}.source.expression`,
    });
  }
}

function validateExpression(expr: unknown, idx: number, issues: PbixValidationIssue[]): void {
  const path = `model.expressions[${idx}]`;
  if (!expr || typeof expr !== "object") {
    issues.push({ severity: "error", code: "EXPR_INVALID", message: `Expression at ${path} is not an object`, path });
    return;
  }
  const e = expr as Record<string, unknown>;
  if (typeof e["name"] !== "string" || !e["name"]) {
    issues.push({ severity: "error", code: "EXPR_NO_NAME", message: `Expression at ${path} has no name`, path });
  }
  if (e["kind"] !== "m") {
    issues.push({
      severity: "error",
      code: "EXPR_KIND",
      message: `Expression at ${path} kind must be "m" (got ${JSON.stringify(e["kind"])})`,
      path: `${path}.kind`,
    });
  }
  const body = e["expression"];
  if (typeof body === "string") {
    if (!body.trim()) {
      issues.push({ severity: "error", code: "EXPR_EMPTY", message: `Expression ${path} body is empty`, path: `${path}.expression` });
    }
  } else if (Array.isArray(body)) {
    if (body.length === 0 || body.every((line) => typeof line !== "string" || !line.trim())) {
      issues.push({
        severity: "error",
        code: "EXPR_EMPTY",
        message: `Expression ${path} body is empty`,
        path: `${path}.expression`,
      });
    }
  } else {
    issues.push({
      severity: "error",
      code: "EXPR_BODY_TYPE",
      message: `Expression ${path} body must be a string or string[] (got ${typeof body})`,
      path: `${path}.expression`,
    });
  }
}
