import { XMLParser } from "fast-xml-parser";
import type { ConversionJob, ConversionReport as SharedConversionReport } from "@shared/schema";
import {
  mapQvdSourceType,
  type SourceTypeMappingResult,
} from "@shared/sourceTypeMapping";
import { translateQlikToDAX, translateExpressionBatch, type TranslatedExpression, type ExpressionTranslationResult } from "./expressionTranslator";
import type { PatternContext } from "./services/patternLibrary";
import {
  buildBackingObjectContext,
  buildDateRangeFallbackWarning,
  buildDateTableRawTable,
  buildRankingMeasure,
  dateTableReferenced,
  detectDateColumn,
  isDateTargetType,
  resolveRankingSpec,
  DATE_TABLE_START_YEAR,
  DATE_TABLE_END_YEAR,
  TIME_INTEL_DATE_TABLE,
  TIME_INTEL_DATE_COLUMN,
} from "./services/timeIntelModel";
import {
  parseLoadStatements,
  parseLoadStatementsDetailed,
  resolveUniqueExactStatement,
  type LoadParserDiagnostic,
  type ParsedLoadStatement,
  type SourceKind,
} from "./services/loadStatementParser";
import { buildConservativeAssociationModel } from "./services/scriptAnalyzer";
import {
  createParameterRegistry,
  buildExternalQueryContext,
  emitPowerQueryM,
  isDbSource,
  isQvdRegistryAmbiguity,
  renderParameterExpressions,
  wrapPartitionForIncrementalRefresh,
  type EmittedM,
  type ParameterRegistry,
} from "./services/powerQueryEmitter";
import { pbixScriptV2Enabled } from "./services/featureFlags";
import { basenameOf } from "./services/qvdRegistry";
import {
  tryParseQvfSheetsFromZip,
  type ParsedQlikSheet,
} from "./services/qlikObjectParser";
import { translateVisuals } from "./services/visualTranslator";
import { layoutJsonToIrPages } from "./services/reportLayoutEmitter";
import { buildTablesByField } from "./services/measureFidelityFieldResolver";
import { applyMeasureConvention } from "./services/measureNamingConvention";
import { log } from "./log";

interface QlikExpression {
  name: string;
  expression: string;
  description?: string;
}

interface ConversionReport {
  qvdMetadata?: {
    tableName?: string;
    expressions?: QlikExpression[];
    /** Optional Qlik load-script text — when present, drives real M emission. */
    loadScript?: string;
    [key: string]: unknown;
  };
  dataTypeMapping?: Array<{
    targetField: string;
    targetType: string;
    sourceField?: string;
    sourceType?: string;
    sourceTypeMapping?: SourceTypeMappingResult;
  }>;
  sourceTypeDiagnostics?: SharedConversionReport["sourceTypeDiagnostics"];
  [key: string]: unknown;
}

/**
 * `DataSourcesTable.type` (`shared/schema.mssql.ts:157`) values that we map
 * the parser's internal `SourceKind` onto, so `discoveredDataSources` rows
 * can be upserted directly into the existing `data_sources` table that the
 * script analyzer already populates.
 */
export type DataSourceType =
  | "sql_server"
  | "oracle"
  | "postgresql"
  | "mysql"
  | "rest_api"
  | "odbc"
  | "qvd_file"
  | "excel"
  | "sharepoint"
  | "other";

function sourceKindToDataSourceType(kind: SourceKind): DataSourceType {
  switch (kind) {
    case "sql_server": return "sql_server";
    case "oracle": return "oracle";
    case "postgres": return "postgresql";
    case "mysql": return "mysql";
    case "odbc": return "odbc";
    case "excel": return "excel";
    case "sharepoint": return "sharepoint";
    case "qvd": return "qvd_file";
    case "rest": return "rest_api"; // Task #440 — REST/custom-connector loads
    default: return "other"; // csv / xml / unknown / resident / inline → "other"
  }
}

/**
 * Task #388 — arrival path of an analyzed table reference. `standalone_upload`
 * = a bare .qvd file (statement synthesized from the header); `in_app_load` =
 * a statement parsed out of a QVW/QVF load script. One shared vocabulary for
 * both paths so the report can say HOW a QVD arrived, not just what happened.
 */
export type QvdTableProvenance = "standalone_upload" | "in_app_load";

/**
 * Producer-aware guidance stamped onto placeholder QVD rows when the estate
 * already knows something actionable. Structured facts only — human copy
 * lives in the client so both arrival paths render identical vocabulary.
 */
export interface QvdPlaceholderGuidance {
  kind:
    | "suggestion_pending"
    | "produced_by_job"
    | "produced_by_app"
    // Task #417 — two or more registry mappings tie for this QVD and the
    // estate's evidence can't separate them. Stamped by
    // `analyzeStatementsFidelity` directly from the emitter's ambiguity
    // payload (not by the enrichment pass), and never overwritten by it.
    | "registry_ambiguous";
  producerJobId?: string;
  producerJobName?: string;
  producerApp?: string;
  suggestionConfidence?: string;
  /** registry_ambiguous only: display identity of each contender. */
  ambiguousPatterns?: string[];
}

export interface MFidelitySummary {
  /** Per-table M-fidelity status: real connector vs. placeholder shell. */
  tables: Array<{
    tableName: string;
    fidelity: "real" | "placeholder" | "manual_review";
    sourceKind: SourceKind;
    reason?: string;
    provenance?: QvdTableProvenance;
    /** Basename of the .qvd file for QVD-kind rows. */
    qvdBasename?: string;
    guidance?: QvdPlaceholderGuidance;
  }>;
  /**
   * Unique data sources discovered across all parsed LOAD statements.
   * Shape aligned with `DataSourcesTable` (shared/schema.mssql.ts:157) so
   * the worker / `linkDiscoveredDataSourcesToJob` can upsert these directly
   * into `data_sources` and link them via `dependencies` to the conversion
   * job. `name` is the natural-key the upsert dedupes on.
   */
  dataSources: Array<{
    name: string;
    type: DataSourceType;
    kind: SourceKind;
    connectionName?: string;
    sourceTable?: string;
    schema?: string;
    filePath?: string;
    /**
     * True when the M shell is a placeholder (RESIDENT/INLINE/MAPPING/QVD/
     * unknown). The linker still creates the dependency row so manual
     * follow-up is queued, but flags it as `manual_review_required`.
     */
    requiresManualCompletion?: boolean;
    reason?: string;
  }>;
  /** Counts for the top-line conversion-report summary. */
  counts: { real: number; placeholder: number; manualReview: number };
  /** Bounded load-parser findings which prevent a clean fidelity verdict. */
  parserDiagnostics?: LoadParserDiagnostic[];
  parserVersion?: string;
  truncated?: boolean;
  requiresManualReview?: boolean;
}

function mergeMFidelitySummaries(
  prior: MFidelitySummary | undefined,
  fresh: MFidelitySummary,
): MFidelitySummary {
  if (!prior) return fresh;
  const severity = { real: 0, manual_review: 1, placeholder: 2 } as const;
  const tableNames = Array.from(new Set([
    ...prior.tables.map((table) => table.tableName),
    ...fresh.tables.map((table) => table.tableName),
  ]));
  const tables = tableNames.map((name) => {
    const old = prior.tables.find((table) => table.tableName === name);
    const next = fresh.tables.find((table) => table.tableName === name);
    if (!old) return next!;
    if (!next) return old;
    const fidelity = severity[old.fidelity] >= severity[next.fidelity]
      ? old.fidelity
      : next.fidelity;
    const reason = Array.from(new Set([old.reason, next.reason].filter(Boolean))).join("+") || undefined;
    return { ...next, ...old, fidelity, ...(reason ? { reason } : {}) };
  });
  const sourceNames = Array.from(new Set([
    ...prior.dataSources.map((source) => source.name),
    ...fresh.dataSources.map((source) => source.name),
  ]));
  const dataSources = sourceNames.map((name) => {
    const old = prior.dataSources.find((source) => source.name === name);
    const next = fresh.dataSources.find((source) => source.name === name);
    if (!old) return next!;
    if (!next) return old;
    const reason = Array.from(new Set([old.reason, next.reason].filter(Boolean))).join("+") || undefined;
    return {
      ...next,
      ...old,
      requiresManualCompletion:
        old.requiresManualCompletion === true || next.requiresManualCompletion === true,
      ...(reason ? { reason } : {}),
    };
  });
  const parserDiagnostics = Array.from(new Map(
    [...(prior.parserDiagnostics ?? []), ...(fresh.parserDiagnostics ?? [])].map((item) => [
      `${item.code}\u0000${item.tableName ?? ""}\u0000${item.message}`,
      item,
    ]),
  ).values()).slice(0, MAX_M_FIDELITY_PARSER_DIAGNOSTICS);
  return {
    tables,
    dataSources,
    counts: {
      real: tables.filter((table) => table.fidelity === "real").length,
      placeholder: tables.filter((table) => table.fidelity === "placeholder").length,
      manualReview: tables.filter((table) => table.fidelity === "manual_review").length,
    },
    ...(parserDiagnostics.length ? { parserDiagnostics } : {}),
    parserVersion: prior.parserVersion ?? fresh.parserVersion,
    truncated: prior.truncated === true || fresh.truncated === true,
    requiresManualReview:
      prior.requiresManualReview === true ||
      fresh.requiresManualReview === true ||
      tables.some((table) => table.fidelity !== "real") ||
      parserDiagnostics.length > 0,
  };
}

const MAX_M_FIDELITY_PARSER_DIAGNOSTICS = 100;
const MAX_M_FIDELITY_DIAGNOSTIC_MESSAGE = 500;

/**
 * Static analysis of a Qlik load script — returns the per-table fidelity
 * report the worker stamps onto `conversionReport.mFidelity` so the UI can
 * render the M-fidelity table without re-running PBIX generation.
 *
 * **Truth source for `fidelity`:** we run the actual emitter (with a throw-
 * away parameter registry) and read its `fidelity` field. The parser's
 * `isParseable` is necessary-but-not-sufficient — e.g. an `unknown` source
 * kind passes the parser but the emitter still degrades to `placeholder`.
 * Calling the emitter ensures this report and the M actually written into
 * the PBIX agree.
 */
