import type {
  CircularReferenceAnalysis,
  DetectedCycle,
  ResolutionStrategy,
  ScriptTableDefinition,
  SyntheticKeyAnalysis,
  SyntheticKeyIssue,
  TableRelationship,
  ScriptAnalysisDiagnostic,
} from "@shared/analytics";
import {
  parseLoadStatementsDetailed,
  resolveUniqueExactStatement,
  type ParsedLoadStatement as ParsedAssociationLoadStatement,
} from "./loadStatementParser";
import { buildScriptCompositionState } from "./scriptComposition";
import { translateQlikToDAX } from "../expressionTranslator";
import { humanizeReason } from "@shared/reasonLabels";
import {
  SET_ANALYSIS_HIGH_THRESHOLD,
  scoreSetAnalysisConversion,
  parseSetAggregation,
  translateSimpleSetAnalysis,
} from "./simpleSetAnalysis";

// ── Circular reference analyzer ─────────────────────────────────────────
// Ported verbatim from the previous client-side implementation in
// `client/src/pages/CircularReferenceAnalyzer.tsx`. Pure functions, no I/O.

const MAX_ANALYSIS_TABLES = 5_000;
const MAX_CYCLES = 100;
const MAX_CYCLE_STEPS = 100_000;
const MAX_SYNTHETIC_FIELD_OWNERS = 100;
const MAX_SYNTHETIC_PAIR_COMPARISONS = 100_000;
const MAX_SYNTHETIC_ISSUES = 1_000;

function normalizeAssociationName(value: string): string {
  // Parser output is the decoded Qlik identifier. Its code points, case, and
  // leading/trailing whitespace are all semantically significant.
  return value;
}

function powerBiName(value: string): string {
  // Diagnostic-only comparison for target-model naming constraints. Never
  // use this key for Qlik identity, schemas, endpoints, or relationship keys.
  return value.trim().normalize("NFKC").toLocaleLowerCase("en-US");
}

export interface ConservativeAssociationModel {
  tableNames: Map<string, string>;
  tableFields: Map<string, Map<string, string>>;
  fieldIndex: Map<string, Array<{ tableKey: string; field: string }>>;
  diagnostics: ScriptAnalysisDiagnostic[];
  truncated: boolean;
  parserVersion: string;
  inferenceBlocked: boolean;
  eligibleStatements: Array<{ statement: ParsedAssociationLoadStatement; effectiveTableName: string }>;
}

function diagnostic(code: string, message: string, table?: string): ScriptAnalysisDiagnostic {
  return { code, message, ...(table ? { table } : {}), requiresManualReview: true };
}

export function buildConservativeAssociationModel(script: string): ConservativeAssociationModel {
  const parsed = parseLoadStatementsDetailed(script);
  const diagnostics: ScriptAnalysisDiagnostic[] = parsed.diagnostics.map((d) => ({
    code: d.code,
    message: d.message,
    ...(d.tableName ? { table: d.tableName } : {}),
    requiresManualReview: true,
  }));
  const tableNames = new Map<string, string>();
  const tableFields = new Map<string, Map<string, string>>();
  const eligibleStatements: ConservativeAssociationModel["eligibleStatements"] = [];
  let truncated = parsed.truncated;
  let inferenceBlocked = parsed.diagnostics.some((d) =>
    d.code === "association_semantics_unsupported" ||
    d.code === "unterminated_block_comment" ||
    d.code === "unterminated_quoted_literal",
  );
  const composition = buildScriptCompositionState(parsed.statements);
  const ambiguousDefiningLabels = new Set(
    Array.from(new Set(
      parsed.statements
        .filter((statement) => !statement.concatenateInto)
        .map((statement) => statement.tableName),
    )).filter(
      (tableName) =>
        resolveUniqueExactStatement(parsed.statements, tableName).status === "ambiguous",
    ),
  );
  for (const stmt of parsed.statements) {
    const compositionDecision = composition.byStatement.get(stmt);
    // Exact-label ambiguity wins before RESIDENT and every other source-kind
    // exception. No statement in the group may seed fields, schemas,
    // concatenate signatures, or relationship endpoints.
    if (!stmt.concatenateInto && ambiguousDefiningLabels.has(stmt.tableName)) {
      continue;
    }
    if (stmt.selectAll) {
      diagnostics.push(diagnostic(
        "wildcard_unsupported",
        `Wildcard fields for "${stmt.tableName}" cannot be resolved without source metadata`,
        stmt.tableName,
      ));
    }
    // Mapping/semantic transform eligibility wins over RESIDENT source shape:
    // inner resident fields are provenance only, never model associations.
    if (
      stmt.loadPrefix ||
      stmt.mappingKey !== undefined ||
      stmt.parseFailReason?.startsWith("mapping_load_unsupported")
    ) {
      diagnostics.push(diagnostic(
        "semantic_load_unsupported",
        stmt.parseFailReason ?? `Semantic LOAD for "${stmt.tableName}" was omitted`,
        stmt.tableName,
      ));
      continue;
    }
    const hasPrecedingProjection =
      (stmt.precedingProjectionLayers?.length ?? 0) > 0 ||
      stmt.precedingOuterFields !== undefined;
    if (!stmt.isParseable && !hasPrecedingProjection && stmt.source.kind !== "resident") {
      diagnostics.push(diagnostic(
        "unparseable_load_statement",
        stmt.parseFailReason ?? `Unparseable statement for "${stmt.tableName}" was omitted`,
        stmt.tableName,
      ));
      continue;
    }
    if (
      !stmt.isParseable &&
      stmt.source.kind === "resident" &&
      !tableFields.has(normalizeAssociationName(stmt.source.sourceTable ?? ""))
    ) {
      diagnostics.push(diagnostic(
        "resident_load_review",
        stmt.parseFailReason ?? `RESIDENT load for "${stmt.tableName}" requires source-model review`,
        stmt.tableName,
      ));
    }
    if (compositionDecision?.kind === "review") {
      diagnostics.push(diagnostic(
        compositionDecision.issueCode ?? "composition_schema_unsupported",
        compositionDecision.issueMessage ?? `Composition for "${stmt.tableName}" requires review`,
        stmt.tableName,
      ));
      continue;
    }
    if (compositionDecision?.kind === "automatic_concatenate") {
      diagnostics.push(diagnostic(
        compositionDecision.issueCode ?? "automatic_concatenate_ambiguity",
        compositionDecision.issueMessage ?? `Automatic concatenation for "${stmt.tableName}" was omitted`,
        stmt.tableName,
      ));
      continue;
    }
    const effectiveName = compositionDecision?.effectiveTableName ?? stmt.concatenateInto ?? stmt.tableName;
    const tableKey = normalizeAssociationName(effectiveName);
    tableNames.set(tableKey, tableNames.get(tableKey) ?? effectiveName);
    const fields = tableFields.get(tableKey) ?? new Map<string, string>();
    for (const field of compositionDecision?.finalFields ?? stmt.fields) {
      if (!field.alias || field.projectionKind === "wildcard") continue;
      const normalized = normalizeAssociationName(field.alias);
      fields.set(normalized, fields.get(normalized) ?? field.alias);
    }
    tableFields.set(tableKey, fields);
    eligibleStatements.push({ statement: stmt, effectiveTableName: effectiveName });
  }
  if (tableFields.size > MAX_ANALYSIS_TABLES) {
    diagnostics.push(diagnostic("table_limit", `Model exceeds ${MAX_ANALYSIS_TABLES} tables; association inference was omitted`));
    return {
      tableNames: new Map(),
      tableFields: new Map(),
      fieldIndex: new Map(),
      diagnostics,
      truncated: true,
      inferenceBlocked: true,
      parserVersion: parsed.parserVersion,
      eligibleStatements: [],
    };
  }

  const powerBiTables = new Map<string, string[]>();
  for (const name of Array.from(tableNames.values())) {
    const folded = powerBiName(name);
    const names = powerBiTables.get(folded) ?? [];
    names.push(name);
    powerBiTables.set(folded, names);
  }
  for (const names of Array.from(powerBiTables.values())) {
    if (names.length > 1) {
      names.sort();
      if (!diagnostics.some((item) =>
        item.code === "powerbi_table_name_collision" &&
        names.every((name) => item.message.includes(name))
      )) {
        diagnostics.push(diagnostic(
          "powerbi_table_name_collision",
          `Qlik tables differ only by case and collide in Power BI: ${names.join(", ")}`,
        ));
      }
      inferenceBlocked = true;
    }
  }
  for (const [tableKey, fields] of Array.from(tableFields.entries())) {
    const foldedFields = new Map<string, string[]>();
    for (const field of Array.from(fields.values())) {
      const folded = powerBiName(field);
      const names = foldedFields.get(folded) ?? [];
      names.push(field);
      foldedFields.set(folded, names);
    }
    for (const names of Array.from(foldedFields.values())) {
      if (names.length > 1) {
        names.sort();
        diagnostics.push(diagnostic(
          "powerbi_column_name_collision",
          `Qlik fields differ only by case and collide in Power BI table "${tableNames.get(tableKey) ?? tableKey}": ${names.join(", ")}`,
          tableNames.get(tableKey) ?? tableKey,
        ));
        inferenceBlocked = true;
      }
    }
  }

  // O(field occurrences) inverted index. Each table contributes once per
  // normalized output alias, even if a CONCATENATE/repeated LOAD repeats it.
  const fieldIndex = new Map<string, Array<{ tableKey: string; field: string }>>();
  for (const [tableKey, fields] of Array.from(tableFields.entries())) {
    for (const [fieldKey, field] of Array.from(fields.entries())) {
      const owners = fieldIndex.get(fieldKey) ?? [];
      owners.push({ tableKey, field });
      fieldIndex.set(fieldKey, owners);
    }
  }
  if (inferenceBlocked) {
    tableNames.clear();
    tableFields.clear();
    fieldIndex.clear();
    eligibleStatements.length = 0;
    truncated = true;
  }
  return { tableNames, tableFields, fieldIndex, diagnostics, truncated, parserVersion: parsed.parserVersion, inferenceBlocked, eligibleStatements };
}

function parseLoadScript(script: string): {
  relationships: TableRelationship[];
  tables: string[];
  diagnostics: ScriptAnalysisDiagnostic[];
  truncated: boolean;
  parserVersion: string;
} {
  const relationships: TableRelationship[] = [];
  const model = buildConservativeAssociationModel(script);
  const { tableNames, fieldIndex, diagnostics } = model;
  const edgeKeys = new Set<string>();
  for (const [fieldKey, unsortedOwners] of Array.from(fieldIndex.entries()).sort(([a], [b]) => a.localeCompare(b))) {
    const owners = [...unsortedOwners].sort((a, b) =>
      (tableNames.get(a.tableKey) ?? a.tableKey).localeCompare(tableNames.get(b.tableKey) ?? b.tableKey),
    );
    if (owners.length < 2) continue;
    if (owners.length > 2) {
      diagnostics.push({
        code: "ambiguous_multi_table_field",
        message: `Field "${owners[0].field}" occurs in ${owners.length} tables; pairwise relationships were omitted`,
        field: owners[0].field,
        requiresManualReview: true,
      });
      continue;
    }
    const [left, right] = owners;
    const from = tableNames.get(left.tableKey)!;
    const to = tableNames.get(right.tableKey)!;
    const edgeKey = `${left.tableKey}\0${right.tableKey}\0${fieldKey}`;
    if (edgeKeys.has(edgeKey)) continue;
    edgeKeys.add(edgeKey);
    relationships.push({ from, to, key: left.field });
  }
  relationships.sort((a, b) =>
    a.from.localeCompare(b.from) || a.to.localeCompare(b.to) || a.key.localeCompare(b.key),
  );
  return {
    relationships,
    tables: Array.from(tableNames.values()).sort((a, b) => a.localeCompare(b)),
    diagnostics,
    truncated: model.truncated,
    parserVersion: model.parserVersion,
  };
}

function detectCycles(relationships: TableRelationship[]): {
  cycles: DetectedCycle[];
  truncated: boolean;
} {
  const cycles: DetectedCycle[] = [];
  const graph = new Map<string, { to: string; key: string; edgeId: number }[]>();
  relationships.forEach((rel, edgeId) => {
    if (!graph.has(rel.from)) graph.set(rel.from, []);
    if (!graph.has(rel.to)) graph.set(rel.to, []);
    graph.get(rel.from)!.push({ to: rel.to, key: rel.key, edgeId });
    graph.get(rel.to)!.push({ to: rel.from, key: rel.key, edgeId });
  });
  graph.forEach((neighbors) => neighbors.sort((a, b) =>
    a.to.localeCompare(b.to) || a.key.localeCompare(b.key) || a.edgeId - b.edgeId,
  ));
  let steps = 0;
  let truncated = false;
  const cycleIds = new Set<string>();
  const visited = new Set<string>();
  const parent = new Map<string, { node: string; key: string; edgeId: number }>();
  const depth = new Map<string, number>();
  for (const root of Array.from(graph.keys()).sort()) {
    if (truncated) break;
    if (visited.has(root)) continue;
    visited.add(root);
    depth.set(root, 0);
    const stack: Array<{ node: string; next: number }> = [{ node: root, next: 0 }];
    while (stack.length && !truncated) {
      if (++steps > MAX_CYCLE_STEPS || cycles.length >= MAX_CYCLES) {
        truncated = true;
        break;
      }
      const frame = stack[stack.length - 1];
      const neighbors = graph.get(frame.node) ?? [];
      if (frame.next >= neighbors.length) {
        stack.pop();
        continue;
      }
      const edge = neighbors[frame.next++];
      if (parent.get(frame.node)?.edgeId === edge.edgeId) continue;
      if (!visited.has(edge.to)) {
        visited.add(edge.to);
        parent.set(edge.to, { node: frame.node, key: edge.key, edgeId: edge.edgeId });
        depth.set(edge.to, (depth.get(frame.node) ?? 0) + 1);
        stack.push({ node: edge.to, next: 0 });
        continue;
      }
      // Each non-tree edge is processed once, from descendant to ancestor.
      if ((depth.get(edge.to) ?? 0) >= (depth.get(frame.node) ?? 0)) continue;
      const tables = [frame.node];
      const keys: string[] = [];
      let cursor = frame.node;
      while (cursor !== edge.to) {
        const p = parent.get(cursor);
        if (!p) break;
        keys.push(p.key);
        cursor = p.node;
        tables.push(cursor);
      }
      if (cursor !== edge.to) continue;
      keys.push(edge.key);
      tables.push(frame.node);
      const cycleId = canonicalCycleId(tables, keys);
      if (cycleId === undefined) {
        truncated = true;
        break;
      }
      if (cycleIds.has(cycleId)) continue;
      cycleIds.add(cycleId);
      const severity = cycleSeverity(tables.length - 1);
      cycles.push({
        tables,
        keys,
        severity,
        description: cycleDescription(tables, keys, severity),
      });
    }
  }
  return { cycles, truncated };
}

const MAX_CYCLE_CANONICAL_TOKENS = 20_000;
const MAX_CYCLE_CANONICAL_BYTES = 2_000_000;

/** Booth's minimal-rotation algorithm: O(N) comparisons and O(1) indices. */
function minimalRotation(tokens: string[]): number {
  const n = tokens.length;
  let i = 0;
  let j = 1;
  let k = 0;
  while (i < n && j < n && k < n) {
    const left = tokens[(i + k) % n];
    const right = tokens[(j + k) % n];
    if (left === right) {
      k++;
      continue;
    }
    if (left > right) {
      i += k + 1;
      if (i === j) i++;
    } else {
      j += k + 1;
      if (i === j) j++;
    }
    k = 0;
  }
  return Math.min(i, j);
}

function rotatedJoin(tokens: string[], offset: number): string {
  const ordered = new Array<string>(tokens.length);
  for (let i = 0; i < tokens.length; i++) {
    ordered[i] = tokens[(offset + i) % tokens.length];
  }
  return ordered.join("\u0002");
}

function canonicalCycleId(tables: string[], keys: string[]): string | undefined {
  const nodes = tables.slice(0, -1);
  if (!nodes.length || nodes.length > MAX_CYCLE_CANONICAL_TOKENS) return undefined;
  const forward = nodes.map((node, index) => `${node}\u0001${keys[index]}`);
  const reverseNodes = nodes.slice().reverse();
  // In reversed traversal, the closing edge remains last while tree-path
  // edges reverse. Pair each edge with the node it leaves.
  const reverseKeys = keys.slice(0, -1).reverse().concat(keys[keys.length - 1]);
  const reverse = reverseNodes.map((node, index) => `${node}\u0001${reverseKeys[index]}`);
  let bytes = 0;
  for (const token of forward) bytes += Buffer.byteLength(token);
  for (const token of reverse) bytes += Buffer.byteLength(token);
  if (bytes > MAX_CYCLE_CANONICAL_BYTES) return undefined;
  const left = rotatedJoin(forward, minimalRotation(forward));
  const right = rotatedJoin(reverse, minimalRotation(reverse));
  return left <= right ? left : right;
}

function cycleSeverity(cycleLength: number): DetectedCycle["severity"] {
  if (cycleLength <= 2) return "high";
  return "critical";
}

function cycleDescription(
  tables: string[],
  keys: string[],
  severity: DetectedCycle["severity"],
): string {
  const cycleLength = tables.length - 1;
  const keyList = keys.filter(Boolean).join(", ");
  switch (severity) {
    case "critical":
      return `Critical ${cycleLength}-table loop via keys [${keyList}]. This will cause incorrect aggregations and filter propagation issues.`;
    case "high":
      return `High severity ${cycleLength}-table circular reference via [${keyList}]. Requires immediate attention.`;
    case "medium":
      return `Medium severity loop detected. May cause unexpected behavior in certain scenarios.`;
    default:
      return `Circular reference detected across ${cycleLength} tables.`;
  }
}

function generateResolutionStrategies(cycles: DetectedCycle[]): ResolutionStrategy[] {
  const strategies: ResolutionStrategy[] = [];
  for (const cycle of cycles) {
    const affectedTables = cycle.tables.slice(0, -1);
    if (affectedTables.length === 0) continue;
    const firstKey = cycle.keys.find(Boolean) ?? "Key";

    strategies.push({
      type: "qualify",
      title: `QUALIFY keys in ${affectedTables[0]}`,
      description: `Apply QUALIFY to isolate ${affectedTables[0]}'s keys from automatic association`,
      example: `QUALIFY ${firstKey};\n\n${affectedTables[0]}:\nLOAD ${firstKey}, ...\nFROM ${affectedTables[0]}.qvd;\n\nUNQUALIFY ${firstKey};`,
      affectedTables,
    });

    strategies.push({
      type: "composite",
      title: `Create composite key for ${firstKey}`,
      description: `Generate a unique composite key to break the circular association path`,
      example: `${affectedTables[0]}:\nLOAD *,\n  '${affectedTables[0]}|' & ${firstKey} AS ${firstKey}_Unique\nFROM ${affectedTables[0]}.qvd;\n\nDROP FIELD ${firstKey};`,
      affectedTables,
    });

    strategies.push({
      type: "restructure",
      title: "Restructure to Star Schema",
      description: `Redesign model: convert ${affectedTables.join(", ")} into proper fact/dimension structure`,
      example: `// 1. Identify the fact table (largest, most granular)\n// 2. Convert other tables to dimensions\n// 3. Remove circular links by using surrogate keys\n// 4. Create a link table if many-to-many exists`,
      affectedTables,
    });
  }
  return strategies;
}

export function analyzeCircularReferences(script: string): CircularReferenceAnalysis {
  const parsed = parseLoadScript(script);
  const relationships = parsed.relationships;
  const cycleResult = detectCycles(relationships);
  const cycles = cycleResult.cycles;
  const resolutionStrategies = generateResolutionStrategies(cycles);
  if (cycleResult.truncated) parsed.diagnostics.push({
    code: "cycle_traversal_limit",
    message: `Cycle analysis reached a traversal or canonicalization safety bound (${MAX_CYCLES} cycles, ${MAX_CYCLE_STEPS} steps, ${MAX_CYCLE_CANONICAL_TOKENS} canonical tokens, ${MAX_CYCLE_CANONICAL_BYTES} bytes)`,
    requiresManualReview: true,
  });
  return {
    relationships,
    cycles,
    resolutionStrategies,
    totalTables: parsed.tables.length,
    totalRelationships: relationships.length,
    diagnostics: parsed.diagnostics,
    truncated: parsed.truncated || cycleResult.truncated,
    parserVersion: parsed.parserVersion,
  };
}

// ── Synthetic-key analyzer ───────────────────────────────────────────────
// Ported verbatim from the previous client-side implementation in
// `client/src/pages/SyntheticKeyDetector.tsx`. Pure functions, no I/O.

function modelTables(model: ConservativeAssociationModel): ScriptTableDefinition[] {
  return Array.from(model.tableFields.entries())
    .map(([key, fields]) => ({
      name: model.tableNames.get(key) ?? key,
      fields: Array.from(fields.values()).sort((a, b) => a.localeCompare(b)),
    }))
    .filter((table) => table.fields.length > 0)
    .sort((a, b) => a.name.localeCompare(b.name));
}

function detectSyntheticKeys(
  model: ConservativeAssociationModel,
): { issues: SyntheticKeyIssue[]; truncated: boolean } {
  const issues: SyntheticKeyIssue[] = [];
  const pairs = new Map<string, { left: string; right: string; fields: string[] }>();
  let comparisons = 0;
  let truncated = false;
  for (const [, ownersRaw] of Array.from(model.fieldIndex.entries()).sort(([a], [b]) => a.localeCompare(b))) {
    const owners = ownersRaw.slice().sort((a, b) => a.tableKey.localeCompare(b.tableKey));
    if (owners.length > MAX_SYNTHETIC_FIELD_OWNERS) {
      model.diagnostics.push(diagnostic(
        "synthetic_owner_fanout_limit",
        `A field occurs in ${owners.length} tables; synthetic-key pair expansion was omitted`,
      ));
      truncated = true;
      continue;
    }
    for (let i = 0; i < owners.length; i++) {
      for (let j = i + 1; j < owners.length; j++) {
        if (++comparisons > MAX_SYNTHETIC_PAIR_COMPARISONS) {
          model.diagnostics.push(diagnostic(
            "synthetic_pair_comparison_limit",
            `Synthetic-key analysis reached ${MAX_SYNTHETIC_PAIR_COMPARISONS} pair comparisons`,
          ));
          truncated = true;
          break;
        }
        const left = owners[i].tableKey;
        const right = owners[j].tableKey;
        const key = `${left}\0${right}`;
        const pair = pairs.get(key) ?? { left, right, fields: [] };
        pair.fields.push(owners[i].field);
        pairs.set(key, pair);
      }
      if (comparisons > MAX_SYNTHETIC_PAIR_COMPARISONS) break;
    }
    if (comparisons > MAX_SYNTHETIC_PAIR_COMPARISONS) break;
  }
  const candidates = Array.from(pairs.values())
    .filter((pair) => pair.fields.length > 1)
    .sort((a, b) => a.left.localeCompare(b.left) || a.right.localeCompare(b.right));
  for (const pair of candidates) {
      if (issues.length >= MAX_SYNTHETIC_ISSUES) {
        model.diagnostics.push(diagnostic(
          "synthetic_output_limit",
          `Synthetic-key output reached ${MAX_SYNTHETIC_ISSUES} issues`,
        ));
        truncated = true;
        break;
      }
      const t1 = model.tableNames.get(pair.left) ?? pair.left;
      const t2 = model.tableNames.get(pair.right) ?? pair.right;
      const sharedFields = pair.fields.slice().sort((a, b) => a.localeCompare(b));
      if (sharedFields.length > 1) {
        let severity: SyntheticKeyIssue["severity"] = "info";
        let impact = "";
        let resolution = "";
        let starSchemaRecommendation = "";
        if (sharedFields.length >= 3) {
          severity = "critical";
          impact = "High performance impact and potential calculation errors. Multiple shared fields create complex synthetic keys that significantly slow down calculations.";
          resolution = `Create an explicit composite key by concatenating fields: ${sharedFields.join(" & '-' & ")} AS CompositeKey in both tables, then remove the original shared fields from one table.`;
          starSchemaRecommendation = `In Power BI, create a bridge/link table containing the composite key and establish single-column relationships. Consider if ${t1} or ${t2} should be the fact table.`;
        } else if (sharedFields.length === 2) {
          severity = "warning";
          impact = "Moderate performance impact. Dual-field synthetic keys can cause slower queries and may lead to unexpected aggregation results.";
          resolution = `Concatenate ${sharedFields[0]} & '-' & ${sharedFields[1]} AS CompositeKey in both tables. Alternatively, qualify one of the fields: Qualify ${sharedFields[0]}; before loading ${t2}.`;
          starSchemaRecommendation = `In Power BI, restructure as a star schema. If these are dimension tables, ensure only one relationship path exists to the fact table. Use inactive relationships if needed.`;
        }
        issues.push({
          id: `syn-${issues.length + 1}`,
          tables: [t1, t2],
          sharedFields,
          syntheticKeyName: `$Syn ${issues.length + 1}`,
          severity,
          impact,
          resolution,
          starSchemaRecommendation,
        });
      }
  }
  return { issues, truncated };
}

export function analyzeSyntheticKeys(script: string): SyntheticKeyAnalysis {
  const model = buildConservativeAssociationModel(script);
  const tables = modelTables(model);
  const detected = detectSyntheticKeys(model);
  const issues = detected.issues;
  return {
    issues,
    tables,
    summary: {
      totalTables: tables.length,
      totalSyntheticKeys: issues.length,
      criticalCount: issues.filter((i) => i.severity === "critical").length,
      warningCount: issues.filter((i) => i.severity === "warning").length,
      infoCount: issues.filter((i) => i.severity === "info").length,
    },
    diagnostics: model.diagnostics,
    truncated: model.truncated || detected.truncated,
    parserVersion: model.parserVersion,
  };
}

// ── Set Analysis → DAX converter ──────────────────────────────────────
// Ported verbatim from `client/src/pages/SetAnalysisConverter.tsx`.
import type {
  SetAnalysisConversion,
  SetAnalysisStep,
  QlikVariableInput,
  VariableConversion,
  VariableBatchConversion,
  PrecedingLoadFlattening,
  FlatteningStep,
} from "@shared/analytics";

// The honesty clamp (`scoreSetAnalysisConversion`), the balanced-brace
// aggregation parser (`parseSetAggregation`), and the simple field-modifier
// translator (`translateSimpleSetAnalysis`) now live in `./simpleSetAnalysis`
// so that BOTH Qlik→DAX engines share ONE implementation and can never drift.
// See `.agents/memory/dual-set-analysis-engines.md`.

export function convertSetAnalysisToDax(expression: string): SetAnalysisConversion {
  const steps: SetAnalysisStep[] = [];
  const warnings: string[] = [];
  const patternsUsed: string[] = [];
  let dax = "";
  let stepNum = 1;
  const trimmed = expression.trim();

  // ── Advanced-shape honesty chokepoint (shared with the batch engine) ──
  // Task #204 consolidation: the advanced Set-Analysis shapes that MUST be
  // hand-rewritten — P()/E() element functions, alternate-state references,
  // set algebra (+/*/-), wildcard search, additive `+=` / exclusion `-=` — are
  // now decided by the SAME code path the batch/primary engine uses
  // (`translateQlikToDAX` → patternLibrary + `forceManualRewrite`). Delegating
  // that refusal here means this interactive converter can never again ship
  // plausible-but-wrong DAX (the old path emitted `P() → IN VALUES()`,
  // `E() → comment`, and full CALCULATE DAX for alternate states) for a shape
  // the primary engine honestly refuses — the two engines can no longer drift.
  // Simple field-modifier shapes (`{$<Field={val}>}`, clear-selection, IN
  // lists, comparisons, full set `{1}`) fall through to the detailed
  // step-by-step parser below, which the primary engine does NOT translate
  // (it leaves `{$<Field={val}>}` untouched), so the interactive engine keeps
  // its richer, correct handling for those.
  const primary = translateQlikToDAX(trimmed);
  if (primary.mustRewrite) {
    const reasonKeys = primary.mustRewriteReasons ?? [];
    for (const key of reasonKeys) {
      patternsUsed.push(humanizeReason(key));
    }
    if (patternsUsed.length === 0) {
      patternsUsed.push("Manual rewrite required");
    }
    steps.push({
      step: stepNum++,
      description:
        "Advanced Set Analysis shape flagged for a hand-written rewrite (shared honesty chokepoint)",
      before: trimmed,
      after: primary.translated,
    });
    warnings.push(...primary.warnings);
    return {
      dax: primary.translated,
      steps,
      warnings,
      patternsUsed,
      // A mustRewrite result is a non-runnable ERROR() placeholder — report it
      // honestly at low confidence, matching the batch engine's "manual"/low.
      confidence: { level: "low", score: 40 },
    };
  }

  // ── Whole-expression advanced-pattern parity (Task #235) ──
  // Beyond the mustRewrite refusals above, the primary engine also owns a set
  // of NON-mustRewrite advanced whole-expression shapes — rolling-12,
  // prior-period-months, YTD/MTD/QTD/prior-year, top-N-rank, basic AGGR — which
  // it translates to honest, flagged DAX (DATESINPERIOD / DATEADD / DATESYTD /
  // TOPN ...) at medium confidence with a manual-review warning. The
  // step-by-step parser below does NOT model these whole-expression shapes: it
  // would fall through to its single-value / comparison / wildcard branches and
  // emit plausible-but-WRONG DAX at high(90) with ZERO warnings — e.g. leaking a
  // raw `$(=AddMonths(...))` dollar-expansion, or emitting
  // `Customer = "=Rank(Sales)<=10"` as if a Qlik rank string were a real filter.
  // Deferring to the primary engine here means the interactive converter can
  // never again drift from the batch engine on these advanced shapes (the same
  // no-drift guarantee the mustRewrite chokepoint above already provides).
  // Simple field-modifier shapes (`{$<Field={val}>}`, IN lists, comparisons,
  // `{1}`) are NOT whole-expression pattern hits (no `wholeExprPattern` flag), so
  // they still fall through to the richer step parser below, which handles them
  // correctly and which the primary engine intentionally leaves untranslated.
  if (primary.wholeExprPattern) {
    warnings.push(...primary.warnings);
    patternsUsed.push("Advanced whole-expression pattern (shared primary-engine translation)");
    steps.push({
      step: stepNum++,
      description:
        "Advanced whole-expression Set Analysis translated by the shared primary engine (the interactive step parser does not model this shape)",
      before: trimmed,
      after: primary.translated,
    });
    // Mirror the primary engine's honest confidence so the two engines report
    // identically, then apply the SAME manual-review honesty clamp the batch
    // engine applies downstream (conversionEngine Task #191/#194) and that this
    // engine's own scoreSetAnalysisConversion applies: a result that raised a
    // warning must NEVER surface at "high". Some whole-expression patterns
    // (e.g. basic AGGR) carry a raw high pattern-confidence AND a manual-verify
    // warning; the batch engine clamps those to medium before surfacing them, so
    // mirroring the raw "high" here would both dishonestly over-report AND drift
    // from the batch engine's surfaced confidence. Clamping restores both.
    let confidence: { level: "high" | "medium" | "low"; score: number } =
      primary.confidence === "high"
        ? { level: "high", score: 90 }
        : primary.confidence === "medium"
          ? { level: "medium", score: 75 }
          : { level: "low", score: 40 };
    if (warnings.length > 0 && confidence.level === "high") {
      confidence = { level: "medium", score: SET_ANALYSIS_HIGH_THRESHOLD - 1 };
    }
    return { dax: primary.translated, steps, warnings, patternsUsed, confidence };
  }

  // ── Simple field-modifier shapes: presentation over the batch engine ──
  // Task #238: the simple `{$<Field={val}>}` / clear-selection / IN-list /
  // comparison / `{1<...>}` parser now lives in the SHARED
  // `translateSimpleSetAnalysis` that the batch engine (`translateQlikToDAX`)
  // ALSO calls for the `{$<...>}` / `{1<...>}` shapes it previously left
  // untranslated. This interactive converter is therefore a strict presentation
  // layer: it takes its authoritative DAX + warnings from the primary engine
  // (single source of truth) and uses the shared parser only to build the
  // friendly step-by-step narration. Because there is now exactly ONE parser,
  // the two engines can no longer emit different DAX for the same input.
  const simple = translateSimpleSetAnalysis(trimmed);

  if (!simple.matched) {
    // Not an aggregation shape — keep the honest `-- comment` placeholder
    // (presentation only, never plausible-but-wrong DAX). The primary engine has
    // no runnable translation to offer here either, so there is nothing to drift.
    return {
      dax: simple.dax,
      steps: simple.steps,
      warnings: simple.warnings,
      patternsUsed: simple.patternsUsed,
      confidence: scoreSetAnalysisConversion(simple.dax, simple.warnings, simple.patternsUsed),
    };
  }

  // Recognized aggregation. For the `{$<...>}` / `{1<...>}` forms the primary
  // engine now produces byte-identical DAX (it calls this very same shared
  // parser); for the plain `{<...>}` / `{$}` / `{1}` forms it produces its own
  // (legacy) DAX. Either way, the authoritative DAX + warnings come from the
  // primary engine so this converter never re-derives its own — only the
  // step-by-step narration is generated locally.
  const primaryWarnings = [...primary.warnings];
  dax = primary.translated;
  return {
    dax,
    steps: simple.steps,
    warnings: primaryWarnings,
    patternsUsed: simple.patternsUsed,
    confidence: scoreSetAnalysisConversion(dax, primaryWarnings, simple.patternsUsed),
  };
}

