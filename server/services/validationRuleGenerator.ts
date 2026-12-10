/**
 * Pure rule-generator for the auto-validation suite (Task #14).
 *
 * Given a converted job and the artifacts produced by the conversion pipeline
 * (data mappings + translated expressions + optional model analysis), emit a
 * deterministic baseline of validation rules:
 *
 *   - 1 × `row_count`        per **fact table** in the model (one fallback
 *                            row_count when no model is available).
 *   - 1 × `aggregation`      per measure-like expression (SUM/AVG/MIN/MAX
 *                            inferred from the original Qlik expression).
 *   - 1 × `aggregation`      per numeric data mapping (default SUM).
 *   - 1 × `distinct_count`   per text-typed data mapping (treated as a
 *                            dimension key).
 *   - 1 × `null_check`       per numeric data mapping (non-nullable heuristic).
 *
 * Each rule is named with a stable `auto:<type>:<target>` prefix so the worker
 * (and the regenerate endpoint) can swap the auto-generated set in place
 * without disturbing any manual rules a user has authored.
 *
 * This function is **pure** — no DB, no IO. The storage layer's
 * `regenerateAutoValidationRules` does the persistence.
 */
import type {
  DataMapping,
  Expression,
  InsertValidationRule,
  ModelAnalysis,
} from "@shared/schema";

/**
 * Lightweight job descriptor — the generator only needs the id and a
 * fallback table name. Avoids leaking the full `ConversionJob` shape (and
 * the `as any` casts that follow) into every caller.
 */
export interface GeneratorJobInfo {
  id: string;
  sourceFileName?: string | null;
  originalFileName?: string | null;
  tableName?: string | null;
}

export interface GenerateValidationRulesInput {
  job: GeneratorJobInfo;
  mappings: DataMapping[];
  expressions: Expression[];
  modelAnalysis?: ModelAnalysis | null;
  /**
   * Explicit list of fact tables in the converted model. When present,
   * `row_count` rules are emitted **per table**. When absent, the
   * generator derives the list from `modelAnalysis.modelStructure.tables`
   * (any table with `kind === "fact"` or `isFact === true`); when neither
   * is available it falls back to a single rule against the inferred
   * primary table.
   */
  factTables?: string[];
}

/**
 * Best-effort extraction of fact-table names from a `ModelAnalysis` row.
 * The `model_structure` column is `unknown` in the schema (it's a
 * persisted JSON blob), so we narrow defensively and skip anything we
 * don't understand. Returns the tables in declaration order, deduped.
 */
export function extractFactTables(modelAnalysis: ModelAnalysis | null | undefined): string[] {
  if (!modelAnalysis) return [];
  const structure = modelAnalysis.modelStructure;
  if (!structure || typeof structure !== "object") return [];
  const tables = (structure as { tables?: unknown }).tables;
  if (!Array.isArray(tables)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const t of tables) {
    if (!t || typeof t !== "object") continue;
    const rec = t as { name?: unknown; tableName?: unknown; kind?: unknown; isFact?: unknown; type?: unknown };
    const name =
      typeof rec.name === "string" ? rec.name :
      typeof rec.tableName === "string" ? rec.tableName : null;
    if (!name) continue;
    const isFact =
      rec.isFact === true ||
      rec.kind === "fact" ||
      rec.type === "fact" ||
      // If the structure doesn't classify tables, assume every named
      // table is fact-table-shaped — better to over-emit row_count
      // checks than to silently skip a real table.
      (rec.isFact === undefined && rec.kind === undefined && rec.type === undefined);
    if (!isFact) continue;
    if (seen.has(name)) continue;
    seen.add(name);
    out.push(name);
  }
  return out;
}

const NUMERIC_TARGET_TYPES = new Set([
  "Int64",
  "Decimal",
  "Double",
  "Number",
]);

const TEXT_TARGET_TYPES = new Set(["Text", "String"]);

/**
 * Heuristic: pick the SQL/DAX aggregation function from a Qlik expression's
 * source. Conservative — anything we can't recognize falls back to SUM.
 */