export function analyzeLoadScriptFidelity(
  loadScript: string | undefined | null,
  qvdLookup?: import("./services/powerQueryEmitter").QvdRegistryLookup,
  materializedLookup?: import("./services/powerQueryEmitter").QvdMaterializedLookup,
  expectedTableNames?: string[],
): MFidelitySummary {
  if (!loadScript || !loadScript.trim()) {
    return { tables: [], dataSources: [], counts: { real: 0, placeholder: 0, manualReview: 0 } };
  }
  const parsed = parseLoadStatementsDetailed(loadScript);
  const parserDiagnostics = [...parsed.diagnostics];
  for (const tableName of expectedTableNames ?? []) {
    const resolution = resolveUniqueExactStatement(parsed.statements, tableName);
    if (resolution.status === "matched") continue;
    const code = resolution.status === "missing"
      ? "partition_binding_missing"
      : "partition_binding_ambiguous";
    parserDiagnostics.push({
      code,
      tableName,
      message: resolution.status === "missing"
        ? `Expected output partition "${tableName}" has no exact load-statement binding`
        : `Expected output partition "${tableName}" has ${resolution.statements.length} exact load-statement bindings`,
    });
  }
  const modelDiagnostics = buildConservativeAssociationModel(loadScript).diagnostics
    .filter((item) =>
      item.code.startsWith("powerbi_") ||
      item.code.startsWith("concatenate_target_") ||
      item.code === "automatic_concatenate_ambiguity" ||
      item.code === "implicit_concatenate_ambiguity"
    )
    .map((item): LoadParserDiagnostic => ({
      code: item.code,
      message: item.message,
      ...(item.table ? { tableName: item.table } : {}),
    }));
  for (const item of modelDiagnostics) {
    if (!parserDiagnostics.some((existing) =>
      existing.code === item.code &&
      existing.tableName === item.tableName &&
      existing.message === item.message
    )) parserDiagnostics.push(item);
  }
  return analyzeStatementsFidelity(parsed.statements, qvdLookup, materializedLookup, {
    provenance: "in_app_load",
    parserDiagnostics,
    parserVersion: parsed.parserVersion,
    truncated: parsed.truncated,
  });
}

/**
 * Statement-level core of `analyzeLoadScriptFidelity`, exported so the
 * pure-QVD path (which has no script to parse — see `synthesizeQvdStatement`)
 * can run the SAME emitter probe and stamp the same `mFidelity` disclosure
 * the app-file path gets. Fidelity truth still comes from actually running
 * the emitter, never from re-deriving it.
 */
export function analyzeStatementsFidelity(
  stmts: ParsedLoadStatement[],
  qvdLookup?: import("./services/powerQueryEmitter").QvdRegistryLookup,
  materializedLookup?: import("./services/powerQueryEmitter").QvdMaterializedLookup,
  opts?: {
    provenance?: QvdTableProvenance;
    parserDiagnostics?: LoadParserDiagnostic[];
    parserVersion?: string;
    truncated?: boolean;
  },
): MFidelitySummary {
  const probeRegistry = createParameterRegistry();
  const emissions: EmittedM[] = [];
  const provenance = opts?.provenance;
  const diagnosticsByTable = new Map<string, LoadParserDiagnostic[]>();
  for (const item of opts?.parserDiagnostics ?? []) {
    if (!item.tableName) continue;
    const list = diagnosticsByTable.get(item.tableName) ?? [];
    list.push(item);
    diagnosticsByTable.set(item.tableName, list);
  }
  const reportedParserDiagnostics = (opts?.parserDiagnostics ?? [])
    .slice(0, MAX_M_FIDELITY_PARSER_DIAGNOSTICS)
    .map((item) => ({
      ...item,
      message: item.message.slice(0, MAX_M_FIDELITY_DIAGNOSTIC_MESSAGE),
    }));
  const parserDiagnosticsTruncated =
    (opts?.parserDiagnostics?.length ?? 0) > MAX_M_FIDELITY_PARSER_DIAGNOSTICS;
  const externalContext = buildExternalQueryContext(stmts);
  const tables = stmts.map((s) => {
    let emitted: EmittedM;
    try {
      emitted = emitPowerQueryM(
        s,
        probeRegistry,
        qvdLookup,
        {
          v2: pbixScriptV2Enabled(),
          externalQueryNameCounts: externalContext.nameCounts,
          externalQueryDependencyIssues: externalContext.dependencyIssues,
          compositionDecision: externalContext.compositionDecisions.get(s),
        },
        materializedLookup,
      );
    } catch (err) {
      emitted = {
        m: "",
        fidelity: "placeholder",
        reason: `emitter_threw:${(err as Error).message}`,
        parametersUsed: [],
      };
    }
    emissions.push(emitted);
    const qvdBasename =
      s.source.kind === "qvd" && s.source.filePath
        ? basenameOf(s.source.filePath)
        : undefined;
    const tableDiagnostics = diagnosticsByTable.get(s.tableName) ?? [];
    const parserReviewReason = tableDiagnostics.length
      ? `script_parser_review:${Array.from(new Set(tableDiagnostics.map((d) => d.code))).sort().join(",")}`
      : undefined;
    const preserveEmitterPlaceholder = emitted.fidelity === "placeholder" && (
      emitted.reason === "resident_dependency_cycle" ||
      emitted.reason === "effective_partition_dependency_cycle" ||
      emitted.reason === "concat_prior_state_dependency_unsupported" ||
      emitted.reason === "resident_snapshot_changed_after_read" ||
      emitted.reason === "external_query_dependency_graph_limit" ||
      emitted.reason?.includes("implicit_concatenation_unmaterialized") ||
      emitted.reason?.includes("external_query_self_reference") ||
      emitted.reason?.includes("external_query_unresolved") ||
      emitted.reason?.includes("external_query_ambiguous")
    );
    const fidelity = preserveEmitterPlaceholder
      ? "placeholder" as const
      : parserReviewReason ? "manual_review" as const : emitted.fidelity;
    const persistedReason =
      parserReviewReason && (preserveEmitterPlaceholder ||
        emitted.reason?.includes("implicit_concatenation_unmaterialized"))
        ? `${parserReviewReason}+${emitted.reason}`
        : (parserReviewReason ?? emitted.reason ?? s.parseFailReason);
    return {
      tableName: s.tableName,
      fidelity,
      sourceKind: s.source.kind,
      ...(provenance ? { provenance } : {}),
      ...(qvdBasename ? { qvdBasename } : {}),
      reason:
        fidelity === "real"
          ? undefined
          : persistedReason,
      // Task #417 — ambiguous registry lookup: surface the contenders as
      // structured guidance so the report can tell the admin exactly which
      // mappings tie (and what to pin). Stamped here, at the emitter probe,
      // because only the emitter knows the lookup was ambiguous.
      ...(emitted.registryAmbiguity
        ? {
            guidance: {
              kind: "registry_ambiguous" as const,
              ambiguousPatterns: emitted.registryAmbiguity.candidates.map(
                (c) =>
                  `${c.filenamePattern}${c.sourceDirPath ? ` @ ${c.sourceDirPath}` : ""}`,
              ),
            },
          }
        : {}),
    };
  });
  const dedupKey = (s: ParsedLoadStatement, isPlaceholder: boolean) =>
    isPlaceholder
      ? `placeholder|${s.tableName}`
      : `${s.source.kind}|${s.source.connectionName || ""}|${s.source.filePath || ""}|${s.source.sourceTable || ""}`;
  const seen = new Set<string>();
  const dataSources: MFidelitySummary["dataSources"] = [];
  for (let i = 0; i < stmts.length; i++) {
    const s = stmts[i];
    const isPlaceholder = tables[i].fidelity !== "real";
    const k = dedupKey(s, isPlaceholder);
    if (seen.has(k)) continue;
    seen.add(k);
    if (isPlaceholder) {
      // Synthetic name keyed on the table — placeholders don't have a real
      // connection identity, so we don't pretend they do (no fake
      // connectionName/filePath that would collide with a real source).
      dataSources.push({
        name: `Manual review: ${s.tableName}`,
        type: "other",
        kind: s.source.kind,
        requiresManualCompletion: true,
        reason: tables[i].reason,
      });
      continue;
    }
    const fileBase = s.source.filePath?.split(/[\\/]/).pop();
    const name = s.source.connectionName || fileBase || s.source.sourceTable || s.tableName;
    // Deployment-manifest identity (2026-08-20): a registry-bound QVD's
    // REAL upstream (what a gateway admin must configure) is the registry
    // hit, not the .qvd file — surface its server/database/dsn. Every real
    // emission also reports which shared parameters re-point it. Fields
    // spread only when present so legacy exact-shape readers are unmoved.
    // Task #417: an ambiguous lookup is NOT a hit (this branch is only
    // reached for real emissions, but the guard keeps the types honest).
    const lookupResult =
      s.source.kind === "qvd" && s.source.filePath && qvdLookup
        ? qvdLookup(s.source.filePath)
        : null;
    const hit =
      lookupResult && !isQvdRegistryAmbiguity(lookupResult) ? lookupResult : null;
    const parameterNames = emissions[i].parametersUsed;
    dataSources.push({
      name,
      type: sourceKindToDataSourceType(s.source.kind),
      kind: s.source.kind,
      connectionName: s.source.connectionName,
      sourceTable: hit ? (hit.upstreamConfig.table ?? s.source.sourceTable) : s.source.sourceTable,
      schema: hit ? (hit.upstreamConfig.schema ?? s.source.schema) : s.source.schema,
      filePath: s.source.filePath,
      ...(hit
        ? {
            upstreamKind: hit.upstreamKind,
            registryBound: true,
            // Task #417 — how the binding matched. "basename" bindings are
            // matched by name only; pinned matches carry the stronger tier.
            ...(hit.matchedBy ? { registryMatchedBy: hit.matchedBy } : {}),
            ...(hit.upstreamConfig.server ? { server: hit.upstreamConfig.server } : {}),
            ...(hit.upstreamConfig.database ? { database: hit.upstreamConfig.database } : {}),
            ...(hit.upstreamConfig.dsn ? { dsn: hit.upstreamConfig.dsn } : {}),
            ...(hit.upstreamConfig.tnsName ? { tnsName: hit.upstreamConfig.tnsName } : {}),
            ...(hit.upstreamConfig.serviceName
              ? { serviceName: hit.upstreamConfig.serviceName }
              : {}),
            // Registry-bound parquet/csv: the converted model reads the
            // UPSTREAM file, not the original .qvd — the manifest must
            // classify the path the gateway will actually touch. (This
            // spread intentionally overrides the `filePath` stamped above.)
            ...(hit.upstreamConfig.filePath ? { filePath: hit.upstreamConfig.filePath } : {}),
            // Registry-bound REST (Task #468): the endpoint URL rides the
            // same field so the deployment manifest's rest gatewayNote and
            // the landing-requirements bucket key see the URL the refresh
            // will actually call. Gated by kind so a stale `url` left on a
            // non-rest row can never hijack the file path.
            ...(hit.upstreamKind === "rest" && hit.upstreamConfig.url
              ? { filePath: hit.upstreamConfig.url }
              : {}),
          }
        : {}),
      ...(parameterNames.length > 0 ? { parameterNames } : {}),
    });
  }
  const manualReviewCount = tables.filter((t) => t.fidelity === "manual_review").length;
  const placeholderCount = tables.filter((t) => t.fidelity === "placeholder").length;
  return {
    tables,
    dataSources,
    counts: {
      real: tables.filter((t) => t.fidelity === "real").length,
      placeholder: placeholderCount,
      manualReview: manualReviewCount,
    },
    ...(manualReviewCount > 0 || placeholderCount > 0 ? { requiresManualReview: true } : {}),
    ...(reportedParserDiagnostics.length > 0
      ? { parserDiagnostics: reportedParserDiagnostics, requiresManualReview: true }
      : {}),
    ...(opts?.parserVersion ? { parserVersion: opts.parserVersion } : {}),
    ...(opts?.truncated || parserDiagnosticsTruncated
      ? { truncated: true, requiresManualReview: true }
      : {}),
  };
}