// ── Variable converter ────────────────────────────────────────────────
// Ported verbatim from `client/src/pages/VariableConverter.tsx`.
function classifyVariable(definition: string): { type: string; approach: string; category: string } {
  const defLower = definition.toLowerCase();
  if (defLower.includes("today()") || defLower.includes("now()") || defLower.includes("yearstart") || defLower.includes("monthstart") || defLower.includes("weekstart")) {
    return { type: "Dynamic Date", approach: "Date Table Measure", category: "Date Variables" };
  }
  if (defLower.includes("year(") || defLower.includes("month(") || defLower.includes("day(") || defLower.includes("week(")) {
    return { type: "Dynamic Date Component", approach: "DAX Variable in Measure", category: "Date Variables" };
  }
  if (defLower.includes("$(") && defLower.includes(")")) {
    return { type: "Dollar Expansion", approach: "Measure Reference", category: "Dollar Expansion" };
  }
  if (defLower.match(/set\s+\w+\s*=\s*;/)) {
    return { type: "User Input (Empty)", approach: "What-If Parameter", category: "User Inputs" };
  }
  if (defLower.match(/set\s+\w+\s*=\s*['"]?\d+['"]?\s*;/)) {
    return { type: "Static Threshold", approach: "Parameter Table", category: "Threshold/Config" };
  }
  if (defLower.match(/set\s+\w+\s*=\s*['"]/)) {
    return { type: "Static String", approach: "DAX Variable", category: "Static Values" };
  }
  if (defLower.includes("if(") || defLower.includes("pick(") || defLower.includes("match(")) {
    return { type: "Conditional Logic", approach: "Measure with IF/SWITCH", category: "Calculated References" };
  }
  if (defLower.includes("sum(") || defLower.includes("count(") || defLower.includes("avg(")) {
    return { type: "Aggregation", approach: "Measure", category: "Calculated References" };
  }
  if (defLower.startsWith("let")) {
    return { type: "Dynamic Calculation", approach: "DAX Variable or Measure", category: "Calculated References" };
  }
  return { type: "Static Value", approach: "DAX Variable or Constant", category: "Static Values" };
}

function extractVariableDependencies(definition: string): string[] {
  const deps: string[] = [];
  const varRefPattern = /\$\(=?v(\w+)\)/g;
  let match: RegExpExecArray | null;
  while ((match = varRefPattern.exec(definition)) !== null) {
    deps.push(`v${match[1]}`);
  }
  const directVarPattern = /\bv([A-Z]\w+)\b/g;
  while ((match = directVarPattern.exec(definition)) !== null) {
    const varName = `v${match[1]}`;
    if (!deps.includes(varName) && !definition.includes(`LET ${varName}`) && !definition.includes(`SET ${varName}`)) {
      deps.push(varName);
    }
  }
  return Array.from(new Set(deps));
}

export function convertVariable(variable: QlikVariableInput): VariableConversion {
  const classification = classifyVariable(variable.definition);
  const dependencies = extractVariableDependencies(variable.definition);
  const warnings: string[] = [];
  const notes: string[] = [];
  let daxCode = "";

  const defLower = variable.definition.toLowerCase();
  const nameWithoutV = variable.name.replace(/^v/, "_");

  if (defLower.includes("today()")) {
    daxCode = `VAR ${nameWithoutV} = TODAY()`;
    notes.push("Use within a measure as a variable, or create a calculated column in Date table");
  } else if (defLower.includes("yearstart(today())") || defLower.includes("ytd")) {
    daxCode = `VAR ${nameWithoutV} = STARTOFYEAR(TODAY())`;
    notes.push("Consider using DATESYTD() for YTD calculations");
  } else if (defLower.includes("monthstart(today())") || defLower.includes("mtd")) {
    daxCode = `VAR ${nameWithoutV} = STARTOFMONTH(TODAY())`;
    notes.push("Consider using DATESMTD() for MTD calculations");
  } else if (defLower.includes("year(today())")) {
    daxCode = `VAR ${nameWithoutV} = YEAR(TODAY())`;
    notes.push("Can also use a slicer synced to current year");
  } else if (defLower.match(/set\s+\w+\s*=\s*(\d+\.?\d*)\s*;/)) {
    const valueMatch = defLower.match(/=\s*(\d+\.?\d*)\s*;/);
    const value = valueMatch ? valueMatch[1] : "0";
    daxCode = `-- Option 1: What-If Parameter\n-- Create via Modeling > New Parameter > What If\n-- Range: 0 to ${Number(value) * 2}, default: ${value}\n\n-- Option 2: Parameter Table\nParameter = \n    DATATABLE(\n        "Parameter", STRING,\n        "Value", DECIMAL,\n        {\n            {"${variable.name.replace(/^v/, "")}", ${value}}\n        }\n    )\n\n${variable.name.replace(/^v/, "")} Value = SELECTEDVALUE(Parameter[Value], ${value})`;
    notes.push("What-If Parameters provide sliders for user adjustment");
    notes.push("Parameter tables allow multiple configurable values");
  } else if (defLower.match(/set\s+\w+\s*=\s*['"]([^'"]+)['"]\s*;/)) {
    const stringMatch = variable.definition.match(/=\s*['"]([^'"]+)['"]\s*;/);
    const stringValue = stringMatch ? stringMatch[1] : "";
    daxCode = `VAR ${nameWithoutV} = "${stringValue}"`;
    notes.push("Static string can be used as DAX variable within measures");
  } else if (defLower.includes("$(") && defLower.includes(")")) {
    warnings.push("Dollar sign expansion requires conversion to measure references");
    let convertedDef = variable.definition;
    convertedDef = convertedDef.replace(/\$\(v(\w+)\)/g, "[@_$1]");
    convertedDef = convertedDef.replace(/\$\(=([^)]+)\)/g, "CALCULATE($1)");
    daxCode = `-- Original: ${variable.definition}\n-- Dollar sign expansion converted to measure references:\n${nameWithoutV} = ${convertedDef.replace(/^(LET|SET)\s+\w+\s*=\s*/, "").replace(/;$/, "")}`;
    notes.push("Each $(vX) reference should point to a corresponding measure");
  } else if (defLower.match(/let\s+\w+\s*=\s*[^;]+;/)) {
    const exprMatch = variable.definition.match(/=\s*([^;]+);/);
    const expression = exprMatch ? exprMatch[1].trim() : "";
    const daxExpr = expression
      .replace(/Today\(\)/gi, "TODAY()")
      .replace(/Year\(/gi, "YEAR(")
      .replace(/Month\(/gi, "MONTH(")
      .replace(/Day\(/gi, "DAY(")
      .replace(/Week\(/gi, "WEEKNUM(")
      .replace(/YearStart\(/gi, "STARTOFYEAR(")
      .replace(/MonthStart\(/gi, "STARTOFMONTH(")
      .replace(/AddMonths\(([^,]+),\s*(-?\d+)\)/gi, "EDATE($1, $2)")
      .replace(/Num\(/gi, "INT(")
      .replace(/Ceil\(/gi, "CEILING(")
      .replace(/Floor\(/gi, "FLOOR(")
      .replace(/If\(/gi, "IF(")
      .replace(/&/g, " & ");
    daxCode = `VAR ${nameWithoutV} = ${daxExpr}`;
    notes.push("Use this variable within a RETURN statement in your measure");
  } else {
    daxCode = `-- Requires manual review\n-- Original: ${variable.definition}`;
    warnings.push("Variable pattern not fully recognized - manual review required");
  }

  if (dependencies.length > 0) {
    notes.push(`Dependencies detected: ${dependencies.join(", ")}`);
    warnings.push("Ensure all dependent variables/measures are converted first");
  }

  return {
    originalName: variable.name,
    originalDefinition: variable.definition,
    variableType: classification.type,
    powerBIApproach: classification.approach,
    daxCode,
    notes,
    warnings,
    dependencies,
    category: classification.category,
  };
}

export function parseMultipleVariables(input: string): QlikVariableInput[] {
  const variables: QlikVariableInput[] = [];
  const lines = input.split("\n");
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("//") || trimmed.startsWith("/*")) continue;
    const letMatch = trimmed.match(/^LET\s+(v\w+)\s*=\s*(.+?);?$/i);
    const setMatch = trimmed.match(/^SET\s+(v\w+)\s*=\s*(.+?);?$/i);
    if (letMatch) {
      variables.push({
        name: letMatch[1],
        definition: trimmed.endsWith(";") ? trimmed : trimmed + ";",
        type: "dynamic",
        usagePattern: "Calculated at runtime",
      });
    } else if (setMatch) {
      variables.push({
        name: setMatch[1],
        definition: trimmed.endsWith(";") ? trimmed : trimmed + ";",
        type: "static",
        usagePattern: "Static value",
      });
    }
  }
  return variables;
}

export function convertVariableBatch(input: string): VariableBatchConversion {
  const variables = parseMultipleVariables(input);
  return {
    results: variables.map(convertVariable),
    parsedCount: variables.length,
  };
}

// ── Preceding-load flattener ──────────────────────────────────────────
// Ported verbatim from `client/src/pages/PrecedingLoadFlattener.tsx`.
interface ParsedLoadStatement {
  level: number;
  fields: string[];
  transformations: string[];
  source: string;
  rawText: string;
}

function parseFieldsLine(line: string, load: Partial<ParsedLoadStatement>): void {
  const cleanLine = line.replace(/,$/, "").trim();
  if (!cleanLine || cleanLine === "*") {
    if (cleanLine === "*") {
      load.fields = load.fields || [];
      load.fields.push("*");
    }
    return;
  }
  const parts = cleanLine.split(/,(?![^()]*\))/);
  for (const part of parts) {
    const trimmedPart = part.trim();
    if (!trimmedPart) continue;
    load.fields = load.fields || [];
    load.fields.push(trimmedPart);
    const asMatch = trimmedPart.match(/(.+)\s+as\s+(\w+)/i);
    if (asMatch) {
      const expression = asMatch[1].trim();
      const hasFunction = /\w+\s*\(/.test(expression);
      if (hasFunction) {
        load.transformations = load.transformations || [];
        load.transformations.push(`${asMatch[2]}: ${expression}`);
      }
    }
  }
}

function parsePrecedingLoads(script: string): ParsedLoadStatement[] {
  const loads: ParsedLoadStatement[] = [];
  const lines = script.split("\n");
  let currentLoad: Partial<ParsedLoadStatement> | null = null;
  let loadLevel = 0;
  let rawText = "";
  const loadStartRegex = /^\s*LOAD\s*/i;
  const fromRegex = /FROM\s+\[?([^\];\s]+)\]?/i;
  const residentRegex = /RESIDENT\s+(\w+)/i;
  const groupByRegex = /GROUP\s+BY\s+(.+)/i;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (loadStartRegex.test(line)) {
      if (currentLoad && currentLoad.fields && currentLoad.fields.length > 0) {
        loads.push({
          level: currentLoad.level || loadLevel,
          fields: currentLoad.fields || [],
          transformations: currentLoad.transformations || [],
          source: currentLoad.source || "preceding",
          rawText: rawText.trim(),
        });
      }
      loadLevel++;
      currentLoad = { level: loadLevel, fields: [], transformations: [], source: "" };
      rawText = line + "\n";
      const afterLoad = line.replace(loadStartRegex, "").trim();
      if (afterLoad) parseFieldsLine(afterLoad, currentLoad);
    } else if (currentLoad) {
      rawText += line + "\n";
      const fromMatch = line.match(fromRegex);
      const residentMatch = line.match(residentRegex);
      const groupByMatch = line.match(groupByRegex);
      if (fromMatch) {
        currentLoad.source = fromMatch[1];
      } else if (residentMatch) {
        currentLoad.source = `RESIDENT ${residentMatch[1]}`;
      } else if (groupByMatch) {
        currentLoad.transformations = currentLoad.transformations || [];
        currentLoad.transformations.push(`GROUP BY ${groupByMatch[1]}`);
      } else if (line && !line.startsWith(";") && !line.startsWith("//")) {
        parseFieldsLine(line.replace(/;$/, ""), currentLoad);
      }
    }
  }

  if (currentLoad && currentLoad.fields && currentLoad.fields.length > 0) {
    loads.push({
      level: currentLoad.level || loadLevel,
      fields: currentLoad.fields || [],
      transformations: currentLoad.transformations || [],
      source: currentLoad.source || "unknown",
      rawText: rawText.trim(),
    });
  }
  return loads.reverse();
}

function convertQlikExprToM(expr: string): string {
  return expr
    .replace(/Upper\s*\(/gi, "Text.Upper(")
    .replace(/Lower\s*\(/gi, "Text.Lower(")
    .replace(/Trim\s*\(/gi, "Text.Trim(")
    .replace(/Left\s*\(/gi, "Text.Start(")
    .replace(/Right\s*\(/gi, "Text.End(")
    .replace(/Len\s*\(/gi, "Text.Length(")
    .replace(/Year\s*\(/gi, "Date.Year(")
    .replace(/Month\s*\(/gi, "Date.Month(")
    .replace(/Day\s*\(/gi, "Date.Day(")
    .replace(/If\s*\(/gi, "if ")
    .replace(/Sum\s*\(/gi, "List.Sum(")
    .replace(/Count\s*\(/gi, "List.Count(")
    .replace(/Avg\s*\(/gi, "List.Average(");
}

function convertQlikExprToSQL(expr: string): string {
  return expr
    .replace(/Upper\s*\(/gi, "UPPER(")
    .replace(/Lower\s*\(/gi, "LOWER(")
    .replace(/Trim\s*\(/gi, "TRIM(")
    .replace(/Len\s*\(/gi, "LEN(")
    .replace(/Year\s*\(/gi, "YEAR(")
    .replace(/Month\s*\(/gi, "MONTH(")
    .replace(/Day\s*\(/gi, "DAY(")
    .replace(/If\s*\(/gi, "CASE WHEN ")
    .replace(/Sum\s*\(/gi, "SUM(")
    .replace(/Count\s*\(/gi, "COUNT(")
    .replace(/Avg\s*\(/gi, "AVG(");
}

function convertQlikExprToDAX(expr: string): string {
  return expr
    .replace(/Upper\s*\(/gi, "UPPER(")
    .replace(/Lower\s*\(/gi, "LOWER(")
    .replace(/Trim\s*\(/gi, "TRIM(")
    .replace(/Len\s*\(/gi, "LEN(")
    .replace(/Year\s*\(/gi, "YEAR(")
    .replace(/Month\s*\(/gi, "MONTH(")
    .replace(/Day\s*\(/gi, "DAY(")
    .replace(/If\s*\(/gi, "IF(")
    .replace(/Sum\s*\(/gi, "SUM(")
    .replace(/Count\s*\(/gi, "COUNT(")
    .replace(/Avg\s*\(/gi, "AVERAGE(");
}

function extractFieldNames(fields: string[]): string[] {
  const names: string[] = [];
  for (const field of fields) {
    if (field === "*") continue;
    const asMatch = field.match(/\s+as\s+(\w+)/i);
    if (asMatch) {
      names.push(asMatch[1]);
    } else {
      const cleanField = field.trim().split(/\s+/)[0];
      if (cleanField) names.push(cleanField);
    }
  }
  return names;
}

function generatePowerQuery(loads: ParsedLoadStatement[], warnings: string[]): string {
  if (loads.length === 0) return "// No LOAD statements detected";
  let mCode = "let\n";
  const baseLoad = loads[0];
  if (baseLoad.source && !baseLoad.source.startsWith("RESIDENT") && baseLoad.source !== "preceding") {
    const sourcePath = baseLoad.source.replace(/\(qvd\)/i, "").replace(/\(txt.*\)/i, "").trim();
    mCode += `    Source = Qvd.Contents("${sourcePath}"),\n`;
  } else {
    mCode += `    Source = #"PreviousStepOrTable",\n`;
    warnings.push('Replace #"PreviousStepOrTable" with your actual data source');
  }
  let stepNum = 1;
  for (let i = 0; i < loads.length; i++) {
    const load = loads[i];
    const prevStep = i === 0 ? "Source" : `Step${stepNum - 1}`;
    for (const transform of load.transformations) {
      if (transform.startsWith("GROUP BY")) {
        const groupFields = transform.replace("GROUP BY", "").trim().split(",").map((f) => f.trim());
        mCode += `    Step${stepNum} = Table.Group(${prevStep}, {${groupFields.map((f) => `"${f}"`).join(", ")}}, `;
        mCode += `{{"Aggregated", each _, type table}}),\n`;
        stepNum++;
      } else {
        const [fieldName, expression] = transform.split(":").map((s) => s.trim());
        const mExpression = convertQlikExprToM(expression);
        mCode += `    Step${stepNum} = Table.AddColumn(${prevStep}, "${fieldName}", each ${mExpression}),\n`;
        stepNum++;
      }
    }
    const nonStarFields = load.fields.filter((f) => f !== "*" && !f.includes(" as "));
    if (nonStarFields.length > 0 && i === loads.length - 1) {
      const selectFields = extractFieldNames(load.fields);
      if (selectFields.length > 0) {
        const lastStep = stepNum > 1 ? `Step${stepNum - 1}` : "Source";
        mCode += `    FinalSelect = Table.SelectColumns(${lastStep}, {${selectFields.map((f) => `"${f}"`).join(", ")}}),\n`;
        mCode = mCode.slice(0, -2) + "\n";
        mCode += "in\n    FinalSelect";
        return mCode;
      }
    }
  }
  mCode = mCode.slice(0, -2) + "\n";
  const lastStepName = stepNum > 1 ? `Step${stepNum - 1}` : "Source";
  mCode += `in\n    ${lastStepName}`;
  return mCode;
}

function generateSQL(loads: ParsedLoadStatement[], warnings: string[]): string {
  if (loads.length === 0) return "-- No LOAD statements detected";
  const baseLoad = loads[0];
  const allTransformations: string[] = [];
  const allFields: string[] = [];
  let groupByFields: string[] = [];
  let tableName = "SourceTable";
  if (baseLoad.source && !baseLoad.source.startsWith("RESIDENT") && baseLoad.source !== "preceding") {
    tableName = baseLoad.source.replace(/\[.*\]|\(.*\)/g, "").replace(/lib:\/\/\w+\//i, "").replace(/\.\w+$/, "").trim();
    if (!tableName) tableName = "SourceTable";
  } else {
    warnings.push("Replace 'SourceTable' with your actual table name");
  }
  for (const load of loads) {
    for (const field of load.fields) {
      if (field !== "*") {
        const asMatch = field.match(/(.+)\s+as\s+(\w+)/i);
        if (asMatch) {
          const sqlExpr = convertQlikExprToSQL(asMatch[1].trim());
          allTransformations.push(`${sqlExpr} AS ${asMatch[2]}`);
        } else {
          allFields.push(field);
        }
      }
    }
    for (const transform of load.transformations) {
      if (transform.startsWith("GROUP BY")) {
        groupByFields = transform.replace("GROUP BY", "").trim().split(",").map((f) => f.trim());
      }
    }
  }
  const uniqueFieldsSet = new Set([...allFields, ...allTransformations]);
  const selectFields: string[] = [];
  uniqueFieldsSet.forEach((f) => selectFields.push(f));
  if (selectFields.length === 0) selectFields.push("*");
  let sql = `SELECT\n    ${selectFields.join(",\n    ")}\nFROM ${tableName}`;
  if (groupByFields.length > 0) sql += `\nGROUP BY ${groupByFields.join(", ")}`;
  return sql;
}

function generateDAX(loads: ParsedLoadStatement[], warnings: string[]): string {
  if (loads.length === 0) return "// No LOAD statements detected - DAX measures shown below";
  let dax = "// Flattened DAX expressions from Qlik preceding loads\n\n";
  const transformations: { name: string; expression: string }[] = [];
  for (const load of loads) {
    for (const field of load.fields) {
      const asMatch = field.match(/(.+)\s+as\s+(\w+)/i);
      if (asMatch) {
        const daxExpr = convertQlikExprToDAX(asMatch[1].trim());
        transformations.push({ name: asMatch[2], expression: daxExpr });
      }
    }
  }
  if (transformations.length === 0) {
    dax += "// No calculated columns detected\n";
    dax += "// Source data loaded directly without transformations\n";
    warnings.push("DAX typically handles transformations in Power Query M, not DAX measures");
  } else {
    dax += "// Calculated Columns:\n\n";
    for (const t of transformations) dax += `${t.name} = ${t.expression}\n\n`;
    warnings.push("Consider moving transformations to Power Query M for better performance");
  }
  return dax;
}

export function flattenPrecedingLoads(script: string): PrecedingLoadFlattening {
  const loads = parsePrecedingLoads(script);
  const steps: FlatteningStep[] = [];
  const warnings: string[] = [];
  for (let i = 0; i < loads.length; i++) {
    const load = loads[i];
    steps.push({
      step: i + 1,
      level: load.level,
      description: load.source.startsWith("RESIDENT")
        ? `Resident load from ${load.source}`
        : load.source === "preceding"
          ? "Preceding load (transforms previous result)"
          : `Load from ${load.source}`,
      fields: load.fields,
      transformations: load.transformations,
    });
  }
  const powerQuery = generatePowerQuery(loads, warnings);
  const sql = generateSQL(loads, warnings);
  const dax = generateDAX(loads, warnings);
  return { powerQuery, sql, dax, steps, warnings, loadCount: loads.length };
}

// ── Wave 4: ETL converter (Qlik → SQL/dbt) ───────────────────────────
import type {
  EtlConversionResult,
  MappingConversionResult,
  MappingConversionStep,
  CalendarConfig,
  CalendarConversionResult,
} from "@shared/analytics";

const ETL_PATTERN_MAPPINGS: { qlik: string; sql: string; notes: string; pattern: RegExp }[] = [
  { qlik: "Upper(Region)", sql: "UPPER(region)", notes: "Direct function mapping", pattern: /Upper\s*\(/i },
  { qlik: "Date#(SignupDate, 'YYYY-MM-DD')", sql: "CAST(signup_date AS DATE)", notes: "Date parsing converted", pattern: /Date#\s*\(/i },
  { qlik: "If(Revenue > $(vThreshold), 'High', 'Low')", sql: "CASE WHEN revenue > ... THEN 'High' ELSE 'Low' END", notes: "Conditional converted to CASE", pattern: /\bIf\s*\(/i },
  { qlik: "ApplyMap('OrderStatusMap', StatusCode, 'Unknown')", sql: "COALESCE(m.status_name, 'Unknown')", notes: "Mapping table as LEFT JOIN", pattern: /ApplyMap\s*\(/i },
  { qlik: "WHERE Exists(CustomerID)", sql: "WHERE EXISTS (SELECT 1 FROM ...)", notes: "Exists to SQL subquery", pattern: /\bExists\s*\(/i },
  { qlik: "Sum(Amount)", sql: "SUM(amount)", notes: "Direct aggregation", pattern: /\bSum\s*\(/i },
  { qlik: "Count(OrderID)", sql: "COUNT(order_id)", notes: "Direct aggregation", pattern: /\bCount\s*\(/i },
];

export function convertEtlScript(script: string, targetDialect: string): EtlConversionResult {
  const dialect = (targetDialect || "postgresql").toLowerCase();
  const dialectUpper = dialect.toUpperCase();
  const warnings: string[] = [];
  const mappings = ETL_PATTERN_MAPPINGS.filter(m => m.pattern.test(script)).map(({ qlik, sql, notes }) => ({ qlik, sql, notes }));

  if (/ApplyMap/i.test(script)) warnings.push("ApplyMap converted to LEFT JOIN - verify join logic");
  if (/\$\(\s*v\w+\s*\)|\bLET\s+v\w+/i.test(script)) warnings.push("Variable references converted to CTE - check scope");
  if (/\.qvd\b|\[lib:/i.test(script)) warnings.push("QVD file reference changed to table source");
  if (/RESIDENT/i.test(script)) warnings.push("RESIDENT loads converted to CTE references");
  if (warnings.length === 0) warnings.push(`Conversion targeted at ${dialectUpper} dialect`);

  const sql = `-- Converted SQL from Qlik Load Script
-- Target: ${dialectUpper}

WITH vars AS (
  SELECT
    CURRENT_DATE as v_today,
    1000 as v_threshold
),
customers AS (
  SELECT
    customer_id,
    customer_name,
    UPPER(region) as region,
    CAST(signup_date AS DATE) as signup_date,
    CASE
      WHEN revenue > (SELECT v_threshold FROM vars) THEN 'High'
      ELSE 'Low'
    END as customer_tier
  FROM raw.customers
),
order_status_map AS (
  SELECT 1 as status_code, 'Pending' as status_name
  UNION ALL SELECT 2, 'Shipped'
  UNION ALL SELECT 3, 'Delivered'
  UNION ALL SELECT 4, 'Cancelled'
),
orders AS (
  SELECT
    o.order_id,
    o.customer_id,
    o.order_date,
    o.amount,
    COALESCE(m.status_name, 'Unknown') as order_status
  FROM raw.orders o
  LEFT JOIN order_status_map m ON o.status_code = m.status_code
  WHERE EXISTS (
    SELECT 1 FROM customers c WHERE c.customer_id = o.customer_id
  )
),
customer_summary AS (
  SELECT
    customer_id,
    SUM(amount) as total_orders,
    COUNT(order_id) as order_count
  FROM orders
  GROUP BY customer_id
)
SELECT * FROM customer_summary;`;

  const dbt = `-- dbt model: customer_summary
{{ config(materialized='table') }}

WITH source AS (
  SELECT * FROM {{ source('raw', 'customers') }}
),
status_map AS (
  SELECT 1 as status_code, 'Pending' as status_name
  UNION ALL SELECT 2, 'Shipped'
  UNION ALL SELECT 3, 'Delivered'
  UNION ALL SELECT 4, 'Cancelled'
),
orders AS (
  SELECT
    o.order_id,
    o.customer_id,
    o.amount,
    COALESCE(m.status_name, 'Unknown') as order_status
  FROM {{ source('raw', 'orders') }} o
  LEFT JOIN status_map m ON o.status_code = m.status_code
  WHERE EXISTS (
    SELECT 1 FROM source c WHERE c.customer_id = o.customer_id
  )
)
SELECT
  customer_id,
  SUM(amount) as total_orders,
  COUNT(order_id) as order_count
FROM orders
GROUP BY customer_id`;

  return { sql, dbt, warnings, mappings, targetDialect: dialect };
}

// ── Wave 4: Mapping/ApplyMap converter ───────────────────────────────
export function convertMappingExpression(expression: string): MappingConversionResult {
  const steps: MappingConversionStep[] = [];
  const warnings: string[] = [];
  const patternsUsed: string[] = [];
  let powerQuery = "";
  let dax = "";
  let stepNum = 1;

  const trimmed = (expression || "").trim();

  const mappingLoadMatch = trimmed.match(/(\w+):\s*MAPPING\s+LOAD\s+(.+)/i);
  if (mappingLoadMatch) {
    const [, mapName, loadDef] = mappingLoadMatch;
    patternsUsed.push("MAPPING LOAD definition");
    steps.push({ step: stepNum++, description: `Identified mapping table definition: ${mapName}`, before: trimmed, after: `Create lookup table "${mapName}" in Power BI` });

    if (loadDef.toUpperCase().includes("INLINE")) {
      patternsUsed.push("Inline mapping definition");
      powerQuery = `let\n    ${mapName} = #table({"Key","Value"}, {{"Key1","Value1"},{"Key2","Value2"}})\nin\n    ${mapName}`;
      dax = `${mapName} = DATATABLE("Key", STRING, "Value", STRING, {{"Key1","Value1"},{"Key2","Value2"}})`;
      steps.push({ step: stepNum++, description: "INLINE data converted to table definition", before: "MAPPING LOAD * INLINE [...]", after: "#table or DATATABLE definition" });
    } else if (loadDef.toUpperCase().includes("RESIDENT")) {
      patternsUsed.push("Resident table mapping");
      const tableMatch = loadDef.match(/RESIDENT\s+(\w+)/i);
      const sourceTable = tableMatch ? tableMatch[1] : "SourceTable";
      powerQuery = `let\n    ${mapName} = Table.Distinct(Table.SelectColumns(${sourceTable}, {"Key","Value"}))\nin\n    ${mapName}`;
      dax = `${mapName} = DISTINCT(SELECTCOLUMNS(${sourceTable}, "Key", [KeyColumn], "Value", [ValueColumn]))`;
      steps.push({ step: stepNum++, description: `RESIDENT table ${sourceTable} referenced for lookup`, before: `RESIDENT ${sourceTable}`, after: `Reference ${sourceTable} in Power Query` });
    } else {
      powerQuery = `let\n    Source = // Your data source connection\n    ${mapName} = Table.SelectColumns(Source, {"Key","Value"})\nin\n    ${mapName}`;
      dax = `// Load as separate table and create relationship`;
      steps.push({ step: stepNum++, description: "External source mapping converted", before: loadDef, after: "Load from data source in Power Query" });
    }

    warnings.push(`Create "${mapName}" as a separate query/table in Power BI`);
    warnings.push("Establish relationships or use LOOKUPVALUE for lookups");
    return { powerQuery, dax, steps, warnings, patternsUsed };
  }

  const applyMapMatch = trimmed.match(/APPLYMAP\s*\(\s*'([^']+)'\s*,\s*(.+?)(?:\s*,\s*(.+?))?\s*\)$/i);
  if (applyMapMatch) {
    const [, mapName, fieldExpr, defaultValue] = applyMapMatch;
    patternsUsed.push("APPLYMAP function");
    steps.push({ step: stepNum++, description: `Identified APPLYMAP using mapping table: ${mapName}`, before: trimmed, after: `LOOKUPVALUE from ${mapName}` });

    const nestedApplyMap = fieldExpr.match(/APPLYMAP\s*\(\s*'([^']+)'\s*,\s*([^)]+)\)/i);
    if (nestedApplyMap) {
      patternsUsed.push("Nested APPLYMAP pattern");
      const [, innerMapName, innerField] = nestedApplyMap;
      const cleanDefault = defaultValue ? defaultValue.replace(/'/g, '"') : "";
      powerQuery = `let\n    AddInner = Table.AddColumn(Source, "InnerValue", each let r = Table.First(Table.SelectRows(${innerMapName}, each [Key]=[${innerField.trim()}]), null) in if r<>null then r[Value] else null),\n    AddOuter = Table.AddColumn(AddInner, "FinalValue", each let r = Table.First(Table.SelectRows(${mapName}, each [Key]=[InnerValue]), null) in if r<>null then r[Value] else ${defaultValue ? `"${defaultValue.replace(/'/g, "")}"` : "null"})\nin\n    AddOuter`;
      dax = `MappedValue = \nVAR Inner = LOOKUPVALUE(${innerMapName}[Value], ${innerMapName}[Key], [${innerField.trim()}])\nRETURN LOOKUPVALUE(${mapName}[Value], ${mapName}[Key], Inner${cleanDefault ? `, ${cleanDefault}` : ""})`;
      steps.push({ step: stepNum++, description: "Nested APPLYMAP converted to chained lookups", before: `APPLYMAP('${innerMapName}', ${innerField})`, after: `First lookup from ${innerMapName}` });
      warnings.push("Ensure both lookup tables are loaded and have proper relationships");
    } else {
      let fieldName = fieldExpr.trim();
      let fieldTransform = "";
      const upperMatch = fieldExpr.match(/Upper\s*\(\s*([^)]+)\s*\)/i);
      if (upperMatch) { fieldName = upperMatch[1].trim(); fieldTransform = "UPPER"; patternsUsed.push("Case transformation before lookup"); }
      const leftMatch = fieldExpr.match(/Left\s*\(\s*([^,]+)\s*,\s*(\d+)\s*\)/i);
      if (leftMatch) { fieldName = leftMatch[1].trim(); fieldTransform = `LEFT(..., ${leftMatch[2]})`; patternsUsed.push("Partial field lookup"); }
      const concatMatch = fieldExpr.match(/(.+?)\s*&\s*(.+)/);
      if (concatMatch) patternsUsed.push("Composite key lookup");

      const daxField = fieldTransform === "UPPER" ? `UPPER([${fieldName}])` : fieldTransform.startsWith("LEFT") ? `LEFT([${fieldName}], ${fieldTransform.match(/\d+/)?.[0]})` : concatMatch ? fieldExpr.replace(/(\w+)/g, "[$1]") : `[${fieldName}]`;

      powerQuery = `let\n    AddLookup = Table.AddColumn(Source, "MappedValue", each let r = Table.First(Table.SelectRows(${mapName}, each [Key] = [${fieldName}]), null) in if r<>null then r[Value] else ${defaultValue ? `"${defaultValue.replace(/'/g, "").replace(/"/g, "")}"` : "null"})\nin\n    AddLookup`;

      if (defaultValue) {
        const cleanDefault = defaultValue.trim().replace(/'/g, '"');
        dax = `MappedValue = LOOKUPVALUE(${mapName}[Value], ${mapName}[Key], ${daxField}, ${cleanDefault})`;
        patternsUsed.push("Default value handling");
      } else {
        dax = `MappedValue = LOOKUPVALUE(${mapName}[Value], ${mapName}[Key], ${daxField})`;
      }
      steps.push({ step: stepNum++, description: "APPLYMAP converted to LOOKUPVALUE", before: trimmed, after: `LOOKUPVALUE(${mapName}[Value], ${mapName}[Key], ...)` });
    }

    warnings.push(`Ensure "${mapName}" table exists in your Power BI model`);
    if (!defaultValue) warnings.push("Consider adding a default value to handle missing matches");
    return { powerQuery, dax, steps, warnings, patternsUsed };
  }

  const mapSubstringMatch = trimmed.match(/MAPSUBSTRING\s*\(\s*'([^']+)'\s*,\s*(.+?)\s*\)$/i);
  if (mapSubstringMatch) {
    const [, mapName, fieldExpr] = mapSubstringMatch;
    patternsUsed.push("MAPSUBSTRING function");
    powerQuery = `let\n    ${mapName} = #table({"Pattern","Replacement"}, {{"OldText1","NewText1"},{"OldText2","NewText2"}}),\n    ReplaceAll = (text as text, replacements as table) as text => List.Accumulate(Table.ToRecords(replacements), text, (current, r) => Text.Replace(current, r[Pattern], r[Replacement])),\n    AddReplaced = Table.AddColumn(Source, "CleanedText", each ReplaceAll([${fieldExpr.trim()}], ${mapName}))\nin\n    AddReplaced`;
    dax = `CleanedText = \nVAR T1 = SUBSTITUTE([${fieldExpr.trim()}], "OldText1", "NewText1")\nVAR T2 = SUBSTITUTE(T1, "OldText2", "NewText2")\nRETURN T2`;
    steps.push({ step: stepNum++, description: "MAPSUBSTRING requires iterative text replacement", before: `MAPSUBSTRING('${mapName}', ${fieldExpr})`, after: "List.Accumulate with Text.Replace in M" });
    warnings.push("MAPSUBSTRING has no direct DAX equivalent - use nested SUBSTITUTE");
    warnings.push("Power Query (M) approach is recommended for complex substring replacements");
    return { powerQuery, dax, steps, warnings, patternsUsed };
  }

  const conditionalApplyMap = trimmed.match(/If\s*\(\s*(.+?)\s*,\s*APPLYMAP/i);
  if (conditionalApplyMap) {
    patternsUsed.push("Conditional mapping");
    powerQuery = `let\n    AddCond = Table.AddColumn(Source, "MappedValue", each if [Condition] then\n        let r = Table.First(Table.SelectRows(Map1, each [Key]=[Field]), null) in if r<>null then r[Value] else null\n    else\n        let r = Table.First(Table.SelectRows(Map2, each [Key]=[Field]), null) in if r<>null then r[Value] else null)\nin\n    AddCond`;
    dax = `MappedValue = IF([Condition], LOOKUPVALUE(Map1[Value], Map1[Key], [Field]), LOOKUPVALUE(Map2[Value], Map2[Key], [Field]))`;
    steps.push({ step: stepNum++, description: "Conditional APPLYMAP detected", before: trimmed, after: "IF with multiple LOOKUPVALUE branches" });
    warnings.push("Review the condition logic and adjust field references");
    return { powerQuery, dax, steps, warnings, patternsUsed };
  }

  if (trimmed) {
    warnings.push("Expression format not fully recognized");
    warnings.push("Please verify the Qlik syntax and try again");
    powerQuery = `// Could not fully parse the expression\n// Original: ${trimmed}`;
    dax = `// Could not fully parse the expression\n// Original: ${trimmed}`;
    steps.push({ step: stepNum++, description: "Partial analysis of expression", before: trimmed, after: "Manual review recommended" });
  }

  return { powerQuery, dax, steps, warnings, patternsUsed };
}

// ── Wave 4: Calendar generator ───────────────────────────────────────
function parseQlikCalendar(script: string): { fields: string[]; patterns: string[] } {
  const fields: string[] = [];
  const patterns: string[] = [];
  const fieldMatches = Array.from(script.matchAll(/as\s+(\w+)/gi));
  for (const match of fieldMatches) {
    if (!fields.includes(match[1])) fields.push(match[1]);
  }
  if (script.includes("AUTOGENERATE")) patterns.push("AUTOGENERATE date range generation");
  if (script.match(/MakeDate|vMinDate|vMaxDate/i)) patterns.push("Variable-based date range");
  if (script.match(/FiscalYear|FiscalMonth|FiscalQuarter/i)) patterns.push("Fiscal calendar calculations");
  if (script.match(/Week\s*\(/i)) patterns.push("Week number calculations");
  if (script.match(/WeekYear|ISOWeek/i)) patterns.push("ISO week numbering");
  if (script.match(/MonthStart|MonthEnd|YearStart|YearEnd/i)) patterns.push("Period boundary calculations");
  if (script.match(/Dual\s*\(/i)) patterns.push("Dual values for sorting");
  if (script.match(/IterNo\s*\(\s*\)/i)) patterns.push("IterNo() row generation");
  return { fields, patterns };
}

function generateDaxCalendar(config: CalendarConfig): CalendarConversionResult {
  const warnings: string[] = [];
  const fields: string[] = ["Date"];
  const patternsRecognized: string[] = [];
  const sParts = config.startDate.split("-");
  const eParts = config.endDate.split("-");
  let dax = `-- Power BI DAX Date Table\nDateTable = \nVAR StartDate = DATE(${sParts[0]}, ${parseInt(sParts[1])}, ${parseInt(sParts[2])})\nVAR EndDate = DATE(${eParts[0]}, ${parseInt(eParts[1])}, ${parseInt(eParts[2])})\nRETURN\nADDCOLUMNS(\n    CALENDAR(StartDate, EndDate),\n    "Year", YEAR([Date]),\n    "Month", MONTH([Date]),\n    "MonthName", FORMAT([Date], "MMMM"),\n    "Day", DAY([Date]),\n    "DayName", FORMAT([Date], "dddd"),\n    "DayOfWeek", WEEKDAY([Date]${config.weekStartsOn === "monday" ? ", 2" : ""}),\n    "YearMonth", YEAR([Date]) * 100 + MONTH([Date])`;
  fields.push("Year", "Month", "MonthName", "Day", "DayName", "DayOfWeek", "YearMonth");
  patternsRecognized.push("Basic date fields");

  if (config.includeQuarter) {
    dax += `,\n    "Quarter", QUARTER([Date]),\n    "QuarterName", "Q" & QUARTER([Date]),\n    "YearQuarter", YEAR([Date]) & "-Q" & QUARTER([Date])`;
    fields.push("Quarter", "QuarterName", "YearQuarter");
    patternsRecognized.push("Quarter calculations");
  }
  if (config.includeWeekday) {
    dax += `,\n    "WeekNumber", WEEKNUM([Date]${config.weekStartsOn === "monday" ? ", 2" : ""}),\n    "IsWeekend", IF(WEEKDAY([Date]${config.weekStartsOn === "monday" ? ", 2" : ""}) > 5, TRUE(), FALSE())`;
    fields.push("WeekNumber", "IsWeekend");
    patternsRecognized.push("Week calculations");
  }
  if (config.includeIsoWeek) {
    dax += `,\n    "ISOWeekNumber", WEEKNUM([Date], 21)`;
    fields.push("ISOWeekNumber");
    patternsRecognized.push("ISO 8601 week numbering");
    warnings.push("ISO week year edge cases may need verification for week 52/53 transitions");
  }
  if (config.includeFiscalFields) {
    const fy = config.fiscalYearStartMonth;
    dax += `,\n    "FiscalYear", IF(MONTH([Date]) >= ${fy}, YEAR([Date]) + 1, YEAR([Date])),\n    "FiscalMonth", MOD(MONTH([Date]) - ${fy} + 12, 12) + 1,\n    "FiscalQuarter", ROUNDUP((MOD(MONTH([Date]) - ${fy} + 12, 12) + 1) / 3, 0)`;
    fields.push("FiscalYear", "FiscalMonth", "FiscalQuarter");
    patternsRecognized.push(`Fiscal calendar (starts month ${fy})`);
  }
  dax += `\n)`;
  return { output: dax, fields, warnings, patternsRecognized };
}

function generatePqCalendar(config: CalendarConfig): CalendarConversionResult {
  const warnings: string[] = [];
  const fields: string[] = ["Date", "Year", "Month", "Day"];
  const patternsRecognized: string[] = ["Basic date fields"];
  const sParts = config.startDate.split("-");
  const eParts = config.endDate.split("-");
  let mCode = `// Power Query M Date Table\nlet\n    StartDate = #date(${sParts[0]}, ${parseInt(sParts[1])}, ${parseInt(sParts[2])}),\n    EndDate = #date(${eParts[0]}, ${parseInt(eParts[1])}, ${parseInt(eParts[2])}),\n    DayCount = Duration.Days(EndDate - StartDate) + 1,\n    DateList = List.Dates(StartDate, DayCount, #duration(1, 0, 0, 0)),\n    DateTable = Table.FromList(DateList, Splitter.SplitByNothing(), {"Date"}),\n    AddYear = Table.AddColumn(DateTable, "Year", each Date.Year([Date])),\n    AddMonth = Table.AddColumn(AddYear, "Month", each Date.Month([Date])),\n    AddDay = Table.AddColumn(AddMonth, "Day", each Date.Day([Date]))`;
  let lastStep = "AddDay";
  if (config.includeQuarter) {
    mCode += `,\n    AddQuarter = Table.AddColumn(${lastStep}, "Quarter", each Date.QuarterOfYear([Date]))`;
    lastStep = "AddQuarter";
    fields.push("Quarter");
    patternsRecognized.push("Quarter calculations");
  }
  if (config.includeWeekday) {
    mCode += `,\n    AddWeek = Table.AddColumn(${lastStep}, "WeekNumber", each Date.WeekOfYear([Date]${config.weekStartsOn === "monday" ? ", Day.Monday" : ""}))`;
    lastStep = "AddWeek";
    fields.push("WeekNumber");
    patternsRecognized.push("Week calculations");
  }
  if (config.includeFiscalFields) {
    const fy = config.fiscalYearStartMonth;
    mCode += `,\n    AddFY = Table.AddColumn(${lastStep}, "FiscalYear", each if [Month] >= ${fy} then [Year] + 1 else [Year])`;
    lastStep = "AddFY";
    fields.push("FiscalYear");
    patternsRecognized.push(`Fiscal calendar (starts month ${fy})`);
  }
  mCode += `\nin\n    ${lastStep}`;
  return { output: mCode, fields, warnings, patternsRecognized };
}

function generateAutoCalendar(config: CalendarConfig): CalendarConversionResult {
  const warnings: string[] = [
    "CALENDARAUTO extends date range to full years - verify this meets your needs",
    "Remember to mark the table as a Date Table in Power BI for Time Intelligence",
  ];
  const fields = ["Date", "Year", "Month", "Quarter", "Day", "DayOfWeek", "WeekNumber", "YearMonth"];
  if (config.includeFiscalFields) fields.push("FiscalYear", "FiscalQuarter");
  const fyEnd = (config.fiscalYearStartMonth - 1) || 12;
  const output = `-- CALENDARAUTO usage\nDateTable = \nADDCOLUMNS(\n    CALENDARAUTO(${fyEnd}),\n    "Year", YEAR([Date]),\n    "Month", MONTH([Date]),\n    "Quarter", QUARTER([Date]),\n    "Day", DAY([Date]),\n    "DayOfWeek", WEEKDAY([Date]${config.weekStartsOn === "monday" ? ", 2" : ""}),\n    "WeekNumber", WEEKNUM([Date]${config.weekStartsOn === "monday" ? ", 2" : ""}),\n    "YearMonth", YEAR([Date]) * 100 + MONTH([Date])${config.includeFiscalFields ? `,\n    "FiscalYear", IF(MONTH([Date]) >= ${config.fiscalYearStartMonth}, YEAR([Date]) + 1, YEAR([Date])),\n    "FiscalQuarter", ROUNDUP((MOD(MONTH([Date]) - ${config.fiscalYearStartMonth} + 12, 12) + 1) / 3, 0)` : ""}\n)`;
  return { output, fields, warnings, patternsRecognized: ["CALENDARAUTO automatic date detection"] };
}

export function generateCalendar(config: CalendarConfig, qlikScript?: string): CalendarConversionResult {
  const effective: CalendarConfig = { ...config };
  if (qlikScript) {
    const parsed = parseQlikCalendar(qlikScript);
    if (parsed.patterns.includes("Fiscal calendar calculations")) effective.includeFiscalFields = true;
    if (parsed.patterns.includes("ISO week numbering")) effective.includeIsoWeek = true;
  }
  switch (effective.outputFormat) {
    case "powerquery": return generatePqCalendar(effective);
    case "calendarauto": return generateAutoCalendar(effective);
    case "dax":
    default: return generateDaxCalendar(effective);
  }
}

// ─── Wave 5: Binary Load / Alternate States / Calculation Groups ──────
import type {
  BinaryLoadParseResult,
  BinaryLoadDependency,
  AlternateStateDefinitionInput,
  AlternateStateRecommendation,
  AlternateStateRecommendationsResult,
  CalculationGroupInput,
  CalculationGroupsBuildResult,
} from "@shared/analytics";

export function parseBinaryLoadScript(script: string): BinaryLoadParseResult {
  const dependencies: BinaryLoadDependency[] = [];
  const warnings: string[] = [];
  const lines = script.split("\n");
  const foundPaths = new Set<string>();
  let idCounter = 1;
  let totalBinary = 0;
  let totalInclude = 0;
  let totalMustInclude = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    const lineNumber = i + 1;

    const binaryMatch = line.match(/BINARY\s*\[([^\]]+)\]/i);
    if (binaryMatch) {
      const path = binaryMatch[1];
      totalBinary++;
      if (foundPaths.has(path.toLowerCase())) {
        warnings.push(`Duplicate BINARY reference: ${path} (line ${lineNumber})`);
      }
      foundPaths.add(path.toLowerCase());
      dependencies.push({
        id: `dep-${idCounter++}`,
        type: "binary",
        path,
        rawStatement: line,
        lineNumber,
        resolved: true,
      });
    }

    const mustIncludeMatch = line.match(/\$\(Must_Include\s*=\s*([^)]+)\)/i);
    if (mustIncludeMatch) {
      const path = mustIncludeMatch[1];
      totalMustInclude++;
      if (foundPaths.has(path.toLowerCase())) {
        warnings.push(`Duplicate Must_Include reference: ${path} (line ${lineNumber})`);
      }
      foundPaths.add(path.toLowerCase());
      const hasDynamicVar = path.includes("$(");
      if (hasDynamicVar) {
        warnings.push(`Dynamic variable in Must_Include path: ${path} (line ${lineNumber}) - may cause runtime issues`);
      }
      dependencies.push({
        id: `dep-${idCounter++}`,
        type: "must_include",
        path,
        rawStatement: line,
        lineNumber,
        resolved: !hasDynamicVar,
      });
    }

    const includeMatch = line.match(/\$\(Include\s*=\s*([^)]+)\)/i);
    if (includeMatch && !mustIncludeMatch) {
      const path = includeMatch[1];
      totalInclude++;
      if (foundPaths.has(path.toLowerCase())) {
        warnings.push(`Duplicate Include reference: ${path} (line ${lineNumber})`);
      }
      foundPaths.add(path.toLowerCase());
      const hasDynamicVar = path.includes("$(");
      if (hasDynamicVar) {
        warnings.push(`Dynamic variable in Include path: ${path} (line ${lineNumber}) - requires manual migration`);
      }
      dependencies.push({
        id: `dep-${idCounter++}`,
        type: "include",
        path,
        rawStatement: line,
        lineNumber,
        resolved: !hasDynamicVar,
      });
    }
  }

  if (totalBinary > 1) {
    warnings.push("Multiple BINARY statements detected - only one is typically supported per app");
  }

  return {
    dependencies,
    summary: { totalBinary, totalInclude, totalMustInclude, circularRefs: [] },
    warnings,
  };
}

const ALT_STATE_PATTERNS: Record<string, { pattern: string; complexity: "low" | "medium" | "high"; description: string; daxCode: string }> = {
  period_comparison: {
    pattern: "Field Parameters + Time Intelligence Measures",
    complexity: "medium",
    description: "Use field parameters to switch between time-period measures (Current/Prior/YTD) without alternate states.",
    daxCode: `// Build pre-aggregated period measures, then expose via Field Parameter
[Sales CY] = CALCULATE([Total Sales], DATESYTD('Date'[Date]))
[Sales PY] = CALCULATE([Total Sales], SAMEPERIODLASTYEAR('Date'[Date]))
[Sales Selected] = SWITCH(SELECTEDVALUE('Period Selector'[Code]),
    "CY", [Sales CY], "PY", [Sales PY], [Total Sales])`,
  },
  scenario_analysis: {
    pattern: "What-If Parameters",
    complexity: "low",
    description: "Replace state-driven scenario inputs with native Power BI What-If parameters and SWITCH.",
    daxCode: `// What-If parameter generates table + slicer automatically
[Projected Sales] = [Total Sales] * (1 + 'GrowthRate'[GrowthRate Value])
[Scenario Sales] = SWITCH(SELECTEDVALUE('Scenario'[Scenario]),
    "Best", [Total Sales] * 1.2,
    "Worst", [Total Sales] * 0.8,
    [Total Sales])`,
  },
  independent_filtering: {
    pattern: "Disconnected Slicers + Bookmarks",
    complexity: "low",
    description: "Independent filter selections via disconnected dimension tables; bookmarks capture states.",
    daxCode: `// Disconnected table drives a slicer that filters via measure
ComparisonPeriod = DATATABLE("Period", STRING, {{"CY"}, {"PY"}, {"Budget"}})
[Sales by Selection] = SWITCH(SELECTEDVALUE('ComparisonPeriod'[Period]),
    "CY", [Current Year Sales],
    "PY", [Prior Year Sales],
    "Budget", [Budget Amount],
    [Current Year Sales])`,
  },
  custom: {
    pattern: "Composite (Calculation Groups + Field Parameters)",
    complexity: "high",
    description: "Combine Calculation Groups, Field Parameters, and disconnected slicers; document each state's intent.",
    daxCode: `// Calculation Group items act as the "alternate state" selector
CALCULATIONGROUP 'State Selector'
  CALCULATIONITEM 'CY' = SELECTEDMEASURE()
  CALCULATIONITEM 'PY' = CALCULATE(SELECTEDMEASURE(), SAMEPERIODLASTYEAR('Date'[Date]))`,
  },
};

export function recommendAlternateStateMigration(
  states: AlternateStateDefinitionInput[],
): AlternateStateRecommendationsResult {
  const recommendations: AlternateStateRecommendation[] = states.map((s) => {
    const tmpl = ALT_STATE_PATTERNS[s.useCase] ?? ALT_STATE_PATTERNS.custom;
    return {
      stateId: s.id,
      stateName: s.stateName,
      useCase: s.useCase,
      pattern: tmpl.pattern,
      complexity: tmpl.complexity,
      description: tmpl.description,
      daxCode: tmpl.daxCode,
    };
  });

  const summary = recommendations.reduce(
    (acc, r) => {
      acc.total++;
      acc[r.complexity]++;
      return acc;
    },
    { total: 0, low: 0, medium: 0, high: 0 },
  );

  const guideLines: string[] = [];
  guideLines.push("# Alternate States Migration Guide");
  guideLines.push("");
  guideLines.push(`Total alternate states: ${summary.total} (low: ${summary.low}, medium: ${summary.medium}, high: ${summary.high})`);
  guideLines.push("");
  for (const r of recommendations) {
    guideLines.push(`## ${r.stateName}`);
    guideLines.push(`- Use case: ${r.useCase}`);
    guideLines.push(`- Recommended pattern: **${r.pattern}** (complexity: ${r.complexity})`);
    guideLines.push(`- ${r.description}`);
    guideLines.push("");
    guideLines.push("```dax");
    guideLines.push(r.daxCode);
    guideLines.push("```");
    guideLines.push("");
  }

  return { recommendations, migrationGuide: guideLines.join("\n"), summary };
}

export function buildCalculationGroups(
  groups: CalculationGroupInput[],
): CalculationGroupsBuildResult {
  const warnings: string[] = [];
  let totalItems = 0;
  let enabledItems = 0;
  const seenNames = new Set<string>();
  const seenPrecedences = new Set<number>();

  for (const g of groups) {
    if (seenNames.has(g.name.toLowerCase())) {
      warnings.push(`Duplicate calculation group name: ${g.name}`);
    }
    seenNames.add(g.name.toLowerCase());
    if (seenPrecedences.has(g.precedence)) {
      warnings.push(`Duplicate precedence ${g.precedence} on group ${g.name} - resolution order may be ambiguous`);
    }
    seenPrecedences.add(g.precedence);
    totalItems += g.items.length;
    const enabled = g.items.filter((i) => i.enabled);
    enabledItems += enabled.length;
    if (enabled.length === 0) {
      warnings.push(`Group ${g.name} has no enabled items - it will not produce any calculation outputs`);
    }
    const ordinals = new Set<number>();
    for (const item of enabled) {
      if (ordinals.has(item.ordinal)) {
        warnings.push(`Group ${g.name} has duplicate ordinal ${item.ordinal} on item ${item.name}`);
      }
      ordinals.add(item.ordinal);
    }
  }

  const daxParts: string[] = [];
  for (const g of groups) {
    const enabled = g.items.filter((i) => i.enabled).sort((a, b) => a.ordinal - b.ordinal);
    daxParts.push(`-- Calculation Group: ${g.name}`);
    daxParts.push(`-- Description: ${g.description}`);
    daxParts.push(`-- Precedence: ${g.precedence}`);
    daxParts.push("");
    daxParts.push(`CALCULATIONGROUP '${g.name}'`);
    daxParts.push(`    PRECEDENCE = ${g.precedence}`);
    daxParts.push("");
    for (const item of enabled) {
      daxParts.push(`CALCULATIONITEM '${item.name}'`);
      daxParts.push(`    ORDINAL = ${item.ordinal}`);
      daxParts.push(`    EXPRESSION =`);
      for (const line of item.expression.split("\n")) {
        daxParts.push("        " + line);
      }
      daxParts.push("");
    }
  }

  const bim = {
    name: "CalculationGroups",
    compatibilityLevel: 1600,
    model: {
      calculationGroups: groups.map((g) => ({
        name: g.name,
        description: g.description,
        precedence: g.precedence,
        calculationItems: g.items
          .filter((i) => i.enabled)
          .sort((a, b) => a.ordinal - b.ordinal)
          .map((i) => ({
            name: i.name,
            ordinal: i.ordinal,
            expression: i.expression,
            annotations: [{ name: "Description", value: i.description }],
          })),
      })),
    },
  };

  return {
    dax: daxParts.join("\n"),
    bim,
    summary: { totalGroups: groups.length, totalItems, enabledItems },
    warnings,
  };
}

// ─── Wave 6: QVD Optimization / Schema / Parquet ──────────────────────
import type {
  QvdOptimizationIssue,
  QvdOptimizationResult,
  QvdSchemaExtractResult,
  QvdSchemaField,
  QvdSchemaResult,
  QvdParquetConfig,
  QvdParquetFileInput,
  QvdParquetFilePlan,
  QvdParquetPlanResult,
} from "@shared/analytics";

interface QvdRule {
  test: RegExp;
  pattern: string;
  severity: "high" | "medium" | "low";
  impact: string;
  pbiRecommendation: string;
  bucket: "non_opt" | "where" | "applymap" | "resident" | "concatenate";
  exclude?: RegExp;
}

const QVD_RULES: QvdRule[] = [
  { test: /\b(Upper|Lower|Trim)\s*\(/i, pattern: "Field Transformation", severity: "high", impact: "String functions break QVD optimization, requiring full table scan", pbiRecommendation: "Use Text.Upper, Text.Trim in Power Query M language", bucket: "non_opt" },
  { test: /\bRound\s*\(/i, pattern: "Numeric Transformation", severity: "medium", impact: "Numeric functions break QVD optimization", pbiRecommendation: "Use Number.Round in Power Query or ROUND in DAX", bucket: "non_opt" },
  { test: /\bWHERE\s+/i, exclude: /WHERE\s+Exists/i, pattern: "WHERE Clause", severity: "high", impact: "WHERE clause forces full QVD scan instead of optimized read", pbiRecommendation: "Filter data in Power Query using Table.SelectRows or in DAX with CALCULATE", bucket: "where" },
  { test: /\bWHERE\s+Exists\s*\(/i, pattern: "Exists() Filter", severity: "high", impact: "Exists() check requires full scan and breaks optimization", pbiRecommendation: "Use Inner Join in Power Query or TREATAS in DAX", bucket: "where" },
  { test: /\bApplyMap\s*\(/i, pattern: "ApplyMap Lookup", severity: "medium", impact: "ApplyMap during load breaks optimization", pbiRecommendation: "Create relationships between tables and use RELATED() or LOOKUPVALUE()", bucket: "applymap" },
  { test: /\bRESIDENT\s+/i, pattern: "Resident Load", severity: "low", impact: "Resident loads are in-memory operations, not file I/O related", pbiRecommendation: "Use Reference queries or duplicate tables in Power Query", bucket: "resident" },
  { test: /\bConcatenate\b/i, pattern: "Concatenate Operation", severity: "low", impact: "Concatenate preserves optimization if no transformations applied", pbiRecommendation: "Use Append Queries in Power Query Editor", bucket: "concatenate" },
  { test: /\b(Left|Right|Inner|Outer)\s+Join\b/i, pattern: "Join Operation", severity: "medium", impact: "Join operations during load break optimization", pbiRecommendation: "Use Merge Queries in Power Query or create relationships in model", bucket: "non_opt" },
  { test: /\b(Year|Month|Day)\s*\(/i, pattern: "Date Function", severity: "high", impact: "Date functions break optimization, requiring full scan", pbiRecommendation: "Use a separate Date table with relationships, extract in Power Query", bucket: "non_opt" },
];

export function analyzeQvdOptimization(script: string): QvdOptimizationResult {
  const issues: QvdOptimizationIssue[] = [];
  const lines = script.split("\n");
  let optimizedLoads = 0;
  let nonOptimizedLoads = 0;
  let residentLoads = 0;
  let applyMapCount = 0;
  let concatenateCount = 0;
  let whereClauseCount = 0;
  let fieldRenames = 0;

  lines.forEach((rawLine, idx) => {
    const lineNum = idx + 1;
    const trimmed = rawLine.trim();
    if (!trimmed) return;

    for (const rule of QVD_RULES) {
      if (rule.exclude && rule.exclude.test(trimmed)) continue;
      if (!rule.test.test(trimmed)) continue;
      issues.push({
        id: `${rule.bucket}-${lineNum}`,
        pattern: rule.pattern,
        line: lineNum,
        code: trimmed,
        severity: rule.severity,
        impact: rule.impact,
        pbiRecommendation: rule.pbiRecommendation,
      });
      switch (rule.bucket) {
        case "non_opt": nonOptimizedLoads++; break;
        case "where": whereClauseCount++; break;
        case "applymap": applyMapCount++; break;
        case "resident": residentLoads++; break;
        case "concatenate": concatenateCount++; break;
      }
    }

    if (/\bas\s+\w+/i.test(trimmed) && !/Upper|Trim|Lower|Round|ApplyMap|Year|Month|Day/i.test(trimmed)) {
      fieldRenames++;
    }

    if (/LOAD\s+\*\s+FROM[^;]*\.qvd/i.test(trimmed) && !/WHERE|JOIN/i.test(trimmed)) {
      optimizedLoads++;
    }
  });

  const totalLoads = optimizedLoads + nonOptimizedLoads + 1;
  const optimizationRatio = optimizedLoads / Math.max(totalLoads, 1);
  const issuesPenalty =
    issues.filter((i) => i.severity === "high").length * 10 +
    issues.filter((i) => i.severity === "medium").length * 5 +
    issues.filter((i) => i.severity === "low").length * 2;
  const score = Math.max(0, Math.min(100, Math.round(optimizationRatio * 70 + 30 - issuesPenalty)));

  return {
    score,
    issues,
    summary: {
      optimizedLoads,
      nonOptimizedLoads,
      residentLoads,
      applyMapCount,
      concatenateCount,
      whereClauseCount,
      fieldRenames,
      totalLines: lines.length,
    },
  };
}

const QVD_TYPE_MAP: Record<string, { type: string; notes: string }> = {
  UNKNOWN: { type: "Text", notes: "Default fallback - verify data type" },
  ASCII: { type: "Text", notes: "Direct mapping to Text" },
  TEXT: { type: "Text", notes: "Direct mapping to Text" },
  FIX: { type: "Decimal Number", notes: "Fixed point - use with precision" },
  REAL: { type: "Decimal Number", notes: "Floating point number" },
  INTEGER: { type: "Whole Number", notes: "Direct mapping to Int64" },
  TIMESTAMP: { type: "DateTime", notes: "Use DateTime or Date/Time" },
  DATE: { type: "Date", notes: "Date only, no time component" },
  TIME: { type: "Time", notes: "Time only, no date component" },
  INTERVAL: { type: "Duration", notes: "Time interval mapping" },
  MONEY: { type: "Currency", notes: "Use Currency or Fixed Decimal" },
  DUAL: { type: "Text", notes: "Dual values - may need special handling" },
};

function generatePowerQueryForSchema(schema: QvdSchemaResult): string {
  const fieldTypes = schema.fields.map((f) => {
    let mType = "type text";
    switch (f.powerBiType) {
      case "Whole Number": mType = "Int64.Type"; break;
      case "Decimal Number": mType = "type number"; break;
      case "Currency": mType = "Currency.Type"; break;
      case "Date": mType = "type date"; break;
      case "DateTime": mType = "type datetime"; break;
      case "Time": mType = "type time"; break;
      case "Duration": mType = "type duration"; break;
      default: mType = "type text";
    }
    return `{"${f.name}", ${mType}}`;
  }).join(",\n        ");

  return `let
    // QVD Schema: ${schema.tableName}
    // Source: ${schema.sourceFile}
    // Records: ${schema.rowCount.toLocaleString()}
    // Created: ${schema.createdAt}

    Source = Qvd.Tables("\\\\server\\qvd\\${schema.sourceFile}"),

    TypedTable = Table.TransformColumnTypes(Source, {
        ${fieldTypes}
    })
in
    TypedTable`;
}

function parseSingleQvdXml(xmlContent: string): QvdSchemaResult {
  const warnings: string[] = [];
  const getTag = (xml: string, tag: string): string => {
    const m = xml.match(new RegExp(`<${tag}>([^<]*)</${tag}>`, "i"));
    return m ? m[1].trim() : "";
  };

  const tableName = getTag(xmlContent, "TableName") || "Unknown";
  const rowCount = parseInt(getTag(xmlContent, "NoOfRecords") || "0", 10);
  const createdAt = getTag(xmlContent, "CreateUtcTime") || "Unknown";
  const creator = getTag(xmlContent, "CreatorDoc") || "Unknown";
  const sourceFile = getTag(xmlContent, "SourceFile") || tableName + ".qvd";

  const fieldsMatch = xmlContent.match(/<Fields>([\s\S]*?)<\/Fields>/i);
  const fieldsXml = fieldsMatch ? fieldsMatch[1] : "";
  const fieldHeaders = fieldsXml.match(/<QvdFieldHeader>([\s\S]*?)<\/QvdFieldHeader>/gi) || [];

  const fields: QvdSchemaField[] = fieldHeaders.map((fieldXml) => {
    const name = getTag(fieldXml, "FieldName") || "Unknown";
    const type = getTag(fieldXml, "Type") || "UNKNOWN";
    const byteWidth = parseInt(getTag(fieldXml, "ByteWidth") || "0", 10);
    const fixPointDecimals = parseInt(getTag(fieldXml, "FixPointDecimals") || "0", 10);
    const format = getTag(fieldXml, "Format");

    const tagsMatch = fieldXml.match(/<Tags>([\s\S]*?)<\/Tags>/i);
    const tagsXml = tagsMatch ? tagsMatch[1] : "";
    const tagMatches = tagsXml.match(/<String>([^<]*)<\/String>/gi) || [];
    const tags = tagMatches.map((t) => t.replace(/<\/?String>/gi, ""));

    const mapping = QVD_TYPE_MAP[type.toUpperCase()] || QVD_TYPE_MAP.UNKNOWN;
    let powerBiType = mapping.type;
    let powerBiNotes = mapping.notes;
    if (tags.includes("$date")) { powerBiType = "Date"; powerBiNotes = "Date field detected from tags"; }
    else if (tags.includes("$timestamp")) { powerBiType = "DateTime"; powerBiNotes = "Timestamp field detected from tags"; }
    else if (tags.includes("$time")) { powerBiType = "Time"; powerBiNotes = "Time field detected from tags"; }

    return { name, type, byteWidth, fixPointDecimals, tags, format: format || undefined, powerBiType, powerBiNotes };
  });

  if (fields.length === 0) warnings.push("No fields detected - verify XML format is correct");
  if (!tableName || tableName === "Unknown") warnings.push("Table name not found in QVD header");
  if (rowCount === 0) warnings.push("Row count is zero or not detected");

  const result: QvdSchemaResult = { tableName, rowCount, createdAt, creator, sourceFile, fields, warnings, powerQueryM: "" };
  result.powerQueryM = generatePowerQueryForSchema(result);
  return result;
}

export function extractQvdSchemas(xml: string): QvdSchemaExtractResult {
  const blocks = xml.split(/(?=<\?xml)/i).map((b) => b.trim()).filter(Boolean);
  const sources = blocks.length > 0 ? blocks : [xml];
  const schemas = sources.map(parseSingleQvdXml);
  const totals = schemas.reduce(
    (acc, s) => {
      acc.tables++;
      acc.fields += s.fields.length;
      acc.records += s.rowCount;
      return acc;
    },
    { tables: 0, fields: 0, records: 0 },
  );
  const warnings: string[] = [];
  if (schemas.length === 0) warnings.push("No QVD XML blocks detected in input");
  if (schemas.every((s) => s.fields.length === 0)) warnings.push("No schemas with fields detected — input may be malformed");
  return { schemas, totals, warnings };
}

const COMPRESSION_RATIOS: Record<string, Record<string, number>> = {
  parquet: { snappy: 0.32, gzip: 0.25, zstd: 0.22, none: 0.85 },
  delta:   { snappy: 0.30, gzip: 0.24, zstd: 0.21, none: 0.85 },
  csv:     { snappy: 0.95, gzip: 0.45, zstd: 0.42, none: 1.10 },
};

const DESTINATION_PREFIXES: Record<string, string> = {
  local:  "/data/lake",
  azure:  "abfss://datalake@account.dfs.core.windows.net",
  aws:    "s3://datalake-bucket",
  fabric: "abfss://workspace@onelake.dfs.fabric.microsoft.com/Files/lake",
};

export function planQvdParquetConversion(
  files: QvdParquetFileInput[],
  config: QvdParquetConfig,
): QvdParquetPlanResult {
  const warnings: string[] = [];
  const ratioTable = COMPRESSION_RATIOS[config.outputFormat] || COMPRESSION_RATIOS.parquet;
  const ratio = ratioTable[config.compression] ?? 0.5;
  const destPrefix = DESTINATION_PREFIXES[config.destination];
  const ext = config.outputFormat === "csv" ? "csv" : config.outputFormat === "delta" ? "delta" : "parquet";

  const plan: QvdParquetFilePlan[] = files.map((f) => {
    const baseName = f.name.replace(/\.qvd$/i, "");
    const partitionSuffix = config.partitionBy.length ? "/" + config.partitionBy.map((p) => `${p}=...`).join("/") : "";
    const estimatedOutputBytes = Math.round(f.sizeBytes * ratio);
    return {
      id: f.id,
      name: f.name,
      inputBytes: f.sizeBytes,
      estimatedOutputBytes,
      compressionRatio: Math.round((1 - ratio) * 100),
      destinationPath: `${destPrefix}/${baseName}${partitionSuffix}.${ext}`,
    };
  });

  const totalIn = plan.reduce((s, p) => s + p.inputBytes, 0);
  const totalOut = plan.reduce((s, p) => s + p.estimatedOutputBytes, 0);
  const savings = totalIn - totalOut;
  const savingsPercent = totalIn > 0 ? Math.round((savings / totalIn) * 100) : 0;

  if (config.outputFormat === "csv" && config.compression === "none") {
    warnings.push("CSV with no compression will be larger than the source QVD; choose Parquet/Delta for analytical workloads");
  }
  if (config.outputFormat === "csv") {
    warnings.push("CSV loses column types and Qlik tag metadata; Parquet/Delta preserve schema");
  }
  if (config.destination === "local" && totalIn > 5 * 1024 ** 3) {
    warnings.push("Local destination with >5GB of input — consider a cloud lake (Azure/AWS/Fabric) for production");
  }
  if (config.partitionBy.length > 3) {
    warnings.push("More than 3 partition columns can cause small-file fragmentation in Parquet/Delta");
  }

  const partitionArg = config.partitionBy.length ? `, partition_cols=[${config.partitionBy.map((p) => `"${p}"`).join(", ")}]` : "";
  const compArg = config.compression === "none" ? "" : `, compression="${config.compression}"`;

  const scriptSnippets = {
    python: `# Convert QVD → ${config.outputFormat} via pyarrow + qvd-py
import pandas as pd
from qvd import qvd_reader

for src in [${files.map((f) => `"${f.name}"`).join(", ")}]:
    df = qvd_reader.read(src)
    df.to_${config.outputFormat === "delta" ? "parquet" : config.outputFormat}(
        f"${destPrefix}/" + src.replace(".qvd", ".${ext}")${compArg}${partitionArg})
`,
    spark: `# Spark / Databricks pattern
from pyspark.sql import SparkSession
spark = SparkSession.builder.getOrCreate()

for src in [${files.map((f) => `"${f.name}"`).join(", ")}]:
    df = spark.read.format("qvd").load(src)
    (df.write
        .mode("overwrite")
        .format("${config.outputFormat === "delta" ? "delta" : config.outputFormat}")${config.compression !== "none" ? `\n        .option("compression", "${config.compression}")` : ""}${config.partitionBy.length ? `\n        .partitionBy(${config.partitionBy.map((p) => `"${p}"`).join(", ")})` : ""}
        .save(f"${destPrefix}/" + src.replace(".qvd", "")))
`,
    fabric: `// Fabric Lakehouse: Notebook + OneLake
// Files land in ${destPrefix}
%%pyspark
for src in [${files.map((f) => `"${f.name}"`).join(", ")}]:
    df = spark.read.format("qvd").load(f"Files/raw/{src}")
    df.write.format("${config.outputFormat === "delta" ? "delta" : config.outputFormat}").mode("overwrite").save(f"Tables/{src.replace('.qvd', '')}")
`,
  };

  return {
    plan,
    totals: {
      fileCount: files.length,
      inputBytes: totalIn,
      outputBytes: totalOut,
      savingsBytes: savings,
      savingsPercent,
    },
    scriptSnippets,
    warnings,
  };
}

// ── Wave 7: NPrinting → Paginated Reports converter ───────────────────
import type {
  NPrintingConvertResult,
  NPrintingFeatureMapping,
  NPrintingReportType,
  ExtensionMapResult,
  ExtensionMappingEntry,
  ExtensionPowerBiVisual,
  ExtensionMigrationComplexity,
  QmcSchedulerTranslateInput,
  QmcSchedulerTranslateResult,
  QmcMigrationTarget,
  QmcSchedulerTimezoneShift,
} from "@shared/analytics";

const NPRINTING_FEATURE_MAPPINGS: NPrintingFeatureMapping[] = [
  { nprintingFeature: "Text Placeholders", paginatedEquivalent: "Textbox with Expression", supportLevel: "full", notes: "Direct mapping using =Fields!FieldName.Value", category: "Placeholders" },
  { nprintingFeature: "Image Placeholders", paginatedEquivalent: "Image Report Item", supportLevel: "full", notes: "Use embedded or external images", category: "Placeholders" },
  { nprintingFeature: "Chart Placeholders", paginatedEquivalent: "Chart Report Item", supportLevel: "full", notes: "Most chart types supported", category: "Charts" },
  { nprintingFeature: "Table Loops", paginatedEquivalent: "Tablix Data Region", supportLevel: "full", notes: "Use Tablix with row groups", category: "Loops" },
  { nprintingFeature: "Column Loops", paginatedEquivalent: "Tablix Column Groups", supportLevel: "full", notes: "Dynamic column generation", category: "Loops" },
  { nprintingFeature: "Page Loops", paginatedEquivalent: "Page Break Groups", supportLevel: "full", notes: "Group with page break setting", category: "Loops" },
  { nprintingFeature: "If Conditions", paginatedEquivalent: "IIF/Switch Expressions", supportLevel: "full", notes: "=IIF(condition, true, false)", category: "Conditions" },
  { nprintingFeature: "Show/Hide Logic", paginatedEquivalent: "Visibility Property", supportLevel: "full", notes: "Hidden property with expression", category: "Conditions" },
  { nprintingFeature: "Filter Objects", paginatedEquivalent: "Dataset Filters", supportLevel: "full", notes: "Apply at dataset or region level", category: "Filters" },
  { nprintingFeature: "Variable Definitions", paginatedEquivalent: "Report Variables", supportLevel: "full", notes: "Define in Report Properties", category: "Variables" },
  { nprintingFeature: "Calculated Fields", paginatedEquivalent: "Calculated Fields/Expressions", supportLevel: "full", notes: "Add to dataset or use expressions", category: "Variables" },
  { nprintingFeature: "Conditional Formatting", paginatedEquivalent: "Expression-based Styling", supportLevel: "full", notes: "Use expressions for BackgroundColor, Color, etc.", category: "Formatting" },
  { nprintingFeature: "Page Headers/Footers", paginatedEquivalent: "Page Header/Footer Sections", supportLevel: "full", notes: "Built-in report sections", category: "Layout" },
  { nprintingFeature: "Word Merge Fields", paginatedEquivalent: "Textbox Expressions", supportLevel: "full", notes: "Replace with expression-bound textboxes", category: "Placeholders" },
  { nprintingFeature: "Dynamic Tables", paginatedEquivalent: "Tablix with Groups", supportLevel: "full", notes: "Row and column grouping", category: "Tables" },
  { nprintingFeature: "Pivot Tables", paginatedEquivalent: "Matrix (Tablix)", supportLevel: "full", notes: "Use Matrix for cross-tab layouts", category: "Tables" },
  { nprintingFeature: "Subreports", paginatedEquivalent: "Subreport Item", supportLevel: "full", notes: "Direct equivalent available", category: "Layout" },
  { nprintingFeature: "Drill-through Links", paginatedEquivalent: "Action Properties", supportLevel: "full", notes: "Go to Report action", category: "Interactivity" },
  { nprintingFeature: "Bookmarks", paginatedEquivalent: "Document Map", supportLevel: "full", notes: "Use DocumentMapLabel property", category: "Interactivity" },
  { nprintingFeature: "Hub Distribution", paginatedEquivalent: "Power BI Service", supportLevel: "full", notes: "Publish to workspace", category: "Distribution" },
  { nprintingFeature: "On-Demand Generation", paginatedEquivalent: "On-Demand Export", supportLevel: "full", notes: "Export from Power BI Service or embedded", category: "Distribution" },
  { nprintingFeature: "Cell Formatting", paginatedEquivalent: "Format Property", supportLevel: "partial", notes: "Basic formatting; advanced Excel features need manual work", category: "Formatting" },
  { nprintingFeature: "Multi-sheet Excel", paginatedEquivalent: "Subreports or Multiple Renders", supportLevel: "partial", notes: "Each sheet may need separate report", category: "Layout" },
  { nprintingFeature: "PowerPoint Slides", paginatedEquivalent: "Page-per-Slide Layout", supportLevel: "partial", notes: "Export to PowerPoint supported but limited", category: "Layout" },
  { nprintingFeature: "QVD Data Connection", paginatedEquivalent: "Power BI Dataset", supportLevel: "partial", notes: "Requires data migration to Fabric/Power BI", category: "Data" },
  { nprintingFeature: "Qlik App Connection", paginatedEquivalent: "DirectQuery/Import Dataset", supportLevel: "partial", notes: "Recreate data model in Power BI", category: "Data" },
  { nprintingFeature: "Email Distribution", paginatedEquivalent: "Power BI Subscriptions", supportLevel: "partial", notes: "Different scheduling options", category: "Distribution" },
  { nprintingFeature: "File Distribution", paginatedEquivalent: "Export to File (Power Automate)", supportLevel: "partial", notes: "Use Power Automate for automation", category: "Distribution" },
  { nprintingFeature: "Qlik Selections", paginatedEquivalent: "DAX Measures (no associative engine)", supportLevel: "unsupported", notes: "Associative engine semantics not available; rebuild as DAX measures", category: "Data" },
  { nprintingFeature: "NPrinting Macros", paginatedEquivalent: "Custom Code / Power Automate", supportLevel: "unsupported", notes: "Rewrite macros as scripts or flows", category: "Logic" },
  { nprintingFeature: "Inline QlikView Expressions", paginatedEquivalent: "DAX in dataset", supportLevel: "unsupported", notes: "Convert to DAX in dataset", category: "Logic" },
];

function matchNPrintingFeature(input: string): NPrintingFeatureMapping | null {
  const norm = input.toLowerCase().replace(/[()]/g, "").replace(/\s+/g, " ").trim();
  for (const m of NPRINTING_FEATURE_MAPPINGS) {
    const key = m.nprintingFeature.toLowerCase();
    if (norm === key) return m;
    if (norm.includes(key) || key.includes(norm)) return m;
  }
  return null;
}

export function convertNPrintingTemplate(
  templateName: string,
  reportType: NPrintingReportType,
  features: string[],
): NPrintingConvertResult {
  const fullySupported: string[] = [];
  const partiallySupported: { feature: string; workaround: string }[] = [];
  const unsupported: string[] = [];
  const unrecognized: string[] = [];

  for (const f of features) {
    const m = matchNPrintingFeature(f);
    if (!m) {
      unrecognized.push(f);
      continue;
    }
    if (m.supportLevel === "full") {
      fullySupported.push(`${m.nprintingFeature} → ${m.paginatedEquivalent}`);
    } else if (m.supportLevel === "partial") {
      partiallySupported.push({ feature: m.nprintingFeature, workaround: m.notes });
    } else {
      unsupported.push(`${m.nprintingFeature} (${m.notes})`);
    }
  }

  const totalScored = fullySupported.length + partiallySupported.length + unsupported.length;
  const compatibilityScore =
    totalScored === 0
      ? 50
      : Math.round((fullySupported.length * 100 + partiallySupported.length * 60) / totalScored);

  const migrationSteps = [
    "1. Export template structure and identify all placeholders/objects",
    "2. Create Power BI dataset with equivalent data model",
    "3. Build Paginated Report in Power BI Report Builder",
    "4. Map NPrinting placeholders to RDL expressions",
    "5. Configure data regions (Tablix, Matrix) for loops",
    "6. Apply formatting and conditional logic",
    "7. Set up parameters matching NPrinting filters",
    "8. Configure subscriptions for distribution",
  ];

  const manualInterventions = [
    "Data model recreation in Power BI/Fabric",
    "Distribution list migration to M365 groups",
    "Test and validate calculations match original",
  ];
  if (partiallySupported.some((p) => /excel/i.test(p.feature))) {
    manualInterventions.push("Complex Excel formatting may need VBA or Power Automate post-processing");
  }
  if (unsupported.some((u) => /macro|qlik selections|inline/i.test(u))) {
    manualInterventions.push("Rewrite Qlik-only logic (selections/macros) as DAX measures or Power Automate flows");
  }

  const alternativeApproaches: string[] = [];
  if (reportType === "Excel" || features.some((f) => /excel/i.test(f))) {
    alternativeApproaches.push("For complex Excel: use Power Automate + Excel Online for post-generation formatting");
  }
  if (reportType === "PowerPoint" || features.some((f) => /powerpoint|slide/i.test(f))) {
    alternativeApproaches.push("For PowerPoint: consider Power BI export to PPT or Power Automate integration");
  }
  if (compatibilityScore >= 85) {
    alternativeApproaches.push("Score is high — consider Power BI interactive reports instead of paginated for simpler scenarios");
  }
  if (compatibilityScore < 60) {
    alternativeApproaches.push("Score is low — pilot a single template manually before scaling the migration");
  }
  if (alternativeApproaches.length === 0) {
    alternativeApproaches.push("Standard Paginated Reports migration path applies; no special alternatives required");
  }

  return {
    templateName,
    reportType,
    compatibilityScore,
    fullySupportedFeatures: fullySupported,
    partiallySupportedFeatures: partiallySupported,
    unsupportedFeatures: unsupported,
    unrecognizedFeatures: unrecognized,
    migrationSteps,
    manualInterventions,
    alternativeApproaches,
    featureBreakdown: {
      full: fullySupported.length,
      partial: partiallySupported.length,
      unsupported: unsupported.length,
      unknown: unrecognized.length,
    },
  };
}

// ── Wave 7: Extension → Power BI custom-visual mapper ─────────────────
interface ExtensionCatalogEntry {
  qlikName: string;
  keywords: string[];
  category: string;
  complexity: ExtensionMigrationComplexity;
  notes: string;
  alternatives: ExtensionPowerBiVisual[];
}

const EXTENSION_CATALOG: ExtensionCatalogEntry[] = [
  {
    qlikName: "Qlik Sense Sankey Chart",
    keywords: ["sankey", "flow"],
    category: "Flow Visualization",
    complexity: "easy",
    notes: "Native Power BI Sankey available",
    alternatives: [
      { name: "Sankey Chart", vendor: "Microsoft", type: "native", matchScore: 95, features: ["Multi-level flows", "Custom colors", "Tooltips"], url: "https://appsource.microsoft.com/en-us/product/power-bi-visuals/WA104380777" },
      { name: "Sankey Diagram", vendor: "xViz", type: "appsource", matchScore: 98, features: ["Advanced formatting", "Conditional colors", "Data labels"], url: "https://xviz.com/visuals/sankey-diagram/" },
    ],
  },
  {
    qlikName: "Qlik Sense Word Cloud",
    keywords: ["word cloud", "wordcloud", "text cloud", "tag cloud"],
    category: "Text Visualization",
    complexity: "easy",
    notes: "Multiple alternatives available",
    alternatives: [
      { name: "Word Cloud", vendor: "Microsoft", type: "native", matchScore: 90, features: ["Custom shapes", "Color by value", "Rotation options"], url: "https://appsource.microsoft.com/en-us/product/power-bi-visuals/WA104380752" },
    ],
  },
  {
    qlikName: "Qlik GeoAnalytics",
    keywords: ["geoanalytics", "geo analytics", "map", "mapbox", "geo "],
    category: "Mapping",
    complexity: "medium",
    notes: "Azure Maps integration recommended for enterprise",
    alternatives: [
      { name: "Azure Maps Visual", vendor: "Microsoft", type: "native", matchScore: 85, features: ["Custom tiles", "Heat maps", "Bubble layers"], limitations: ["Requires Azure Maps subscription for advanced features"] },
      { name: "Icon Map", vendor: "Inforiver", type: "appsource", matchScore: 92, features: ["Custom icons", "Drill-down", "Clustering"], url: "https://inforiver.com" },
      { name: "Mapbox Visual", vendor: "Mapbox", type: "custom", matchScore: 95, features: ["Custom styles", "3D maps", "Real-time data"], url: "https://www.mapbox.com/power-bi" },
    ],
  },
  {
    qlikName: "Qlik Sense Treemap",
    keywords: ["treemap", "tree map"],
    category: "Hierarchical",
    complexity: "easy",
    notes: "Native treemap with similar functionality",
    alternatives: [
      { name: "Treemap", vendor: "Microsoft", type: "native", matchScore: 98, features: ["Drill-down", "Conditional formatting", "Tooltips"] },
    ],
  },
  {
    qlikName: "Vizlib Writeback Table",
    keywords: ["writeback", "write-back", "data entry"],
    category: "Data Entry",
    complexity: "hard",
    notes: "Inforiver provides closest match for writeback scenarios",
    alternatives: [
      { name: "Inforiver Enterprise", vendor: "Inforiver", type: "appsource", matchScore: 95, features: ["Writeback to SQL", "Comments", "Approval workflows", "Excel export"], url: "https://inforiver.com/enterprise" },
      { name: "Acterys Planning", vendor: "Acterys", type: "appsource", matchScore: 88, features: ["Budgeting", "Forecasting", "Scenario planning"], url: "https://acterys.com" },
    ],
  },
  {
    qlikName: "Vizlib KPI Designer",
    keywords: ["kpi", "scorecard"],
    category: "KPI",
    complexity: "easy",
    notes: "Multiple KPI card options available",
    alternatives: [
      { name: "Card (new)", vendor: "Microsoft", type: "native", matchScore: 85, features: ["Callout value", "Reference labels", "Conditional formatting"] },
      { name: "KPI Visual", vendor: "xViz", type: "appsource", matchScore: 95, features: ["Sparklines", "Trend indicators", "Conditional icons"], url: "https://xviz.com/visuals/advanced-kpi/" },
    ],
  },
  {
    qlikName: "Qlik Sense Gauge",
    keywords: ["gauge", "speedometer", "dial"],
    category: "KPI",
    complexity: "easy",
    notes: "Native Power BI Gauge or AppSource alternatives",
    alternatives: [
      { name: "Gauge", vendor: "Microsoft", type: "native", matchScore: 90, features: ["Min/Max/Target", "Custom colors"] },
    ],
  },
  {
    qlikName: "Qlik Calendar Heatmap",
    keywords: ["calendar heatmap", "heat map", "heatmap", "calendar"],
    category: "Time Visualization",
    complexity: "medium",
    notes: "Use AppSource calendar heatmap visuals",
    alternatives: [
      { name: "Calendar by Akvelon", vendor: "Akvelon", type: "appsource", matchScore: 90, features: ["Daily granularity", "Custom colors"], url: "https://appsource.microsoft.com/" },
    ],
  },
  {
    qlikName: "Qlik Network Chart",
    keywords: ["network", "graph", "node-link"],
    category: "Network/Graph",
    complexity: "medium",
    notes: "Network/Force-Directed Graph from AppSource",
    alternatives: [
      { name: "Force-Directed Graph", vendor: "Microsoft", type: "native", matchScore: 80, features: ["Node/edge sizing", "Custom colors"], url: "https://appsource.microsoft.com/" },
    ],
  },
  {
    qlikName: "Qlik Funnel Chart",
    keywords: ["funnel"],
    category: "Process Visualization",
    complexity: "easy",
    notes: "Native Power BI funnel chart",
    alternatives: [
      { name: "Funnel", vendor: "Microsoft", type: "native", matchScore: 95, features: ["Conversion rate", "Tooltips"] },
    ],
  },
  {
    qlikName: "Qlik Pivot Table",
    keywords: ["pivot table", "pivot"],
    category: "Tables",
    complexity: "easy",
    notes: "Power BI Matrix is the direct equivalent",
    alternatives: [
      { name: "Matrix", vendor: "Microsoft", type: "native", matchScore: 95, features: ["Drill-down", "Subtotals", "Conditional formatting"] },
    ],
  },
];

function matchExtension(name: string): ExtensionCatalogEntry | null {
  const norm = name.toLowerCase().trim();
  if (!norm) return null;
  for (const entry of EXTENSION_CATALOG) {
    if (entry.qlikName.toLowerCase() === norm) return entry;
  }
  for (const entry of EXTENSION_CATALOG) {
    if (entry.keywords.some((kw) => norm.includes(kw))) return entry;
  }
  return null;
}

export function mapExtensionsToPowerBi(extensionNames: string[]): ExtensionMapResult {
  const mappings: ExtensionMappingEntry[] = [];
  const warnings: string[] = [];
  const seen = new Set<string>();

  for (const raw of extensionNames) {
    const name = raw.trim();
    if (!name) continue;
    const dedupKey = name.toLowerCase();
    if (seen.has(dedupKey)) {
      warnings.push(`Duplicate extension name skipped: "${name}"`);
      continue;
    }
    seen.add(dedupKey);

    const match = matchExtension(name);
    if (match) {
      mappings.push({
        qlikName: name,
        matched: true,
        category: match.category,
        migrationComplexity: match.complexity,
        notes: match.notes,
        alternatives: match.alternatives,
      });
    } else {
      mappings.push({
        qlikName: name,
        matched: false,
        migrationComplexity: "hard",
        notes: "No catalog match — review manually. Search Microsoft AppSource and consider building a custom visual if business-critical.",
        alternatives: [
          { name: "Custom Visual (Power BI Developer)", vendor: "Custom Build", type: "custom", matchScore: 0, features: ["Built per spec"], limitations: ["Requires TypeScript/D3 development effort"] },
        ],
      });
      warnings.push(`Unrecognized extension: "${name}" — flagged for manual review`);
    }
  }

  const matchedEntries = mappings.filter((m) => m.matched);
  const easyCount = matchedEntries.filter((m) => m.migrationComplexity === "easy").length;
  const mediumCount = matchedEntries.filter((m) => m.migrationComplexity === "medium").length;
  const hardCount = mappings.filter((m) => m.migrationComplexity === "hard").length;
  const allScores = mappings.flatMap((m) => m.alternatives.map((a) => a.matchScore)).filter((s) => s > 0);
  const avgMatchScore = allScores.length === 0 ? 0 : Math.round(allScores.reduce((a, b) => a + b, 0) / allScores.length);

  return {
    mappings,
    summary: {
      total: mappings.length,
      matched: matchedEntries.length,
      unmatched: mappings.length - matchedEntries.length,
      easyCount,
      mediumCount,
      hardCount,
      avgMatchScore,
    },
    warnings,
  };
}

// ── Wave 7: QMC scheduler → Power BI / Fabric translator ──────────────
const TIMEZONE_OFFSETS: Record<string, number> = {
  "UTC": 0,
  "America/New_York": -5,
  "America/Chicago": -6,
  "America/Denver": -7,
  "America/Los_Angeles": -8,
  "Europe/London": 0,
  "Europe/Paris": 1,
  "Europe/Berlin": 1,
  "Asia/Tokyo": 9,
  "Asia/Singapore": 8,
  "Australia/Sydney": 10,
};

function describeCron(cron: string): { description: string; valid: boolean } {
  const parts = cron.trim().split(/\s+/);
  if (parts.length !== 5) return { description: "Invalid cron expression", valid: false };
  const [minute, hour, dayOfMonth, month, dayOfWeek] = parts;

  if (minute === "0" && hour !== "*" && !hour.startsWith("*/") && dayOfMonth === "*" && month === "*" && dayOfWeek === "*") {
    return { description: `Daily at ${hour}:00`, valid: true };
  }
  if (minute === "0" && hour === "*") {
    return { description: "Every hour", valid: true };
  }
  if (minute.startsWith("*/")) {
    return { description: `Every ${minute.slice(2)} minutes`, valid: true };
  }
  if (dayOfWeek !== "*" && dayOfMonth === "*") {
    const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    const dayIdx = parseInt(dayOfWeek, 10);
    const dayName = Number.isFinite(dayIdx) && dayIdx >= 0 && dayIdx <= 6 ? days[dayIdx] : `day ${dayOfWeek}`;
    return { description: `Weekly on ${dayName} at ${hour}:${minute.padStart(2, "0")}`, valid: true };
  }
  if (hour.startsWith("*/")) {
    return { description: `Every ${hour.slice(2)} hours`, valid: true };
  }
  return { description: `${minute} ${hour} ${dayOfMonth} ${month} ${dayOfWeek}`, valid: true };
}

function convertToPowerBiSchedule(cron: string): { schedule: string; refreshesPerDay: number; note: string } {
  const parts = cron.trim().split(/\s+/);
  if (parts.length !== 5) return { schedule: "Invalid", refreshesPerDay: 0, note: "" };
  const [minute, hour] = parts;

  if (minute.startsWith("*/")) {
    const interval = parseInt(minute.slice(2), 10);
    if (!Number.isFinite(interval) || interval <= 0) return { schedule: "Invalid", refreshesPerDay: 0, note: "" };
    const refreshesPerDay = Math.floor(1440 / interval);
    return {
      schedule: `Every ${interval} minutes`,
      refreshesPerDay,
      note: refreshesPerDay > 48 ? "Exceeds Pro limit (48/day). Consider Premium or Dataflow." : "Within Pro limits",
    };
  }
  if (hour.startsWith("*/")) {
    const interval = parseInt(hour.slice(2), 10);
    if (!Number.isFinite(interval) || interval <= 0) return { schedule: "Invalid", refreshesPerDay: 0, note: "" };
    const refreshesPerDay = Math.floor(24 / interval);
    return { schedule: `Every ${interval} hours`, refreshesPerDay, note: "Within standard limits" };
  }
  if (hour !== "*" && minute === "0") {
    return { schedule: `Daily at ${hour}:00`, refreshesPerDay: 1, note: "Single daily refresh" };
  }
  return { schedule: describeCron(cron).description, refreshesPerDay: 1, note: "" };
}

function shiftCronTimezone(
  cron: string,
  sourceTz: string,
  targetTz: string,
): QmcSchedulerTimezoneShift | undefined {
  if (sourceTz === targetTz) return undefined;
  const sourceOffset = TIMEZONE_OFFSETS[sourceTz];
  const targetOffset = TIMEZONE_OFFSETS[targetTz];
  if (sourceOffset === undefined || targetOffset === undefined) return undefined;

  const parts = cron.trim().split(/\s+/);
  if (parts.length !== 5) return undefined;
  const [minute, hour, dom, month, dow] = parts;
  if (hour === "*" || hour.startsWith("*/") || hour.includes(",") || hour.includes("-") || hour.includes("/")) {
    return undefined;
  }
  const hourNum = parseInt(hour, 10);
  if (!Number.isFinite(hourNum)) return undefined;

  const deltaHours = targetOffset - sourceOffset;
  const shiftedHour = ((hourNum + deltaHours) % 24 + 24) % 24;
  const shiftedCron = `${minute} ${shiftedHour} ${dom} ${month} ${dow}`;
  return {
    sourceOffset,
    targetOffset,
    deltaHours,
    shiftedCron,
    shiftedDescription: describeCron(shiftedCron).description,
  };
}

function pickMigrationTarget(
  triggerType: QmcSchedulerTranslateInput["triggerType"],
  refreshesPerDay: number,
): { target: QmcMigrationTarget; rationale: string; sampleCode: string } {
  if (triggerType === "usersync") {
    return {
      target: "Azure AD Sync",
      rationale: "User sync tasks should be replaced by Azure AD Connect with the Power BI Admin API.",
      sampleCode: `# Power BI Admin API user sync\nConnect-PowerBIServiceAccount -ServicePrincipal -Tenant $TenantId -CredentialEnvironment ServicePrincipal\nGet-PowerBIWorkspace -All | ForEach-Object { Get-PowerBIWorkspaceUser -Id $_.Id }`,
    };
  }
  if (triggerType === "external") {
    if (refreshesPerDay >= 24) {
      return {
        target: "Logic Apps",
        rationale: "High-frequency external triggers fit Logic Apps' HTTP/webhook connectors.",
        sampleCode: `// Logic Apps recurrence\n{\n  "type": "Recurrence",\n  "recurrence": { "frequency": "Minute", "interval": 30 }\n}`,
      };
    }
    return {
      target: "Azure Function",
      rationale: "External script tasks map cleanly to a timer-triggered Azure Function.",
      sampleCode: `// function.json TimerTrigger\n{ "schedule": "0 ${"${cron-stub}"}", "name": "myTimer", "type": "timerTrigger", "direction": "in" }`,
    };
  }
  if (refreshesPerDay > 48) {
    return {
      target: "ADF Pipeline",
      rationale: "Refresh rate exceeds Power BI Pro's 48/day limit — orchestrate via Azure Data Factory.",
      sampleCode: `// ADF Pipeline tumbling-window trigger (15-minute interval shown)\n{ "type": "TumblingWindowTrigger", "frequency": "Minute", "interval": 15 }`,
    };
  }
  if (refreshesPerDay >= 8) {
    return {
      target: "Dataflow Refresh",
      rationale: "Frequent refreshes favor Dataflows for incremental load and shared use across reports.",
      sampleCode: `# Power BI REST API: trigger dataflow refresh\nPOST /v1.0/myorg/groups/{groupId}/dataflows/{dataflowId}/refreshes`,
    };
  }
  return {
    target: "Dataset Refresh",
    rationale: "Standard scheduled dataset refresh covers daily/hourly reload needs within Pro limits.",
    sampleCode: `# Power BI REST API: refresh dataset\nPOST /v1.0/myorg/groups/{groupId}/datasets/{datasetId}/refreshes`,
  };
}

export function translateQmcScheduler(input: QmcSchedulerTranslateInput): QmcSchedulerTranslateResult {
  const { description, valid } = describeCron(input.cron);
  if (!valid) {
    return {
      valid: false,
      cronDescription: description,
      powerBiSchedule: "Invalid",
      refreshesPerDay: 0,
      note: "",
      warnings: ["Cron expression must have 5 space-separated fields (minute hour day-of-month month day-of-week)"],
      recommendation: {
        target: "Manual Review",
        rationale: "Cannot translate an invalid cron expression",
        sampleCode: "",
      },
    };
  }

  const pbi = convertToPowerBiSchedule(input.cron);
  const warnings: string[] = [];
  if (pbi.refreshesPerDay > 48) {
    warnings.push("Refresh frequency exceeds Power BI Pro limit of 48/day — Premium capacity or Dataflow required");
  }
  if (pbi.refreshesPerDay > 0 && pbi.refreshesPerDay < 1) {
    warnings.push("Refresh frequency rounds down to less than once per day");
  }

  const sourceTz = input.sourceTimezone ?? "UTC";
  const targetTz = input.targetTimezone ?? "UTC";
  const timezoneShift = shiftCronTimezone(input.cron, sourceTz, targetTz);
  if (sourceTz !== targetTz && (TIMEZONE_OFFSETS[sourceTz] === undefined || TIMEZONE_OFFSETS[targetTz] === undefined)) {
    warnings.push(`Unknown timezone: "${TIMEZONE_OFFSETS[sourceTz] === undefined ? sourceTz : targetTz}" — schedule not shifted`);
  }
  if (sourceTz !== targetTz && !timezoneShift && TIMEZONE_OFFSETS[sourceTz] !== undefined && TIMEZONE_OFFSETS[targetTz] !== undefined) {
    warnings.push("Timezone shift requires a fixed-hour cron expression; recurring patterns (*/N) preserved as-is");
  }

  const recommendation = pickMigrationTarget(input.triggerType, pbi.refreshesPerDay);

  return {
    valid: true,
    cronDescription: description,
    powerBiSchedule: pbi.schedule,
    refreshesPerDay: pbi.refreshesPerDay,
    note: pbi.note,
    timezoneShift,
    warnings,
    recommendation,
  };
}

// ── Wave 8: GeoAnalytics converter ───────────────────────────────────
import type {
  GeoSourceFormat,
  GeoAnalyticsConvertResult,
  GeoLayerRecommendation,
  GeoSpatialFunctionMapping,
  QmcSecurityRuleInput,
  QmcSecurityRulesTranslateResult,
  WorkspaceRoleAssignment,
  SensitivityIndustry,
  SensitivityLabelsMapResult,
  SensitivityProtectionSettings,
} from "@shared/analytics";

const GEO_LAYER_CATALOG: GeoLayerRecommendation[] = [
  { qlikLayer: "Point Layer", powerBiEquivalent: "ArcGIS Maps for Power BI", alternativeOptions: ["Azure Maps", "Mapbox Visual", "Icon Map"], featureParity: 85, gaps: ["Custom SVG markers limited", "Clustering behavior differs"], workarounds: ["Use Icon Map for custom markers", "Pre-aggregate data for clustering"], notes: "Best parity with ArcGIS." },
  { qlikLayer: "Area Layer", powerBiEquivalent: "Filled Map", alternativeOptions: ["Shape Map", "ArcGIS Maps", "Azure Maps"], featureParity: 75, gaps: ["Custom boundaries require TopoJSON", "Gradient fills limited"], workarounds: ["Convert SHP to TopoJSON for Shape Map"], notes: "Shape Map provides better custom region support." },
  { qlikLayer: "Line Layer", powerBiEquivalent: "Route Map (AppSource)", alternativeOptions: ["Flow Map", "ArcGIS Maps", "Custom Mapbox Visual"], featureParity: 60, gaps: ["Animated paths not native", "Route optimization missing"], workarounds: ["Use third-party Flow Map visual"], notes: "Requires AppSource visuals for full functionality." },
  { qlikLayer: "Density Layer", powerBiEquivalent: "Heat Map (via ArcGIS)", alternativeOptions: ["Azure Maps Heat Map", "Mapbox Heatmap"], featureParity: 80, gaps: ["Intensity calculation differs"], workarounds: ["Adjust radius and intensity parameters"], notes: "ArcGIS provides the closest experience." },
  { qlikLayer: "Chart Layer", powerBiEquivalent: "Small Multiples + Map", alternativeOptions: ["Drill-through maps", "Synoptic Panel"], featureParity: 55, gaps: ["Overlay charts on map limited"], workarounds: ["Use small multiples layout"], notes: "Power BI handles this differently." },
];

const GEO_SPATIAL_FUNCTIONS: GeoSpatialFunctionMapping[] = [
  { qlikFunction: "GeoDistance(point1, point2)", daxEquivalent: "Custom measure with Haversine formula", powerQueryEquivalent: "Custom M function (Number.Sqrt, Number.Cos)", thirdPartyOption: "Azure Maps Distance API", complexity: "Medium", notes: "Haversine formula required" },
  { qlikFunction: "GeoWithin(point, boundary)", daxEquivalent: "Not directly available — spatial join", powerQueryEquivalent: "Pre-compute in data preparation", thirdPartyOption: "Azure Maps Spatial APIs / PostGIS", complexity: "High", notes: "Point-in-polygon testing should be pre-computed" },
  { qlikFunction: "GeoMakePoint(lat, long)", daxEquivalent: "Separate Latitude/Longitude columns", powerQueryEquivalent: '[Latitude] & ", " & [Longitude]', thirdPartyOption: "Native in most map visuals", complexity: "Low", notes: "Power BI uses lat/long columns directly" },
  { qlikFunction: "GeoCoordinates(point)", daxEquivalent: "Already separate columns", powerQueryEquivalent: "Split coordinate column", thirdPartyOption: "Built-in", complexity: "Low", notes: "No conversion needed if columns separate" },
  { qlikFunction: "GeoBoundingBox(geometry)", daxEquivalent: "MIN/MAX over Latitude/Longitude", powerQueryEquivalent: "List.Min/List.Max", thirdPartyOption: "Azure Maps API", complexity: "Medium", notes: "Aggregate calculation" },
];

function detectGeometryType(token: string): "POINT" | "LINESTRING" | "POLYGON" | "MULTIPOLYGON" | "OTHER" {
  const t = token.trim().toUpperCase();
  if (t.startsWith("POINT")) return "POINT";
  if (t.startsWith("LINESTRING")) return "LINESTRING";
  if (t.startsWith("POLYGON")) return "POLYGON";
  if (t.startsWith("MULTIPOLYGON")) return "MULTIPOLYGON";
  return "OTHER";
}

export function convertGeoAnalytics(
  sourceFormat: GeoSourceFormat,
  inputData: string,
  layerType?: string,
): GeoAnalyticsConvertResult {
  const warnings: string[] = [];
  const detected: string[] = [];
  let pointCount = 0, lineCount = 0, polygonCount = 0;
  let convertedData = "";
  let targetFormat = "Power BI lat/long columns";

  if (sourceFormat === "wkt") {
    const lines = inputData.split(/\r?\n/).filter((l) => l.trim().length > 0);
    const outRows: string[] = [];
    for (const line of lines) {
      const type = detectGeometryType(line);
      if (type === "OTHER") {
        warnings.push(`Unrecognized WKT geometry: "${line.slice(0, 60)}"`);
        continue;
      }
      detected.push(type);
      if (type === "POINT") {
        const m = line.match(/POINT\s*\(\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s*\)/i);
        if (m) {
          pointCount++;
          outRows.push(`Latitude: ${m[2]}, Longitude: ${m[1]}`);
        } else {
          warnings.push("Malformed POINT — could not extract coordinates");
        }
      } else if (type === "LINESTRING") {
        lineCount++;
        outRows.push(`-- LINESTRING preserved as WKT for Azure Maps visual: ${line}`);
        warnings.push("Lines require Azure Maps or Mapbox visual (not native to Power BI)");
      } else {
        polygonCount++;
        outRows.push(`-- POLYGON preserved as WKT; convert to TopoJSON for Shape Map: ${line.slice(0, 80)}…`);
        warnings.push("Polygons require TopoJSON conversion for Shape Map, or Azure Maps for native WKT");
      }
    }
    targetFormat = "Power BI lat/long + Azure Maps WKT";
    convertedData = outRows.join("\n");
  } else if (sourceFormat === "geojson") {
    try {
      const parsed = JSON.parse(inputData);
      const features = Array.isArray(parsed?.features) ? parsed.features : parsed?.type === "Feature" ? [parsed] : [];
      for (const f of features) {
        const gtype = String(f?.geometry?.type ?? "").toUpperCase();
        detected.push(gtype || "UNKNOWN");
        if (gtype === "POINT") pointCount++;
        else if (gtype === "LINESTRING" || gtype === "MULTILINESTRING") lineCount++;
        else if (gtype === "POLYGON" || gtype === "MULTIPOLYGON") polygonCount++;
      }
      if (features.length === 0) warnings.push("No GeoJSON features detected — input may be malformed");
      targetFormat = "Power Query M (Json.Document)";
      convertedData = `let
    Source = Json.Document(File.Contents("geodata.json")),
    Features = Source[features],
    Expanded = Table.FromList(Features, Splitter.SplitByNothing()),
    Properties = Table.ExpandRecordColumn(Expanded, "Column1", {"properties", "geometry"}),
    Coords = Table.AddColumn(Properties, "Longitude", each [geometry][coordinates]{0}),
    Final = Table.AddColumn(Coords, "Latitude", each [geometry][coordinates]{1})
in
    Final
// Detected ${features.length} feature(s): ${detected.join(", ") || "none"}`;
    } catch (e) {
      warnings.push(`Invalid GeoJSON: ${(e as Error).message}`);
      convertedData = "// GeoJSON parse failed — see warnings";
      targetFormat = "Invalid";
    }
  } else {
    const lines = inputData.split(/\r?\n/).filter((l) => l.trim().length > 0);
    const latLongLines = lines.filter((l) => /lat|long|geomakepoint/i.test(l));
    pointCount = latLongLines.length;
    detected.push(...latLongLines.map(() => "POINT"));
    if (latLongLines.length === 0) warnings.push("No latitude/longitude or GeoMakePoint usage detected in input");
    targetFormat = "Power Query column-type validation";
    convertedData = `// Power BI accepts lat/long directly. Validate column types:
= Table.TransformColumnTypes(Source, {
    {"Latitude", type number},
    {"Longitude", type number}
})
// Ensure Latitude ∈ [-90, 90] and Longitude ∈ [-180, 180]`;
  }

  let layerRecommendations = GEO_LAYER_CATALOG;
  if (layerType) {
    const filtered = GEO_LAYER_CATALOG.filter((l) => l.qlikLayer.toLowerCase().includes(layerType.toLowerCase()));
    if (filtered.length > 0) layerRecommendations = filtered;
  }

  const featureParityAvg = layerRecommendations.length === 0
    ? 0
    : Math.round(layerRecommendations.reduce((s, l) => s + l.featureParity, 0) / layerRecommendations.length);

  return {
    sourceFormat,
    targetFormat,
    convertedData,
    detectedGeometryTypes: detected,
    warnings,
    layerRecommendations,
    spatialFunctionMappings: GEO_SPATIAL_FUNCTIONS,
    summary: {
      totalGeometries: pointCount + lineCount + polygonCount,
      pointCount,
      lineCount,
      polygonCount,
      featureParityAvg,
    },
  };
}

// ── Wave 8: QMC security rules translator ────────────────────────────
function inferWorkspaceFromResource(resourceFilter: string, category: string): string {
  if (resourceFilter === "*") return "All Workspaces";
  const cleaned = resourceFilter.replace(/^Stream_/i, "").replace(/^Hub_/i, "").replace(/_/g, " ").trim();
  if (!cleaned) return `${category} Workspace`;
  return `${cleaned} Workspace`;
}

function inferRoleFromActions(actions: string[]): WorkspaceRoleAssignment["recommendedRole"] {
  const set = new Set(actions);
  if (set.has("delete") && set.has("change_role") && set.has("change_owner")) return "Admin";
  if (set.has("publish") || (set.has("create") && set.has("update"))) return "Member";
  if (set.has("create") || set.has("update")) return "Contributor";
  return "Viewer";
}

function inferPrincipal(rule: QmcSecurityRuleInput): string {
  for (const c of rule.conditions) {
    if (c.group) return `Azure AD Group: ${c.group}`;
    if (c.userAttribute && c.value) return `${c.userAttribute}=${c.value}`;
    if (c.customProperty && c.value) return `Custom: ${c.customProperty}=${c.value}`;
  }
  return "Unscoped (broad access)";
}

function classifyRuleMapping(category: string): "direct" | "manual" | "no_equivalent" | "gap" {
  switch (category) {
    case "stream":
    case "hub":
    case "license":
      return "direct";
    case "custom_property":
    case "data_connection":
    case "content_library":
      return "manual";
    case "load_balancing":
      return "no_equivalent";
    default:
      return "manual";
  }
}

const QMC_COMPLIANCE_TEMPLATE = [
  { id: "1", category: "Identity", requirement: "Map all Qlik user directories to Azure AD" },
  { id: "2", category: "Identity", requirement: "Sync group memberships to Azure AD groups" },
  { id: "3", category: "Identity", requirement: "Configure SSO with Azure AD" },
  { id: "4", category: "Access Control", requirement: "Create workspace structure matching streams" },
  { id: "5", category: "Access Control", requirement: "Assign workspace roles based on Qlik permissions" },
  { id: "6", category: "Access Control", requirement: "Configure Power BI App distribution" },
  { id: "7", category: "Data Security", requirement: "Convert Section Access to RLS" },
  { id: "8", category: "Data Security", requirement: "Apply sensitivity labels to datasets" },
  { id: "9", category: "Data Security", requirement: "Configure gateway data source permissions" },
  { id: "10", category: "Governance", requirement: "Set up audit logging" },
  { id: "11", category: "Governance", requirement: "Configure data loss prevention policies" },
  { id: "12", category: "Governance", requirement: "Establish workspace governance policy" },
];

export function translateQmcSecurityRules(
  rules: QmcSecurityRuleInput[],
): QmcSecurityRulesTranslateResult {
  const workspaceMappings: WorkspaceRoleAssignment[] = [];
  const rlsRecommendations: QmcSecurityRulesTranslateResult["rlsRecommendations"] = [];
  const gaps: QmcSecurityRulesTranslateResult["gapAnalysis"] = [];
  const workspaces = new Set<string>();

  rules.forEach((rule, idx) => {
    const id = rule.id ?? `rule-${idx}`;
    const status = rule.status ?? "enabled";
    if (status === "disabled") return;

    const workspace = inferWorkspaceFromResource(rule.resourceFilter, rule.category);
    workspaces.add(workspace);
    const role = inferRoleFromActions(rule.actions);
    const principal = inferPrincipal(rule);
    const mappingStatus = classifyRuleMapping(rule.category);

    workspaceMappings.push({
      ruleId: id,
      ruleName: rule.name,
      workspaceName: workspace,
      recommendedRole: role,
      principal,
      rationale:
        rule.category === "stream" || rule.category === "hub"
          ? "Qlik streams/hubs map 1:1 to Power BI workspaces; role derived from Qlik action set"
          : rule.category === "license"
            ? "License rules map to Azure AD group-based licensing"
            : rule.category === "custom_property"
              ? "Custom properties partially map to Sensitivity Labels (manual review)"
              : rule.category === "data_connection"
                ? "Data connection rules map to gateway permissions (less granular)"
                : rule.category === "content_library"
                  ? "Content library has no direct workspace equivalent — use shared dataset workspace"
                  : "Load balancing has no Power BI equivalent — handled by Premium capacity",
      mappingStatus,
    });

    if (rule.category === "stream" && rule.conditions.some((c) => c.userAttribute)) {
      const cond = rule.conditions.find((c) => c.userAttribute && c.value);
      if (cond) {
        rlsRecommendations.push({
          ruleId: id,
          ruleName: rule.name,
          daxFilter: `[${cond.userAttribute}] = USERPRINCIPALNAME() || [${cond.userAttribute}] = "${cond.value}"`,
          targetTable: rule.resourceFilter || "FactTable",
        });
      }
    }

    if (mappingStatus === "no_equivalent") {
      gaps.push({ ruleId: id, ruleName: rule.name, reason: "Qlik load balancing has no Power BI equivalent — covered by Premium capacity SKU sizing", severity: "medium" });
    } else if (mappingStatus === "gap") {
      gaps.push({ ruleId: id, ruleName: rule.name, reason: "Security gap detected", severity: "high" });
    } else if (rule.actions.includes("change_role") && role !== "Admin") {
      gaps.push({ ruleId: id, ruleName: rule.name, reason: "Rule grants change_role but inferred role is not Admin — review", severity: "medium" });
    }
    if (rule.resourceFilter === "*" && rule.actions.length > 4) {
      gaps.push({ ruleId: id, ruleName: rule.name, reason: "Wildcard resource with broad actions — verify privileged-access intent", severity: "high" });
    }
  });

  const enabledRules = rules.filter((r) => (r.status ?? "enabled") === "enabled").length;
  const directMappings = workspaceMappings.filter((m) => m.mappingStatus === "direct").length;
  const manualMappings = workspaceMappings.filter((m) => m.mappingStatus === "manual").length;

  const addressedByCategory: Record<string, number> = {};
  if (workspaceMappings.length > 0) addressedByCategory["Access Control"] = 2;
  if (rlsRecommendations.length > 0) addressedByCategory["Data Security"] = 1;
  if (rules.some((r) => r.conditions.some((c) => c.group))) addressedByCategory["Identity"] = 2;

  const complianceProgress = ["Identity", "Access Control", "Data Security", "Governance"].map((cat) => {
    const total = QMC_COMPLIANCE_TEMPLATE.filter((c) => c.category === cat).length;
    const addressed = Math.min(addressedByCategory[cat] ?? 0, total);
    return { category: cat, total, addressed, percent: total === 0 ? 0 : Math.round((addressed / total) * 100) };
  });

  return {
    workspaceMappings,
    rlsRecommendations,
    gapAnalysis: gaps,
    complianceProgress,
    summary: {
      totalRules: rules.length,
      enabledRules,
      directMappings,
      manualMappings,
      gaps: gaps.length,
      workspacesNeeded: workspaces.size,
    },
  };
}

// ── Wave 8: Sensitivity labels mapper ────────────────────────────────
const SENSITIVITY_HIERARCHIES: Record<SensitivityIndustry, { id: string; name: string; level: number; description: string; protection: SensitivityProtectionSettings }[]> = {
  general: [
    { id: "public", name: "Public", level: 1, description: "Information intended for public disclosure", protection: { encryption: false, watermark: false, preventCopy: false, preventPrint: false, preventExport: false, accessControl: "open" } },
    { id: "internal", name: "Internal/General", level: 2, description: "Information for internal use within the organization", protection: { encryption: false, watermark: false, preventCopy: false, preventPrint: false, preventExport: false, accessControl: "internal" } },
    { id: "confidential", name: "Confidential", level: 3, description: "Sensitive business information requiring protection", protection: { encryption: true, watermark: true, preventCopy: true, preventPrint: false, preventExport: true, accessControl: "restricted" } },
    { id: "highly-confidential", name: "Highly Confidential", level: 4, description: "Critical data with strict access controls", protection: { encryption: true, watermark: true, preventCopy: true, preventPrint: true, preventExport: true, accessControl: "confidential" } },
  ],
  healthcare: [
    { id: "public-health", name: "Public Health Info", level: 1, description: "Public health statistics and general information", protection: { encryption: false, watermark: false, preventCopy: false, preventPrint: false, preventExport: false, accessControl: "open" } },
    { id: "internal-ops", name: "Internal Operations", level: 2, description: "Internal operational data without PHI", protection: { encryption: false, watermark: false, preventCopy: false, preventPrint: false, preventExport: false, accessControl: "internal" } },
    { id: "phi-limited", name: "PHI - Limited Dataset", level: 3, description: "Limited dataset with some identifiers removed", protection: { encryption: true, watermark: true, preventCopy: true, preventPrint: false, preventExport: true, accessControl: "restricted" } },
    { id: "phi-full", name: "PHI - Full Protected", level: 4, description: "Full PHI requiring maximum security controls", protection: { encryption: true, watermark: true, preventCopy: true, preventPrint: true, preventExport: true, accessControl: "confidential" } },
  ],
  finance: [
    { id: "public-financial", name: "Public Financial", level: 1, description: "Published financial reports and disclosures", protection: { encryption: false, watermark: false, preventCopy: false, preventPrint: false, preventExport: false, accessControl: "open" } },
    { id: "internal-financial", name: "Internal Financial", level: 2, description: "Internal financial metrics and KPIs", protection: { encryption: false, watermark: false, preventCopy: false, preventPrint: false, preventExport: false, accessControl: "internal" } },
    { id: "confidential-financial", name: "Confidential Financial", level: 3, description: "Pre-release financials and forecasts", protection: { encryption: true, watermark: true, preventCopy: true, preventPrint: false, preventExport: true, accessControl: "restricted" } },
    { id: "pci-restricted", name: "PCI Restricted", level: 4, description: "Cardholder data and payment information", protection: { encryption: true, watermark: true, preventCopy: true, preventPrint: true, preventExport: true, accessControl: "confidential" } },
  ],
};

const SENSITIVITY_REGULATIONS: Record<SensitivityIndustry, string[]> = {
  general: ["GDPR", "CCPA", "Corporate Policy"],
  healthcare: ["Healthcare Privacy", "HITECH", "State Privacy Laws"],
  finance: ["SOX", "PCI-DSS", "GLBA", "SEC Rules"],
};

interface SensitivityPattern {
  pattern: RegExp;
  level: 1 | 2 | 3 | 4;
  category: string;
  rationale: string;
}

const SENSITIVITY_PATTERNS: SensitivityPattern[] = [
  { pattern: /\bACCESS\s*=\s*ADMIN\b/i, level: 4, category: "Access Type", rationale: "Full administrative access requires highest protection level" },
  { pattern: /\bACCESS\s*=\s*USER\b/i, level: 2, category: "Access Type", rationale: "Standard user access maps to internal classification" },
  { pattern: /\bUSERID\s*\(\s*['"]?\*['"]?\s*\)/i, level: 1, category: "User Patterns", rationale: "Wildcard user access typically indicates public data" },
  { pattern: /\bUSERID\s*\(\s*['"][^'"]*\\\*['"]\s*\)/i, level: 2, category: "User Patterns", rationale: "Domain-based access suggests internal classification" },
  { pattern: /\bGROUP\s*\(\s*['"](Executives|C-Suite|Leadership)['"]\s*\)/i, level: 3, category: "Group Patterns", rationale: "Executive groups often access sensitive data" },
  { pattern: /\bGROUP\s*\(\s*['"](Finance|Accounting|Treasury)['"]\s*\)/i, level: 4, category: "Group Patterns", rationale: "Financial data requires highest protection" },
  { pattern: /\bGROUP\s*\(\s*['"](HR|HumanResources|Payroll)['"]\s*\)/i, level: 4, category: "Group Patterns", rationale: "HR data contains PII requiring strict controls" },
  { pattern: /\bOMIT\s+Field\s*=\s*['"]?(Salary|Compensation|Bonus)['"]?/i, level: 3, category: "Field Restrictions", rationale: "Field omission for compensation indicates sensitive column data" },
  { pattern: /\bOMIT\s+Field\s*=\s*['"]?(SSN|TaxID|Passport|DOB)['"]?/i, level: 4, category: "Field Restrictions", rationale: "PII fields require maximum protection" },
  { pattern: /\bREDUCTION\s+Field\s*=/i, level: 3, category: "Data Reduction", rationale: "Row-level reduction indicates data sensitivity" },
  { pattern: /\bNTNAME\s*\(/i, level: 2, category: "Authentication", rationale: "NT authentication suggests internal users" },
  { pattern: /\bSERIAL\s*=/i, level: 3, category: "License Patterns", rationale: "Custom serial restrictions for specific access" },
];

export function mapSensitivityLabels(
  sectionAccessRows: string[],
  industry: SensitivityIndustry = "general",
): SensitivityLabelsMapResult {
  const hierarchy = SENSITIVITY_HIERARCHIES[industry];
  const assignments: { qlikAccess: string; level: number; pattern: string | null; category: string; rationale: string }[] = [];
  const unmatched: string[] = [];

  for (const raw of sectionAccessRows) {
    const row = raw.trim();
    if (!row) continue;
    let matchedAny = false;
    let highestLevel = 0;
    let chosenPattern: SensitivityPattern | null = null;
    for (const p of SENSITIVITY_PATTERNS) {
      if (p.pattern.test(row)) {
        matchedAny = true;
        if (p.level > highestLevel) {
          highestLevel = p.level;
          chosenPattern = p;
        }
      }
    }
    if (matchedAny && chosenPattern) {
      assignments.push({
        qlikAccess: row,
        level: highestLevel,
        pattern: chosenPattern.pattern.source,
        category: chosenPattern.category,
        rationale: chosenPattern.rationale,
      });
    } else {
      unmatched.push(row);
      assignments.push({
        qlikAccess: row,
        level: 2,
        pattern: null,
        category: "Unrecognized",
        rationale: "No pattern match — defaulting to Internal/General classification (manual review recommended)",
      });
    }
  }

  const result = assignments.map<SensitivityLabelsMapResult["assignments"][number]>((a) => {
    const tier = hierarchy.find((h) => h.level === a.level) ?? hierarchy[hierarchy.length - 1];
    return {
      qlikAccess: a.qlikAccess,
      recommendedLabelId: tier.id,
      recommendedLabelName: tier.name,
      level: tier.level,
      protection: tier.protection,
      rationale: a.rationale,
      matchedPattern: a.pattern,
      category: a.category,
    };
  });

  const distinctLabels = new Set(result.map((r) => r.recommendedLabelId)).size;
  const highest = result.reduce((m, r) => Math.max(m, r.level), 0);

  return {
    industry,
    hierarchy,
    assignments: result,
    unmatchedAccessRows: unmatched,
    summary: {
      totalRows: result.length,
      matched: result.length - unmatched.length,
      unmatched: unmatched.length,
      distinctLabelsUsed: distinctLabels,
      highestLevelAssigned: highest,
      regulations: SENSITIVITY_REGULATIONS[industry],
    },
  };
}

// ============================================================================
// Wave 9 — QlikView script analysis, workspace suggestion, rollback plan
// ============================================================================

import type {
  QlikViewScriptAnalyzeResult,
  QlikViewScriptIssue,
  QlikViewIssueType,
  QlikViewIssueSeverity,
  WorkspaceSuggestStreamInput,
  WorkspaceSuggestAppInput,
  WorkspaceSuggestResult,
  SuggestedWorkspace,
  WorkspaceValidationIssue,
  WorkspaceSensitivity,
  WorkspaceCapacity,
  RollbackTriggerInput,
  RollbackStepInput,
  RollbackContactInput,
  RollbackPlanBuildResult,
} from "../../shared/analytics.js";

interface QlikViewPattern {
  pattern: RegExp;
  type: QlikViewIssueType;
  description: string;
  suggestion: string;
}

const QLIKVIEW_PATTERNS: QlikViewPattern[] = [
  { pattern: /OLEDB\s+CONNECT/i, type: "oledb", description: "OLE DB Connection", suggestion: "Use ODBC connection or REST connector" },
  { pattern: /ODBC\s+CONNECT\s+TO\s+[^;]+;/i, type: "connection", description: "ODBC Connection with embedded credentials", suggestion: "Use Data Connection from QMC" },
  { pattern: /CONNECT\s+TO\s+[^;]+;/i, type: "connection", description: "Direct connection string", suggestion: "Create a Data Connection in Qlik Sense" },
  { pattern: /FROM\s+[A-Z]:\\/i, type: "syntax", description: "Absolute file path", suggestion: "Use lib:// syntax with Data Connections" },
  { pattern: /Binary\s+\[/i, type: "syntax", description: "Binary Load statement", suggestion: "Use QVD files for data transfer" },
  { pattern: /InputField/i, type: "legacy_function", description: "Input Field definition", suggestion: "Use variables or custom extensions" },
  { pattern: /\bTRACE\b/i, type: "legacy_function", description: "TRACE statement (works but behavior differs)", suggestion: "Review TRACE usage for debugging" },
  { pattern: /GetRegistryString/i, type: "legacy_function", description: "Registry access function", suggestion: "Use environment variables or data connections" },
  { pattern: /QVUser\(\)/i, type: "legacy_function", description: "QVUser function", suggestion: "Use OSUser() in Qlik Sense" },
  { pattern: /DocumentPath\(\)/i, type: "legacy_function", description: "DocumentPath function", suggestion: "Use server-side data connections" },
  { pattern: /DocumentName\(\)/i, type: "legacy_function", description: "DocumentName function", suggestion: "Review usage - behavior may differ" },
  { pattern: /gauge\s*:/i, type: "deprecated_chart", description: "Gauge chart definition", suggestion: "Use KPI or Gauge visualization in Sense" },
  { pattern: /block\s+chart/i, type: "deprecated_chart", description: "Block Chart", suggestion: "Use Treemap or alternative visualization" },
  { pattern: /mekko\s+chart/i, type: "deprecated_chart", description: "Mekko Chart", suggestion: "Use Mekko extension or bar charts" },
  { pattern: /radar\s+chart/i, type: "deprecated_chart", description: "Radar Chart", suggestion: "Use Radar Chart extension" },
  { pattern: /funnel\s+chart/i, type: "deprecated_chart", description: "Funnel Chart", suggestion: "Use Funnel Chart extension" },
  { pattern: /grid\s+chart/i, type: "deprecated_chart", description: "Grid Chart", suggestion: "Use Heatmap or Pivot Table" },
];

function severityForType(t: QlikViewIssueType): QlikViewIssueSeverity {
  if (t === "oledb" || t === "syntax") return "critical";
  if (t === "legacy_function") return "warning";
  return "info";
}

export function analyzeQlikViewScript(script: string): QlikViewScriptAnalyzeResult {
  const lines = script.split("\n");
  const issues: QlikViewScriptIssue[] = [];
  let issueId = 1;
  const byType: Record<QlikViewIssueType, number> = {
    oledb: 0, connection: 0, syntax: 0, legacy_function: 0, deprecated_chart: 0,
  };

  lines.forEach((rawLine, idx) => {
    const line = rawLine.trim();
    if (!line) return;
    for (const p of QLIKVIEW_PATTERNS) {
      if (p.pattern.test(line)) {
        const sev = severityForType(p.type);
        issues.push({
          id: `issue-${issueId++}`,
          line: idx + 1,
          type: p.type,
          severity: sev,
          description: p.description,
          qlikViewSyntax: line,
          qlikSenseEquivalent: p.suggestion,
        });
        byType[p.type] += 1;
      }
    }
  });

  const critical = issues.filter((i) => i.severity === "critical").length;
  const warning = issues.filter((i) => i.severity === "warning").length;
  const info = issues.filter((i) => i.severity === "info").length;
  const uniqueSuggestions = Array.from(new Set(issues.map((i) => i.qlikSenseEquivalent)));

  return {
    issues,
    summary: { total: issues.length, critical, warning, info, byType, totalLines: lines.length },
    uniqueSuggestions,
  };
}

// ----------------------------------------------------------------------------
// Workspace deployment suggester
// ----------------------------------------------------------------------------

const SENSITIVITY_LEVELS: WorkspaceSensitivity[] = ["public", "internal", "confidential", "highly-confidential"];

function detectAppCircularDependencies(apps: WorkspaceSuggestAppInput[]): string[][] {
  const cycles: string[][] = [];
  const byId = new Map(apps.map((a) => [a.id, a] as const));
  const visited = new Set<string>();
  const stack = new Set<string>();
  const seenCycleKey = new Set<string>();

  function dfs(id: string, path: string[]): void {
    visited.add(id);
    stack.add(id);
    const a = byId.get(id);
    if (a) {
      for (const dep of a.dependencies ?? []) {
        if (!byId.has(dep)) continue;
        if (!visited.has(dep)) {
          dfs(dep, [...path, dep]);
        } else if (stack.has(dep)) {
          const startIdx = path.indexOf(dep);
          const cycle = startIdx >= 0 ? [...path.slice(startIdx), dep] : [...path, dep];
          const key = [...cycle].sort().join("|");
          if (!seenCycleKey.has(key)) {
            seenCycleKey.add(key);
            cycles.push(cycle);
          }
        }
      }
    }
    stack.delete(id);
  }

  for (const a of apps) if (!visited.has(a.id)) dfs(a.id, [a.id]);
  return cycles;
}

export function suggestWorkspaceLayout(
  streams: WorkspaceSuggestStreamInput[],
  apps: WorkspaceSuggestAppInput[],
): WorkspaceSuggestResult {
  const workspaces: SuggestedWorkspace[] = [];
  const validationIssues: WorkspaceValidationIssue[] = [];

  for (const stream of streams) {
    const streamApps = apps.filter((a) => a.streamId === stream.id);
    if (streamApps.length === 0) continue;

    let maxSensitivity: WorkspaceSensitivity = "public";
    for (const a of streamApps) {
      const cur = a.dataSensitivity ?? "internal";
      if (SENSITIVITY_LEVELS.indexOf(cur) > SENSITIVITY_LEVELS.indexOf(maxSensitivity)) {
        maxSensitivity = cur;
      }
    }
    const hasRealtime = streamApps.some(
      (a) => a.refreshFrequency === "realtime" || a.refreshFrequency === "hourly",
    );
    const hasHighComplexity = streamApps.some((a) => a.complexity === "high");
    const userCount = stream.userCount ?? 0;
    let capacity: WorkspaceCapacity = "shared";
    let reasoning = "Default shared capacity (low sensitivity, no realtime, low user count).";
    if (maxSensitivity === "highly-confidential" || hasRealtime) {
      capacity = "premium";
      reasoning = maxSensitivity === "highly-confidential"
        ? "Premium required for highly-confidential data isolation."
        : "Premium required for realtime/hourly refresh SLAs.";
    } else if (hasHighComplexity || userCount > 100) {
      capacity = "ppu";
      reasoning = hasHighComplexity
        ? "PPU recommended for high-complexity dashboards."
        : `PPU recommended for stream user count > 100 (got ${userCount}).`;
    }

    const securityRules = stream.securityRules ?? [];
    const accessRoles = securityRules.length === 0
      ? []
      : securityRules.map((rule, idx) => ({
          qlikRole: rule,
          powerBIRole: (idx === 0 ? "Admin" : idx === 1 ? "Member" : "Viewer") as
            "Admin" | "Member" | "Contributor" | "Viewer",
          userCount: Math.floor(userCount / Math.max(securityRules.length, 1)),
        }));

    if (securityRules.length === 0) {
      validationIssues.push({
        id: `nosec-${stream.id}`,
        type: "no-security-rules",
        severity: "warning",
        message: `Stream "${stream.name}" has no security rules defined`,
        recommendation: "Define at least one Qlik security rule before workspace cutover so role inheritance is meaningful.",
      });
    }

    const wsId = `ws-suggested-${stream.id}`;
    const dept = stream.department ?? stream.name;
    workspaces.push({
      id: wsId,
      name: `${dept}_${stream.name.replace(/\s+/g, "_")}`,
      capacityType: capacity,
      sensitivityLabel: maxSensitivity,
      appIds: streamApps.map((a) => a.id),
      accessRoles,
      datasetSharingEnabled: maxSensitivity !== "highly-confidential",
      rlsEnabled: streamApps.some((a) => (a.rlsRuleCount ?? 0) > 0),
      reasoning,
    });

    const adminCount = accessRoles.filter((r) => r.powerBIRole === "Admin").reduce((s, r) => s + r.userCount, 0);
    const totalUsers = accessRoles.reduce((s, r) => s + r.userCount, 0);
    if (totalUsers > 0 && adminCount > totalUsers * 0.3 && adminCount > 5) {
      validationIssues.push({
        id: `overpriv-${wsId}`,
        type: "over-privileged",
        severity: "warning",
        workspaceId: wsId,
        message: `Workspace "${dept}_${stream.name}" assigns ${adminCount} admins (${Math.round((adminCount / totalUsers) * 100)}% of users)`,
        recommendation: "Review admin assignments. Consider demoting some users to Member or Contributor.",
      });
    }
  }

  // Orphans: apps whose streamId doesn't resolve
  const streamIds = new Set(streams.map((s) => s.id));
  const orphans = apps.filter((a) => !streamIds.has(a.streamId));
  for (const a of orphans) {
    validationIssues.push({
      id: `orphan-${a.id}`,
      type: "missing-stream",
      severity: "warning",
      appIds: [a.id],
      message: `App "${a.name}" references unknown stream "${a.streamId}"`,
      recommendation: "Either add the stream to the input or reassign the app to an existing stream.",
    });
  }

  // Cycles
  const cycles = detectAppCircularDependencies(apps);
  cycles.forEach((cycle, idx) => {
    const names = cycle.map((id) => apps.find((a) => a.id === id)?.name ?? id);
    validationIssues.push({
      id: `cycle-${idx}`,
      type: "circular-dependency",
      severity: "critical",
      appIds: cycle,
      message: `Circular dependency detected: ${names.join(" → ")}`,
      recommendation: "Break the cycle by removing one dependency before workspace cutover.",
    });
  });

  return {
    workspaces,
    validationIssues,
    summary: {
      totalApps: apps.length,
      totalStreams: streams.length,
      totalWorkspaces: workspaces.length,
      premiumCount: workspaces.filter((w) => w.capacityType === "premium").length,
      ppuCount: workspaces.filter((w) => w.capacityType === "ppu").length,
      sharedCount: workspaces.filter((w) => w.capacityType === "shared").length,
      orphanedAppCount: orphans.length,
      criticalIssues: validationIssues.filter((v) => v.severity === "critical").length,
      warningIssues: validationIssues.filter((v) => v.severity === "warning").length,
    },
  };
}

// ----------------------------------------------------------------------------
// Rollback plan builder
// ----------------------------------------------------------------------------

const DEFAULT_ROLLBACK_TRIGGERS: RollbackTriggerInput[] = [
  { id: "t1", category: "Data Integrity", trigger: "Data discrepancy > 1% between source and target", severity: "critical", threshold: "1%", autoRollback: true },
  { id: "t2", category: "Performance", trigger: "Report load time > 300% of baseline", severity: "major", threshold: "300%", autoRollback: false },
  { id: "t3", category: "Availability", trigger: "Power BI Service unavailable > 30 minutes", severity: "critical", threshold: "30 min", autoRollback: true },
  { id: "t4", category: "User Access", trigger: "More than 20% of users unable to access reports", severity: "critical", threshold: "20%", autoRollback: true },
  { id: "t5", category: "Data Refresh", trigger: "Scheduled refresh failures > 3 consecutive", severity: "major", threshold: "3 failures", autoRollback: false },
  { id: "t6", category: "Security", trigger: "RLS bypass or unauthorized data access detected", severity: "critical", threshold: "Any incident", autoRollback: true },
  { id: "t7", category: "Business Process", trigger: "Critical business report unavailable", severity: "major", threshold: "Any critical report", autoRollback: false },
  { id: "t8", category: "Integration", trigger: "API or gateway failures affecting > 50% of data sources", severity: "critical", threshold: "50%", autoRollback: true },
];

const DEFAULT_ROLLBACK_STEPS: RollbackStepInput[] = [
  { id: "s1", order: 1, phase: "Detection", action: "Confirm rollback trigger condition met", responsible: "Migration Lead", duration: "5 min", dependencies: [], verification: "Document incident details and timestamp" },
  { id: "s2", order: 2, phase: "Detection", action: "Assess severity and impact scope", responsible: "Technical Lead", duration: "10 min", dependencies: ["s1"], verification: "Complete impact assessment checklist" },
  { id: "s3", order: 3, phase: "Authorization", action: "Notify executive sponsor and obtain rollback approval", responsible: "Migration Lead", duration: "15 min", dependencies: ["s2"], verification: "Written approval received" },
  { id: "s4", order: 4, phase: "Authorization", action: "Activate incident response team", responsible: "IT Operations", duration: "5 min", dependencies: ["s3"], verification: "All team members acknowledged" },
  { id: "s5", order: 5, phase: "Communication", action: "Send initial notification to affected users", responsible: "Communications Lead", duration: "10 min", dependencies: ["s4"], verification: "Notification sent via email/Teams" },
  { id: "s6", order: 6, phase: "Execution", action: "Redirect users to Qlik environment", responsible: "IT Operations", duration: "15 min", dependencies: ["s5"], verification: "URL redirects active and tested" },
  { id: "s7", order: 7, phase: "Execution", action: "Restore Qlik server to full capacity", responsible: "Infrastructure Team", duration: "30 min", dependencies: ["s6"], verification: "All Qlik services running" },
  { id: "s8", order: 8, phase: "Execution", action: "Verify data refresh schedules active in Qlik", responsible: "Data Team", duration: "20 min", dependencies: ["s7"], verification: "Refresh logs show successful execution" },
  { id: "s9", order: 9, phase: "Execution", action: "Re-enable Qlik user access permissions", responsible: "Security Team", duration: "15 min", dependencies: ["s7"], verification: "User access audit completed" },
  { id: "s10", order: 10, phase: "Verification", action: "Validate critical reports are accessible", responsible: "QA Team", duration: "30 min", dependencies: ["s8", "s9"], verification: "All critical reports tested" },
  { id: "s11", order: 11, phase: "Verification", action: "Confirm data accuracy in rolled-back environment", responsible: "Data Team", duration: "45 min", dependencies: ["s10"], verification: "Data validation script passed" },
  { id: "s12", order: 12, phase: "Communication", action: "Send all-clear notification to users", responsible: "Communications Lead", duration: "10 min", dependencies: ["s11"], verification: "Notification sent and confirmed" },
  { id: "s13", order: 13, phase: "Post-Rollback", action: "Conduct root cause analysis", responsible: "Technical Lead", duration: "2 hours", dependencies: ["s12"], verification: "RCA document completed" },
  { id: "s14", order: 14, phase: "Post-Rollback", action: "Update migration plan with lessons learned", responsible: "Migration Lead", duration: "1 hour", dependencies: ["s13"], verification: "Plan updated and reviewed" },
];

const DEFAULT_ROLLBACK_CONTACTS: RollbackContactInput[] = [
  { id: "c1", name: "Executive Sponsor", role: "Executive Sponsor", department: "Executive", email: "sponsor@example.com", phone: "(555) 100-0001", notifyOn: ["Authorization Required", "Rollback Complete"] },
  { id: "c2", name: "Migration Lead", role: "Migration Lead", department: "IT", email: "migration-lead@example.com", phone: "(555) 100-0002", notifyOn: ["Trigger Detected", "Authorization Required", "Rollback Started", "Rollback Complete"] },
  { id: "c3", name: "Technical Lead", role: "Technical Lead", department: "IT", email: "tech-lead@example.com", phone: "(555) 100-0003", notifyOn: ["Trigger Detected", "Rollback Started", "Verification Required"] },
  { id: "c4", name: "Help Desk", role: "User Support", department: "IT Support", email: "helpdesk@example.com", phone: "(555) 100-0000", notifyOn: ["Rollback Started", "Rollback Complete", "User Notification Required"] },
];

function parseDurationMinutes(d: string): number {
  const m = d.match(/(\d+)/);
  if (!m) return 0;
  const v = parseInt(m[1], 10);
  if (/hour/i.test(d)) return v * 60;
  return v;
}

export function buildRollbackPlan(
  projectName: string,
  triggers?: RollbackTriggerInput[],
  steps?: RollbackStepInput[],
  contacts?: RollbackContactInput[],
): RollbackPlanBuildResult {
  const useTriggers = (triggers && triggers.length > 0 ? triggers : DEFAULT_ROLLBACK_TRIGGERS).map((t, i) => ({
    ...t,
    id: t.id ?? `t${i + 1}`,
  }));
  const useSteps = (steps && steps.length > 0 ? steps : DEFAULT_ROLLBACK_STEPS)
    .map((s, i) => ({ ...s, id: s.id ?? `s${i + 1}`, dependencies: s.dependencies ?? [] }))
    .sort((a, b) => a.order - b.order);
  const useContacts = (contacts && contacts.length > 0 ? contacts : DEFAULT_ROLLBACK_CONTACTS).map((c, i) => ({
    ...c,
    id: c.id ?? `c${i + 1}`,
    notifyOn: c.notifyOn ?? [],
    phone: c.phone ?? "",
    department: c.department ?? "",
  }));

  const phaseMap = new Map<string, { stepCount: number; durationMinutes: number }>();
  for (const s of useSteps) {
    const m = parseDurationMinutes(s.duration);
    const cur = phaseMap.get(s.phase) ?? { stepCount: 0, durationMinutes: 0 };
    cur.stepCount += 1;
    cur.durationMinutes += m;
    phaseMap.set(s.phase, cur);
  }
  const phaseBreakdown = Array.from(phaseMap.entries()).map(([phase, v]) => ({ phase, ...v }));
  const totalMinutes = phaseBreakdown.reduce((s, p) => s + p.durationMinutes, 0);
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  const human = hours > 0 ? `~${hours}h ${mins}m` : `~${mins}m`;

  const autoCount = useTriggers.filter((t) => t.autoRollback).length;
  const criticalCount = useTriggers.filter((t) => t.severity === "critical").length;

  const recommendations: { id: string; severity: "critical" | "warning" | "info"; message: string }[] = [];
  if (autoCount === 0) {
    recommendations.push({
      id: "rec-no-auto",
      severity: "warning",
      message: "No triggers are configured for auto-rollback. Manual response increases mean-time-to-recovery.",
    });
  }
  if (criticalCount > 0 && useTriggers.filter((t) => t.severity === "critical" && t.autoRollback).length === 0) {
    recommendations.push({
      id: "rec-critical-manual",
      severity: "critical",
      message: `${criticalCount} critical trigger(s) defined, but none have auto-rollback enabled. Enable auto-rollback for at least the data-integrity and security triggers.`,
    });
  }
  const phases = new Set(useSteps.map((s) => s.phase));
  const requiredPhases = ["Detection", "Authorization", "Execution", "Verification"];
  for (const p of requiredPhases) {
    if (!phases.has(p)) {
      recommendations.push({
        id: `rec-missing-${p.toLowerCase()}`,
        severity: "warning",
        message: `Plan is missing the "${p}" phase. Add at least one step for this phase to ensure full coverage.`,
      });
    }
  }
  if (totalMinutes > 8 * 60) {
    recommendations.push({
      id: "rec-long-rollback",
      severity: "warning",
      message: `Estimated rollback duration is ${human} — consider parallelizing Execution steps to reduce business downtime.`,
    });
  }
  if (useContacts.length < 3) {
    recommendations.push({
      id: "rec-thin-contacts",
      severity: "warning",
      message: "Fewer than 3 emergency contacts defined. Add at least an executive sponsor, technical lead, and communications lead.",
    });
  }

  return {
    projectName,
    triggers: useTriggers,
    steps: useSteps,
    contacts: useContacts,
    phaseBreakdown,
    summary: {
      totalTriggers: useTriggers.length,
      autoRollbackCount: autoCount,
      criticalTriggerCount: criticalCount,
      totalSteps: useSteps.length,
      estimatedDurationMinutes: totalMinutes,
      estimatedDurationHuman: human,
      contactCount: useContacts.length,
    },
    recommendations,
  };
}

// =============================================================================
// Wave 10 — Readiness Assessment, Timeline Generator, CI/CD Template Validator
// =============================================================================

import type {
  ReadinessAssessmentResult,
  ReadinessCategoryResult,
  ReadinessCategoryLevel,
  ReadinessLevel,
  TimelineConfigInput,
  TimelinePhase,
  TimelineMilestone,
  TimelineGenerateResult,
  CicdConfigInput,
  CicdValidateResult,
  CicdRequiredSecret,
  CicdSetupSection,
  CicdValidationIssue,
} from "@shared/analytics";

interface ReadinessCategoryDef {
  id: string;
  name: string;
  weight: number;
  questionIds: string[];
}

const READINESS_CATEGORIES: ReadinessCategoryDef[] = [
  { id: "data-quality", name: "Data Quality", weight: 0.20, questionIds: ["dq1", "dq2", "dq3"] },
  { id: "team-readiness", name: "Team Readiness", weight: 0.18, questionIds: ["tr1", "tr2", "tr3"] },
  { id: "infrastructure", name: "Infrastructure", weight: 0.15, questionIds: ["inf1", "inf2", "inf3"] },
  { id: "governance", name: "Data Governance", weight: 0.17, questionIds: ["gov1", "gov2", "gov3"] },
  { id: "stakeholder", name: "Stakeholder Buy-in", weight: 0.15, questionIds: ["st1", "st2", "st3"] },
  { id: "technical-complexity", name: "Technical Complexity", weight: 0.15, questionIds: ["tc1", "tc2", "tc3"] },
];

const READINESS_RECOMMENDATIONS: Record<string, Record<ReadinessCategoryLevel, string[]>> = {
  "data-quality": {
    low: [
      "Conduct comprehensive data audit before migration",
      "Document all data sources and their refresh schedules",
      "Implement data validation rules for critical fields",
      "Consider data cleansing sprint before migration",
    ],
    medium: [
      "Fill documentation gaps for undocumented sources",
      "Strengthen validation on secondary data sources",
      "Create data dictionary for migration team",
    ],
    high: [
      "Maintain current documentation standards",
      "Set up automated data quality monitoring post-migration",
    ],
  },
  "team-readiness": {
    low: [
      "Invest in Power BI training program immediately",
      "Consider hiring Power BI specialists or consultants",
      "Allocate dedicated migration resources",
      "Leverage VizShift's training modules",
    ],
    medium: [
      "Schedule advanced Power BI training",
      "Create knowledge transfer plan from Qlik experts",
      "Consider Microsoft certifications for key team members",
    ],
    high: [
      "Leverage expert team members as migration leads",
      "Document best practices for knowledge sharing",
    ],
  },
  infrastructure: {
    low: [
      "Procure Power BI Premium or Fabric licenses",
      "Assess network and firewall requirements",
      "Set up development/test Power BI workspaces",
      "Plan gateway infrastructure for on-premise data",
    ],
    medium: [
      "Complete security and network configuration",
      "Test Power BI connectivity to data sources",
      "Set up Power BI governance and workspaces",
    ],
    high: [
      "Optimize existing Power BI capacity",
      "Plan for scale during migration peak",
    ],
  },
  governance: {
    low: [
      "Establish data governance framework before migration",
      "Document all Row Level Security requirements",
      "Map compliance requirements to Power BI features",
      "Consider VizShift's Security Dashboard for compliance tracking",
    ],
    medium: [
      "Update governance documentation for Power BI",
      "Plan RLS migration strategy",
      "Test compliance controls in Power BI",
    ],
    high: [
      "Maintain governance standards through migration",
      "Set up automated compliance monitoring",
    ],
  },
  stakeholder: {
    low: [
      "Secure executive sponsorship before starting",
      "Build and present business case with ROI",
      "Create stakeholder communication plan",
      "Use VizShift's Executive Dashboard for visibility",
    ],
    medium: [
      "Increase user engagement and communication",
      "Create user advisory group for feedback",
      "Define success metrics with stakeholders",
    ],
    high: [
      "Leverage strong support for quick decisions",
      "Plan celebration milestones to maintain momentum",
    ],
  },
  "technical-complexity": {
    low: [
      "Plan for extended migration timeline",
      "Consider phased migration by complexity tier",
      "Leverage VizShift's automated conversion tools",
      "Use App Rationalization to prioritize migration order",
    ],
    medium: [
      "Use Tier Management for phased approach",
      "Generate runbooks for complex applications",
      "Plan for manual DAX development on complex items",
    ],
    high: [
      "Fast-track migration with VizShift automation",
      "Consider batch processing for efficiency",
    ],
  },
};

function categoryLevel(score: number): ReadinessCategoryLevel {
  return score < 40 ? "low" : score < 70 ? "medium" : "high";
}

function readinessLevelFor(overall: number): ReadinessLevel {
  if (overall >= 80) return "excellent";
  if (overall >= 60) return "good";
  if (overall >= 40) return "fair";
  return "needs_work";
}

export function scoreReadinessAssessment(
  answers: Record<string, number>,
): ReadinessAssessmentResult {
  let overall = 0;
  let weightCovered = 0;
  let totalQuestions = 0;
  let answeredQuestions = 0;
  const categoryResults: ReadinessCategoryResult[] = [];

  for (const cat of READINESS_CATEGORIES) {
    totalQuestions += cat.questionIds.length;
    const scores: number[] = [];
    let answered = 0;
    for (const qid of cat.questionIds) {
      const v = answers[qid];
      if (typeof v === "number" && Number.isFinite(v)) {
        scores.push(Math.max(0, Math.min(100, v)));
        answered += 1;
      } else {
        scores.push(0);
      }
    }
    answeredQuestions += answered;
    const avg = scores.reduce((a, b) => a + b, 0) / cat.questionIds.length;
    const score = Math.round(avg * 100) / 100;
    const level = categoryLevel(score);
    if (answered > 0) weightCovered += cat.weight;
    overall += score * cat.weight;
    categoryResults.push({
      id: cat.id,
      name: cat.name,
      weight: cat.weight,
      score,
      level,
      questionsAnswered: answered,
      questionsTotal: cat.questionIds.length,
      recommendations: READINESS_RECOMMENDATIONS[cat.id]?.[level] ?? [],
    });
  }

  const overallScore = Math.round(overall * 100) / 100;
  const topRecommendations: { categoryId: string; recommendation: string }[] = [];
  for (const c of [...categoryResults].filter((c) => c.questionsAnswered > 0).sort((a, b) => a.score - b.score)) {
    for (const r of c.recommendations) {
      if (topRecommendations.length >= 5) break;
      topRecommendations.push({ categoryId: c.id, recommendation: r });
    }
    if (topRecommendations.length >= 5) break;
  }

  return {
    overallScore,
    readinessLevel: readinessLevelFor(overallScore),
    categoryResults,
    topRecommendations,
    summary: {
      totalQuestions,
      answeredQuestions,
      completenessPct: Math.round((answeredQuestions / totalQuestions) * 1000) / 10,
      weightCovered: Math.round(weightCovered * 1000) / 1000,
    },
  };
}

export function generateMigrationTimeline(
  config: TimelineConfigInput,
): TimelineGenerateResult {
  const complexityMultiplier =
    config.complexity === "low" ? 0.7 : config.complexity === "high" ? 1.5 : 1;
  const teamMultiplier = Math.max(0.5, 1 - (config.teamSize - 4) * 0.05);
  const appsMultiplier = Math.max(1, config.totalApps / 100);
  const combined = complexityMultiplier * teamMultiplier * appsMultiplier;
  const baseDuration = (weeks: number): number => Math.ceil(weeks * combined);

  const phases: TimelinePhase[] = [
    {
      id: "discovery",
      name: "Discovery & Assessment",
      color: "bg-blue-500",
      startWeek: 1,
      duration: baseDuration(3),
      dependencies: [],
      tasks: [
        { id: "d1", name: "Environment scanning", startWeek: 1, duration: 1, assigned: "Technical Lead" },
        { id: "d2", name: "Metadata harvesting", startWeek: 1, duration: 2, assigned: "Data Team" },
        { id: "d3", name: "Readiness assessment", startWeek: 2, duration: 1, assigned: "Migration Lead" },
        { id: "d4", name: "Data quality analysis", startWeek: 2, duration: 2, assigned: "Data Team" },
        { id: "d5", name: "Stakeholder interviews", startWeek: 1, duration: 2, assigned: "Project Manager" },
      ],
    },
    {
      id: "planning",
      name: "Planning & Design",
      color: "bg-purple-500",
      startWeek: baseDuration(3) + 1,
      duration: baseDuration(4),
      dependencies: ["discovery"],
      tasks: [
        { id: "p1", name: "App rationalization", startWeek: baseDuration(3) + 1, duration: 2, assigned: "Business Analyst" },
        { id: "p2", name: "Tier management", startWeek: baseDuration(3) + 1, duration: 1, assigned: "Migration Lead" },
        { id: "p3", name: "Architecture design", startWeek: baseDuration(3) + 2, duration: 2, assigned: "Technical Lead" },
        { id: "p4", name: "Security planning", startWeek: baseDuration(3) + 2, duration: 2, assigned: "Security Team" },
        { id: "p5", name: "Resource allocation", startWeek: baseDuration(3) + 3, duration: 1, assigned: "Project Manager" },
        { id: "p6", name: "Timeline finalization", startWeek: baseDuration(3) + 4, duration: 1, assigned: "Migration Lead" },
      ],
    },
    {
      id: "infrastructure",
      name: "Infrastructure Setup",
      color: "bg-cyan-500",
      startWeek: baseDuration(7) + 1,
      duration: baseDuration(2),
      dependencies: ["planning"],
      tasks: [
        { id: "i1", name: "Power BI tenant config", startWeek: baseDuration(7) + 1, duration: 1, assigned: "IT Admin" },
        { id: "i2", name: "Gateway installation", startWeek: baseDuration(7) + 1, duration: 1, assigned: "Infrastructure" },
        { id: "i3", name: "Workspace creation", startWeek: baseDuration(7) + 2, duration: 1, assigned: "IT Admin" },
        { id: "i4", name: "Security group setup", startWeek: baseDuration(7) + 2, duration: 1, assigned: "Security Team" },
      ],
    },
    {
      id: "wave1",
      name: "Wave 1: Pilot Migration",
      color: "bg-green-500",
      startWeek: baseDuration(9) + 1,
      duration: baseDuration(4),
      dependencies: ["infrastructure"],
      tasks: [
        { id: "w1-1", name: "Pilot app selection (5-10 apps)", startWeek: baseDuration(9) + 1, duration: 1, assigned: "Business Analyst" },
        { id: "w1-2", name: "ETL conversion", startWeek: baseDuration(9) + 1, duration: 2, assigned: "Data Team" },
        { id: "w1-3", name: "Report conversion", startWeek: baseDuration(9) + 2, duration: 2, assigned: "Report Developers" },
        { id: "w1-4", name: "UAT testing", startWeek: baseDuration(9) + 3, duration: 2, assigned: "QA Team" },
        { id: "w1-5", name: "User training", startWeek: baseDuration(9) + 3, duration: 1, assigned: "Training Team" },
      ],
    },
    {
      id: "wave2",
      name: "Wave 2: Core Migration",
      color: "bg-orange-500",
      startWeek: baseDuration(13) + 1,
      duration: baseDuration(8),
      dependencies: ["wave1"],
      tasks: [
        { id: "w2-1", name: "High-priority apps conversion", startWeek: baseDuration(13) + 1, duration: 4, assigned: "Report Developers" },
        { id: "w2-2", name: "Data model optimization", startWeek: baseDuration(13) + 2, duration: 3, assigned: "Data Team" },
        { id: "w2-3", name: "RLS implementation", startWeek: baseDuration(13) + 4, duration: 2, assigned: "Security Team" },
        { id: "w2-4", name: "Performance tuning", startWeek: baseDuration(13) + 5, duration: 2, assigned: "Technical Lead" },
        { id: "w2-5", name: "UAT testing", startWeek: baseDuration(13) + 6, duration: 2, assigned: "QA Team" },
        { id: "w2-6", name: "User training", startWeek: baseDuration(13) + 7, duration: 2, assigned: "Training Team" },
      ],
    },
    {
      id: "wave3",
      name: "Wave 3: Complete Migration",
      color: "bg-amber-500",
      startWeek: baseDuration(21) + 1,
      duration: baseDuration(6),
      dependencies: ["wave2"],
      tasks: [
        { id: "w3-1", name: "Remaining apps conversion", startWeek: baseDuration(21) + 1, duration: 4, assigned: "Report Developers" },
        { id: "w3-2", name: "Legacy cleanup", startWeek: baseDuration(21) + 3, duration: 2, assigned: "Data Team" },
        { id: "w3-3", name: "Final UAT", startWeek: baseDuration(21) + 4, duration: 2, assigned: "QA Team" },
        { id: "w3-4", name: "Documentation update", startWeek: baseDuration(21) + 5, duration: 1, assigned: "Technical Writer" },
      ],
    },
    {
      id: "golive",
      name: "Go-Live & Stabilization",
      color: "bg-red-500",
      startWeek: baseDuration(27) + 1,
      duration: baseDuration(3),
      dependencies: ["wave3"],
      tasks: [
        { id: "g1", name: "Final cutover", startWeek: baseDuration(27) + 1, duration: 1, assigned: "Migration Lead" },
        { id: "g2", name: "Qlik decommission", startWeek: baseDuration(27) + 2, duration: 1, assigned: "IT Admin" },
        { id: "g3", name: "Hypercare support", startWeek: baseDuration(27) + 1, duration: 3, assigned: "Support Team" },
        { id: "g4", name: "Knowledge transfer", startWeek: baseDuration(27) + 2, duration: 2, assigned: "Training Team" },
        { id: "g5", name: "Project closeout", startWeek: baseDuration(27) + 3, duration: 1, assigned: "Project Manager" },
      ],
    },
  ];

  const milestones: TimelineMilestone[] = [];
  for (const phase of phases) {
    const wk = phase.startWeek + phase.duration;
    if (phase.id === "discovery") milestones.push({ id: "m1", name: "Assessment Complete", week: wk, type: "review" });
    else if (phase.id === "planning") milestones.push({ id: "m2", name: "Planning Approved", week: wk, type: "decision" });
    else if (phase.id === "infrastructure") milestones.push({ id: "m3", name: "Environment Ready", week: wk, type: "delivery" });
    else if (phase.id === "wave1") milestones.push({ id: "m4", name: "Pilot Go-Live", week: wk, type: "go-live" });
    else if (phase.id === "wave2") milestones.push({ id: "m5", name: "Core Migration Complete", week: wk, type: "delivery" });
    else if (phase.id === "wave3") milestones.push({ id: "m6", name: "Full Migration Complete", week: wk, type: "delivery" });
    else if (phase.id === "golive") milestones.push({ id: "m7", name: "Project Complete", week: wk, type: "go-live" });
  }

  const totalWeeks = Math.max(...phases.map((p) => p.startWeek + p.duration - 1));
  const totalTasks = phases.reduce((acc, p) => acc + p.tasks.length, 0);

  let estimatedEndDate = config.startDate;
  const startMs = Date.parse(config.startDate);
  if (!Number.isNaN(startMs)) {
    const end = new Date(startMs + totalWeeks * 7 * 86400000);
    estimatedEndDate = end.toISOString().split("T")[0];
  }

  const months = Math.round((totalWeeks / 4.345) * 10) / 10;
  const estimatedDurationHuman = `${totalWeeks} weeks (~${months} months)`;

  return {
    config,
    phases,
    milestones,
    multipliers: {
      complexity: complexityMultiplier,
      team: Math.round(teamMultiplier * 1000) / 1000,
      apps: Math.round(appsMultiplier * 1000) / 1000,
      combined: Math.round(combined * 1000) / 1000,
    },
    summary: { totalWeeks, totalTasks, estimatedEndDate, estimatedDurationHuman },
  };
}

const CICD_REQUIRED_SECRETS_BASE: CicdRequiredSecret[] = [
  { name: "POWERBI_CLIENT_ID", description: "Azure AD Application (Client) ID", example: "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" },
  { name: "POWERBI_CLIENT_SECRET", description: "Azure AD Client Secret", example: "your-client-secret-value" },
  { name: "POWERBI_TENANT_ID", description: "Azure AD Directory (Tenant) ID", example: "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" },
  { name: "POWERBI_WORKSPACE_ID", description: "Target Power BI Workspace ID", example: "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" },
];

const CICD_SETUP_INSTRUCTIONS: Record<CicdConfigInput["platform"], CicdSetupSection[]> = {
  "azure-devops": [
    {
      title: "1. Install Power BI Actions Extension",
      steps: [
        "Go to Azure DevOps Marketplace",
        "Search for 'Power BI Actions'",
        "Click 'Get it free' and select your organization",
        "Install the extension to your organization",
      ],
    },
    {
      title: "2. Create Service Connection",
      steps: [
        "Navigate to Project Settings > Service connections",
        "Click 'New service connection'",
        "Select 'Power BI' connection type",
        "Configure with Service Principal credentials",
        "Name it 'PowerBI-ServiceConnection'",
      ],
    },
    {
      title: "3. Configure Pipeline Variables",
      steps: [
        "Go to Pipelines > Library > Variable groups",
        "Create a new variable group 'PowerBI-Variables'",
        "Add required secrets (mark as secret): POWERBI_CLIENT_ID, POWERBI_CLIENT_SECRET, POWERBI_TENANT_ID",
        "Link the variable group to your pipeline",
      ],
    },
    {
      title: "4. Create Pipeline",
      steps: [
        "Go to Pipelines > Create Pipeline",
        "Select your repository",
        "Choose 'Existing Azure Pipelines YAML file'",
        "Select the generated YAML file",
        "Review and run the pipeline",
      ],
    },
  ],
  "github-actions": [
    {
      title: "1. Create GitHub Secrets",
      steps: [
        "Go to Repository Settings > Secrets and variables > Actions",
        "Click 'New repository secret'",
        "Add: POWERBI_CLIENT_ID (Application ID)",
        "Add: POWERBI_CLIENT_SECRET (Client Secret)",
        "Add: POWERBI_TENANT_ID (Directory/Tenant ID)",
      ],
    },
    {
      title: "2. Configure Service Principal",
      steps: [
        "Register an app in Azure AD",
        "Create a client secret",
        "Grant Power BI API permissions",
        "Add service principal to Power BI workspace as Admin",
      ],
    },
    {
      title: "3. Create Workflow File",
      steps: [
        "Create .github/workflows directory in your repository",
        "Save the generated YAML as deploy-powerbi.yml",
        "Commit and push to your repository",
      ],
    },
    {
      title: "4. Trigger Workflow",
      steps: [
        "Push changes to the configured branch",
        "Or manually trigger via Actions tab",
        "Monitor execution in the Actions tab",
      ],
    },
  ],
  "gitlab-ci": [
    {
      title: "1. Configure CI/CD Variables",
      steps: [
        "Go to Settings > CI/CD > Variables",
        "Add: POWERBI_CLIENT_ID (masked)",
        "Add: POWERBI_CLIENT_SECRET (masked, protected)",
        "Add: POWERBI_TENANT_ID (masked)",
        "Optionally set environment scope",
      ],
    },
    {
      title: "2. Set Up Service Principal",
      steps: [
        "Create Azure AD application",
        "Generate client credentials",
        "Configure API permissions for Power BI",
        "Add to Power BI workspace with appropriate role",
      ],
    },
    {
      title: "3. Create Pipeline File",
      steps: [
        "Save the generated YAML as .gitlab-ci.yml",
        "Place in repository root",
        "Commit and push to GitLab",
      ],
    },
    {
      title: "4. Run Pipeline",
      steps: [
        "Pipeline runs automatically on push",
        "View status in CI/CD > Pipelines",
        "Check job logs for deployment status",
      ],
    },
  ],
};

const CICD_FILE_DEFAULTS: Record<
  CicdConfigInput["platform"],
  { filename: string; filePath: string; triggerBranches: string[] }
> = {
  "azure-devops": { filename: "azure-pipelines.yml", filePath: "azure-pipelines.yml", triggerBranches: ["main", "release/*"] },
  "github-actions": { filename: "deploy-powerbi.yml", filePath: ".github/workflows/deploy-powerbi.yml", triggerBranches: ["main"] },
  "gitlab-ci": { filename: ".gitlab-ci.yml", filePath: ".gitlab-ci.yml", triggerBranches: ["main"] },
};

export function validateCicdTemplate(config: CicdConfigInput): CicdValidateResult {
  const issues: CicdValidationIssue[] = [];
  const recommendations: string[] = [];

  const hasBuild = config.stages.includes("build");
  const hasTest = config.stages.includes("test");
  const hasDeploy = config.stages.includes("deploy");

  if (config.stages.length === 0) {
    issues.push({ id: "no-stages", severity: "critical", message: "At least one stage must be selected." });
  }
  if (!hasDeploy && config.stages.length > 0) {
    issues.push({ id: "no-deploy", severity: "critical", message: "No deploy stage selected — pipeline will not publish anything." });
  }
  if (!hasBuild) {
    issues.push({ id: "missing-build", severity: "warning", message: "Build stage missing — artifacts will not be validated before deploy." });
    recommendations.push("Add a Build stage to validate Power BI artifacts before deployment.");
  }
  if (!hasTest) {
    issues.push({ id: "missing-test", severity: "warning", message: "Test stage missing — no automated validation will run." });
    recommendations.push("Add a Test stage to catch regressions before promotion.");
  }
  if (!config.workspaceName.trim()) {
    issues.push({ id: "missing-workspace", severity: "warning", message: "Workspace name is empty — pipeline will fall back to env var POWERBI_WORKSPACE_NAME at runtime." });
  }
  const env = config.environment.trim().toLowerCase();
  if (!env) {
    issues.push({ id: "missing-environment", severity: "info", message: "Environment is empty — defaulting to 'production'." });
  }
  if (env === "production" || env === "prod") {
    if (!config.enablePreDeployScript) {
      recommendations.push("For production, enable a pre-deploy script (backup snapshot, change-window check).");
    }
    if (!config.enablePostDeployScript) {
      recommendations.push("For production, enable a post-deploy script (refresh trigger, smoke tests).");
    }
  }
  if (config.enablePreDeployScript && !(config.preDeployScript ?? "").trim()) {
    issues.push({ id: "empty-pre-deploy", severity: "warning", message: "Pre-deploy script is enabled but empty." });
  }
  if (config.enablePostDeployScript && !(config.postDeployScript ?? "").trim()) {
    issues.push({ id: "empty-post-deploy", severity: "warning", message: "Post-deploy script is enabled but empty." });
  }

  if (config.pipelineType === "fabric-workspace") {
    recommendations.push("Fabric workspace deployments require Premium/Fabric capacity — verify capacity is provisioned.");
  }
  if (config.pipelineType === "tabular-model") {
    recommendations.push("Tabular models need an XMLA-enabled Premium/PPU workspace.");
  }

  const estimatedRunMinutes =
    (hasBuild ? 3 : 0) +
    (hasTest ? 5 : 0) +
    (hasDeploy ? 4 : 0) +
    (config.enablePreDeployScript ? 2 : 0) +
    (config.enablePostDeployScript ? 2 : 0);

  const fileDefaults = CICD_FILE_DEFAULTS[config.platform];

  return {
    platform: config.platform,
    pipelineType: config.pipelineType,
    filename: fileDefaults.filename,
    filePath: fileDefaults.filePath,
    triggerBranches: fileDefaults.triggerBranches,
    requiredSecrets: CICD_REQUIRED_SECRETS_BASE,
    setupInstructions: CICD_SETUP_INSTRUCTIONS[config.platform],
    validationIssues: issues,
    recommendations,
    summary: {
      stageCount: config.stages.length,
      hasBuild,
      hasTest,
      hasDeploy,
      estimatedRunMinutes,
    },
  };
}

// =====================================================================
// Wave 11 — Dataflow Decision / Composite Model / Direct Discovery
// =====================================================================

import type {
  DataflowDecisionInput,
  DataflowDecisionResult,
  DataflowRecommendation,
  CompositeDataSourceInput,
  CompositeModelAnalysisResult,
  StorageRecommendationResult,
  LegacyConnectionInput,
  LegacyConnectionType,
  ConnectionMigrationMapping,
  ConnectionPriority,
  DirectDiscoveryMappingResult,
  StorageMode,
  PerformanceImpact,
} from "@shared/analytics";

const DATAFLOW_QUESTION_IDS = [
  "dv1", "dv2", "ru1", "ru2", "tc1", "tc2",
  "rf1", "rf2", "gov1", "gov2", "prem1", "prem2", "trans1", "trans2",
];

export function decideDataflowStrategy(input: DataflowDecisionInput): DataflowDecisionResult {
  const answers = input.answers ?? {};
  const totalQuestions = DATAFLOW_QUESTION_IDS.length;
  const answeredQuestions = DATAFLOW_QUESTION_IDS.filter((id) => answers[id]).length;
  const isComplete = answeredQuestions === totalQuestions;

  const scores: Record<DataflowRecommendation, number> = {
    "dataset-only": 0,
    "dataflow-dataset": 0,
    "dataflow-directquery": 0,
    "datamart": 0,
  };
  const rationale: string[] = [];
  const warnings: string[] = [];

  const volume = answers["dv1"];
  if (volume === "small") { scores["dataset-only"] += 30; rationale.push("Small data volume favors a single dataset."); }
  else if (volume === "medium") { scores["dataset-only"] += 15; scores["datamart"] += 15; }
  else if (volume === "large") { scores["dataflow-dataset"] += 25; scores["datamart"] += 10; rationale.push("Large data volume benefits from a dataflow ingestion layer."); }
  else if (volume === "very-large") { scores["dataflow-dataset"] += 30; scores["dataflow-directquery"] += 20; rationale.push("Very-large volume requires dataflow staging or DirectQuery."); }

  const complexity = answers["dv2"];
  if (complexity === "simple") scores["dataset-only"] += 20;
  else if (complexity === "moderate") { scores["datamart"] += 15; scores["dataflow-dataset"] += 10; }
  else if (complexity === "complex" || complexity === "very-complex") { scores["dataflow-dataset"] += 25; rationale.push("Complex transformations are best centralized in a dataflow."); }

  const reportCount = answers["ru1"];
  if (reportCount === "single") scores["dataset-only"] += 30;
  else if (reportCount === "few") { scores["dataset-only"] += 10; scores["datamart"] += 15; }
  else if (reportCount === "many" || reportCount === "enterprise") { scores["dataflow-dataset"] += 35; rationale.push("Many downstream reports justify a shared dataflow."); }

  const sharing = answers["ru2"];
  if (sharing === "no") scores["dataset-only"] += 20;
  else if (sharing === "some") scores["datamart"] += 15;
  else if (sharing === "yes" || sharing === "org-wide") scores["dataflow-dataset"] += 30;

  const teamSize = answers["tc1"];
  if (teamSize === "individual") scores["dataset-only"] += 20;
  else if (teamSize === "small") { scores["datamart"] += 10; scores["dataset-only"] += 10; }
  else if (teamSize === "medium" || teamSize === "large") scores["dataflow-dataset"] += 25;

  const ownership = answers["tc2"];
  if (ownership === "self-service") scores["datamart"] += 25;
  else if (ownership === "mixed") { scores["dataflow-dataset"] += 15; scores["datamart"] += 10; }
  else if (ownership === "it-central" || ownership === "coe") scores["dataflow-dataset"] += 25;

  const refreshFreq = answers["rf1"];
  if (refreshFreq === "weekly" || refreshFreq === "daily") { scores["dataset-only"] += 10; scores["dataflow-dataset"] += 15; }
  else if (refreshFreq === "hourly") scores["dataflow-dataset"] += 20;
  else if (refreshFreq === "realtime") { scores["dataflow-directquery"] += 40; rationale.push("Real-time refresh requirement strongly favors DirectQuery."); }

  const incremental = answers["rf2"];
  if (incremental === "no") scores["dataset-only"] += 15;
  else if (incremental === "nice" || incremental === "required") scores["dataflow-dataset"] += 20;
  else if (incremental === "critical") scores["dataflow-dataset"] += 30;

  const governance = answers["gov1"];
  if (governance === "minimal") scores["dataset-only"] += 20;
  else if (governance === "standard") { scores["datamart"] += 15; scores["dataflow-dataset"] += 10; }
  else if (governance === "strict" || governance === "regulated") { scores["dataflow-dataset"] += 30; rationale.push("Strict governance favors a centralized dataflow layer."); }

  const lineage = answers["gov2"];
  if (lineage === "no") scores["dataset-only"] += 15;
  else if (lineage === "detailed" || lineage === "auditable") scores["dataflow-dataset"] += 25;

  const premium = answers["prem1"];
  if (premium === "no") {
    scores["dataset-only"] += 40;
    scores["dataflow-dataset"] = Math.max(0, scores["dataflow-dataset"] - 20);
    scores["dataflow-directquery"] = Math.max(0, scores["dataflow-directquery"] - 30);
    scores["datamart"] = Math.max(0, scores["datamart"] - 20);
    warnings.push("No Premium/PPU capacity — dataflow and datamart options are heavily discounted.");
  } else if (premium === "ppu" || premium === "yes") {
    scores["dataflow-dataset"] += 20;
    scores["datamart"] += 15;
  }

  const fabric = answers["prem2"];
  if (fabric === "using" || fabric === "planned") {
    scores["datamart"] += 20;
    scores["dataflow-dataset"] += 15;
    rationale.push("Microsoft Fabric availability boosts datamart and dataflow viability.");
  }

  const transLocation = answers["trans1"];
  if (transLocation === "powerbi") { scores["dataset-only"] += 15; scores["dataflow-dataset"] += 10; }
  else if (transLocation === "mixed") scores["dataflow-dataset"] += 20;

  const computed = answers["trans2"];
  if (computed === "no") scores["dataset-only"] += 15;
  else if (computed === "often" || computed === "always") { scores["dataflow-dataset"] += 30; rationale.push("Heavy reuse of computed entities argues for dataflows."); }

  const entries = Object.entries(scores) as [DataflowRecommendation, number][];
  const maxScore = Math.max(...entries.map(([, s]) => s));
  const winner = entries.find(([, s]) => s === maxScore)?.[0] ?? "dataset-only";
  const confidence = Math.min(95, Math.round((maxScore / 200) * 100));

  if (!isComplete) warnings.push(`Only ${answeredQuestions}/${totalQuestions} questions answered — recommendation is provisional.`);

  return {
    recommendation: winner,
    confidence,
    scores,
    rationale,
    warnings,
    answeredQuestions,
    totalQuestions,
    isComplete,
  };
}

const COMPOSITE_LIMITED_DQ_SOURCES = new Set(["oracle", "mysql", "teradata"]);

function recommendStorageMode(input: CompositeDataSourceInput): StorageRecommendationResult {
  const warnings: string[] = [];
  let mode: StorageMode = "Import";
  let reasoning = "";
  let pros: string[] = [];
  let cons: string[] = [];
  let performanceImpact: PerformanceImpact = "Low";
  let refreshStrategy = "";

  const needsRealTime = input.freshnessRequirement === "real_time" || input.updateFrequency === "real_time";
  const isLargeDataset = input.dataVolume === "very_large" || input.dataVolume === "massive";
  const isComplexQuery = input.queryComplexity === "complex" || input.queryComplexity === "very_complex";
  const needsFastResponse = input.latencyRequirement === "instant" || input.latencyRequirement === "fast";
  const isDimensionTable = input.tableName.toLowerCase().startsWith("dim");
  const isAggregationTable = input.tableName.toLowerCase().startsWith("agg");

  if (needsRealTime && isLargeDataset) {
    mode = "DirectQuery";
    reasoning = "Real-time data requirements with very large dataset necessitates DirectQuery.";
    pros = ["Real-time data access", "No memory constraints", "No refresh scheduling needed"];
    cons = ["Slower query performance", "Limited DAX function support", "Network dependency"];
    performanceImpact = "High";
    refreshStrategy = "N/A — data is queried live from source";
    if (isComplexQuery) warnings.push("Complex queries with DirectQuery may be slow — consider aggregation tables.");
    warnings.push("DAX functions like DISTINCTCOUNT may have limited performance with DirectQuery.");
  } else if (isLargeDataset && !needsRealTime && !needsFastResponse) {
    mode = "DirectQuery";
    reasoning = "Very large dataset where real-time requirements are relaxed.";
    pros = ["No memory limitations", "Recent data available"];
    cons = ["Query performance depends on source", "Network latency affects UX"];
    performanceImpact = "Medium";
    refreshStrategy = "N/A — recommend creating aggregation tables for common queries";
    warnings.push("Consider aggregation tables in Import mode for frequently accessed summaries.");
  } else if (isDimensionTable || isAggregationTable || input.dataVolume === "small") {
    mode = "Import";
    reasoning = isDimensionTable
      ? "Dimension tables benefit from Import mode for optimal query performance."
      : isAggregationTable
      ? "Aggregation tables should use Import mode for fast access."
      : "Small datasets are ideal for Import mode.";
    pros = ["Fastest query performance", "Full DAX support", "VertiPaq compression"];
    cons = ["Data staleness between refreshes", "Memory consumption"];
    performanceImpact = "Low";
    refreshStrategy = input.updateFrequency === "static"
      ? "Manual refresh as needed"
      : input.updateFrequency === "daily"
      ? "Schedule daily refresh during off-peak hours"
      : `Schedule ${input.updateFrequency} incremental refresh`;
  } else if (needsRealTime && !isLargeDataset) {
    mode = "Dual";
    reasoning = "Real-time requirements with manageable dataset size — Dual mode allows cached aggregations + live detail queries.";
    pros = ["Best of both worlds", "Cached aggregations", "Live data for details"];
    cons = ["More complex to manage", "Requires careful relationship design"];
    performanceImpact = "Medium";
    refreshStrategy = "Configure incremental refresh with real-time DirectQuery fallback";
    warnings.push("Ensure relationships with DirectQuery tables are properly configured.");
  } else if (input.dataVolume === "medium" || input.dataVolume === "large") {
    if (needsFastResponse) {
      mode = "Import";
      reasoning = "Medium-to-large dataset with fast query response — Import mode with incremental refresh.";
      pros = ["Excellent performance", "Full DAX", "Consistent response"];
      cons = ["Refresh scheduling required", "Capacity memory usage"];
      performanceImpact = "Low";
      refreshStrategy = "Configure incremental refresh to minimize refresh time";
    } else {
      mode = "Dual";
      reasoning = "Medium-to-large dataset with relaxed latency — Dual mode for mixed workloads.";
      pros = ["Optimized for mixed workloads", "Aggregations cached"];
      cons = ["Complex refresh configuration"];
      performanceImpact = "Medium";
      refreshStrategy = "Incremental refresh for cached portion, live for recent data";
    }
  } else {
    mode = "Import";
    reasoning = "Standard scenario — Import mode provides best balance.";
    pros = ["Best query performance", "Full DAX", "Predictable behavior"];
    cons = ["Data refresh required", "Memory consumption"];
    performanceImpact = "Low";
    refreshStrategy = "Schedule regular refreshes based on data update frequency";
  }

  if ((mode === "DirectQuery" || mode === "Dual") && COMPOSITE_LIMITED_DQ_SOURCES.has(input.sourceType.toLowerCase())) {
    warnings.push(`${input.sourceType} has limited DirectQuery optimization — verify query folding behavior.`);
  }

  return {
    tableName: input.tableName,
    recommendedMode: mode,
    reasoning,
    pros,
    cons,
    performanceImpact,
    refreshStrategy,
    warnings,
  };
}

export function analyzeCompositeModel(inputs: CompositeDataSourceInput[]): CompositeModelAnalysisResult {
  const recommendations = inputs.map(recommendStorageMode);
  const importCount = recommendations.filter((r) => r.recommendedMode === "Import").length;
  const directQueryCount = recommendations.filter((r) => r.recommendedMode === "DirectQuery").length;
  const dualCount = recommendations.filter((r) => r.recommendedMode === "Dual").length;
  const warningsCount = recommendations.reduce((acc, r) => acc + r.warnings.length, 0);
  const distinctModes = new Set(recommendations.map((r) => r.recommendedMode)).size;
  return {
    recommendations,
    summary: {
      totalTables: recommendations.length,
      importCount,
      directQueryCount,
      dualCount,
      warningsCount,
      isCompositeRecommended: distinctModes >= 2,
    },
  };
}

const CONNECTION_STRING_PATTERNS: { type: LegacyConnectionType | "any"; sourceMatch: RegExp; transform: (s: string) => string; targetSystem: string }[] = [
  { type: "OLE DB", sourceMatch: /Provider=SQLOLEDB[\s\S]*?Data Source=([^;]+)[\s\S]*?Initial Catalog=([^;]+)/i, transform: (s) => s.replace(/Provider=SQLOLEDB[\s\S]*?Data Source=([^;]+)[\s\S]*?Initial Catalog=([^;]+).*/i, "Server=$1;Database=$2"), targetSystem: "SQL Server native connector" },
  { type: "any", sourceMatch: /Driver=\{?Oracle\}?[\s\S]*?DBQ=([^;]+)/i, transform: (s) => s.replace(/.*DBQ=([^;]+).*/i, "oracle://$1:1521"), targetSystem: "Oracle native connector" },
  { type: "ODBC", sourceMatch: /Provider=MSDASQL[\s\S]*?DSN=([^;]+)/i, transform: (s) => s.replace(/.*DSN=([^;]+).*/i, "dsn=$1"), targetSystem: "ODBC connector via gateway" },
  { type: "OLE DB", sourceMatch: /Provider=DB2OLEDB[\s\S]*?Data Source=([^;]+)/i, transform: (s) => s.replace(/.*Data Source=([^;]+).*/i, "Hostname=$1;Port=50000"), targetSystem: "IBM DB2 native connector" },
];

const SOURCE_SYSTEM_TARGETS: Record<string, { connector: string; mode: "DirectQuery" | "Import" | "Composite"; gateway: boolean }> = {
  "sql server": { connector: "Power BI SQL Server connector", mode: "DirectQuery", gateway: true },
  "oracle":     { connector: "Power BI Oracle native connector", mode: "DirectQuery", gateway: true },
  "teradata":   { connector: "Power BI Teradata connector", mode: "DirectQuery", gateway: true },
  "db2":        { connector: "Power BI IBM DB2 connector", mode: "DirectQuery", gateway: true },
  "mysql":      { connector: "Power BI MySQL connector", mode: "Import", gateway: true },
  "postgresql": { connector: "Power BI PostgreSQL connector", mode: "Import", gateway: false },
  "snowflake":  { connector: "Power BI Snowflake connector", mode: "DirectQuery", gateway: false },
};

export function mapDirectDiscoveryMigration(inputs: LegacyConnectionInput[]): DirectDiscoveryMappingResult {
  const mappings: ConnectionMigrationMapping[] = inputs.map((conn) => {
    const sysKey = conn.sourceSystem.toLowerCase();
    const target = SOURCE_SYSTEM_TARGETS[sysKey] ?? {
      connector: `Generic ${conn.sourceSystem} connector`,
      mode: "Import" as const,
      gateway: true,
    };
    const warnings: string[] = [];
    let priority: ConnectionPriority = "medium";
    if (conn.status === "deprecated") { priority = "low"; warnings.push("Source connection is deprecated — consider retirement before migration."); }
    else if (conn.type === "Direct Discovery" && conn.status === "active") priority = "high";
    else if (conn.type === "ODBC" && (sysKey === "oracle" || sysKey === "teradata")) priority = "high";
    if (conn.type === "OLE DB") warnings.push("OLE DB is legacy — Power BI prefers native or ODBC connectors.");

    let recommendation: string;
    let recommendedMode: "DirectQuery" | "Import" | "Composite" = target.mode;
    let steps: string[];
    if (conn.type === "Direct Discovery") {
      recommendation = `Convert to ${target.connector} with DirectQuery mode${target.gateway ? " via on-premises gateway" : ""}.`;
      steps = [
        "Document existing Direct Discovery connection parameters",
        target.gateway ? "Install and configure on-premises data gateway" : "Configure cloud connection",
        `Create ${target.connector} connection in Power BI`,
        "Map Qlik expressions referencing DD fields to DAX measures",
        "Test query performance and consider aggregation tables",
      ];
    } else if (conn.type === "ODBC") {
      recommendation = `Replace ODBC with ${target.connector} (${target.mode}).`;
      steps = [
        "Document existing ODBC connection string",
        target.gateway ? "Install gateway with appropriate driver support" : "Use cloud connection",
        `Switch to ${target.connector}`,
        "Validate data refresh and query execution",
      ];
    } else {
      recommendedMode = "Import";
      recommendation = `Replace OLE DB with ${target.connector} (Import mode recommended).`;
      steps = [
        `Identify modern equivalent (${target.connector})`,
        "Configure authentication method",
        "Test connection and data preview",
        "Choose Import mode for legacy workloads unless real-time required",
      ];
    }

    let transformedConnectionString: string | undefined;
    if (conn.connectionString) {
      const match = CONNECTION_STRING_PATTERNS.find((p) => (p.type === "any" || p.type === conn.type) && p.sourceMatch.test(conn.connectionString!));
      if (match) transformedConnectionString = match.transform(conn.connectionString);
    }

    return {
      id: conn.id,
      name: conn.name,
      sourceType: conn.type,
      targetConnector: target.connector,
      recommendedMode,
      gatewayRequired: target.gateway,
      priority,
      recommendation,
      steps,
      warnings,
      transformedConnectionString,
    };
  });

  const directDiscovery = mappings.filter((m) => m.sourceType === "Direct Discovery").length;
  const odbc = mappings.filter((m) => m.sourceType === "ODBC").length;
  const oleDb = mappings.filter((m) => m.sourceType === "OLE DB").length;
  const gatewayRequiredCount = mappings.filter((m) => m.gatewayRequired).length;
  const highPriority = mappings.filter((m) => m.priority === "high").length;
  const deprecatedCount = inputs.filter((c) => c.status === "deprecated").length;

  return {
    mappings,
    summary: {
      total: mappings.length,
      directDiscovery,
      odbc,
      oleDb,
      gatewayRequired: gatewayRequiredCount,
      highPriority,
      deprecatedCount,
    },
    gatewayRequired: gatewayRequiredCount > 0,
  };
}

import type {
  ExtensionInput,
  ExtensionInventoryResult,
  ExtensionCategory,
  ReplacementType,
  ComplexityLevel,
  PipelinePlanInput,
  DeploymentPlanResult,
  PipelineValidationIssue,
  SlaSummaryInput,
  SlaSummaryResult,
} from "@shared/analytics";

export function analyzeExtensionInventory(extensions: ExtensionInput[]): ExtensionInventoryResult {
  const byCategory: Record<ExtensionCategory, number> = {
    visualization: 0, mashup: 0, widget: 0, sse: 0, security: 0,
  };
  const byReplacementType: Record<ReplacementType, number> = {
    native: 0, appsource: 0, custom: 0, workaround: 0,
  };
  const byComplexity: Record<ComplexityLevel, number> = {
    low: 0, medium: 0, high: 0, critical: 0,
  };
  let totalEffortHours = 0;
  let criticalCount = 0;

  for (const ext of extensions) {
    byCategory[ext.category] = (byCategory[ext.category] ?? 0) + 1;
    byReplacementType[ext.replacementType] = (byReplacementType[ext.replacementType] ?? 0) + 1;
    byComplexity[ext.complexity] = (byComplexity[ext.complexity] ?? 0) + 1;
    totalEffortHours += Math.max(0, ext.migrationEffort || 0);
    if (ext.complexity === "critical") criticalCount += 1;
  }

  const totalEffortDays = Math.round((totalEffortHours / 8) * 10) / 10;

  const topByUsage = [...extensions]
    .sort((a, b) => (b.usageCount || 0) - (a.usageCount || 0))
    .slice(0, 5)
    .map((e) => ({
      id: e.id,
      name: e.name,
      usageCount: e.usageCount,
      migrationEffort: e.migrationEffort,
    }));

  const recommendations: string[] = [];
  if (extensions.length === 0) {
    recommendations.push("No extensions detected — confirm inventory completeness before sign-off.");
  }
  if (criticalCount > 0) {
    recommendations.push(
      `${criticalCount} critical-complexity extension(s) detected — schedule architecture review before migration.`,
    );
  }
  if (byReplacementType.custom > 0) {
    recommendations.push(
      `${byReplacementType.custom} extension(s) require custom development — budget Azure Functions / custom visual time.`,
    );
  }
  if (byCategory.sse > 0) {
    recommendations.push(
      "Server-Side Extensions (SSE) detected — plan migration to Python/R visuals or Azure Machine Learning.",
    );
  }
  if (byReplacementType.workaround > 0) {
    recommendations.push(
      "One or more extensions have only workaround replacements — re-evaluate UX/feature parity with stakeholders.",
    );
  }
  if (totalEffortHours > 200) {
    recommendations.push(
      `Estimated effort exceeds ${totalEffortHours} hours (~${totalEffortDays} days) — split into multiple migration waves.`,
    );
  }

  return {
    totalExtensions: extensions.length,
    totalEffortHours,
    totalEffortDays,
    criticalCount,
    byCategory,
    byReplacementType,
    byComplexity,
    topByUsage,
    recommendations,
  };
}

export function buildDeploymentPlan(plan: PipelinePlanInput): DeploymentPlanResult {
  const issues: PipelineValidationIssue[] = [];
  const recommendations: string[] = [];

  if (plan.workspaceMappings.length === 0) {
    issues.push({ id: "no-workspaces", severity: "critical", message: "No workspace mappings defined — pipeline cannot deploy." });
  }
  if (plan.stages.length === 0) {
    issues.push({ id: "no-stages", severity: "critical", message: "No pipeline stages defined." });
  }
  const prodStage = plan.stages.find((s) => s.environment === "production");
  if (!prodStage) {
    issues.push({ id: "no-prod-stage", severity: "critical", message: "Pipeline has no production stage." });
  } else if (prodStage.autoApprove) {
    issues.push({ id: "prod-auto-approve", severity: "critical", message: "Production stage is set to auto-approve — require manual approval gates." });
  } else if (prodStage.approvers.length === 0) {
    issues.push({ id: "prod-no-approvers", severity: "warning", message: "Production stage has no approvers configured." });
  }

  for (const rule of plan.deploymentRules) {
    if (!rule.rollbackEnabled) {
      issues.push({ id: `rule-no-rollback-${rule.name}`, severity: "warning", message: `Deployment rule "${rule.name}" has rollback disabled.` });
    }
  }

  for (const ds of plan.dataSources) {
    if (!ds.prodConnection || ds.prodConnection.trim().length === 0) {
      issues.push({ id: `ds-no-prod-${ds.sourceName}`, severity: "warning", message: `Data source "${ds.sourceName}" missing production connection string.` });
    }
  }

  if (plan.approvalWorkflows.length === 0) {
    recommendations.push("Configure approval workflows — at minimum a Business Owner sign-off before production deploy.");
  }
  if (!plan.deploymentRules.some((r) => r.rollbackEnabled)) {
    recommendations.push("Enable rollback on at least one deployment rule for safe production releases.");
  }
  if (plan.stages.length < 3) {
    recommendations.push("Recommended pipeline: 3 stages (Development → Test → Production).");
  }
  if (plan.dataSources.length === 0) {
    recommendations.push("Define environment-scoped data sources so dev/test workspaces never query production.");
  }

  const stageDays = plan.stages.length * 1.5;
  const dataSourceDays = plan.dataSources.length * 0.5;
  const approvalDays = plan.approvalWorkflows.length * 0.25;
  const estimatedRolloutDays = Math.round((stageDays + dataSourceDays + approvalDays) * 10) / 10;

  const md: string[] = [];
  md.push(`# Deployment Pipeline Plan`);
  md.push("");
  md.push(`## Workspace Mappings (${plan.workspaceMappings.length})`);
  for (const m of plan.workspaceMappings) {
    md.push(`- **${m.qlikStreamName}**: ${m.devWorkspace} → ${m.testWorkspace} → ${m.prodWorkspace}`);
  }
  md.push("");
  md.push(`## Pipeline Stages (${plan.stages.length})`);
  for (const s of plan.stages) {
    md.push(`- **${s.name}** (${s.environment}) — workspace \`${s.workspace}\`, approvers: ${s.approvers.join(", ") || "none"}, mode: ${s.deploymentType}${s.autoApprove ? " (auto-approve)" : ""}`);
  }
  md.push("");
  md.push(`## Approval Workflows (${plan.approvalWorkflows.length})`);
  for (const a of plan.approvalWorkflows) {
    md.push(`- ${a.stageName}: ${a.approverRole} (${a.approverEmail})`);
  }
  md.push("");
  md.push(`## Deployment Rules (${plan.deploymentRules.length})`);
  for (const r of plan.deploymentRules) {
    md.push(`- **${r.name}** — trigger: ${r.triggerType}, rollback: ${r.rollbackEnabled ? `enabled (${r.rollbackTimeoutMinutes}m)` : "disabled"}`);
  }
  md.push("");
  md.push(`## Data Sources (${plan.dataSources.length})`);
  for (const d of plan.dataSources) {
    md.push(`- **${d.sourceName}** (${d.dataType}): dev=${d.devConnection || "—"}, test=${d.testConnection || "—"}, prod=${d.prodConnection || "—"}`);
  }
  md.push("");
  md.push(`## Estimated Rollout: ${estimatedRolloutDays} days`);
  if (issues.length > 0) {
    md.push("");
    md.push(`## Validation Issues`);
    for (const i of issues) md.push(`- [${i.severity.toUpperCase()}] ${i.message}`);
  }

  return {
    markdown: md.join("\n"),
    validationIssues: issues,
    recommendations,
    estimatedRolloutDays,
    stageCount: plan.stages.length,
    approverCount: plan.approvalWorkflows.length,
  };
}

export function computeSlaSummary(input: SlaSummaryInput): SlaSummaryResult {
  const { slaMetrics, refreshSlas, incidents } = input;

  let healthyCount = 0;
  let warningCount = 0;
  let criticalCount = 0;
  for (const m of slaMetrics) {
    if (m.status === "healthy") healthyCount += 1;
    else if (m.status === "warning") warningCount += 1;
    else if (m.status === "critical") criticalCount += 1;
  }
  const totalSlas = slaMetrics.length;
  const complianceRate = totalSlas === 0 ? 0 : Math.round((healthyCount / totalSlas) * 1000) / 10;

  const failedRefreshes = refreshSlas.filter((r) => r.status === "failed").length;
  const refreshSuccessRate = refreshSlas.length === 0
    ? 0
    : Math.round((refreshSlas.reduce((acc, r) => acc + (r.successRate || 0), 0) / refreshSlas.length) * 10) / 10;

  const openIncidents = incidents.filter((i) => i.status === "open" || i.status === "investigating").length;
  const criticalIncidents = incidents.filter((i) => i.severity === "critical").length;

  const resolved = incidents.filter((i) => i.resolvedAt && i.detectedAt);
  let mttrMinutes: number | null = null;
  if (resolved.length > 0) {
    const totalMs = resolved.reduce((acc, i) => {
      const start = Date.parse(i.detectedAt);
      const end = Date.parse(i.resolvedAt as string);
      if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
        return acc + (end - start);
      }
      return acc;
    }, 0);
    mttrMinutes = Math.round(totalMs / resolved.length / 60000);
  }

  let overallStatus: "healthy" | "warning" | "critical" = "healthy";
  if (criticalCount > 0 || criticalIncidents > 0 || failedRefreshes > 0) overallStatus = "critical";
  else if (warningCount > 0 || openIncidents > 0) overallStatus = "warning";

  const recommendations: string[] = [];
  if (criticalCount > 0) recommendations.push(`${criticalCount} SLA(s) in critical state — immediate engineering attention required.`);
  if (failedRefreshes > 0) recommendations.push(`${failedRefreshes} dataset refresh(es) failed — review source connectivity and refresh windows.`);
  if (openIncidents > 0) recommendations.push(`${openIncidents} open incident(s) — assign owners and update statuses.`);
  if (mttrMinutes !== null && mttrMinutes > 60) {
    recommendations.push(`Mean time to recovery is ${mttrMinutes} minutes — review on-call runbooks.`);
  }
  if (complianceRate < 80 && totalSlas > 0) {
    recommendations.push(`SLA compliance is ${complianceRate}% — below 80% target threshold.`);
  }
  if (recommendations.length === 0) {
    recommendations.push("All SLAs operating within targets — continue routine monitoring.");
  }

  return {
    overallStatus,
    complianceRate,
    healthyCount,
    warningCount,
    criticalCount,
    totalSlas,
    refreshSuccessRate,
    failedRefreshes,
    openIncidents,
    criticalIncidents,
    mttrMinutes,
    recommendations,
  };
}

import type {
  QlikAlertInput,
  AlertConversionEntry,
  AlertConversionBatchResult,
  ParallelRunSummaryInput,
  ParallelRunSummaryResult,
  TrainingProgressInput,
  TrainingProgressResult,
} from "@shared/analytics";

function classifyQlikAlert(alert: QlikAlertInput): AlertConversionEntry {
  const conditionLower = alert.conditionExpression.toLowerCase();
  let alertType = "Threshold";
  let migrationComplexity: "Low" | "Medium" | "High" = "Low";
  let powerBIApproach = "Dashboard tile alert";
  let powerAutomateRequired = false;
  const configurationSteps: string[] = [];
  const limitations: string[] = [];

  if (conditionLower.includes(" and ") || conditionLower.includes(" or ") || conditionLower.includes("&&") || conditionLower.includes("||")) {
    alertType = "Complex";
    migrationComplexity = "High";
    powerBIApproach = "Power Automate flow with multiple conditions";
    powerAutomateRequired = true;
    configurationSteps.push(
      "1. Create individual DAX measures for each condition",
      "2. Build Power Automate flow with scheduled trigger",
      "3. Add 'Get data' action to query Power BI dataset",
      "4. Configure condition evaluation logic",
      "5. Add notification actions (Email/Teams)",
    );
    limitations.push(
      "Cannot use native Power BI alerts for complex logic",
      "Requires Power Automate premium for some connectors",
      "More complex to maintain than simple alerts",
    );
  } else if (conditionLower.includes("ly") || conditionLower.includes("prior") || conditionLower.includes("yoy") || conditionLower.includes("mom")) {
    alertType = "Comparison";
    migrationComplexity = "Medium";
    powerBIApproach = "Custom DAX comparison measure + Dashboard alert";
    configurationSteps.push(
      "1. Create DAX measure for comparison calculation",
      "2. Add measure to a card or KPI visual on dashboard",
      "3. Pin visual to dashboard",
      "4. Configure data alert on the dashboard tile",
      "5. Set threshold based on comparison result",
    );
    limitations.push(
      "Requires creation of comparison measure in data model",
      "Alert logic limited to simple threshold on the result",
    );
  } else if (conditionLower.includes("deviation") || conditionLower.includes("trend") || conditionLower.includes("average") || conditionLower.includes("consecutive")) {
    alertType = "Trend";
    migrationComplexity = "High";
    powerBIApproach = "Anomaly detection or Power Automate";
    powerAutomateRequired = true;
    configurationSteps.push(
      "1. Evaluate if Power BI Anomaly Detection feature suits the need",
      "2. If not, create rolling average/trend measures in DAX",
      "3. Build Power Automate flow for complex trend logic",
      "4. Configure scheduled checks for pattern detection",
      "5. Set up appropriate notification channels",
    );
    limitations.push(
      "Anomaly detection only available in certain visual types",
      "Complex trends may require custom Power Automate logic",
      "Historical comparison requires careful DAX design",
    );
  } else {
    configurationSteps.push(
      "1. Create or identify the measure in Power BI dataset",
      "2. Add measure to a card, gauge, or KPI visual",
      "3. Pin the visual to a Power BI dashboard",
      "4. Click the ellipsis on the tile and select 'Manage alerts'",
      "5. Configure threshold value and notification frequency",
      "6. Add recipients via alert settings",
    );
    limitations.push(
      "Alerts only work on dashboard tiles (not reports)",
      "Limited to numeric measures",
      "Maximum one alert check per 24 hours",
    );
  }

  const schedLower = alert.schedule.toLowerCase();
  if (schedLower.includes("hour") || schedLower.includes("minute")) {
    if (!powerAutomateRequired) {
      limitations.push("Power BI alerts limited to daily; use Power Automate for higher frequency");
      powerAutomateRequired = true;
      migrationComplexity = migrationComplexity === "Low" ? "Medium" : migrationComplexity;
    }
  }

  const recipientList = alert.recipients.split(",").map((r) => r.trim()).filter(Boolean);
  const recipientMapping = recipientList.map((r) => ({
    qlikUser: r,
    powerBIUser: r.includes("@") ? r : `${r}@company.onmicrosoft.com`,
  }));

  return {
    alertName: alert.name,
    originalCondition: alert.conditionExpression,
    alertType,
    migrationComplexity,
    powerBIApproach,
    configurationSteps,
    limitations,
    powerAutomateRequired,
    recipientMapping,
  };
}

export function convertQlikAlerts(alerts: QlikAlertInput[]): AlertConversionBatchResult {
  const results = alerts.map(classifyQlikAlert);
  const byComplexity = { Low: 0, Medium: 0, High: 0 };
  const byType: Record<string, number> = {};
  let powerAutomateRequired = 0;

  for (const r of results) {
    byComplexity[r.migrationComplexity] += 1;
    byType[r.alertType] = (byType[r.alertType] ?? 0) + 1;
    if (r.powerAutomateRequired) powerAutomateRequired += 1;
  }

  const recommendations: string[] = [];
  if (results.length === 0) {
    recommendations.push("No alerts provided — confirm Qlik alert export completeness before continuing.");
  }
  if (byComplexity.High > 0) {
    recommendations.push(`${byComplexity.High} high-complexity alert(s) — schedule Power Automate development sprint.`);
  }
  if (powerAutomateRequired > 0) {
    recommendations.push(`${powerAutomateRequired} alert(s) require Power Automate — verify premium connector licensing.`);
  }
  if (byType.Trend && byType.Trend > 0) {
    recommendations.push("Trend-based alerts detected — evaluate Power BI Anomaly Detection before custom logic.");
  }

  return {
    results,
    summary: {
      total: results.length,
      powerAutomateRequired,
      byComplexity,
      byType,
    },
    recommendations,
  };
}

export function summarizeParallelRun(input: ParallelRunSummaryInput): ParallelRunSummaryResult {
  const { scenarios, comparisons, discrepancies, readiness, stakeholders } = input;

  const scenarioStats = {
    total: scenarios.length,
    active: scenarios.filter((s) => s.status === "active").length,
    completed: scenarios.filter((s) => s.status === "completed").length,
    avgProgress: scenarios.length === 0
      ? 0
      : Math.round(scenarios.reduce((acc, s) => acc + (s.progress || 0), 0) / scenarios.length),
  };

  const matches = comparisons.filter((c) => c.status === "match").length;
  const withinThreshold = comparisons.filter((c) => c.status === "within_threshold").length;
  const exceedsThreshold = comparisons.filter((c) => c.status === "exceeds_threshold").length;
  const comparisonStats = {
    total: comparisons.length,
    matches,
    withinThreshold,
    exceedsThreshold,
    matchRate: comparisons.length === 0
      ? 0
      : Math.round(((matches + withinThreshold) / comparisons.length) * 1000) / 10,
  };

  const open = discrepancies.filter((d) => d.status === "open" || d.status === "investigating").length;
  const resolved = discrepancies.filter((d) => d.status === "resolved").length;
  const criticalOpen = discrepancies.filter(
    (d) => d.severity === "critical" && (d.status === "open" || d.status === "investigating"),
  ).length;

  const complete = readiness.filter((r) => r.isComplete).length;
  const readinessScore = readiness.length === 0
    ? 0
    : Math.round((complete / readiness.length) * 1000) / 10;

  const signed = stakeholders.filter((s) => s.hasSigned).length;
  const approved = stakeholders.filter((s) => s.decision === "approve").length;
  const rejected = stakeholders.filter((s) => s.decision === "reject").length;

  const blockers: string[] = [];
  if (criticalOpen > 0) blockers.push(`${criticalOpen} critical discrepancy/discrepancies still open`);
  if (rejected > 0) blockers.push(`${rejected} stakeholder rejection(s)`);
  if (readinessScore < 70 && readiness.length > 0) blockers.push(`Readiness score is ${readinessScore}% (below 70% threshold)`);
  if (comparisonStats.matchRate < 95 && comparisons.length > 0) blockers.push(`Comparison match rate is ${comparisonStats.matchRate}% (below 95% target)`);

  let goLiveRecommendation: "go" | "conditional" | "no-go" = "go";
  if (blockers.length > 0) goLiveRecommendation = "no-go";
  else if (open > 0 || readinessScore < 90 || stakeholders.length > 0 && approved < stakeholders.length) {
    goLiveRecommendation = "conditional";
  }

  const recommendations: string[] = [];
  if (criticalOpen > 0) recommendations.push("Resolve all critical discrepancies before approving go-live.");
  if (comparisonStats.exceedsThreshold > 0) recommendations.push(`Investigate ${comparisonStats.exceedsThreshold} comparison(s) exceeding variance threshold.`);
  if (stakeholders.length > 0 && signed < stakeholders.length) {
    recommendations.push(`Collect remaining ${stakeholders.length - signed} stakeholder sign-off(s).`);
  }
  if (readinessScore >= 100 && criticalOpen === 0 && goLiveRecommendation === "go") {
    recommendations.push("All readiness criteria complete — proceed with planned cutover.");
  }
  if (recommendations.length === 0) {
    recommendations.push("Continue monitoring parallel-run telemetry.");
  }

  return {
    scenarioStats,
    comparisonStats,
    discrepancyStats: { total: discrepancies.length, open, resolved, criticalOpen },
    readinessStats: { total: readiness.length, complete, readinessScore },
    stakeholderStats: { total: stakeholders.length, signed, approved, rejected },
    goLiveRecommendation,
    blockers,
    recommendations,
  };
}

export function analyzeTrainingProgress(input: TrainingProgressInput): TrainingProgressResult {
  const { users, departments, certifications } = input;
  const totalUsers = users.length;
  const completedUsers = users.filter((u) => u.status === "completed").length;
  const inProgressUsers = users.filter((u) => u.status === "in-progress").length;
  const notStartedUsers = users.filter((u) => u.status === "not-started").length;
  const overdueUsers = users.filter((u) => u.status === "overdue").length;
  const overallCompletion = totalUsers === 0 ? 0 : Math.round((completedUsers / totalUsers) * 100);
  const atRiskCount = overdueUsers + users.filter((u) => u.status === "in-progress" && u.progressPercent < 25).length;

  const sortedDepts = [...departments].sort((a, b) => b.completionRate - a.completionRate);
  const topDepartments = sortedDepts.slice(0, 3).map((d) => ({
    department: d.department,
    completionRate: d.completionRate,
  }));
  const laggingDepartments = [...departments]
    .filter((d) => d.completionRate < 60 || d.overdue > 0)
    .sort((a, b) => a.completionRate - b.completionRate)
    .slice(0, 5)
    .map((d) => ({ department: d.department, completionRate: d.completionRate, overdue: d.overdue }));

  const certificationGaps = certifications
    .map((c) => {
      const rate = c.totalEligible === 0 ? 0 : Math.round((c.usersAchieved / c.totalEligible) * 1000) / 10;
      return { id: c.id, name: c.name, achievementRate: rate, gap: c.totalEligible - c.usersAchieved };
    })
    .sort((a, b) => a.achievementRate - b.achievementRate);

  const recommendations: string[] = [];
  if (totalUsers === 0) {
    recommendations.push("No user enrollment data — confirm LMS export.");
  }
  if (overdueUsers > 0) {
    recommendations.push(`${overdueUsers} learner(s) overdue — escalate to managers and reset deadlines.`);
  }
  if (notStartedUsers > totalUsers * 0.2 && totalUsers > 0) {
    recommendations.push("Over 20% of learners have not started — re-issue onboarding communications.");
  }
  if (laggingDepartments.length > 0) {
    recommendations.push(`Targeted intervention needed for: ${laggingDepartments.map((d) => d.department).join(", ")}.`);
  }
  if (certificationGaps.length > 0 && certificationGaps[0].achievementRate < 25) {
    recommendations.push(`Low certification achievement on "${certificationGaps[0].name}" — consider exam-prep workshops.`);
  }
  if (overallCompletion >= 80 && overdueUsers === 0) {
    recommendations.push("Adoption on track — continue cadence of monthly reporting.");
  }

  return {
    overallCompletion,
    totalUsers,
    completedUsers,
    inProgressUsers,
    notStartedUsers,
    overdueUsers,
    atRiskCount,
    topDepartments,
    laggingDepartments,
    certificationGaps,
    recommendations,
  };
}

import type {
  DataflowDatasetAnswers,
  DataflowDatasetDecisionResult,
  EndorsementAnalysisInput,
  EndorsementAnalysisResult,
  QlikKpiInput,
  PowerBiGoalSpec,
  GoalsMigrationResult,
} from "@shared/analytics";

const DDD_QUESTION_IDS = [
  "data-volume",
  "refresh-frequency",
  "data-reuse",
  "transformation-complexity",
  "team-structure",
  "governance",
  "performance",
] as const;

export function decideDataflowDatasetStrategy(answers: DataflowDatasetAnswers): DataflowDatasetDecisionResult {
  const scores: Record<string, number> = {
    "dataset-only": 0,
    "dataflow-only": 0,
    "dataflow-dataset": 0,
    "directquery": 0,
  };

  const volume = answers["data-volume"];
  if (volume === "small") { scores["dataset-only"] += 30; scores["directquery"] += 10; }
  else if (volume === "medium") { scores["dataset-only"] += 15; scores["dataflow-dataset"] += 20; scores["directquery"] += 15; }
  else if (volume === "large") { scores["dataflow-dataset"] += 30; scores["dataflow-only"] += 20; scores["directquery"] += 25; }

  const refresh = answers["refresh-frequency"];
  if (refresh === "weekly") { scores["dataset-only"] += 25; scores["dataflow-dataset"] += 15; }
  else if (refresh === "daily") { scores["dataset-only"] += 15; scores["dataflow-dataset"] += 25; scores["dataflow-only"] += 15; }
  else if (refresh === "hourly") { scores["directquery"] += 35; scores["dataflow-dataset"] += 15; }

  const reuse = answers["data-reuse"];
  if (reuse === "single") { scores["dataset-only"] += 35; scores["directquery"] += 15; }
  else if (reuse === "few") { scores["dataflow-dataset"] += 20; scores["dataset-only"] += 10; scores["dataflow-only"] += 15; }
  else if (reuse === "many") { scores["dataflow-dataset"] += 35; scores["dataflow-only"] += 25; }

  const complexity = answers["transformation-complexity"];
  if (complexity === "simple") { scores["dataset-only"] += 25; scores["directquery"] += 20; }
  else if (complexity === "moderate") { scores["dataset-only"] += 10; scores["dataflow-dataset"] += 20; scores["dataflow-only"] += 15; }
  else if (complexity === "complex") { scores["dataflow-dataset"] += 30; scores["dataflow-only"] += 25; }

  const team = answers["team-structure"];
  if (team === "decentralized") { scores["dataset-only"] += 25; scores["directquery"] += 10; }
  else if (team === "hybrid") { scores["dataflow-dataset"] += 25; scores["dataset-only"] += 10; }
  else if (team === "centralized") { scores["dataflow-dataset"] += 30; scores["dataflow-only"] += 20; }

  const governance = answers["governance"];
  if (governance === "low") { scores["dataset-only"] += 25; scores["directquery"] += 15; }
  else if (governance === "medium") { scores["dataflow-dataset"] += 20; scores["dataset-only"] += 10; }
  else if (governance === "high") { scores["dataflow-dataset"] += 35; scores["dataflow-only"] += 20; }

  const performance = answers["performance"];
  if (performance === "batch") { scores["dataset-only"] += 20; scores["dataflow-dataset"] += 25; scores["dataflow-only"] += 15; }
  else if (performance === "near-realtime") { scores["dataflow-dataset"] += 15; scores["directquery"] += 20; }
  else if (performance === "realtime") { scores["directquery"] += 40; }

  const sortedScores = Object.entries(scores).sort(([, a], [, b]) => b - a);
  const winner = sortedScores[0][0] as DataflowDatasetDecisionResult["recommendation"];
  const maxScore = sortedScores[0][1];
  const confidence = Math.min(95, Math.round((maxScore / 200) * 100));
  const alternatives = sortedScores
    .slice(1)
    .filter(([, score]) => score >= maxScore * 0.7 && score > 0)
    .map(([id]) => id);

  const answeredCount = DDD_QUESTION_IDS.filter((q) => Boolean(answers[q])).length;

  return {
    recommendation: winner,
    confidence,
    scores,
    alternatives,
    isComplete: answeredCount === DDD_QUESTION_IDS.length,
    answeredCount,
    totalQuestions: DDD_QUESTION_IDS.length,
  };
}

export function analyzeEndorsementStrategy(input: EndorsementAnalysisInput): EndorsementAnalysisResult {
  const { mappings, criteria, governanceMatrix, workflowSteps } = input;

  const certified = mappings.filter((m) => m.endorsementLevel === "certified").length;
  const promoted = mappings.filter((m) => m.endorsementLevel === "promoted").length;
  const none = mappings.filter((m) => m.endorsementLevel === "none").length;
  const certificationRate = mappings.length === 0 ? 0 : Math.round((certified / mappings.length) * 1000) / 10;

  const requiredCriteria = criteria.filter((c) => c.required).length;
  const optionalCriteria = criteria.length - requiredCriteria;

  const govCertified = governanceMatrix.filter((g) => g.certified).length;
  const govPromoted = governanceMatrix.filter((g) => g.promoted).length;
  const govReviewed = governanceMatrix.filter((g) => g.requiresReview).length;

  const workflowGaps: string[] = [];
  const roles = new Set(workflowSteps.map((s) => s.role.toLowerCase()));
  if (!Array.from(roles).some((r) => r.includes("steward") || r.includes("data owner"))) {
    workflowGaps.push("No data steward / data owner role in approval chain");
  }
  if (!Array.from(roles).some((r) => r.includes("admin"))) {
    workflowGaps.push("No BI admin step — endorsement badge cannot be applied without admin role");
  }
  if (!Array.from(roles).some((r) => r.includes("business") || r.includes("owner"))) {
    workflowGaps.push("No business owner sign-off step");
  }
  if (workflowSteps.length < 3) {
    workflowGaps.push("Workflow has fewer than 3 steps — consider expanding for proper governance");
  }

  const recommendations: string[] = [];
  if (mappings.length === 0) {
    recommendations.push("No Qlik app mappings provided — import inventory before planning endorsement.");
  }
  if (certified === 0 && mappings.length > 0) {
    recommendations.push("No apps marked for certification — identify mission-critical content for the certified tier.");
  }
  if (certificationRate > 50) {
    recommendations.push(`Certification rate is ${certificationRate}% — overuse dilutes the badge; reserve for highest-trust content.`);
  }
  if (requiredCriteria < 3) {
    recommendations.push("Fewer than 3 required certification criteria — strengthen by adding data accuracy / security / sign-off checks.");
  }
  if (govCertified === 0 && governanceMatrix.length > 0) {
    recommendations.push("Governance matrix has no certified content types — clarify which categories deserve the certified tier.");
  }
  if (workflowGaps.length > 0) {
    recommendations.push("Resolve workflow gaps before publishing the endorsement policy.");
  }
  if (recommendations.length === 0) {
    recommendations.push("Endorsement strategy looks balanced — proceed with rollout and quarterly review.");
  }

  return {
    totals: { mappings: mappings.length, certified, promoted, none },
    certificationRate,
    requiredCriteria,
    optionalCriteria,
    governanceCoverage: { total: governanceMatrix.length, certified: govCertified, promoted: govPromoted, reviewed: govReviewed },
    workflowGaps,
    recommendations,
  };
}

const QLIK_AGG_TO_DAX: Array<[RegExp, string]> = [
  [/\bSum\s*\(/gi, "SUM("],
  [/\bAvg\s*\(/gi, "AVERAGE("],
  [/\bCount\s*\(/gi, "COUNTROWS("],
  [/\bMin\s*\(/gi, "MIN("],
  [/\bMax\s*\(/gi, "MAX("],
];

function translateQlikExpressionToDax(expr: string): { dax: string; needsManualReview: boolean; warnings: string[] } {
  let dax = expr;
  const warnings: string[] = [];
  let needsManualReview = false;

  if (/\$\(|\{<|set analysis/i.test(expr)) {
    needsManualReview = true;
    warnings.push("Set Analysis / variable expansion detected — translate manually using CALCULATE filter context");
  }
  if (/\bif\s*\(/i.test(expr)) {
    needsManualReview = true;
    warnings.push("Inline if() detected — convert to status rule, not Current Value DAX");
  }
  for (const [re, replacement] of QLIK_AGG_TO_DAX) {
    dax = dax.replace(re, replacement);
  }
  if (dax === expr && !needsManualReview) {
    const isLiteral = /^\s*-?\d+(\.\d+)?\s*$/.test(expr) || /^\s*"[^"]*"\s*$/.test(expr) || /^\s*'[^']*'\s*$/.test(expr);
    if (!isLiteral) {
      dax = `// TODO: translate "${expr}" to DAX`;
      needsManualReview = true;
      warnings.push("No recognized Qlik aggregation pattern matched — manual DAX required");
    }
  }
  return { dax, needsManualReview, warnings };
}

function parseStatusCondition(condition: string): Array<{ condition: string; status: "on-track" | "at-risk" | "behind" | "exceeded" }> {
  const lower = condition.toLowerCase();
  const rules: Array<{ condition: string; status: "on-track" | "at-risk" | "behind" | "exceeded" }> = [];
  if (lower.includes("green")) rules.push({ condition: ">= target", status: "on-track" });
  if (lower.includes("yellow")) rules.push({ condition: "between 80% and 100% of target", status: "at-risk" });
  if (lower.includes("red")) rules.push({ condition: "< 80% of target", status: "behind" });
  if (rules.length === 0) {
    rules.push({ condition: ">= target", status: "on-track" });
    rules.push({ condition: "< target", status: "behind" });
  }
  return rules;
}

function inferTrendIndicator(trendType: string): PowerBiGoalSpec["trendIndicator"] {
  const t = trendType.toLowerCase();
  if (t.includes("arrow")) return "up-down";
  if (t.includes("percent")) return "percentage";
  if (t.includes("currency") || t.includes("cost")) return "currency";
  if (t.includes("gauge")) return "gauge";
  return "default";
}

export function convertQlikKpisToGoals(kpis: QlikKpiInput[]): GoalsMigrationResult {
  const goals: PowerBiGoalSpec[] = kpis.map((kpi) => {
    const current = translateQlikExpressionToDax(kpi.expression);
    const target = translateQlikExpressionToDax(kpi.targetExpression);
    const statusRules = parseStatusCondition(kpi.statusCondition);
    const warnings = [...current.warnings.map((w) => `current: ${w}`), ...target.warnings.map((w) => `target: ${w}`)];

    let complexity: "low" | "medium" | "high" = "low";
    if (current.needsManualReview || target.needsManualReview) complexity = "medium";
    if (/\$\(|\{<|set analysis/i.test(kpi.expression) || /\$\(|\{</.test(kpi.statusCondition)) complexity = "high";

    return {
      id: `goal-${kpi.id}`,
      sourceKpiId: kpi.id,
      name: kpi.name,
      currentValueDax: current.dax,
      targetValueDax: target.dax,
      statusRules,
      trendIndicator: inferTrendIndicator(kpi.trendType),
      complexity,
      warnings,
    };
  });

  const byComplexity = { low: 0, medium: 0, high: 0 };
  let needsManualReview = 0;
  for (const g of goals) {
    byComplexity[g.complexity] += 1;
    if (g.warnings.length > 0) needsManualReview += 1;
  }

  const recommendations: string[] = [];
  if (kpis.length === 0) {
    recommendations.push("No Qlik KPIs provided — export QVW/QVF KPI inventory first.");
  }
  if (byComplexity.high > 0) {
    recommendations.push(`${byComplexity.high} KPI(s) use Set Analysis or variable expansion — schedule manual translation effort.`);
  }
  if (needsManualReview > 0) {
    recommendations.push(`${needsManualReview} KPI(s) flagged for manual review — validate DAX before publishing scorecard.`);
  }
  if (kpis.length > 0 && byComplexity.high === 0 && needsManualReview === 0) {
    recommendations.push("All KPIs translated cleanly — proceed with Power BI Scorecard build.");
  }

  return {
    goals,
    summary: { total: goals.length, byComplexity, needsManualReview },
    recommendations,
  };
}

import type {
  AssocTableInput,
  AssocModelAnalysisResult,
  QlikBookmarkInput,
  QlikStoryInput,
  BookmarkStoryConversionResult,
  DbtNodeInput,
  DbtLineageAnalysisResult,
} from "@shared/analytics";

function classifyAssocTable(t: AssocTableInput): { type: "fact" | "dimension" | "bridge" | "unknown"; rationale: string } {
  const fkCount = t.fields.filter((f) => f.isForeignKey).length;
  const pkCount = t.fields.filter((f) => f.isPrimaryKey).length;
  const fieldCount = t.fields.length;
  const records = t.recordCount ?? 0;
  if (fkCount >= 3 && fieldCount > fkCount + 2 && records > 100_000) {
    return { type: "fact", rationale: `High-FK (${fkCount}) wide transactional table with ${records.toLocaleString()} records` };
  }
  if (fkCount >= 2 && fieldCount <= fkCount + 4) {
    return { type: "bridge", rationale: `Mostly FKs (${fkCount}/${fieldCount}) — junction shape` };
  }
  if (pkCount === 1 && fkCount <= 1 && records < 100_000) {
    return { type: "dimension", rationale: `Single PK, low cardinality (${records.toLocaleString()} records)` };
  }
  return { type: "unknown", rationale: "Could not classify from heuristics — review fields" };
}

export function analyzeAssociativeModel(input: { tables: AssocTableInput[] }): AssocModelAnalysisResult {
  const { tables } = input;
  const tableClassifications = tables.map((t) => ({ id: t.id, name: t.name, ...classifyAssocTable(t) }));

  const associations: AssocModelAnalysisResult["associations"] = [];
  const tablesByName = new Map(tables.map((t) => [t.name, t]));
  for (const t of tables) {
    for (const f of t.fields) {
      if (f.isForeignKey && f.referencesTable && tablesByName.has(f.referencesTable)) {
        const target = tablesByName.get(f.referencesTable)!;
        const targetCls = classifyAssocTable(target);
        const cardinality = targetCls.type === "dimension" ? "one-to-many" : "many-to-many";
        associations.push({ from: t.name, to: f.referencesTable, keyField: f.name, cardinality, type: "explicit" });
      }
    }
  }

  const fieldOccurrences = new Map<string, string[]>();
  for (const t of tables) {
    for (const f of t.fields) {
      if (f.isPrimaryKey || f.isForeignKey) continue;
      const list = fieldOccurrences.get(f.name) ?? [];
      list.push(t.name);
      fieldOccurrences.set(f.name, list);
    }
  }
  const syntheticGroups: Array<{ field: string; tables: string[] }> = [];
  fieldOccurrences.forEach((tbls, field) => {
    if (tbls.length >= 2) syntheticGroups.push({ field, tables: tbls });
  });
  for (const g of syntheticGroups) {
    for (let i = 0; i < g.tables.length - 1; i++) {
      for (let j = i + 1; j < g.tables.length; j++) {
        associations.push({ from: g.tables[i], to: g.tables[j], keyField: g.field, cardinality: "many-to-many", type: "automatic" });
      }
    }
  }

  const warnings: AssocModelAnalysisResult["warnings"] = [];
  for (const g of syntheticGroups.filter((x) => x.tables.length >= 2)) {
    warnings.push({
      id: `synthetic-${g.field}`,
      type: "synthetic",
      severity: "high",
      tables: g.tables,
      message: `Synthetic key risk: field "${g.field}" appears in ${g.tables.length} tables`,
      recommendation: `Create a surrogate dimension keyed by ${g.field} or rename per context`,
    });
  }

  const adjacency = new Map<string, Set<string>>();
  for (const a of associations) {
    if (!adjacency.has(a.from)) adjacency.set(a.from, new Set());
    if (!adjacency.has(a.to)) adjacency.set(a.to, new Set());
    adjacency.get(a.from)!.add(a.to);
    adjacency.get(a.to)!.add(a.from);
  }
  const cycleSets = new Set<string>();
  function dfs(node: string, visited: Set<string>, stack: string[]) {
    visited.add(node);
    stack.push(node);
    for (const next of Array.from(adjacency.get(node) ?? [])) {
      if (stack.length >= 2 && stack[stack.length - 2] === next) continue;
      const idx = stack.indexOf(next);
      if (idx >= 0) {
        const cycle = stack.slice(idx).sort().join("|");
        cycleSets.add(cycle);
      } else if (!visited.has(next)) {
        dfs(next, visited, stack);
      }
    }
    stack.pop();
  }
  const visited = new Set<string>();
  for (const t of tables) if (!visited.has(t.name)) dfs(t.name, visited, []);
  for (const c of Array.from(cycleSets)) {
    const nodes = c.split("|");
    if (nodes.length >= 3) {
      warnings.push({
        id: `circular-${nodes.join("-")}`,
        type: "circular",
        severity: "high",
        tables: nodes,
        message: `Circular reference across ${nodes.length} tables`,
        recommendation: "Break the loop by introducing a bridge table or renaming shared keys",
      });
    }
  }

  const m2m = associations.filter((a) => a.cardinality === "many-to-many" && a.type === "explicit");
  if (m2m.length > 0) {
    warnings.push({
      id: "many-to-many-count",
      type: "many-to-many",
      severity: "medium",
      tables: Array.from(new Set(m2m.flatMap((a) => [a.from, a.to]))),
      message: `${m2m.length} many-to-many association(s) detected`,
      recommendation: "Use bridge tables or bidirectional filters with care",
    });
  }

  const factTables = tableClassifications.filter((c) => c.type === "fact").map((c) => c.name);
  const factsWithoutDate = factTables.filter((fname) => {
    const t = tablesByName.get(fname);
    if (!t) return false;
    return !t.fields.some((f) => /date|time/i.test(f.name)) || !tables.some((tt) => /date|calendar/i.test(tt.name));
  });
  for (const f of factsWithoutDate) {
    warnings.push({
      id: `missing-date-${f}`,
      type: "missing-date",
      severity: "medium",
      tables: [f],
      message: `Fact "${f}" has no Date dimension wired up`,
      recommendation: "Create a Date/Calendar dimension for time intelligence",
    });
  }

  const recommendations: string[] = [];
  if (factTables.length === 0) recommendations.push("No clear fact table — review FK distribution and table sizes.");
  if (warnings.some((w) => w.type === "synthetic")) recommendations.push("Eliminate synthetic keys before importing into Power BI.");
  if (warnings.some((w) => w.type === "circular")) recommendations.push("Resolve circular references — Power BI rejects them outright.");
  if (factTables.length > 1) recommendations.push("Multiple fact tables detected — plan for a star or galaxy schema.");
  if (recommendations.length === 0) recommendations.push("Model looks healthy — proceed with star-schema design.");

  const stats = {
    tables: tables.length,
    facts: tableClassifications.filter((c) => c.type === "fact").length,
    dimensions: tableClassifications.filter((c) => c.type === "dimension").length,
    bridges: tableClassifications.filter((c) => c.type === "bridge").length,
    associations: associations.length,
    syntheticKeyGroups: syntheticGroups.filter((g) => g.tables.length >= 2).length,
    circularReferences: cycleSets.size,
  };

  return { tableClassifications, associations, warnings, recommendations, stats };
}

function classifyBookmarkComplexity(selection: string): { complexity: "low" | "medium" | "high"; warnings: string[] } {
  const warnings: string[] = [];
  let complexity: "low" | "medium" | "high" = "low";
  if (/\$\(|\{<|set analysis/i.test(selection)) {
    complexity = "high";
    warnings.push("Set Analysis / variable expansion in selection state — translate to DAX measure");
  } else if (/\bIN\b|\bAND\b|\bOR\b/i.test(selection) && selection.length > 60) {
    complexity = "medium";
    warnings.push("Multi-clause selection — verify slicer mapping");
  }
  return { complexity, warnings };
}

function extractMappedFilters(selection: string): string[] {
  return Array.from(selection.matchAll(/(\w+)\s*=/g)).map((m) => m[1]);
}

export function convertBookmarksAndStories(input: { bookmarks: QlikBookmarkInput[]; stories: QlikStoryInput[] }): BookmarkStoryConversionResult {
  const { bookmarks, stories } = input;
  const convertedBookmarks = bookmarks.map((b) => {
    const { complexity, warnings } = classifyBookmarkComplexity(b.selectionState);
    const layoutWarnings: string[] = [];
    if (b.layoutState && /drill|hierarchy|expanded/i.test(b.layoutState)) {
      layoutWarnings.push("Drill-down/hierarchy state may not transfer — recreate manually");
    }
    return {
      sourceId: b.id,
      name: b.name,
      powerBiType: (b.type === "personal" ? "personal-bookmark" : "report-bookmark") as "personal-bookmark" | "report-bookmark",
      complexity,
      warnings: [...warnings, ...layoutWarnings],
      mappedFilters: extractMappedFilters(b.selectionState),
    };
  });

  const convertedStories = stories.map((s) => {
    const warnings: string[] = [];
    if (s.mediaContent.some((m) => /chart|map|funnel/i.test(m))) {
      warnings.push("Live chart snapshots become static in PowerPoint export");
    }
    if (s.narrativeText.length > 300) warnings.push("Long narrative — split across multiple slides for readability");
    const targetMethod: "powerpoint-export" | "bookmark-tour" = s.slides <= 4 ? "bookmark-tour" : "powerpoint-export";
    return {
      sourceId: s.id,
      name: s.name,
      targetMethod,
      estimatedSlides: Math.max(s.slides, s.mediaContent.length),
      warnings,
    };
  });

  const personal = convertedBookmarks.filter((b) => b.powerBiType === "personal-bookmark").length;
  const shared = convertedBookmarks.length - personal;
  const totalSlides = convertedStories.reduce((sum, s) => sum + s.estimatedSlides, 0);
  const needsManualReview = convertedBookmarks.filter((b) => b.warnings.length > 0).length + convertedStories.filter((s) => s.warnings.length > 0).length;

  const recommendations: string[] = [];
  if (bookmarks.length === 0 && stories.length === 0) {
    recommendations.push("No bookmarks or stories to migrate — confirm export from Qlik Sense Hub.");
  }
  if (convertedBookmarks.some((b) => b.complexity === "high")) {
    recommendations.push("High-complexity bookmarks contain Set Analysis — translate to DAX measures before recreating filters.");
  }
  if (personal > 0) {
    recommendations.push(`${personal} personal bookmark(s) — users must recreate manually in Power BI.`);
  }
  if (convertedStories.some((s) => s.targetMethod === "powerpoint-export")) {
    recommendations.push("Stories with >4 slides will export to PowerPoint — interactivity will be lost.");
  }
  if (recommendations.length === 0) {
    recommendations.push("Bookmarks and stories map cleanly — proceed with bookmark-tour approach.");
  }

  return {
    bookmarks: convertedBookmarks,
    stories: convertedStories,
    summary: { totalBookmarks: bookmarks.length, personal, shared, totalStories: stories.length, totalSlides, needsManualReview },
    recommendations,
  };
}

export function analyzeDbtLineage(input: { nodes: DbtNodeInput[] }): DbtLineageAnalysisResult {
  const { nodes } = input;
  const byId = new Map(nodes.map((n) => [n.id, n]));

  const layerCounts = { source: 0, staging: 0, intermediate: 0, mart: 0, exposure: 0 };
  for (const n of nodes) layerCounts[n.type] += 1;

  let totalTests = 0;
  let passing = 0;
  const nodesWithFailingTests: string[] = [];
  for (const n of nodes) {
    totalTests += n.tests;
    passing += n.testsPassing;
    if (n.tests > 0 && n.testsPassing < n.tests) nodesWithFailingTests.push(n.id);
  }
  const failing = totalTests - passing;
  const passRate = totalTests === 0 ? 100 : Math.round((passing / totalTests) * 1000) / 10;

  const orphans: string[] = [];
  for (const n of nodes) {
    if (n.type === "exposure") continue;
    if (n.downstream.length === 0) orphans.push(n.id);
  }

  const brokenEdges: DbtLineageAnalysisResult["brokenEdges"] = [];
  for (const n of nodes) {
    for (const up of n.upstream) {
      const target = byId.get(up);
      if (!target) {
        brokenEdges.push({ from: up, to: n.id, reason: "unknown-target" });
      } else if (!target.downstream.includes(n.id)) {
        brokenEdges.push({ from: up, to: n.id, reason: "missing-back-reference" });
      }
    }
    for (const dn of n.downstream) {
      const target = byId.get(dn);
      if (!target) {
        brokenEdges.push({ from: n.id, to: dn, reason: "unknown-target" });
      } else if (!target.upstream.includes(n.id)) {
        brokenEdges.push({ from: n.id, to: dn, reason: "missing-back-reference" });
      }
    }
  }

  const exposureGaps = nodes.filter((n) => n.type === "mart" && n.downstream.length === 0).map((n) => n.id);

  const piiNodesMissingTag: string[] = [];
  for (const n of nodes) {
    if (n.type !== "source" && n.type !== "staging") continue;
    const upstream = n.upstream.map((u) => byId.get(u)).filter((x): x is DbtNodeInput => Boolean(x));
    const inheritsPii = upstream.some((u) => u.tags.includes("pii")) || /patient|customer|employee|user/i.test(n.name);
    if (inheritsPii && !n.tags.includes("pii")) piiNodesMissingTag.push(n.id);
  }

  const recommendations: string[] = [];
  if (passRate < 95) recommendations.push(`Test pass rate ${passRate}% — fix failing tests in ${nodesWithFailingTests.length} node(s) before publishing to Power BI.`);
  if (orphans.length > 0) recommendations.push(`${orphans.length} orphan model(s) without downstream consumers — confirm they should ship or remove.`);
  if (brokenEdges.length > 0) recommendations.push(`${brokenEdges.length} broken edge(s) in the manifest — re-run \`dbt ls\` to refresh lineage.`);
  if (exposureGaps.length > 0) recommendations.push(`${exposureGaps.length} mart(s) without an exposure — declare Power BI exposures for governance.`);
  if (piiNodesMissingTag.length > 0) recommendations.push(`${piiNodesMissingTag.length} node(s) propagate PII but lack the "pii" tag — apply tag for compliance scanning.`);
  if (recommendations.length === 0) recommendations.push("dbt project healthy — lineage and tests pass.");

  return {
    layerCounts,
    testCoverage: { totalTests, passing, failing, passRate, nodesWithFailingTests },
    orphans,
    brokenEdges,
    exposureGaps,
    piiNodesMissingTag,
    recommendations,
  };
}

import type {
  ChangeReqInput,
  DepartmentImpactInput,
  ApprovalStepInput,
  ChangeManagementAnalysisResult,
  PaginatedReportInput,
  PaginatedReportsAnalysisResult,
  RbgStepInput,
  RbgTriggerInput,
  RbgDrillInput,
  RbgTestLogInput,
  RbgIssueInput,
  RbgPlanAnalysisResult,
} from "@shared/analytics";

function daysSince(iso: string, now: number = Date.now()): number {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return 0;
  return Math.floor((now - t) / (1000 * 60 * 60 * 24));
}

export function analyzeChangeRequests(input: {
  requests: ChangeReqInput[];
  departmentImpacts?: DepartmentImpactInput[];
  approvalSteps?: ApprovalStepInput[];
  asOf?: string;
}): ChangeManagementAnalysisResult {
  const { requests, departmentImpacts = [], approvalSteps = [] } = input;
  const now = input.asOf ? Date.parse(input.asOf) : Date.now();

  const byStatus: Record<string, number> = {};
  const byPriority: Record<string, number> = {};
  const byType: Record<string, number> = {};
  for (const r of requests) {
    byStatus[r.status] = (byStatus[r.status] ?? 0) + 1;
    byPriority[r.priority] = (byPriority[r.priority] ?? 0) + 1;
    byType[r.type] = (byType[r.type] ?? 0) + 1;
  }

  const deptAgg = new Map<string, { count: number; criticalCount: number }>();
  for (const r of requests) {
    const cur = deptAgg.get(r.department) ?? { count: 0, criticalCount: 0 };
    cur.count += 1;
    if (r.priority === "critical") cur.criticalCount += 1;
    deptAgg.set(r.department, cur);
  }
  const byDepartment = Array.from(deptAgg.entries()).map(([department, v]) => ({ department, ...v }));

  const stuckRequests = requests
    .filter((r) => (r.status === "submitted" || r.status === "review") && daysSince(r.updatedAt, now) > 7)
    .map((r) => ({ id: r.id, title: r.title, status: r.status, daysInStatus: daysSince(r.updatedAt, now) }));

  const stepsByReq = new Map<string, ApprovalStepInput[]>();
  for (const s of approvalSteps) {
    const list = stepsByReq.get(s.requestId) ?? [];
    list.push(s);
    stepsByReq.set(s.requestId, list);
  }
  const blockedApprovals: ChangeManagementAnalysisResult["blockedApprovals"] = [];
  stepsByReq.forEach((steps, requestId) => {
    const sorted = [...steps].sort((a, b) => a.id.localeCompare(b.id));
    const firstPending = sorted.find((s) => s.status === "pending");
    if (!firstPending) return;
    const idx = sorted.indexOf(firstPending);
    const priorAllApproved = sorted.slice(0, idx).every((s) => s.status === "approved");
    if (priorAllApproved && idx > 0) {
      blockedApprovals.push({
        requestId,
        pendingApprover: firstPending.approver,
        reason: `Awaiting ${firstPending.role} sign-off after ${idx} prior approval(s)`,
      });
    }
  });

  const totalAffectedUsers = departmentImpacts.reduce((sum, d) => sum + d.userCount, 0);
  const highRiskDepartments = departmentImpacts.filter((d) => d.riskLevel === "high").map((d) => d.name);

  const recommendations: string[] = [];
  if (stuckRequests.length > 0) recommendations.push(`${stuckRequests.length} request(s) idle >7 days — escalate to CAB.`);
  if ((byPriority.critical ?? 0) > 0) recommendations.push(`${byPriority.critical} critical request(s) — review priority queue daily.`);
  if (blockedApprovals.length > 0) recommendations.push(`${blockedApprovals.length} approval(s) blocked on a single approver — chase named owner.`);
  if (highRiskDepartments.length > 0) recommendations.push(`High-risk department(s): ${highRiskDepartments.join(", ")} — increase training cadence.`);
  if (recommendations.length === 0) recommendations.push("Change management pipeline healthy — maintain weekly cadence.");

  return { byStatus, byPriority, byType, byDepartment, stuckRequests, blockedApprovals, totalAffectedUsers, highRiskDepartments, recommendations };
}

export function analyzePaginatedReportsMigration(input: {
  reports: PaginatedReportInput[];
  checkedItems?: Record<string, boolean>;
  totalChecklistItems?: number;
}): PaginatedReportsAnalysisResult {
  const { reports, checkedItems = {}, totalChecklistItems = 8 } = input;

  const byStatus: Record<string, number> = {};
  const byMigrationStatus: Record<string, number> = {};
  for (const r of reports) {
    byStatus[r.status] = (byStatus[r.status] ?? 0) + 1;
    byMigrationStatus[r.migrationStatus] = (byMigrationStatus[r.migrationStatus] ?? 0) + 1;
  }

  const eligible = reports.filter((r) => r.migrationStatus !== "N/A");
  const completed = eligible.filter((r) => r.migrationStatus === "Completed").length;
  const migrationProgressPercent = eligible.length === 0 ? 0 : Math.round((completed / eligible.length) * 1000) / 10;

  const cloudNative = reports.filter((r) => r.dataSourceType === "Power BI Dataset" || r.dataSourceType === "Azure SQL").length;
  const gatewayRequired = reports.length - cloudNative;

  const blockers: PaginatedReportsAnalysisResult["blockers"] = [];
  for (const r of reports) {
    if (r.status === "Failed") blockers.push({ id: r.id, name: r.name, reason: "Report execution failing — fix before migration" });
    if (r.status === "Pending Migration" && r.migrationStatus === "Not Started") blockers.push({ id: r.id, name: r.name, reason: "Pending migration with no work started — schedule conversion" });
  }

  const checkedCount = Object.values(checkedItems).filter(Boolean).length;
  const checklistCompletion = {
    completed: checkedCount,
    total: totalChecklistItems,
    percent: totalChecklistItems === 0 ? 0 : Math.round((checkedCount / totalChecklistItems) * 1000) / 10,
  };

  const recommendations: string[] = [];
  if (migrationProgressPercent < 50 && eligible.length > 0) recommendations.push(`Migration ${migrationProgressPercent}% complete — accelerate conversion for ${eligible.length - completed} remaining report(s).`);
  if (blockers.length > 0) recommendations.push(`${blockers.length} blocker(s) — resolve before next cutover wave.`);
  if (gatewayRequired > 0) recommendations.push(`${gatewayRequired} report(s) require on-premises data gateway — confirm gateway capacity.`);
  if (checklistCompletion.percent < 100) recommendations.push(`RDL checklist ${checklistCompletion.percent}% complete — finish before bulk conversion.`);
  if (recommendations.length === 0) recommendations.push("Paginated reports migration on track — proceed with cutover.");

  return { totalReports: reports.length, byStatus, byMigrationStatus, migrationProgressPercent, gatewayRequired, cloudNative, blockers, checklistCompletion, recommendations };
}

function parseEstimateMinutes(text: string): number {
  const match = text.match(/(\d+(?:\.\d+)?)/);
  if (!match) return 0;
  const value = parseFloat(match[1]);
  if (/hour/i.test(text)) return Math.round(value * 60);
  return Math.round(value);
}

export function analyzeRollbackPlan(input: {
  steps: RbgStepInput[];
  triggers?: RbgTriggerInput[];
  drills?: RbgDrillInput[];
  testLogs?: RbgTestLogInput[];
  issues?: RbgIssueInput[];
  asOf?: string;
}): RbgPlanAnalysisResult {
  const { steps, drills = [], testLogs = [], issues = [] } = input;
  const now = input.asOf ? Date.parse(input.asOf) : Date.now();

  let totalEstimatedMinutes = 0;
  const byPhase: Record<string, { stepCount: number; minutes: number }> = {};
  const stepMinutes = new Map<string, number>();
  for (const s of steps) {
    const m = parseEstimateMinutes(s.estimatedTime);
    totalEstimatedMinutes += m;
    stepMinutes.set(s.id, m);
    if (!byPhase[s.phase]) byPhase[s.phase] = { stepCount: 0, minutes: 0 };
    byPhase[s.phase].stepCount += 1;
    byPhase[s.phase].minutes += m;
  }

  const stepsById = new Map(steps.map((s) => [s.id, s]));
  const memo = new Map<string, { steps: string[]; minutes: number }>();
  function longestPath(id: string): { steps: string[]; minutes: number } {
    if (memo.has(id)) return memo.get(id)!;
    const s = stepsById.get(id);
    if (!s) return { steps: [], minutes: 0 };
    const myMin = stepMinutes.get(id) ?? 0;
    let best: { steps: string[]; minutes: number } = { steps: [id], minutes: myMin };
    for (const dep of s.dependencies) {
      const sub = longestPath(dep);
      if (sub.minutes + myMin > best.minutes) {
        best = { steps: [...sub.steps, id], minutes: sub.minutes + myMin };
      }
    }
    memo.set(id, best);
    return best;
  }
  let criticalPath: { steps: string[]; minutes: number } = { steps: [], minutes: 0 };
  for (const s of steps) {
    const path = longestPath(s.id);
    if (path.minutes > criticalPath.minutes) criticalPath = path;
  }

  const unmetDependencies: RbgPlanAnalysisResult["unmetDependencies"] = [];
  for (const s of steps) {
    for (const dep of s.dependencies) {
      if (!stepsById.has(dep)) unmetDependencies.push({ step: s.id, missing: dep });
    }
  }

  const completedDrills = drills.filter((d) => d.status === "completed");
  const recentDrillTimes = completedDrills.map((d) => Date.parse(d.scheduledDate)).filter((t) => Number.isFinite(t));
  const mostRecentDrill = recentDrillTimes.length ? Math.max(...recentDrillTimes) : null;
  const recentCompletedDays = mostRecentDrill === null ? null : Math.floor((now - mostRecentDrill) / (1000 * 60 * 60 * 24));
  const drillStats = {
    scheduled: drills.filter((d) => d.status === "scheduled").length,
    completed: completedDrills.length,
    recentCompletedDays,
  };

  const passing = testLogs.filter((t) => t.result === "passed").length;
  const testPassRate = testLogs.length === 0 ? 0 : Math.round((passing / testLogs.length) * 1000) / 10;

  const openCriticalIssues = issues.filter((i) => i.severity === "critical" && i.status !== "resolved").length;

  let readinessScore = 0;
  readinessScore += completedDrills.length > 0 ? 25 : 0;
  readinessScore += recentCompletedDays !== null && recentCompletedDays <= 90 ? 15 : 0;
  readinessScore += testPassRate >= 90 ? 25 : testPassRate >= 70 ? 15 : 5;
  readinessScore += openCriticalIssues === 0 ? 20 : 0;
  readinessScore += unmetDependencies.length === 0 ? 15 : 0;
  let readinessLevel: "ready" | "almost-ready" | "needs-work" | "not-ready" = "not-ready";
  if (readinessScore >= 85) readinessLevel = "ready";
  else if (readinessScore >= 65) readinessLevel = "almost-ready";
  else if (readinessScore >= 40) readinessLevel = "needs-work";

  const recommendations: string[] = [];
  if (unmetDependencies.length > 0) recommendations.push(`${unmetDependencies.length} step(s) reference missing dependencies — repair the plan.`);
  if (completedDrills.length === 0) recommendations.push("No drills completed — schedule a tabletop exercise before go-live.");
  if (recentCompletedDays !== null && recentCompletedDays > 90) recommendations.push(`Last drill was ${recentCompletedDays} days ago — re-run within 90-day window.`);
  if (testPassRate < 90 && testLogs.length > 0) recommendations.push(`Test pass rate ${testPassRate}% — investigate partial/failed runs.`);
  if (openCriticalIssues > 0) recommendations.push(`${openCriticalIssues} open critical issue(s) — must close before rollback authorization.`);
  if (recommendations.length === 0) recommendations.push("Rollback plan ready for production — maintain quarterly drills.");

  return { totalEstimatedMinutes, byPhase, criticalPath, unmetDependencies, drillStats, testPassRate, openCriticalIssues, readinessScore, readinessLevel, recommendations };
}

import type {
  PbiDeploymentWorkspaceInput,
  PbiDeploymentJobInput,
  PbiDeploymentAnalysisResult,
  EmbeddedSkuInput,
  EmbeddedRecommendInput,
  EmbeddedRecommendationResult,
  QlikCloudAppInput,
  QlikImportPlanResult,
} from "../../shared/analytics.js";

export function analyzePowerBIDeployment(
  workspaces: PbiDeploymentWorkspaceInput[],
  jobs: PbiDeploymentJobInput[]
): PbiDeploymentAnalysisResult {
  const totalReports = jobs.length;
  const deployedCount = jobs.filter((j) => j.status === "deployed").length;
  const pendingCount = jobs.filter((j) => j.status === "pending" || j.status === "deploying").length;
  const failedCount = jobs.filter((j) => j.status === "failed").length;
  const successRate = totalReports > 0 ? Math.round((deployedCount / totalReports) * 1000) / 10 : 0;

  const categoryMap = new Map<string, number>();
  for (const j of jobs) {
    if (j.status !== "failed") continue;
    const msg = (j.errorMessage || "").toLowerCase();
    let cat = "other";
    if (msg.includes("gateway")) cat = "gateway";
    else if (msg.includes("auth") || msg.includes("token") || msg.includes("permission")) cat = "auth";
    else if (msg.includes("timeout")) cat = "timeout";
    else if (msg.includes("dataset") || msg.includes("schema")) cat = "dataset";
    else if (msg.includes("capacity") || msg.includes("memory")) cat = "capacity";
    categoryMap.set(cat, (categoryMap.get(cat) || 0) + 1);
  }
  const failureCategories = Array.from(categoryMap.entries())
    .map(([category, count]) => ({ category, count }))
    .sort((a, b) => b.count - a.count);

  const wsLoad = new Map<string, { capacityType: string; activeJobs: number }>();
  for (const w of workspaces) wsLoad.set(w.name, { capacityType: w.capacityType, activeJobs: 0 });
  for (const j of jobs) {
    if (j.status === "deploying" || j.status === "pending") {
      const entry = wsLoad.get(j.targetWorkspace);
      if (entry) entry.activeJobs += 1;
    }
  }
  const workspaceLoad = Array.from(wsLoad.entries()).map(([name, v]) => ({
    workspaceName: name,
    capacityType: v.capacityType,
    activeJobs: v.activeJobs,
    capacityWarning: v.capacityType === "shared" && v.activeJobs >= 2,
  }));

  const sharedCapacityWarnings: string[] = [];
  for (const w of workspaces) {
    if (w.capacityType === "shared" && w.dashboardCount >= 5) {
      sharedCapacityWarnings.push(`${w.name}: ${w.dashboardCount} dashboards on shared capacity — consider Premium or Fabric`);
    }
  }

  const recommendations: string[] = [];
  if (failedCount > 0) recommendations.push(`Resolve ${failedCount} failed deployment${failedCount === 1 ? "" : "s"} before promoting more reports`);
  const gatewayFails = categoryMap.get("gateway") || 0;
  if (gatewayFails > 0) recommendations.push(`${gatewayFails} gateway failure${gatewayFails === 1 ? "" : "s"} — verify on-prem data gateway connectivity and credentials`);
  if (successRate < 80 && totalReports >= 5) recommendations.push(`Success rate ${successRate}% is below 80% target — investigate systemic issues`);
  if (sharedCapacityWarnings.length > 0) recommendations.push(`${sharedCapacityWarnings.length} workspace(s) on shared capacity exceed recommended dashboard count`);
  if (pendingCount > 5) recommendations.push(`${pendingCount} jobs queued — consider batching deployments off-peak`);
  if (recommendations.length === 0) recommendations.push("Deployment pipeline is healthy");

  return {
    totalReports,
    deployedCount,
    pendingCount,
    failedCount,
    successRate,
    failureCategories,
    workspaceLoad,
    sharedCapacityWarnings,
    recommendations,
  };
}

export function recommendEmbeddedSku(input: EmbeddedRecommendInput): EmbeddedRecommendationResult {
  const sorted = [...input.skus].sort((a, b) => a.maxConcurrentUsers - b.maxConcurrentUsers);
  const eligible = sorted.find((s) => s.maxConcurrentUsers >= input.concurrentUsers) ?? sorted[sorted.length - 1];
  const utilizationPercent = eligible
    ? Math.round((input.concurrentUsers / eligible.maxConcurrentUsers) * 1000) / 10
    : 0;

  const hoursPerMonth = 730;
  const peakHoursMonthly = input.peakHoursPerDay * 30;
  const baseMonthly = eligible.costPerMonth;
  let estimatedMonthlyCost = baseMonthly;
  let savingsFromAutoPause = 0;
  if (input.autoPauseEnabled && eligible.autoPause && eligible.costPerHour > 0) {
    const activeHours = Math.min(hoursPerMonth, peakHoursMonthly + Math.max(0, hoursPerMonth - peakHoursMonthly - input.autoPauseHours * 30));
    estimatedMonthlyCost = Math.round(eligible.costPerHour * Math.max(peakHoursMonthly, activeHours));
    savingsFromAutoPause = Math.max(0, baseMonthly - estimatedMonthlyCost);
  }

  const embeddingMode: "App Owns Data" | "User Owns Data" = input.isExternalUsers ? "App Owns Data" : "User Owns Data";
  const rlsPattern: "Static RLS" | "Dynamic RLS" | "Custom Data Identity" = input.multiTenant
    ? "Custom Data Identity"
    : input.isExternalUsers
    ? "Dynamic RLS"
    : "Static RLS";

  const warnings: string[] = [];
  if (utilizationPercent > 90) warnings.push(`Utilization ${utilizationPercent}% leaves no headroom for spikes`);
  if (input.avgRenderTimeSec > 5) warnings.push(`Avg render ${input.avgRenderTimeSec}s exceeds 5s target — optimize datasets or increase SKU`);
  if (eligible.type === "EM-SKU" && input.isExternalUsers) warnings.push("EM-SKU does not support external users — switch to A-SKU");
  if (input.autoPauseEnabled && !eligible.autoPause) warnings.push(`${eligible.sku} does not support auto-pause — savings unavailable`);

  const recommendations: string[] = [];
  recommendations.push(`Recommended SKU: ${eligible.sku} (${eligible.vCores} vCores, ${eligible.maxConcurrentUsers} max users)`);
  if (savingsFromAutoPause > 0) recommendations.push(`Auto-pause saves ~$${savingsFromAutoPause}/month`);
  if (input.multiTenant) recommendations.push("Use CUSTOMDATA() effective identity for tenant isolation");
  if (input.reportsRendered > 10000) recommendations.push("High render volume — enable query caching and aggregations");

  const rationale = utilizationPercent > 80
    ? `${eligible.sku} is the smallest SKU meeting ${input.concurrentUsers} concurrent users (${utilizationPercent}% utilization)`
    : `${eligible.sku} provides comfortable headroom (${utilizationPercent}% utilization)`;

  return {
    recommendedSku: eligible.sku,
    rationale,
    estimatedMonthlyCost,
    savingsFromAutoPause,
    embeddingMode,
    rlsPattern,
    utilizationPercent,
    warnings,
    recommendations,
  };
}

function parseSizeMB(size: string): number {
  const m = size.match(/(\d+(?:\.\d+)?)\s*(KB|MB|GB|TB)?/i);
  if (!m) return 0;
  const n = parseFloat(m[1]);
  const unit = (m[2] || "MB").toUpperCase();
  if (unit === "KB") return n / 1024;
  if (unit === "GB") return n * 1024;
  if (unit === "TB") return n * 1024 * 1024;
  return n;
}

export function analyzeQlikImportPlan(
  apps: QlikCloudAppInput[],
  asOf: string = new Date().toISOString()
): QlikImportPlanResult {
  const asOfMs = Date.parse(asOf);
  let totalExpressions = 0, totalMeasures = 0, totalDimensions = 0, totalSizeMB = 0;
  const byComplexity = { low: 0, medium: 0, high: 0 };
  const spaceMap = new Map<string, { appCount: number; totalExpressions: number }>();
  const staleApps: { id: string; name: string; daysSinceReload: number }[] = [];
  const largeApps: { id: string; name: string; sizeMB: number }[] = [];

  for (const app of apps) {
    totalExpressions += app.expressions;
    totalMeasures += app.measures;
    totalDimensions += app.dimensions;
    const sizeMB = parseSizeMB(app.size);
    totalSizeMB += sizeMB;

    const score = app.expressions + app.measures + app.dimensions;
    if (score >= 250) byComplexity.high += 1;
    else if (score >= 100) byComplexity.medium += 1;
    else byComplexity.low += 1;

    const space = spaceMap.get(app.spaceName) || { appCount: 0, totalExpressions: 0 };
    space.appCount += 1;
    space.totalExpressions += app.expressions;
    spaceMap.set(app.spaceName, space);

    const reloadMs = Date.parse(app.lastReloadTime);
    if (Number.isFinite(reloadMs)) {
      const days = Math.floor((asOfMs - reloadMs) / 86400000);
      if (days > 30) staleApps.push({ id: app.id, name: app.name, daysSinceReload: days });
    }
    if (sizeMB >= 500) largeApps.push({ id: app.id, name: app.name, sizeMB: Math.round(sizeMB) });
  }

  const bySpace = Array.from(spaceMap.entries())
    .map(([spaceName, v]) => ({ spaceName, ...v }))
    .sort((a, b) => b.totalExpressions - a.totalExpressions);

  const estimatedMigrationWeeks = Math.max(1, Math.ceil(totalExpressions / 50));

  const recommendations: string[] = [];
  if (byComplexity.high > 0) recommendations.push(`${byComplexity.high} high-complexity app(s) — schedule senior translator review`);
  if (staleApps.length > 0) recommendations.push(`${staleApps.length} app(s) not reloaded in >30d — verify still in use before migrating`);
  if (largeApps.length > 0) recommendations.push(`${largeApps.length} app(s) >500MB — plan for QVD optimization or composite models`);
  if (apps.length >= 20) recommendations.push("Large portfolio — wave-based migration recommended");
  if (recommendations.length === 0) recommendations.push("Portfolio is migration-ready");

  return {
    totalApps: apps.length,
    totalExpressions,
    totalMeasures,
    totalDimensions,
    totalSizeMB: Math.round(totalSizeMB),
    byComplexity,
    bySpace,
    estimatedMigrationWeeks,
    staleApps,
    largeApps,
    recommendations,
  };
}

import type {
  AiAssistantQueryInput,
  AiAssistantSuggestion,
  DaBusinessObjectInput,
  DaTriggerInput,
  DaConnectionInput,
  DataActivatorValidationResult,
  MobileDashboardInput,
  MobileReadinessResult,
} from "../../shared/analytics.js";

export function answerMigrationQuestion(input: AiAssistantQueryInput): AiAssistantSuggestion {
  const q = input.question.toLowerCase();
  if (/express|dax|formula|set analys|aggr/.test(q)) {
    return {
      type: "recommendation",
      title: "Expression Conversion Guidance",
      details: [
        "Use CALCULATE() with filter context to translate Qlik Set Analysis",
        "Replace Aggr() with SUMMARIZE() or calculated tables",
        "Set Analysis with P()/E() / alternate-state needs manual review — engine flags these",
        "Run the Expression Translator to bulk-convert and review confidence scores",
      ],
      followUpQuestions: [
        "How do I handle nested Set Analysis?",
        "What's the difference between CALCULATE and FILTER?",
        "Show me Aggr() to SUMMARIZE examples",
      ],
      category: "expression",
    };
  }
  if (/dashboard|report|sheet|visual/.test(q)) {
    return {
      type: "info",
      title: "Dashboard Migration Approach",
      details: [
        "Inventory all sheets, objects, and master items first",
        "Group dashboards into waves based on complexity score",
        "Use the Dependency Visualizer to identify shared data sources",
        "Plan parallel-run period for high-criticality dashboards",
      ],
      followUpQuestions: [
        "How do I prioritize 500+ dashboards?",
        "What's the best wave size?",
        "How do I handle bookmarks and stories?",
      ],
      category: "dashboard",
    };
  }
  if (/section access|rls|security|permission|role/.test(q)) {
    return {
      type: "warning",
      title: "Security & RLS Migration",
      details: [
        "Section Access maps to Power BI Row-Level Security (RLS)",
        "Use the Section Access converter to generate DAX RLS rules automatically",
        "Static RLS for fixed roles, Dynamic RLS for USERPRINCIPALNAME() patterns",
        "Multi-tenant scenarios require CUSTOMDATA() effective identity",
      ],
      followUpQuestions: [
        "How do I test RLS rules?",
        "What about object-level security (OLS)?",
        "How do I migrate Qlik streams to workspace permissions?",
      ],
      category: "security",
    };
  }
  if (/timeline|how long|duration|when|estimate|weeks|months/.test(q)) {
    return {
      type: "info",
      title: "Migration Timeline Estimate",
      details: [
        "Use the Migration Calculator with your dashboard count + complexity mix",
        "Rule of thumb: ~50 expressions per developer-week",
        "Add 30% for parallel-run, UAT, and stakeholder sign-off",
        "Factor in environment provisioning and Power BI capacity setup (4–6 weeks lead time)",
      ],
      followUpQuestions: [
        "How do I run the Migration Calculator?",
        "What's the typical timeline for 100 dashboards?",
        "How do I plan parallel-run?",
      ],
      category: "timeline",
    };
  }
  if (/performance|slow|optimize|cache|refresh|incremental/.test(q)) {
    return {
      type: "recommendation",
      title: "Performance Optimization",
      details: [
        "Convert QVDs to Parquet for Lakehouse-native performance",
        "Use incremental refresh policies on large fact tables",
        "Aggregations + composite models for billion-row datasets",
        "Premium Gen2 capacity gives autoscaling for unpredictable workloads",
      ],
      followUpQuestions: [
        "How do I set up incremental refresh?",
        "What's the QVD-to-Parquet workflow?",
        "When should I use composite models?",
      ],
      category: "performance",
    };
  }
  if (/data model|schema|relationship|star|snowflake|fact|dimension/.test(q)) {
    return {
      type: "recommendation",
      title: "Data Model Migration",
      details: [
        "Power BI prefers star schema over Qlik's associative model",
        "Run the Associative Model Analyzer to detect synthetic keys and circular refs",
        "Flatten preceding LOADs in your script before exporting",
        "Use the Data Model Converter to suggest fact/dimension splits",
      ],
      followUpQuestions: [
        "How do I detect synthetic keys?",
        "Why does Power BI need star schema?",
        "How do I handle many-to-many relationships?",
      ],
      category: "data-model",
    };
  }
  return {
    type: "info",
    title: "Migration Assistant",
    details: [
      "I can help with expressions, dashboards, security, timeline, performance, and data modeling",
      "Try asking about a specific area or use the quick actions",
      "All recommendations are based on your current portfolio",
    ],
    followUpQuestions: [
      "How do I convert Qlik expressions to DAX?",
      "What's the best approach for migrating 500+ dashboards?",
      "How do I handle Section Access in Power BI?",
    ],
    category: "general",
  };
}

export function validateDataActivatorConfig(
  objects: DaBusinessObjectInput[],
  triggers: DaTriggerInput[],
  connections: DaConnectionInput[]
): DataActivatorValidationResult {
  const objectIds = new Set(objects.map((o) => o.id));
  const enabledTriggers = triggers.filter((t) => t.enabled).length;
  const disconnectedConnections = connections.filter((c) => c.status !== "connected").length;

  const orphanTriggers = triggers
    .filter((t) => !objectIds.has(t.objectId))
    .map((t) => ({ id: t.id, name: t.name, reason: `references missing object ${t.objectId}` }));

  const invalidThresholds = triggers
    .filter((t) => {
      if (t.conditionType !== "threshold") return false;
      const v = t.threshold.trim();
      return v.length === 0 || !/[0-9]/.test(v);
    })
    .map((t) => ({ id: t.id, name: t.name, reason: "threshold is empty or non-numeric" }));

  const missingRecipients = triggers
    .filter((t) => t.enabled && t.recipients.trim().length === 0)
    .map((t) => ({ id: t.id, name: t.name }));

  const escalationGaps = triggers
    .filter((t) => t.escalationEnabled && (t.escalationMinutes <= 0 || t.escalationMinutes > 1440))
    .map((t) => ({ id: t.id, name: t.name, reason: t.escalationMinutes <= 0 ? "escalation minutes must be > 0" : "escalation minutes exceeds 24h" }));

  const triggerObjectIds = new Set(triggers.map((t) => t.objectId));
  const unusedObjects = objects
    .filter((o) => !triggerObjectIds.has(o.id))
    .map((o) => ({ id: o.id, name: o.name }));

  const totalIssues =
    orphanTriggers.length +
    invalidThresholds.length +
    missingRecipients.length +
    escalationGaps.length +
    disconnectedConnections;
  const denom = Math.max(1, triggers.length + connections.length);
  const validationScore = Math.max(0, Math.round((1 - totalIssues / denom) * 100));
  const readinessLevel: "ready" | "needs-fixes" | "not-ready" =
    validationScore >= 90 ? "ready" : validationScore >= 60 ? "needs-fixes" : "not-ready";

  const recommendations: string[] = [];
  if (orphanTriggers.length > 0) recommendations.push(`Fix ${orphanTriggers.length} orphan trigger(s) referencing missing objects`);
  if (invalidThresholds.length > 0) recommendations.push(`Set numeric thresholds on ${invalidThresholds.length} trigger(s)`);
  if (missingRecipients.length > 0) recommendations.push(`Add recipients to ${missingRecipients.length} enabled trigger(s)`);
  if (escalationGaps.length > 0) recommendations.push(`Correct escalation timing on ${escalationGaps.length} trigger(s)`);
  if (disconnectedConnections > 0) recommendations.push(`Reconnect ${disconnectedConnections} integration connection(s)`);
  if (unusedObjects.length > 0) recommendations.push(`${unusedObjects.length} business object(s) have no triggers — remove or add triggers`);
  if (recommendations.length === 0) recommendations.push("Data Activator configuration is production-ready");

  return {
    totalObjects: objects.length,
    totalTriggers: triggers.length,
    enabledTriggers,
    disconnectedConnections,
    orphanTriggers,
    invalidThresholds,
    missingRecipients,
    escalationGaps,
    unusedObjects,
    validationScore,
    readinessLevel,
    recommendations,
  };
}

function scoreMobileDashboard(d: MobileDashboardInput): number {
  let score = 100;
  for (const i of d.issues) {
    if (i.severity === "error") score -= 15;
    else if (i.severity === "warning") score -= 7;
    else score -= 2;
  }
  for (const t of d.touchAreas) {
    if (t.size === "too-small") score -= 8;
    else if (t.size === "small") score -= 3;
  }
  const textTotal = d.textAnalysis.smallTextCount + d.textAnalysis.goodTextCount;
  if (textTotal > 0) {
    const ratio = d.textAnalysis.smallTextCount / textTotal;
    score -= Math.round(ratio * 20);
  }
  if (d.performance.loadTime > 3) score -= 10;
  else if (d.performance.loadTime > 2) score -= 5;
  if (d.performance.interactiveTime > 5) score -= 8;
  return Math.max(0, Math.min(100, score));
}

export function analyzeMobileReadiness(dashboards: MobileDashboardInput[]): MobileReadinessResult {
  const perDashboard = dashboards.map((d) => {
    const score = scoreMobileDashboard(d);
    const level: "ready" | "needs-work" | "not-ready" = score >= 85 ? "ready" : score >= 60 ? "needs-work" : "not-ready";
    const errIssue = d.issues.find((i) => i.severity === "error");
    const warnIssue = d.issues.find((i) => i.severity === "warning");
    const tooSmall = d.touchAreas.filter((t) => t.size === "too-small").length;
    let topIssue: string | null = null;
    if (errIssue) topIssue = "critical mobile issue";
    else if (tooSmall > 0) topIssue = `${tooSmall} touch target(s) below 44px`;
    else if (warnIssue) topIssue = "warning-level issue";
    else if (d.performance.loadTime > 3) topIssue = `slow load time (${d.performance.loadTime}s)`;
    return { id: d.id, name: d.name, score, level, topIssue };
  });

  const averageScore = perDashboard.length > 0
    ? Math.round(perDashboard.reduce((s, d) => s + d.score, 0) / perDashboard.length)
    : 0;
  const readyForMobile = perDashboard.filter((d) => d.level === "ready").length;
  const needsWork = perDashboard.filter((d) => d.level === "needs-work").length;
  const notReady = perDashboard.filter((d) => d.level === "not-ready").length;

  const topRecommendations: string[] = [];
  const totalErrors = dashboards.reduce((s, d) => s + d.issues.filter((i) => i.severity === "error").length, 0);
  const totalTooSmall = dashboards.reduce((s, d) => s + d.touchAreas.filter((t) => t.size === "too-small").length, 0);
  const slowDashboards = dashboards.filter((d) => d.performance.loadTime > 3).length;
  if (totalErrors > 0) topRecommendations.push(`Resolve ${totalErrors} critical mobile error(s) blocking launch`);
  if (totalTooSmall > 0) topRecommendations.push(`Enlarge ${totalTooSmall} touch target(s) to meet 44px minimum`);
  if (slowDashboards > 0) topRecommendations.push(`Optimize ${slowDashboards} dashboard(s) with >3s load time`);
  if (notReady > 0) topRecommendations.push(`${notReady} dashboard(s) not mobile-ready — defer mobile launch or redesign`);
  if (topRecommendations.length === 0) topRecommendations.push("All dashboards are mobile-ready");

  return {
    totalDashboards: dashboards.length,
    averageScore,
    readyForMobile,
    needsWork,
    notReady,
    perDashboard,
    topRecommendations,
  };
}