function inferAggregationFunction(qlikExpression: string): string {
  const e = qlikExpression.toLowerCase();
  if (/\bavg\s*\(/.test(e)) return "AVG";
  if (/\bmin\s*\(/.test(e)) return "MIN";
  if (/\bmax\s*\(/.test(e)) return "MAX";
  if (/\bcount\s*\(/.test(e)) return "COUNT";
  return "SUM";
}

/** Strip non-identifier chars so the name is stable + readable. */
function slug(s: string): string {
  return s.replace(/[^a-zA-Z0-9_]/g, "_").slice(0, 80);
}

/**
 * Generate the baseline auto-validation suite. Output is sorted by
 * `(validationType, fieldName)` so consumers (and snapshot tests) get a
 * stable order regardless of mapping/expression input order.
 */
export function generateValidationRules(
  input: GenerateValidationRulesInput,
): InsertValidationRule[] {
  const { job, mappings, expressions, modelAnalysis } = input;
  const fallbackTable = job.tableName || job.sourceFileName || job.originalFileName || "main";
  const rules: InsertValidationRule[] = [];

  // 1) row_count — one per fact table in the converted model.
  //    Resolution order:
  //      a) caller-supplied `factTables` (worker passes what it parsed);
  //      b) tables extracted from `modelAnalysis.modelStructure`;
  //      c) single fallback table inferred from job/file name.
  //    Empty arrays at (a) and (b) fall through to (c) so we always emit
  //    at least one row_count rule per converted dashboard.
  let factTables: string[] = [];
  if (input.factTables && input.factTables.length > 0) {
    factTables = Array.from(new Set(input.factTables.filter((t) => typeof t === "string" && t.length > 0)));
  } else {
    factTables = extractFactTables(modelAnalysis ?? null);
  }
  if (factTables.length === 0) factTables = [fallbackTable];

  for (const tableName of factTables) {
    rules.push({
      jobId: job.id,
      name: `auto:row_count:${slug(tableName)}`,
      description: `Auto-generated row-count parity check for table "${tableName}".`,
      validationType: "row_count",
      fieldName: tableName,
      aggregationFunction: "COUNT",
      expectedValue: null,
      tolerancePercent: 0,
      isActive: 1,
      priority: 1,
      source: "auto",
    });
  }

  // 2) aggregation — one per measure-like expression. Skip script/variable
  //    expressions (they aren't measures the user reads off a visual).
  const measureTypes = new Set([
    "aggregation",
    "calculated_field",
    "master_item",
  ]);
  const seenExprNames = new Set<string>();
  for (const expr of expressions) {
    if (!measureTypes.has(expr.expressionType)) continue;
    if (seenExprNames.has(expr.name)) continue; // dedup
    seenExprNames.add(expr.name);
    rules.push({
      jobId: job.id,
      name: `auto:aggregation:${slug(expr.name)}`,
      description: `Auto-generated aggregation parity check for measure "${expr.name}".`,
      validationType: "aggregation",
      fieldName: expr.name,
      aggregationFunction: inferAggregationFunction(expr.qlikExpression),
      sourceQuery: expr.qlikExpression,
      targetQuery: expr.daxExpression ?? null,
      expectedValue: null,
      tolerancePercent: 1,
      isActive: 1,
      priority: 2,
      source: "auto",
    });
  }

  // 3) per-mapping rules — distinct_count for text dimensions, aggregation +
  //    null_check for numeric measures. We dedup by targetField.
  const seenTargets = new Set<string>();
  for (const m of mappings) {
    if (seenTargets.has(m.targetField)) continue;
    seenTargets.add(m.targetField);

    if (NUMERIC_TARGET_TYPES.has(m.targetType)) {
      rules.push({
        jobId: job.id,
        name: `auto:aggregation:${slug(m.targetField)}`,
        description: `Auto-generated SUM parity check for numeric field "${m.targetField}".`,
        validationType: "aggregation",
        fieldName: m.targetField,
        aggregationFunction: "SUM",
        expectedValue: null,
        tolerancePercent: 1,
        isActive: 1,
        priority: 3,
        source: "auto",
      });
      rules.push({
        jobId: job.id,
        name: `auto:null_check:${slug(m.targetField)}`,
        description: `Auto-generated null-rate check for numeric field "${m.targetField}".`,
        validationType: "null_check",
        fieldName: m.targetField,
        aggregationFunction: null,
        expectedValue: "0",
        tolerancePercent: 0,
        isActive: 1,
        priority: 4,
        source: "auto",
      });
    } else if (TEXT_TARGET_TYPES.has(m.targetType)) {
      rules.push({
        jobId: job.id,
        name: `auto:distinct_count:${slug(m.targetField)}`,
        description: `Auto-generated distinct-count parity check for dimension "${m.targetField}".`,
        validationType: "distinct_count",
        fieldName: m.targetField,
        aggregationFunction: "DISTINCTCOUNT",
        expectedValue: null,
        tolerancePercent: 0,
        isActive: 1,
        priority: 3,
        source: "auto",
      });
    }
    // DateTime/Duration: no auto rules — date-range checks are out of scope
    // for the baseline (they require sample-period inference); operators add
    // them as `source='manual'` rules.
  }

  // Stable sort: type, then field name.
  rules.sort((a, b) => {
    if (a.validationType !== b.validationType) {
      return a.validationType < b.validationType ? -1 : 1;
    }
    return (a.fieldName ?? "").localeCompare(b.fieldName ?? "");
  });

  return rules;
}