/**
 * Bare `.qvd` uploads carry no Qlik load script, so historically they never
 * reached the Power Query emitter — the partition fell straight to the
 * silent `Table.FromRows` shell with zero disclosure, and the QVD Source
 * Registry was never consulted. Synthesize the LOAD statement the file
 * implies so pure-QVD conversions flow through the SAME emitter path as app
 * files: registry hit → real connector-bound M; materialized Parquet →
 * snapshot M; otherwise the honest `qvd_requires_upstream_conversion`
 * placeholder. Both the worker's report stamping and `buildPartitionM`
 * consume this one helper so the disclosed fidelity and the emitted M
 * cannot drift.
 */
export function synthesizeQvdStatement(
  tableName: string,
  qvdFileName: string,
): ParsedLoadStatement {
  return {
    tableName,
    source: {
      kind: "qvd",
      filePath: qvdFileName,
      raw: `FROM [${qvdFileName}] (qvd)`,
    },
    fields: [],
    selectAll: true,
    isParseable: true,
    rawScript: `${tableName}: LOAD * FROM [${qvdFileName}] (qvd); // synthesized from the QVD header — bare .qvd files carry no load script`,
  };
}

/**
 * Minimal storage surface needed by `linkDiscoveredDataSourcesToJob`. Defined
 * structurally so the worker can pass any `IStorage` instance without
 * `conversion.ts` importing the full storage type graph.
 */
export interface DataSourceLinker {
  getDataSources(): Promise<Array<{ id: string; name: string }>>;
  createDataSource(input: {
    name: string;
    type: DataSourceType;
    host?: string | null;
    database?: string | null;
    schema?: string | null;
    description?: string | null;
  }): Promise<{ id: string; name: string }>;
  createDependency(input: {
    jobId: string;
    dataSourceId: string;
    usageType?: string | null;
    tableName?: string | null;
    queryText?: string | null;
  }): Promise<unknown>;
}

/**
 * Upsert each discovered data source into the `data_sources` table (matching
 * by `name`) and create one `dependencies` row per discovered source linking
 * it to the conversion job. Idempotent on repeat runs of the same job. The
 * worker calls this after `analyzeLoadScriptFidelity` so the existing
 * dashboard-inventory + migration-ordering features see the new sources.
 */
export async function linkDiscoveredDataSourcesToJob(
  jobId: string,
  summary: MFidelitySummary,
  storage: DataSourceLinker,
): Promise<{ created: number; reused: number; dependenciesAdded: number }> {
  if (summary.dataSources.length === 0) {
    return { created: 0, reused: 0, dependenciesAdded: 0 };
  }
  const existing = await storage.getDataSources();
  const byName = new Map(existing.map((d) => [d.name.toLowerCase(), d]));
  let created = 0;
  let reused = 0;
  let dependenciesAdded = 0;
  for (const ds of summary.dataSources) {
    let row = byName.get(ds.name.toLowerCase());
    if (!row) {
      row = await storage.createDataSource({
        name: ds.name,
        type: ds.type,
        database: ds.connectionName ?? null,
        schema: ds.schema ?? null,
        description: `Discovered from Qlik load script during conversion ${jobId}`,
      });
      byName.set(row.name.toLowerCase(), row);
      created++;
    } else {
      reused++;
    }
    await storage.createDependency({
      jobId,
      dataSourceId: row.id,
      usageType: ds.requiresManualCompletion ? "manual_review_required" : "load_script",
      tableName: ds.sourceTable ?? null,
      queryText: ds.requiresManualCompletion ? (ds.reason ?? null) : (ds.filePath ?? null),
    });
    dependenciesAdded++;
  }
  return { created, reused, dependenciesAdded };
}

interface QVDField {
  name: string;
  type: string;
  sourceTypeMapping: SourceTypeMappingResult;
  offset: number;
  length: number;
  bitOffset?: number;
  bitWidth?: number;
}

interface QVDParseResult {
  tableName: string;
  creator: string;
  creationTime: string;
  recordCount: number;
  fieldCount: number;
  fields: QVDField[];
  data?: unknown[][];
  expressions?: QlikExpression[];
  /**
   * Original Qlik load script extracted from the QVW/QVF (when available).
   * QVD headers don't carry one; QVW/QVF do. The worker propagates this into
   * `report.qvdMetadata.loadScript` so `generatePBIXFile` + the data-source
   * linker can consume it. Optional — when absent the M-emission falls back
   * to the legacy `Table.FromRows` shell (Task #13 backward-compat).
   */
  loadScript?: string;
  /**
   * Parsed Qlik sheets/objects extracted from a QVF zip archive (Task #24).
   * Drives the visual translator. Empty/undefined when the input is a raw
   * QVD/QVW binary or when the QVF carries no JSON descriptors — callers
   * treat that as "emit an empty Report/Layout".
   */
  qlikSheets?: ParsedQlikSheet[];
}

/**
 * Raised when a Qlik source file cannot be parsed into a real schema.
 *
 * Honesty policy (patient-safety): the converter must NEVER fabricate a
 * schema/records when it cannot read the source. An unreadable QVD/QVW (or a
 * corrupt/empty buffer) throws this so the worker marks the job failed with a
 * clear reason instead of emitting a plausible-but-fake PBIX. `reason` is a
 * machine-readable discriminator.
 */
export class QvdParseError extends Error {
  readonly reason:
    | "no_header"
    | "malformed_header"
    | "parse_exception"
    | "header_too_large"
    | "unsupported_binary_qvf";
  constructor(
    reason:
      | "no_header"
      | "malformed_header"
      | "parse_exception"
      | "header_too_large"
      | "unsupported_binary_qvf",
    message: string,
  ) {
    super(message);
    this.name = "QvdParseError";
    this.reason = reason;
  }
}

/**
 * Sniffs whether a buffer that failed both parse paths (no zip sheets, no QVD
 * XML header) is a genuine Qlik BINARY app container — i.e. a real Qlik Sense
 * .qvf / QlikView .qvw export — rather than an empty/corrupt/text file. Qlik's
 * binary app format is proprietary and undocumented; VizShift deliberately
 * does NOT pretend to read it (honesty policy), but it must SAY so precisely
 * instead of calling a perfectly valid Qlik export "corrupt".
 *
 * Heuristic: real binary containers contain NUL bytes almost immediately,
 * which never appear in the XML-header/script-text/JSON forms we do support.
 * Zip containers are excluded by the caller (they're handled by the sheet
 * extractor and its "no sheets found" messaging).
 */
function looksLikeBinaryAppContainer(buffer: Buffer): boolean {
  const window = buffer.subarray(0, Math.min(4096, buffer.length));
  if (window.length === 0) return false;
  let control = 0;
  for (let i = 0; i < window.length; i++) {
    const byte = window[i];
    if (byte === 0) return true;
    if (byte < 9 || (byte > 13 && byte < 32)) control++;
  }
  return control / window.length > 0.1;
}

