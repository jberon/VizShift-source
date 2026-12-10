/**
 * Script Analyzer conversion bridge (Task #268).
 *
 * The interactive Load Script Analyzer (`/converters?tool=script-analyzer`)
 * MUST run on the same real parser + Power Query emitter that the batch
 * conversion pipeline uses — never a hand-rolled regex categorizer or a
 * hardcoded M template. This module is the single bridge between a pasted
 * Qlik load script and honest, fidelity-graded `script_transformations`
 * rows.
 *
 * Honesty invariant (docs/honesty-policy.md): a transformation is stamped
 * `conversion_status: "converted"` if and ONLY IF the emitter reported
 * `fidelity === "real"`. Placeholder / manual-review emissions surface as
 * `manual_required` / `not_supported`, so an analyst is never told a
 * plausible-but-wrong M expression is a finished conversion.
 */
import {
  parseLoadStatementsDetailed,
  maskStringAndBracketLiterals,
  type LoadParserDiagnostic,
  type ParsedLoadStatement,
} from "./loadStatementParser";
import {
  createParameterRegistry,
  buildExternalQueryContext,
  emitPowerQueryM,
  type EmittedM,
  type Fidelity,
} from "./powerQueryEmitter";
import { pbixScriptV2Enabled } from "./featureFlags";

/** DB `script_transformations.conversion_status` domain. */
export type ScriptConversionStatus =
  | "converted"
  | "partial"
  | "manual_required"
  | "not_supported";

/** Subset of the DB `transformation_type` domain the emitter can produce. */
export type ScriptTransformationType =
  | "load"
  | "concatenate"
  | "mapping"
  | "preceding"
  | "resident"
  | "inline";

export interface ConvertedTransformation {
  transformationType: ScriptTransformationType;
  tableName: string;
  originalCode: string;
  powerQueryM: string;
  conversionStatus: ScriptConversionStatus;
  confidenceScore: number;
  notes: string | null;
  lineNumber: number;
  parserDiagnostics?: LoadParserDiagnostic[];
}

export interface ScriptAnalysisResult {
  tableCount: number;
  variableCount: number;
  includeCount: number;
  transformations: ConvertedTransformation[];
  parseCompleteness: ParseCompleteness;
}

/**
 * Task #296 — parse-completeness caveats. The analyzer statically parses
 * LOAD/SELECT/BINARY statements; it does NOT fetch $(Include=…) files,
 * evaluate variable dollar-expansions, or simulate control flow. Each
 * caveat states one concrete way the analyzed statement list can differ
 * from what Qlik would actually execute, so "N statements analyzed" is
 * never silently mistaken for "the whole script was understood".
 *
 * Response-only (recomputed from the stored script content on read) —
 * deliberately NOT persisted, so improving the detector never needs a
 * migration or a backfill.
 */
export interface ParseCompletenessCaveat {
  code:
    | "includes_not_expanded"
    | "dollar_expansion_not_evaluated"
    | "control_flow_not_evaluated"
    | "no_statements_recognized"
    | "parser_diagnostic";
  count: number;
  message: string;
}

export interface ParseCompleteness {
  statementsAnalyzed: number;
  caveats: ParseCompletenessCaveat[];
}

/** Line-anchored Qlik control-flow heads the analyzer does not simulate. */
const CONTROL_FLOW_RE =
  /^\s*(?:IF\b|ELSEIF\b|ELSE\b|END\s+IF\b|FOR\s+(?:EACH\s+)?\w|NEXT\b|DO\s+(?:WHILE|UNTIL)?\b|LOOP\b|SUB\s+\w|END\s+SUB\b|CALL\s+\w|SWITCH\b|EXIT\s+(?:SCRIPT|SUB|FOR|DO)\b)/gim;

export function computeParseCompleteness(
  content: string,
  statements?: ParsedLoadStatement[],
  parserDiagnostics: LoadParserDiagnostic[] = [],
): ParseCompleteness {
  const detailed = statements ? undefined : parseLoadStatementsDetailed(content);
  const stmts = statements ?? detailed!.statements;
  const diagnostics = parserDiagnostics.length ? parserDiagnostics : detailed?.diagnostics ?? [];
  const caveats: ParseCompletenessCaveat[] = [];

  const includeCount = countIncludes(content);
  if (includeCount > 0) {
    caveats.push({
      code: "includes_not_expanded",
      count: includeCount,
      message:
        `${includeCount} $(Include=…) directive${includeCount === 1 ? "" : "s"} reference external script files that were NOT fetched — any loads inside them are missing from this analysis.`,
    });
  }

  // Dollar-expansions beyond the include directives: the analyzer reads them
  // as literal text, so the expanded script may load different tables/paths.
  const dollarTotal = (content.match(/\$\(/g) ?? []).length;
  const dollarNonInclude = dollarTotal - includeCount;
  if (dollarNonInclude > 0) {
    caveats.push({
      code: "dollar_expansion_not_evaluated",
      count: dollarNonInclude,
      message:
        `${dollarNonInclude} variable expansion${dollarNonInclude === 1 ? "" : "s"} $(…) ${dollarNonInclude === 1 ? "was" : "were"} analyzed as literal text — the expanded script may reference different tables, file paths, or filters at reload time.`,
    });
  }

  // Count over the MASKED script — string contents and INLINE bracket
  // literals are spaced out, so a data row whose value is `ELSE`/`NEXT`
  // never produces a false control-flow caveat (review follow-up).
  const controlFlowCount = (maskStringAndBracketLiterals(content).match(CONTROL_FLOW_RE) ?? [])
    .length;
  if (controlFlowCount > 0) {
    caveats.push({
      code: "control_flow_not_evaluated",
      count: controlFlowCount,
      message:
        `${controlFlowCount} control-flow statement${controlFlowCount === 1 ? "" : "s"} (IF/FOR/SUB/…) ${controlFlowCount === 1 ? "was" : "were"} not evaluated — loads guarded by conditionals or loops are each analyzed exactly once, unconditionally (loop bodies are not repeated, EXIT paths are ignored), and a load written on the same line as a control-flow clause may be missing from this analysis.`,
    });
  }

  // Fail-honest catch-all: the script clearly contains LOAD/SELECT text but
  // the parser recognized nothing — never present an empty result as "no
  // loads in this script".
  if (stmts.length === 0 && /\b(?:LOAD|SELECT)\b/i.test(content)) {
    caveats.push({
      code: "no_statements_recognized",
      count: 1,
      message:
        "The script mentions LOAD/SELECT but no statements could be recognized — the analysis below is empty because parsing failed, not because the script loads nothing.",
    });
  }
  if (diagnostics.length) {
    caveats.push({
      code: "parser_diagnostic",
      count: diagnostics.length,
      message:
        `${diagnostics.length} parser diagnostic${diagnostics.length === 1 ? "" : "s"} require review; omitted or unsupported LOAD semantics may be missing from the converted statements.`,
    });
  }

  return { statementsAnalyzed: stmts.length, caveats };
}

/**
 * Map the emitter's fidelity grade to a persisted conversion status.
 * `real` is the ONLY grade that becomes "converted" — this function is the
 * single enforcement point for the honesty invariant.
 */
export function fidelityToStatus(fidelity: Fidelity): ScriptConversionStatus {
  switch (fidelity) {
    case "real":
      return "converted";
    case "manual_review":
      return "not_supported";
    case "placeholder":
    default:
      return "manual_required";
  }
}

export function fidelityToConfidence(fidelity: Fidelity): number {
  switch (fidelity) {
    case "real":
      return 90;
    case "manual_review":
      return 10;
    case "placeholder":
    default:
      return 30;
  }
}

/** Classify a parsed statement into a DB `transformation_type` value. */
export function classifyTransformationType(
  stmt: ParsedLoadStatement,
): ScriptTransformationType {
  if (stmt.concatenateInto) return "concatenate";
  if (stmt.mappingKey && stmt.mappingValue) return "mapping";
  if (stmt.source.kind === "mapping") return "mapping";
  if (stmt.precedingOuterFields && stmt.precedingOuterFields.length > 0) {
    return "preceding";
  }
  if (stmt.source.kind === "preceding") return "preceding";
  if (stmt.source.kind === "resident") return "resident";
  if (stmt.source.kind === "inline") return "inline";
  return "load";
}

function toConverted(
  stmt: ParsedLoadStatement,
  emitted: EmittedM,
  lineNumber: number,
): ConvertedTransformation {
  return {
    transformationType: classifyTransformationType(stmt),
    tableName: stmt.tableName,
    originalCode: stmt.rawScript,
    powerQueryM: emitted.m,
    conversionStatus: fidelityToStatus(emitted.fidelity),
    confidenceScore: fidelityToConfidence(emitted.fidelity),
    notes: emitted.reason ?? null,
    lineNumber,
  };
}

function clampForParserDiagnostics(
  converted: ConvertedTransformation,
  diagnostics: LoadParserDiagnostic[],
): ConvertedTransformation {
  if (!diagnostics.length) return converted;
  const evidence = Array.from(new Set(diagnostics.map((item) => item.code))).sort().join(",");
  return {
    ...converted,
    conversionStatus:
      converted.conversionStatus === "manual_required" ||
      converted.conversionStatus === "not_supported"
        ? converted.conversionStatus
        : "partial",
    confidenceScore: Math.min(converted.confidenceScore, 30),
    notes: [converted.notes, `script_parser_review:${evidence}`].filter(Boolean).join("+"),
    parserDiagnostics: diagnostics,
  };
}

/** Count top-level SET/LET variable declarations in a script. */
function countVariables(content: string): number {
  return (content.match(/^\s*(?:SET|LET)\s+/gim) ?? []).length;
}

/** Count `$(include=...)` / `$(must_include=...)` directives in a script. */
function countIncludes(content: string): number {
  return (content.match(/\$\(\s*(?:must_)?include\s*=/gi) ?? []).length;
}

/**
 * Parse a full Qlik load script and emit an honest, fidelity-graded
 * transformation for every LOAD/SELECT/BINARY statement. A shared parameter
 * registry is threaded across statements so multiple tables from one SQL
 * connection dedupe their Power BI parameters (matching the batch engine).
 */
export function analyzeScript(content: string): ScriptAnalysisResult {
  const parsed = parseLoadStatementsDetailed(content);
  const statements = parsed.statements;
  const registry = createParameterRegistry();
  const v2 = pbixScriptV2Enabled();
  const externalContext = buildExternalQueryContext(statements);
  const globalDiagnostics = parsed.diagnostics.filter((item) =>
    !item.tableName || item.code === "unparsed_load_bearing_statement"
  );
  const transformations = statements.map((stmt, i) =>
    clampForParserDiagnostics(toConverted(stmt, emitPowerQueryM(stmt, registry, undefined, {
      v2,
      externalQueryNameCounts: externalContext.nameCounts,
      externalQueryDependencyIssues: externalContext.dependencyIssues,
      compositionDecision: externalContext.compositionDecisions.get(stmt),
    }), i + 1), [
      ...globalDiagnostics,
      ...parsed.diagnostics.filter((item) => item.tableName === stmt.tableName),
    ]),
  );
  return {
    tableCount: new Set(statements.map((s) => s.tableName)).size,
    variableCount: countVariables(content),
    includeCount: countIncludes(content),
    transformations,
    parseCompleteness: computeParseCompleteness(content, statements, parsed.diagnostics),
  };
}

/**
 * Re-emit a single statement from its parent script. The whole script is
 * re-parsed so cross-statement context (LIB CONNECT, preceding tables) is
 * preserved, then the target statement is located by its verbatim
 * `rawScript` (falling back to table name). Returns null when the statement
 * can no longer be found in the parent script.
 */
export function convertSingleStatement(
  content: string,
  match: { originalCode?: string | null; tableName?: string | null },
): ConvertedTransformation | null {
  const parsed = parseLoadStatementsDetailed(content);
  const statements = parsed.statements;
  const wanted = match.originalCode?.trim();
  let idx =
    wanted != null && wanted.length > 0
      ? statements.findIndex((s) => s.rawScript.trim() === wanted)
      : -1;
  if (idx < 0 && match.tableName != null) {
    idx = statements.findIndex((s) => s.tableName === match.tableName);
  }
  if (idx < 0) return null;
  const registry = createParameterRegistry();
  const externalContext = buildExternalQueryContext(statements);
  const emitted = emitPowerQueryM(statements[idx], registry, undefined, {
    v2: pbixScriptV2Enabled(),
    externalQueryNameCounts: externalContext.nameCounts,
    externalQueryDependencyIssues: externalContext.dependencyIssues,
    compositionDecision: externalContext.compositionDecisions.get(statements[idx]),
  });
  const diagnostics = parsed.diagnostics.filter((item) =>
    !item.tableName ||
    item.code === "unparsed_load_bearing_statement" ||
    item.tableName === statements[idx].tableName
  );
  return clampForParserDiagnostics(toConverted(statements[idx], emitted, idx + 1), diagnostics);
}