export async function parseQVDFile(
  buffer: Buffer,
  /** Source extension ("qvd" | "qvw" | "qvf") when the caller knows it — used
   * only to make unsupported-format failures precise, never to parse. */
  sourceFileType?: string,
): Promise<QVDParseResult> {
  // Task #24 — best-effort QVF zip extraction so the visual translator has
  // sheets/objects to work with. Runs first because a QVF won't contain
  // `</QvdTableHeader>`. Failures collapse to `undefined` (handled below).
  let qlikSheets: ParsedQlikSheet[] | undefined;
  try {
    const sheets = await tryParseQvfSheetsFromZip(buffer);
    if (sheets.length > 0) qlikSheets = sheets;
  } catch (err) {
    log(`parseQVDFile: QVF sheet extraction failed: ${(err as Error).message}`, "warn");
  }

  const headerEndIndex = buffer.indexOf("</QvdTableHeader>");
  if (headerEndIndex === -1) {
    // A legitimate QVF (zip archive) has no QVD binary header but yields real
    // extracted sheets — return those with an empty field/expression set
    // (honest: we have no field metadata) rather than fabricating a schema.
    if (qlikSheets) {
      return buildSheetsOnlyResult(qlikSheets);
    }
    // A genuine Qlik Sense/QlikView BINARY app export deserves a precise,
    // actionable failure — it is a valid Qlik file that this tool honestly
    // cannot read, not a corrupt one. (Zip-shaped buffers are excluded: those
    // went through the sheet extractor and get the "no sheets" message.)
    const type = (sourceFileType ?? "").toLowerCase();
    const isZip = buffer.length >= 2 && buffer[0] === 0x50 && buffer[1] === 0x4b;
    if (
      !isZip &&
      (type === "qvf" || type === "qvw") &&
      looksLikeBinaryAppContainer(buffer)
    ) {
      const kind =
        type === "qvw"
          ? "QlikView document (.qvw), saved in QlikView's"
          : "Qlik Sense app export (.qvf), saved in Qlik's";
      const scriptHome =
        type === "qvw" ? "Script Editor (Ctrl+E)" : "Data load editor";
      throw new QvdParseError(
        "unsupported_binary_qvf",
        `This looks like a genuine ${kind} proprietary binary app format — the upload worked, but VizShift cannot read the binary app container itself. To migrate this app: (1) copy its load script from the ${scriptHome} into Converters → Script Analyzer, and (2) STORE its tables as .qvd files and upload those here — QVDs carry the readable table headers this converter is built for.`,
      );
    }
    // Otherwise the input is unreadable (empty, corrupt, or not a Qlik
    // artifact). Fail honestly — NEVER fabricate a schema (patient-safety
    // honesty policy). The worker's catch marks the job failed with this reason.
    throw new QvdParseError(
      "no_header",
      "Unable to parse Qlik source: no QVD table header was found and no QVF sheets could be extracted. The file is empty, corrupt, or not a supported Qlik artifact (.qvd/.qvw/.qvf).",
    );
  }

  const headerXml = buffer.slice(0, headerEndIndex + "</QvdTableHeader>".length).toString("utf-8");
  
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "@_",
  });

  try {
    const parsed = parser.parse(headerXml);
    const header = parsed.QvdTableHeader;

    if (!header) {
      // Header marker present but the XML carried no readable QvdTableHeader.
      if (qlikSheets) return buildSheetsOnlyResult(qlikSheets);
      throw new QvdParseError(
        "malformed_header",
        "Unable to parse Qlik source: a QVD table header marker was found but it could not be read as a valid QvdTableHeader.",
      );
    }

    const tableName = header.TableName || "UnknownTable";
    const creator = header.CreatorDoc || "Unknown";
    const creationTime = header.CreateUtcTime || new Date().toISOString();
    const recordCount = parseInt(header.NoOfRecords, 10) || 0;

    let fields: QVDField[] = [];
    if (header.Fields?.QvdFieldHeader) {
      const fieldHeaders = Array.isArray(header.Fields.QvdFieldHeader)
        ? header.Fields.QvdFieldHeader
        : [header.Fields.QvdFieldHeader];

      fields = fieldHeaders.map((field: { FieldName?: string; NumberFormat?: { Type?: string }; Tags?: { String?: string | string[] }; Offset?: string; Length?: string; BitOffset?: string; BitWidth?: string; [key: string]: unknown }) => {
        const sourceTypeMapping = mapQvdSourceType(
          field.NumberFormat?.Type,
          normalizeQvdFieldTags(field.Tags),
        );
        return {
          name: field.FieldName || "Unknown",
          type: sourceTypeMapping.canonicalType,
          sourceTypeMapping,
          offset: parseInt(field.Offset || '', 10) || 0,
          length: parseInt(field.Length || '', 10) || 0,
          bitOffset: field.BitOffset ? parseInt(field.BitOffset, 10) : undefined,
          bitWidth: field.BitWidth ? parseInt(field.BitWidth, 10) : undefined,
        };
      });
    }

    // Extract embedded load script if header carries one (QVW/QVF; QVDs
    // typically don't). Without it, M emission falls back to Table.FromRows.
    let loadScript: string | undefined;
    const rawScript =
      header.Script ??
      header.LoadScript ??
      header.SourceScript ??
      header.QvdScript;
    if (typeof rawScript === "string" && rawScript.trim().length > 0) {
      loadScript = rawScript;
    } else if (
      rawScript &&
      typeof rawScript === "object" &&
      "#text" in (rawScript as Record<string, unknown>) &&
      typeof (rawScript as { "#text"?: unknown })["#text"] === "string"
    ) {
      const text = (rawScript as { "#text": string })["#text"];
      if (text.trim().length > 0) loadScript = text;
    }

    // Extract expressions if present in the header
    let expressions: QlikExpression[] = [];
    if (header.CalcFields?.CalcField) {
      const calcFields = Array.isArray(header.CalcFields.CalcField)
        ? header.CalcFields.CalcField
        : [header.CalcFields.CalcField];
      
      expressions = calcFields.map((cf: { FieldName?: string; Expression?: string; Comment?: string; [key: string]: unknown }) => ({
        name: cf.FieldName || "CalculatedField",
        expression: cf.Expression || "",
        description: cf.Comment || undefined,
      }));
    }

    return {
      tableName,
      creator,
      creationTime,
      recordCount,
      fieldCount: fields.length,
      fields,
      expressions,
      loadScript,
      qlikSheets,
    };
  } catch (error) {
    // An honest parse failure we raised above must propagate unchanged.
    if (error instanceof QvdParseError) throw error;
    const message = error instanceof Error ? error.message : String(error);
    log("QVD parsing error: " + message, "error");
    // A QVF that still yielded real sheets is salvageable — emit those with an
    // empty field set. Otherwise fail honestly rather than fabricating data.
    if (qlikSheets) return buildSheetsOnlyResult(qlikSheets);
    throw new QvdParseError(
      "parse_exception",
      `Unable to parse Qlik source: the QVD table header could not be parsed (${message}).`,
    );
  }
}

/** Flattens a QVD field's <Tags><String>…</String></Tags> into a string array. */
export function normalizeQvdFieldTags(tags?: { String?: string | string[] }): string[] {
  const s = tags?.String;
  if (!s) return [];
  return (Array.isArray(s) ? s : [s]).map((t) => String(t).toLowerCase());
}

/**
 * Maps a QVD field to a conversion type from TWO header signals:
 *
 *   - `NumberFormat.Type` is the field's DISPLAY format — it reflects how the
 *     original load script formatted the field, not what the symbols contain.
 *   - Content tags (`$text`, `$ascii`, `$numeric`, `$integer`) are stamped by
 *     the Qlik engine from the actual stored values.
 *
 * Content beats presentation. Real-world example: ISO alpha-3 country codes
 * ("USA", "SWE") tagged `$text $ascii` but formatted REAL — emitting a numeric
 * column would make every real value fail type conversion downstream. The
 * reverse also holds: `$numeric`/`$integer` content with an UNKNOWN (General)
 * display format is a number, not text.
 *
 * With no tags at all (older QVDs / QVW headers), NumberFormat.Type stands.
 */
export function mapQVDFieldType(numberFormatType?: string, tags: string[] = []): string {
  return mapQvdSourceType(numberFormatType, tags).canonicalType;
}

function buildSheetsOnlyResult(qlikSheets: ParsedQlikSheet[]): QVDParseResult {
  // A QVF that yielded real sheets/visuals but carries no QVD binary header.
  // We have genuine sheet descriptors but NO field/record metadata, so we
  // represent that honestly — empty fields/expressions, zero records — instead
  // of inventing a schema. The visual translator still gets the real sheets.
  return {
    tableName: "",
    creator: "",
    creationTime: new Date().toISOString(),
    recordCount: 0,
    fieldCount: 0,
    fields: [],
    expressions: [],
    qlikSheets,
  };
}

interface TranslatedMeasure {
  name: string;
  dax: string;
  description?: string;
  formatString?: string;
  confidence: "high" | "medium" | "low";
  warnings: string[];
}

interface TranslatedCalculatedColumn {
  name: string;
  dax: string;
  description?: string;
}

interface ExpressionTranslationSummary {
  measures: TranslatedMeasure[];
  calculatedColumns: TranslatedCalculatedColumn[];
  untranslatable: { name: string; expression: string; reason: string }[];
}

function translateQlikExpressions(
  qlikExpressions: QlikExpression[],
  expressionLibrary?: Map<string, string>,
  context?: PatternContext,
): ExpressionTranslationSummary {
  const result: ExpressionTranslationSummary = {
    measures: [],
    calculatedColumns: [],
    untranslatable: [],
  };

  for (const expr of qlikExpressions) {
    // First check if we have a known translation in the library
    let daxExpression: string | undefined;
    let confidence: "high" | "medium" | "low" = "high";
    let warnings: string[] = [];

    if (expressionLibrary && expressionLibrary.has(expr.expression)) {
      // Use the known translation from the library
      daxExpression = expressionLibrary.get(expr.expression);
    } else {
      // Translate using the translation engine. Task #190: pass the backing
      // context so phantom-reference patterns (time-intel / TOPN) that WILL
      // be materialized by the emitter are promoted off the manual-review path.
      const translated = translateQlikToDAX(expr.expression, context);
      daxExpression = translated.translated;
      confidence = translated.confidence;
      warnings = translated.warnings;
    }

    if (!daxExpression || confidence === "low") {
      result.untranslatable.push({
        name: expr.name,
        expression: expr.expression,
        reason: warnings.join("; ") || "Unable to translate expression",
      });
      continue;
    }

    // Determine if it's a measure or calculated column
    const isMeasure = isAggregation(expr.expression);

    if (isMeasure) {
      result.measures.push({
        name: expr.name,
        dax: daxExpression,
        description: expr.description,
        formatString: inferFormatString(expr.expression),
        confidence,
        warnings,
      });
    } else {
      result.calculatedColumns.push({
        name: expr.name,
        dax: daxExpression,
        description: expr.description,
      });
    }
  }

  return result;
}

function isAggregation(expression: string): boolean {
  const lowerExpr = expression.toLowerCase();
  const aggregationFunctions = [
    "sum(", "count(", "avg(", "average(", "min(", "max(",
    "distinctcount(", "median(", "stdev(", "rangesum(",
    "rangecount(", "rangeavg(",
  ];
  return aggregationFunctions.some(fn => lowerExpr.includes(fn));
}

function inferFormatString(expression: string): string {
  const lowerExpr = expression.toLowerCase();
  
  // Percentage patterns
  if (lowerExpr.includes("/") && (lowerExpr.includes("sum") || lowerExpr.includes("count"))) {
    return "0.00%";
  }
  
  // Count patterns
  if (lowerExpr.includes("count(")) {
    return "#,##0";
  }
  
  // Currency/money patterns
  if (lowerExpr.includes("revenue") || lowerExpr.includes("charges") || 
      lowerExpr.includes("amount") || lowerExpr.includes("balance") ||
      lowerExpr.includes("price") || lowerExpr.includes("cost")) {
    return "$#,##0.00";
  }
  
  // Average patterns
  if (lowerExpr.includes("avg(") || lowerExpr.includes("average(")) {
    return "#,##0.00";
  }
  
  return "#,##0";
}

export interface GeneratePbixOptions {
  /**
   * Task #56 — organization theme to inject. When provided, the emitter
   * writes `Report/StaticResources/SharedResources/BaseThemes/<name>.json`
   * into the zip, registers an Override in `[Content_Types].xml`, and
   * stamps `themeCollection.baseTheme` inside `Report/Layout`'s `config`
   * blob. Pass `undefined` (or omit) to fall back to the Power BI
   * default theme — the analyst-opt-out path.
   */
  theme?: import("./services/brandingTheme").BrandingTheme;
  /**
   * Task #59 — active measure naming convention. When provided the
   * PBIX emitter applies it to every measure (translator-emitted AND
   * visual-driven). Per-job overrides on `report.measureOverrides`
   * win over the convention. Pass `null` to disable renaming and emit
   * raw Qlik labels (legacy behavior).
   */
  measureConvention?: import("./services/measureNamingConvention").MeasureNamingConfig | null;
}

/**
 * Task #245 — an OUT-parameter the emitter fills with what it actually did,
 * so callers (the worker's mandatory PBIX-build gate) can drive the
 * conversion report's honesty advisories off the emitted model rather than
 * re-deriving them from a partial input set.
 *
 * Why an out-param instead of a richer return value: `generatePBIXFile`'s
 * `Promise<Buffer>` return is consumed by ~25 call sites (download,
 * postprocess, visual-fidelity, and their tests) that use the buffer
 * directly; widening the return type would churn all of them. A single
 * optional sink object keeps every existing caller untouched while making
 * the emitter the AUTHORITATIVE source for these signals.
 */
export interface PbixEmitDiagnostics {
  /**
   * Populated IFF the emitter materialized the marked Date table — i.e. a
   * fact date column exists AND *some emitted measure* references
   * `DateTable[Date]`. Crucially this scans EVERY emitted measure (including
   * ones the visual translator registers onto the model), which the worker
   * cannot see from its Qlik-expression translations alone. When a Date table
   * is emitted its calendar range is derived at refresh with a silent
   * fixed-window fallback, so this advisory carries the operator verify-duty.
   * Undefined when no Date table was emitted (nothing to warn about).
   */
  timeIntelligence?: SharedConversionReport["timeIntelligence"];
  /**
   * Report-side provenance copied through the build gate. This is deliberately
   * not written into TOM/model properties: the conversion report remains the
   * authoritative, schema-safe home for source-type review evidence.
   */
  sourceTypeDiagnostics?: SharedConversionReport["sourceTypeDiagnostics"];
}

export async function generatePBIXFile(
  job: ConversionJob,
  expressionLibrary?: Map<string, string>,
  qvdLookup?: import("./services/powerQueryEmitter").QvdRegistryLookup,
  options?: GeneratePbixOptions,
  materializedLookup?: import("./services/powerQueryEmitter").QvdMaterializedLookup,
  diagnostics?: PbixEmitDiagnostics,
): Promise<Buffer> {
  // Task #81 — production hot path now pivots through the typed PBIX
  // IR + `writePbix(ir)` selector. The legacy emission logic that
  // assembled JSZip parts inline is moved into `legacyWriter`; we
  // assemble `dataModelSchema` + `layoutJson` here exactly as before
  // (so visualTranslator + every other translator that hasn't been
  // migrated to IR yet keeps emitting the canonical Power BI JSON
  // shape directly), then build IR + delegate to `writePbix`. Once
  // the per-translator IR migration completes (ADR-002 §"Translator
  // migration policy"), the `prebuiltLayout` escape hatch is dropped
  // and the report side becomes IR-native too.
  const theme = options?.theme;

  const report = job.conversionReport as ConversionReport | null;
  if (diagnostics && report?.sourceTypeDiagnostics) {
    diagnostics.sourceTypeDiagnostics = report.sourceTypeDiagnostics;
  }
  const tableName = report?.qvdMetadata?.tableName || "ConvertedTable";
  const fields = report?.dataTypeMapping || [];
  const qlikExpressions = report?.qvdMetadata?.expressions || [];
  // Whitespace-only scripts count as absent. The parsers trim-guard before
  // persisting, but a legacy report row could still carry "   " — and the
  // worker stamps pure-QVD mFidelity (placeholder/registry) whenever the
  // script is blank, so the regenerated PBIX must take the same synthetic
  // path. A truthy-but-blank script here would silently fall back to the
  // legacy Table.FromRows shell while the report discloses a QVD source.
  const rawLoadScript = report?.qvdMetadata?.loadScript as string | undefined;
  const loadScript = rawLoadScript && rawLoadScript.trim() ? rawLoadScript : undefined;
  // Task #59 — active naming convention + per-job overrides. Convention
  // is opt-out (pass `null` in options); overrides come from the report
  // sidecar so the PUT /api/jobs/:id/measure-overrides analyst edits
  // surface in the regenerated PBIX without a worker round-trip.
  const measureConvention = options?.measureConvention === null
    ? null
    : options?.measureConvention ?? null;
  const measureOverrides = (report?.measureOverrides ?? {}) as Record<
    string,
    { name?: string; displayFolder?: string }
  >;

  // Task #190: derive which backing objects (marked Date table / ranking
  // measure) the emitter can faithfully materialize, and thread that into the
  // translator so the phantom-reference patterns (time-intel + TOPN) promote
  // to high confidence WHEN we can build the object, and stay flagged when we
  // can't. This detection MUST match the materialization gates below so the
  // emitted confidence and the emitted model agree.
  const backingContext: PatternContext = {
    tableName,
    ...buildBackingObjectContext(
      fields,
      qlikExpressions.map((e) => e.expression),
    ),
  };

  // Translate Qlik expressions to DAX measures
  const translatedExpressions = translateQlikExpressions(
    qlikExpressions,
    expressionLibrary,
    backingContext,
  );

  // Task #13: real Power Query M emission. When the conversion report
  // carries the original Qlik load script, parse it and emit a real
  // connector-bound M expression for the partition (Sql.Database / Csv.Document
  // / Excel.Workbook / etc.) plus shared PBI parameters. Without a load
  // script we fall back to the legacy `Table.FromRows` shape so the existing
  // code path (and the seed/mock flow it backs) keep working.
  // Power BI rejects a model with a zero-column table. Empty conversion
  // reports (seed/mock flows, jobs that fail before parsing) would produce
  // exactly that. Inject a placeholder column so the PBIX is structurally
  // valid and the user sees an obvious "needs rework" signal in Desktop
  // instead of a load error. Real conversions overwrite this list.
  const effectiveFields = fields.length > 0
    ? fields
    : [{ targetField: "PlaceholderColumn", targetType: "Text", sourceField: "PlaceholderColumn", sourceType: "TEXT" }];

  const registry = createParameterRegistry();
  // #311/#312 — pure-QVD uploads: no load script exists, but the table's
  // real source is the QVD itself. Synthesize the implied LOAD so the
  // partition M consults the QVD Source Registry (real upstream binding) or
  // falls to the DISCLOSED placeholder instead of the silent empty shell.
  // Gated on real parsed fields so empty-report flows keep the typed
  // `Table.FromRows` shell (structurally-valid PBIX with the obvious
  // PlaceholderColumn signal).
  const syntheticQvdStmt =
    !loadScript && fields.length > 0 && /\.qvd$/i.test(job.sourceFileName ?? "")
      ? synthesizeQvdStatement(tableName, job.sourceFileName)
      : undefined;
  let partitionM = buildPartitionM(tableName, effectiveFields, loadScript, registry, qvdLookup, materializedLookup, syntheticQvdStmt);
  if (loadScript) {
    partitionM = materializeExplicitConcatenates(
      tableName,
      partitionM,
      loadScript,
      registry,
      qvdLookup,
      materializedLookup,
    );
  }
  if (loadScript && report) {
    const parsedForOutputs = parseLoadStatements(loadScript);
    const outputContext = buildExternalQueryContext(parsedForOutputs);
    const expectedOutputNames = Array.from(new Set([
      tableName,
      ...Array.from(outputContext.compositionDecisions.values())
        .filter((decision) => decision.stateApplied && decision.effectiveTableName)
        .map((decision) => decision.effectiveTableName!),
    ]));
    const freshFidelity = analyzeLoadScriptFidelity(
      loadScript,
      qvdLookup,
      materializedLookup,
      expectedOutputNames,
    );
    report.mFidelity = mergeMFidelitySummaries(
      report.mFidelity as MFidelitySummary | undefined,
      freshFidelity,
    );
  }

  // Task #132 — incremental refresh decisions are applied AFTER all
  // tables (primary + sibling load-script tables) have been emitted, so
  // a confirmed decision on any candidate table — not just the primary
  // — gets the RangeStart/RangeEnd wrap + TOM refreshPolicy stamp. The
  // post-emission loop lives just before `renderParameterExpressions`
  // so registry mutations from the wrap are picked up. See the
  // "Incremental refresh decisions" pass below.

  // Task #190: the marked Date table relates to the fact's date column, and a
  // relationship only type-matches when both sides share the TOM data type.
  // The generic `targetType.toLowerCase()` maps a Qlik "DateTime" to
  // "datetime" (lowercase), which is NOT a TYPE_TO_TOM key (the key is
  // "dateTime", capital T) so it silently falls back to "string" — breaking
  // the relationship. Normalize any date column to the canonical "dateTime"
  // key so the fact date column and DateTable[Date] match.
  const dateColumnName = detectDateColumn(fields);

  // Build table columns - include both source columns and calculated columns
  const tableColumns = [
    ...effectiveFields.map((field: {targetField: string; targetType: string; sourceField?: string; sourceType?: string}) => ({
      name: field.targetField,
      dataType: isDateTargetType(field.targetType) ? "dateTime" : field.targetType.toLowerCase(),
      sourceColumn: field.sourceField,
    })),
    // Add calculated columns inside the table definition (proper Tabular schema placement)
    ...translatedExpressions.calculatedColumns.map((col) => ({
      name: col.name,
      dataType: "string", // Default to string, could be inferred from expression
      type: "calculated",
      expression: col.dax,
    })),
  ];

  const dataModelSchema: {
    name: string;
    compatibilityLevel: number;
    model: {
      culture: string;
      expressions?: Array<{ name: string; kind: "m"; expression: string[] }>;
      tables: unknown[];
    };
  } = {
    name: job.name,
    compatibilityLevel: 1550,
    model: {
      culture: "en-US",
      tables: [
        {
          name: tableName,
          columns: tableColumns,
          partitions: [
            {
              name: "Partition",
              mode: "import",
              source: {
                type: "m",
                expression: partitionM.m,
              },
            },
          ],
          measures: translatedExpressions.measures.map((expr) => {
            const plan = applyMeasureConvention(
              { sourceTable: tableName, originalName: expr.name },
              measureConvention,
              measureOverrides[expr.name],
            );
            const m: { name: string; expression: string; description?: string; formatString: string; displayFolder?: string } = {
              name: plan.name,
              expression: expr.dax,
              description: expr.description,
              formatString: expr.formatString || "0",
            };
            if (plan.displayFolder) m.displayFolder = plan.displayFolder;
            return m;
          }),
        },
      ],
    },
  };

  // (Parameter rendering deferred to after sibling tables + Task #132
  // incremental-refresh decisions, so any RangeStart/RangeEnd registered
  // by the wrap are included in `model.expressions`.)

  // NOTE: `DataModelSchema` is written further below, AFTER the visual
  // translator has had a chance to register any new measures into
  // `dataModelSchema.model.tables[0].measures`. Writing it here would bake
  // a stale snapshot into the zip and Power BI Desktop would surface
  // "Can't display this visual" for every projection that referenced an
  // unregistered measure.

  // Task #24 — visual translator. When the parser surfaced Qlik sheets
  // (QVF zip path), translate every object into a Power BI visual and
  // populate `Report/Layout` with the resulting page sections. Without
  // sheets, the emitter still produces a valid empty Page 1 so the legacy
  // QVD-only path keeps working.
  const visualSheets = (report?.qvdMetadata?.qlikSheets as ParsedQlikSheet[] | undefined) ?? [];
  // Build the binding resolver inputs (Task #24 fix-up): the visual
  // translator must emit projection refs that name actual model entities,
  // not raw Qlik field/expression strings. fieldMap is keyed by the
  // *source* (Qlik) field name and resolves to the sanitized target column
  // we just wrote into `tables[0].columns`. measureMap pre-binds any
  // expressions already translated by `translateQlikExpressions` so we
  // don't double-register them.
  const fieldMap = new Map<string, string>();
  for (const f of effectiveFields) {
    if (f.sourceField) fieldMap.set(f.sourceField, f.targetField);
    fieldMap.set(f.targetField, f.targetField);
  }
  const measureMap = new Map<string, string>();
  for (let i = 0; i < qlikExpressions.length; i++) {
    const qe = qlikExpressions[i];
    const tm = translatedExpressions.measures[i];
    if (qe && tm) measureMap.set(qe.expression, tm.name);
  }
  const visualSummary = translateVisuals({
    sheets: visualSheets,
    tableName,
    fieldMap,
    measureMap,
  });
  // Flush any visual-driven measures the resolver registered into the
  // model so `Measure.Property` refs resolve in Power BI Desktop. This
  // MUST happen before `DataModelSchema` is written to the zip — the JSON
  // snapshot below captures whatever is on the object at write time.
  if (visualSummary.registeredMeasures.length > 0) {
    const tbl0 = (dataModelSchema.model.tables[0] as { measures?: unknown[] });
    if (!Array.isArray(tbl0.measures)) tbl0.measures = [];
    // Defensive: if a visual measure name collides with an existing
    // model measure (e.g. analyst already translated `Sum(Sales)` as
    // `TotalSales` and a sibling visual labels its measure "TotalSales"),
    // skip the new registration — Power BI rejects duplicate measure
    // names within a table. The resolver already prefers `measureMap`
    // hits, so this only fires when two distinct Qlik expressions
    // sanitize to the same name.
    const existingNames = new Set(
      (tbl0.measures as Array<{ name?: string }>).map((m) => m?.name).filter(Boolean) as string[],
    );
    for (const rm of visualSummary.registeredMeasures) {
      const plan = applyMeasureConvention(
        { sourceTable: tableName, originalName: rm.name },
        measureConvention,
        measureOverrides[rm.name],
      );
      if (existingNames.has(plan.name)) continue;
      // Task #83 — color measures are string-returning (`SWITCH(TRUE(),
      // …, "#RRGGBB", …)`) so they must NOT carry a numeric format
      // string; Power BI Desktop will reject the model otherwise. Value
      // measures keep the previous numeric default.
      const isColor = rm.kind === "color";
      const m: { name: string; expression: string; description?: string; formatString: string; displayFolder?: string; dataType?: string } = {
        name: plan.name,
        expression: rm.dax,
        description: isColor
          ? `Auto-registered color measure for conditional formatting (Qlik: ${rm.sourceExpression})`
          : rm.isFallback
            ? `MANUAL DAX REQUIRED — untranslated placeholder (returns BLANK()) for visual binding (Qlik: ${rm.sourceExpression})`
            : `Auto-registered from visual binding (Qlik: ${rm.sourceExpression})`,
        formatString: isColor ? "" : "0",
      };
      if (isColor) m.dataType = "string";
      if (plan.displayFolder) m.displayFolder = plan.displayFolder;
      (tbl0.measures as Array<typeof m>).push(m);
      existingNames.add(plan.name);
    }
  }
  // Emit every sibling through the same contextual fidelity path as the
  // primary. Raw typed shells bypass dependency/composition preflight and can
  // otherwise hide a cycle or unmaterialized Qlik concatenation in the PBIX.
  if (loadScript && loadScript.trim()) {
    try {
      const { parseLoadStatements } = await import("./services/loadStatementParser");
      const parsed = parseLoadStatements(loadScript);
      const siblingContext = buildExternalQueryContext(parsed);
      const existingNames = new Set(
        (dataModelSchema.model.tables as Array<{ name?: string }>)
          .map((t) => t?.name)
          .filter(Boolean) as string[],
      );
      const colDataType = (cast?: string): string =>
        cast === "number" ? "int64"
          : cast === "date" || cast === "datetime" ? "dateTime"
          : "string";
      for (const effectiveName of Array.from(siblingContext.effectiveTableSchemas.keys())) {
        if (!effectiveName || existingNames.has(effectiveName)) continue;
        const schema = siblingContext.effectiveTableSchemas.get(effectiveName) ?? [];
        if (schema.length === 0) continue;
        const siblingFields = schema.map((name) => ({
          targetField: name,
          targetType: "Text",
          sourceField: name,
        }));
        let siblingPartition = buildPartitionM(
          effectiveName,
          siblingFields,
          loadScript,
          registry,
          qvdLookup,
          materializedLookup,
        );
        siblingPartition = materializeExplicitConcatenates(
          effectiveName,
          siblingPartition,
          loadScript,
          registry,
          qvdLookup,
          materializedLookup,
        );
        (dataModelSchema.model.tables as unknown[]).push({
          name: effectiveName,
          columns: schema.map((name) => ({
            name,
            dataType: colDataType(),
            sourceColumn: name,
          })),
          partitions: [
            {
              name: "Partition",
              mode: "import",
              source: { type: "m", expression: siblingPartition.m },
            },
          ],
        });
        existingNames.add(effectiveName);
      }
    } catch {
      // Best-effort: a parser hiccup must never block PBIX emission.
    }
  }

  // Task #133 — storage-mode decisions pass. Run BEFORE the
  // incremental-refresh wrap so the partition `mode` reflects the
  // analyst's DirectQuery / Composite choice in both the wrapped and
  // unwrapped M emitted further down. Tables absent from the decisions
  // map keep `mode: "import"` (the historical default). Decisions
  // referencing a table the recommender never flagged are silently
  // ignored — the route layer enforces source-eligibility before the
  // decision lands here, so this is purely defense-in-depth.
  {
    const smDecisions = (report as { storageModeDecisions?: Record<string, { mode: "import" | "direct_query" | "dual" }> } | null)
      ?.storageModeDecisions;
    if (smDecisions && Object.keys(smDecisions).length > 0) {
      const { storageModeToTomPartitionMode } = await import(
        "./services/storageModeRecommendations"
      );
      const allTables = dataModelSchema.model.tables as Array<{
        name?: string;
        partitions?: Array<{ mode?: string }>;
      }>;
      for (const table of allTables) {
        const tName = table.name;
        if (!tName) continue;
        const decision = smDecisions[tName];
        if (!decision) continue;
        const tomMode = storageModeToTomPartitionMode(decision.mode);
        // DirectQuery / Composite emission guardrail: Power BI Desktop
        // refuses to refresh a `directQuery` / `dual` partition whose
        // M body isn't anchored at a foldable connector
        // (`Sql.Database(...)` / `Oracle.Database(...)`). The route layer
        // already vets the SOURCE-KIND eligibility from the load-script
        // parser, but the M actually written to the model could be a
        // CSV/Excel/JSON shape if the IR fell back. Auto-downgrade to
        // `import` in that case rather than emit an unloadable PBIX —
        // the analyst sees the foldability warnings + UI badge before
        // confirming, and a downgrade is strictly safer than a broken
        // refresh.
        let effectiveMode: "import" | "directQuery" | "dual" = tomMode;
        if (effectiveMode !== "import") {
          const partitions = (table.partitions ?? []) as Array<{
            source?: { expression?: string | string[] };
          }>;
          const allFoldable = partitions.every((p) => {
            const expr = p.source?.expression;
            const m = Array.isArray(expr) ? expr.join("\n") : expr ?? "";
            return /\b(Sql\.Database|Oracle\.Database)\s*\(/.test(m);
          });
          if (!allFoldable) effectiveMode = "import";
        }
        // Stamp every partition on the table; in TOM the `mode` lives
        // per-partition but a Composite/Dual table sets every partition
        // to the same mode (`dual`), and DirectQuery requires every
        // partition to be `directQuery`. Mixed modes within a single
        // table are not supported by Power BI Desktop.
        for (const partition of table.partitions ?? []) {
          partition.mode = effectiveMode;
        }
      }
    }
  }

  // Task #132 — incremental refresh decisions pass. Run AFTER both the
  // primary table and any sibling load-script tables have been emitted,
  // so a confirmed decision on ANY candidate table (not just `tables[0]`)
  // gets the canonical RangeStart/RangeEnd `Table.SelectRows` wrap +
  // TOM `refreshPolicy` stamp. Pre-wrap M is preserved as
  // `refreshPolicy.sourceExpression` so Power BI Desktop / the XMLA
  // endpoint can re-derive partitioned M at refresh time.
  {
    const irDecisions = (report as { incrementalRefreshDecisions?: Record<string, {
      confirmed: boolean;
      dateColumn: string;
      historyYears: number;
      incrementalDays: number;
    }> } | null)?.incrementalRefreshDecisions;
    const irCandidates = (report as { modelExtensions?: { incrementalRefresh?: Array<{
      tableName: string;
      dateColumn: string;
    }> } } | null)?.modelExtensions?.incrementalRefresh;
    if (irDecisions) {
      const allTables = dataModelSchema.model.tables as Array<{
        name?: string;
        partitions?: Array<{ source?: { expression?: string | string[] } }>;
        refreshPolicy?: unknown;
      }>;
      for (const table of allTables) {
        const tName = table.name;
        if (!tName) continue;
        const decision = irDecisions[tName];
        if (!decision?.confirmed) continue;
        const candidate = irCandidates?.find((c) => c.tableName === tName);
        const dateColumn = (decision.dateColumn || candidate?.dateColumn || "").trim();
        if (!dateColumn) continue;
        const partition = table.partitions?.[0];
        if (!partition?.source) continue;
        const rawExpr = partition.source.expression;
        const baseM = Array.isArray(rawExpr) ? rawExpr.join("\n") : (rawExpr ?? "");
        if (!baseM) continue;
        const wrapped = wrapPartitionForIncrementalRefresh(
          { m: baseM, fidelity: "real", parametersUsed: [] },
          dateColumn,
          registry,
        );
        // If the wrap was a no-op (defensive return when no `in` line),
        // skip stamping so a malformed M doesn't end up with a policy
        // pointing at unfiltered data.
        if (wrapped.m === baseM) continue;
        partition.source.expression = wrapped.m;
        table.refreshPolicy = {
          policyType: "basic",
          rollingWindowGranularity: "year",
          rollingWindowPeriods: decision.historyYears,
          incrementalGranularity: "day",
          incrementalPeriods: decision.incrementalDays,
          sourceExpression: baseM,
        } satisfies import("./services/pbix/ir").IrRefreshPolicy;
      }
    }
  }

  // Inject Power BI parameter expressions (Task #13). The emitter
  // registered any server/database/file-path parameters used by the
  // partition's M; the Task-#132 pass above may have additionally
  // registered RangeStart/RangeEnd. Render them all into
  // `model.expressions` in the canonical PBIX shape.
  if (registry.hasAny()) {
    dataModelSchema.model.expressions = renderParameterExpressions(registry);
  }

  // Task #57 — emit auto-detected table relationships. Migrated to
  // emit IR (Task #81, ADR-002 §"Translator migration policy" — first
  // translator migrated, smallest surface). `relationshipsToIr`
  // returns the canonical IR shape; the legacy writer translates it
  // back to the TOM split-cardinality shape on emission so PBIX bytes
  // are unchanged.
  let irRelationships: import("./services/pbix/ir").IrRelationship[] | undefined;
  if (loadScript && loadScript.trim()) {
    try {
      const { detectRelationships, relationshipsToIr } = await import(
        "./services/relationshipDetector"
      );
      const emittedTables = (dataModelSchema.model.tables as Array<{ name?: string }>)
        .map((t) => t?.name)
        .filter((n): n is string => typeof n === "string" && !!n);
      const result = detectRelationships(loadScript, { emittedTables });
      if (result.detected.length > 0) {
        irRelationships = relationshipsToIr(result.detected);
      }
    } catch {
      // Best-effort: a parser hiccup must never block PBIX emission.
    }
  }

  // Task #190 — materialize the backing model objects the phantom-reference
  // Set Analysis patterns need, so the emitted DAX actually loads instead of
  // throwing at model load. Gate each object on BOTH (a) a real emitted
  // measure that references it and (b) the ability to build it faithfully —
  // exactly the conditions `backingContext` already encodes for the
  // translator, so the emitted confidence and the emitted model stay in sync.
  //
  // Scan measures across ALL emitted tables (the visual translator may have
  // registered additional measures onto tables[0] beyond the primary set).
  const emittedMeasureDax: string[] = [];
  for (const t of dataModelSchema.model.tables as Array<{ measures?: Array<{ expression?: string }> }>) {
    for (const m of t.measures ?? []) {
      if (typeof m.expression === "string") emittedMeasureDax.push(m.expression);
    }
  }

  // (1) Marked Date table + relationship. Only when a fact date column exists
  // (so the relationship has something to bind to) AND a time-intel measure
  // actually references `DateTable[Date]`. Without the date column the
  // phantom reference + manual-review flag stay in place (never emit a Date
  // table with no fact relationship — that would silently mis-evaluate).
  // Single-source the `DateTable[Date]` token via `dateTableReferenced` so this
  // emitter-side gate and the report-side advisory (`worker/processor.ts`) can
  // never drift on the exact string they test for (Task #245).
  const referencesDateTable = dateTableReferenced(emittedMeasureDax);
  if (dateColumnName && referencesDateTable) {
    // Task #196/#235: derive the calendar range from the fact's real min/max
    // date at refresh time. The Date table's M reads the fact column from the
    // fact query's POWER QUERY OUTPUT, whose column name is load-path dependent:
    // a QVD / placeholder fact (`legacyTableFromRows`) and a `LOAD ... AS
    // <target>` emit the TARGET name, while an un-aliased `LOAD` keeps the
    // SOURCE name. `detectDateColumn` returns the target name; we offer BOTH
    // candidates (target first — the common case per `buildPartitionM`, then
    // source) so the derivation resolves on any load path instead of silently
    // missing and falling back. The M is still `try`-guarded, so if neither
    // name resolves it falls back to the fixed window (never breaks refresh).
    const dateField = fields.find((f) => f.targetField === dateColumnName);
    const dateColumnCandidates = Array.from(
      new Set(
        [dateColumnName, dateField?.sourceField].filter(
          (c): c is string => typeof c === "string" && c.length > 0,
        ),
      ),
    );
    dataModelSchema.model.tables.push(
      buildDateTableRawTable({ table: tableName, columns: dateColumnCandidates }),
    );
    const dateRelationship: import("./services/pbix/ir").IrRelationship = {
      name: `${tableName}.${dateColumnName}->${TIME_INTEL_DATE_TABLE}.${TIME_INTEL_DATE_COLUMN}`,
      fromTable: tableName,
      fromColumn: dateColumnName,
      toTable: TIME_INTEL_DATE_TABLE,
      toColumn: TIME_INTEL_DATE_COLUMN,
      cardinality: "manyToOne",
      crossFilteringBehavior: "oneDirection",
      isActive: true,
    };
    irRelationships = [...(irRelationships ?? []), dateRelationship];
    // Task #245: the calendar range is derived at refresh time with a silent
    // fixed-window fallback — surface it so the risk isn't invisible in logs.
    // Emit the AUTHORITATIVE needs-review advisory here (into the caller's
    // diagnostics sink) at the exact point the Date table is actually
    // materialized, so the worker's report block reflects what the emitted
    // model contains — including a `DateTable[Date]` reference introduced only
    // by a visual-translator-registered measure, which the worker cannot see
    // from its Qlik-expression translations. This is the single source of
    // truth; the worker no longer re-derives it.
    if (diagnostics) {
      diagnostics.timeIntelligence = {
        dateTable: {
          name: TIME_INTEL_DATE_TABLE,
          factTable: tableName,
          dateColumn: dateColumnName,
          fixedWindow: {
            startYear: DATE_TABLE_START_YEAR,
            endYear: DATE_TABLE_END_YEAR,
          },
        },
        rangeDerivation: "fact_min_max_with_fixed_fallback",
        warnings: [buildDateRangeFallbackWarning(tableName, dateColumnName)],
        needsReview: true,
      };
    }
    log(buildDateRangeFallbackWarning(tableName, dateColumnName), "conversion");
  }

  // (2) Ranking measure. Only when every top-N expression ranks on the SAME
  // aggregation AND field (so a single measure is faithful) AND a measure
  // actually references `[RankingMeasure]`.
  // Task #195: resolve the ranking AGGREGATION + field (not just the field) so
  // the materialized measure matches the Qlik `Rank(...)` — a `Rank(Avg(f))`
  // builds AVERAGE, a `Rank(Count(f))` builds COUNTA, etc. Divergent or
  // unfaithful aggregations ⇒ no spec ⇒ the phantom `[RankingMeasure]` +
  // manual-review flag stay in place.
  const rankSpec = resolveRankingSpec(qlikExpressions.map((e) => e.expression));
  const referencesRankingMeasure = emittedMeasureDax.some((dax) =>
    dax.includes("[RankingMeasure]"),
  );
  if (rankSpec && referencesRankingMeasure) {
    const primaryTable = dataModelSchema.model.tables[0] as {
      measures?: Array<{ name: string; expression: string; formatString?: string; description?: string }>;
    };
    primaryTable.measures = primaryTable.measures ?? [];
    // Guard against a name collision with a user measure already called
    // "RankingMeasure" (do not double-register).
    if (!primaryTable.measures.some((m) => m.name === "RankingMeasure")) {
      primaryTable.measures.push(buildRankingMeasure(tableName, rankSpec));
    }
  }

  // Task #81 — pivot through the typed PBIX IR + `writePbix(ir)`
  // selector. The legacy writer assembles every PBIX part (including
  // `[Content_Types].xml`, Settings, Metadata, Version, DiagramLayout
  // and the theme stamp on Report/Layout.config) so the byte output
  // is identical to the pre-task hand-rolled emission. Round-trip
  // validation runs on every emitted PBIX and surfaces count drift
  // (a dropped table/measure/partition/relationship/page) as a
  // warning before the buffer leaves this function.
  const ir = buildIrForGeneratePbix(
    dataModelSchema,
    visualSummary.layout as unknown as Record<string, unknown>,
    theme,
    irRelationships,
  );
  const { writePbix } = await import("./services/pbix/writers");
  const { validatePbixBufferWithIr } = await import("./services/pbixValidator");
  const { incrementCounter } = await import("./metrics");
  const writeResult = await writePbix(ir);
  if (writeResult.fellBack) {
    incrementCounter("vizshift_pbix_writer_fallback_total");
    log(
      `generatePBIXFile: writer fell back to ${writeResult.writer} (reason: ${writeResult.fallbackReason ?? "unknown"})`,
      "warn",
    );
  }
  if (writeResult.sidecarAbsent) {
    incrementCounter("vizshift_pbix_writer_sidecar_absent_total");
    log(
      "generatePBIXFile: auto writer resolved to the legacy writer because the pbi-tools sidecar was unavailable — " +
        "pin PBIX_WRITER=legacy to silence this on intentionally Linux-only installs",
      "warn",
    );
  }
  const buffer = writeResult.buffer;
  // Task #131 — round-trip validation is now FAIL-CLOSED on the
  // production hot path. Structural (PBIX parts/shape) + IR round-trip
  // (count-summary drift) issues both throw, so a regression that
  // silently drops a table/measure/page can never reach an analyst.
  // Operators may downgrade to warn-only via `PBIX_RT_ENFORCE=warn`
  // (intended ONLY for narrow forensic / fixture-migration windows;
  // the chart's production overlay does not set it).
  const enforceMode = (process.env.PBIX_RT_ENFORCE ?? "fail").trim().toLowerCase();
  const enforce = enforceMode !== "warn" && enforceMode !== "off";
  try {
    const v = await validatePbixBufferWithIr(buffer, ir);
    if (!v.ok) {
      const codes = v.issues.map((i) => i.code).join(",");
      const msg = `generatePBIXFile: post-emission validation issues via ${writeResult.writer} writer: ${codes}`;
      if (enforce) {
        log(msg, "error");
        const err: Error & { pbixValidationIssues?: typeof v.issues } = new Error(
          `PBIX post-emission validation failed (${codes}). Set PBIX_RT_ENFORCE=warn to downgrade.`,
        );
        err.pbixValidationIssues = v.issues;
        throw err;
      }
      log(msg, "warn");
    }
  } catch (err) {
    // Distinguish a validator hiccup (best-effort) from a real
    // validation failure (we just threw above). Re-raise the latter.
    if ((err as { pbixValidationIssues?: unknown }).pbixValidationIssues) throw err;
    log(`generatePBIXFile: post-emission validator failed: ${(err as Error).message}`, "warn");
  }
  return buffer;
}

/**
 * Task #81 — adapter that maps the assembled `dataModelSchema` +
 * `layoutJson` (still emitted in their canonical Power BI shapes by
 * the not-yet-migrated translators) into the typed PBIX IR. Theme
 * stamping on `Report/Layout.config` is delegated to the writer so
 * the IR carries the *un-stamped* layout + the theme as separate
 * fields — exactly what the pbi-tools writer needs once the report
 * side migrates off `prebuiltLayout` per ADR-002.
 */
function buildIrForGeneratePbix(
  dataModelSchema: {
    name: string;
    compatibilityLevel: number;
    model: {
      culture: string;
      expressions?: Array<{ name: string; kind: "m"; expression: string[] }>;
      tables: unknown[];
    };
  },
  layoutJson: Record<string, unknown>,
  theme: import("./services/brandingTheme").BrandingTheme | undefined,
  irRelationships: import("./services/pbix/ir").IrRelationship[] | undefined,
): import("./services/pbix/ir").IrPbix {
  type RawColumn = {
    name: string;
    dataType: string;
    sourceColumn?: string;
    type?: string;
    expression?: string;
    formatString?: string;
    sortByColumn?: string;
  };
  type RawPartition = {
    name: string;
    mode: string;
    source: { type: string; expression: string | string[] };
  };
  type RawMeasure = {
    name: string;
    expression: string;
    formatString?: string;
    description?: string;
    displayFolder?: string;
  };
  type RawTable = {
    name: string;
    columns?: RawColumn[];
    partitions?: RawPartition[];
    measures?: RawMeasure[];
    description?: string;
    dataCategory?: string;
    refreshPolicy?: import("./services/pbix/ir").IrRefreshPolicy;
    hierarchies?: import("./services/pbix/ir").IrHierarchy[];
  };
  const tables: import("./services/pbix/ir").IrTable[] = (
    dataModelSchema.model.tables as RawTable[]
  ).map((t) => ({
    name: t.name,
    columns: (t.columns ?? []).map((c): import("./services/pbix/ir").IrColumn =>
      c.type === "calculated"
        ? {
            name: c.name,
            dataType: c.dataType as import("./services/pbix/ir").IrDataType,
            isCalculated: true,
            expression: c.expression ?? "",
            ...(c.formatString ? { formatString: c.formatString } : {}),
            ...(c.sortByColumn ? { sortByColumn: c.sortByColumn } : {}),
          }
        : {
            name: c.name,
            dataType: c.dataType as import("./services/pbix/ir").IrDataType,
            ...(c.sourceColumn ? { sourceColumn: c.sourceColumn } : {}),
            ...(c.formatString ? { formatString: c.formatString } : {}),
            ...(c.sortByColumn ? { sortByColumn: c.sortByColumn } : {}),
          },
    ),
    partitions: (t.partitions ?? []).map((p): import("./services/pbix/ir").IrPartition => ({
      name: p.name,
      mode:
        p.mode === "directQuery"
          ? "directQuery"
          : p.mode === "dual"
            ? "dual"
            : "import",
      mExpression: p.source.expression,
    })),
    ...(t.refreshPolicy ? { refreshPolicy: t.refreshPolicy } : {}),
    ...(t.dataCategory ? { dataCategory: t.dataCategory } : {}),
    ...(t.hierarchies && t.hierarchies.length > 0 ? { hierarchies: t.hierarchies } : {}),
    ...(t.measures && t.measures.length > 0
      ? {
          measures: t.measures.map((m): import("./services/pbix/ir").IrMeasure => ({
            name: m.name,
            expression: m.expression,
            ...(m.formatString ? { formatString: m.formatString } : {}),
            ...(m.description ? { description: m.description } : {}),
            ...(m.displayFolder ? { displayFolder: m.displayFolder } : {}),
          })),
        }
      : {}),
    ...(t.description ? { description: t.description } : {}),
  }));
  const expressions: import("./services/pbix/ir").IrParameter[] | undefined =
    dataModelSchema.model.expressions?.map((e) => ({
      name: e.name,
      expression: e.expression,
    }));
  // Task #131 — every conversion shape (visual-bearing + visual-less)
  // now flows through `pages[]` via `layoutJsonToIrPages()` so
  // `pbiToolsWriter` is eligible in `PBIX_WRITER=auto` regardless of
  // whether the sheet contained visuals. The legacy `prebuiltLayout`
  // escape hatch is retired on this code path. The adapter handles
  // missing/empty `sections` arrays itself (returns `pages: []` while
  // still preserving any top-level `config`/`layoutExtras` the
  // visual-less layout carries) so we call it unconditionally.
  const layoutTriple = layoutJsonToIrPages(layoutJson);
  // Task #217 — derive the Qlik-field → DAX 'Table'[Column] map so the
  // measure-fidelity comparator's per-tuple sampling can filter the XMLA
  // side by a real column. Keyed by both source field + DAX column name.
  const tablesByField = buildTablesByField(tables);
  return {
    name: dataModelSchema.name,
    compatibilityLevel: dataModelSchema.compatibilityLevel,
    version: "2.109.801.0",
    model: {
      culture: dataModelSchema.model.culture,
      tables,
      ...(irRelationships && irRelationships.length > 0
        ? { relationships: irRelationships }
        : {}),
      ...(expressions && expressions.length > 0 ? { expressions } : {}),
      ...(Object.keys(tablesByField).length > 0 ? { tablesByField } : {}),
    },
    report: {
      pages: layoutTriple.pages,
      ...(layoutTriple.config !== undefined ? { config: layoutTriple.config } : {}),
      ...(layoutTriple.layoutExtras ? { layoutExtras: layoutTriple.layoutExtras } : {}),
    },
    ...(theme ? { theme: { name: theme.name, json: theme.json } } : {}),
  };
}

/**
 * Build the M expression for the partition. When a Qlik load script is
 * available, find only the LOAD statement whose exact Qlik identity matches
 * `tableName` and emit its connector-bound M, registering
 * any required parameters into the shared registry. When no script is
 * available — or the script has no parseable LOAD for this table — emit the
 * legacy `Table.FromRows` shell so the rest of the pipeline keeps working.
 */
export function buildPartitionM(
  tableName: string,
  fields: Array<{ targetField: string; targetType: string; sourceField?: string; sourceType?: string }>,
  loadScript: string | undefined,
  registry: ParameterRegistry,
  qvdLookup?: import("./services/powerQueryEmitter").QvdRegistryLookup,
  materializedLookup?: import("./services/powerQueryEmitter").QvdMaterializedLookup,
  syntheticQvdStmt?: ParsedLoadStatement,
): EmittedM {
  if (loadScript && loadScript.trim()) {
    const stmts = parseLoadStatements(loadScript);
    const externalContext = buildExternalQueryContext(stmts);
    const resolution = resolveUniqueExactStatement(stmts, tableName);
    if (resolution.status === "matched") {
      try {
        return emitPowerQueryM(
          resolution.statement,
          registry,
          qvdLookup,
          {
            v2: pbixScriptV2Enabled(),
            externalQueryNameCounts: externalContext.nameCounts,
            externalQueryDependencyIssues: externalContext.dependencyIssues,
          compositionDecision: externalContext.compositionDecisions.get(resolution.statement),
          },
          materializedLookup,
        );
      } catch (err) {
        log(`buildPartitionM: emitter failed for ${tableName}: ${(err as Error).message}`, "warn");
        // Fall through to placeholder.
      }
    }
    if (resolution.status !== "matched") {
      return {
        m: legacyTableFromRows(fields),
        fidelity: "placeholder",
        reason: resolution.status === "missing"
          ? "partition_binding_missing"
          : "partition_binding_ambiguous",
        parametersUsed: [],
      };
    }
  }
  // Pure-QVD uploads (bare .qvd → no load script): run the synthesized QVD
  // statement through the real emitter so the QVD Source Registry, the
  // materialized-Parquet fallback, and the honest disclosed placeholder all
  // apply. Falls through to the legacy shell only if the emitter throws.
  if (syntheticQvdStmt) {
    try {
      const context = buildExternalQueryContext([syntheticQvdStmt]);
      return emitPowerQueryM(
        syntheticQvdStmt,
        registry,
        qvdLookup,
        {
          v2: pbixScriptV2Enabled(),
          externalQueryNameCounts: context.nameCounts,
          externalQueryDependencyIssues: context.dependencyIssues,
          compositionDecision: context.compositionDecisions.get(syntheticQvdStmt),
        },
        materializedLookup,
      );
    } catch (err) {
      log(`buildPartitionM: synthetic QVD emit failed for ${tableName}: ${(err as Error).message}`, "warn");
      // Fall through to placeholder.
    }
  }
  return {
    m: legacyTableFromRows(fields),
    fidelity: "placeholder",
    reason: loadScript ? "no_matching_load_in_script" : "no_load_script_supplied",
    parametersUsed: [],
  };
}

function materializeExplicitConcatenates(
  targetName: string,
  initial: EmittedM,
  loadScript: string,
  registry: ParameterRegistry,
  qvdLookup?: import("./services/powerQueryEmitter").QvdRegistryLookup,
  materializedLookup?: import("./services/powerQueryEmitter").QvdMaterializedLookup,
): EmittedM {
  if (!pbixScriptV2Enabled()) return initial;
  if (
    initial.reason === "concat_prior_state_dependency_unsupported" ||
    initial.reason === "effective_partition_dependency_cycle" ||
    initial.reason === "resident_snapshot_changed_after_read"
  ) return initial;
  const statements = parseLoadStatements(loadScript);
  const context = buildExternalQueryContext(statements);
  let combined = initial;
  for (const statement of statements) {
    const decision = context.compositionDecisions.get(statement);
    if (decision?.kind !== "explicit_concatenate" || decision.effectiveTableName !== targetName) continue;
    const incomingStatement = { ...statement, concatenateInto: undefined };
    const incoming = emitPowerQueryM(
      incomingStatement,
      registry,
      qvdLookup,
      {
        v2: true,
        externalQueryNameCounts: context.nameCounts,
        externalQueryDependencyIssues: context.dependencyIssues,
      },
      materializedLookup,
    );
    const targetExpression = combined.m;
    const incomingExpression = incoming.m;
    combined = {
      m: [
        "let",
        `    TargetRows = (${targetExpression}),`,
        `    IncomingRows = (${incomingExpression}),`,
        "    Combined = Table.Combine({TargetRows, IncomingRows})",
        "in",
        "    Combined",
      ].join("\n"),
      fidelity:
        combined.fidelity === "placeholder" || incoming.fidelity === "placeholder"
          ? "placeholder"
          : combined.fidelity === "manual_review" || incoming.fidelity === "manual_review"
            ? "manual_review"
            : "real",
      reason: Array.from(new Set([
        combined.reason,
        incoming.reason,
        "concatenate_into",
      ].filter(Boolean))).join("+"),
      parametersUsed: Array.from(new Set([
        ...combined.parametersUsed,
        ...incoming.parametersUsed,
      ])),
    };
  }
  return combined;
}

function legacyTableFromRows(
  fields: Array<{ targetField: string; targetType: string }>,
): string {
  return `let
    Source = Table.FromRows(Json.Document(Binary.Decompress(Binary.FromText("", Compression.Deflate)), let _t = ((type nullable text) meta [Serialized.Text = true]) in type [${fields.map((f) => `#"${f.targetField}" = _t`).join(", ")}])),
    #"Changed Type" = Table.TransformColumnTypes(Source, {${fields.map((f) => `{"${f.targetField}", ${getMQueryType(f.targetType)}}`).join(", ")}})
in
    #"Changed Type"`;
}

function getMQueryType(powerBIType: string): string {
  const typeMap: Record<string, string> = {
    Int64: "Int64.Type",
    Double: "type number",
    Decimal: "type number",
    DateTime: "type datetime",
    Text: "type text",
    Duration: "type duration",
  };
  return typeMap[powerBIType] || "type text";
}
