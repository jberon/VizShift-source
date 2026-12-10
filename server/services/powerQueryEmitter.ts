/**
 * Power Query M emitter — Task #13.
 *
 * Consumes the structured `ParsedLoadStatement[]` from
 * `loadStatementParser.ts` and emits real Power Query M expressions plus a
 * shared parameter registry for PBIX `DataModelSchema.expressions`.
 *
 * The emitter is deliberately conservative:
 *   - For each parseable LOAD/SELECT, picks the matching connector function
 *     (`Sql.Database` / `Oracle.Database` / `Odbc.Query` /
 *     `Excel.Workbook` / `Csv.Document` / `SharePoint.Files`), parameterizes
 *     server/database/file path through reusable PBI parameters (analyst
 *     fills credentials once per data source, not once per table), and
 *     applies field projection / renames / type casts pulled from the LOAD.
 *   - For each unparseable LOAD, falls back to a `Table.FromRows({})`
 *     placeholder with the original Qlik script preserved as M comments
 *     plus a `// TODO(analyst):` line, satisfying the "preserve provenance"
 *     requirement.
 *
 * The shared parameter registry deduplicates parameters across statements
 * (multiple tables from the same SQL connection share `P_<conn>_Server` /
 * `P_<conn>_Database`) and is consumed by the PBIX generator
 * (`server/conversion.ts`) to populate `DataModelSchema.expressions`.
 */

import type {
  ParsedDataSource,
  ParsedField,
  ParsedLoadStatement,
  RestMeta,
  RestPaginationConcept,
  SourceKind,
  TransformLoadPrefix,
} from "./loadStatementParser";
import {
  classifyProjection,
  decodeDirectProjectionIdentifier,
  decodeDirectProjectionReference,
  decodeQlikLiteral,
  type ProjectionContext,
} from "./loadStatementParser";
import {
  buildScriptCompositionState,
  type ScriptCompositionDecision,
} from "./scriptComposition";
import { restCredentialRecipe } from "@shared/deploymentManifest";

export type Fidelity = "real" | "placeholder" | "manual_review";

export interface EmittedM {
  m: string;
  fidelity: Fidelity;
  reason?: string;
  parametersUsed: string[];
  /**
   * Task #417 — set ONLY when the QVD registry lookup was ambiguous
   * (two or more mappings tie and the estate's evidence can't separate
   * them). The emission is a placeholder with reason
   * `qvd_registry_ambiguous`; these candidates name the contenders so
   * the report can show the admin exactly what needs pinning.
   */
  registryAmbiguity?: {
    candidates: Array<{
      entryId?: string;
      filenamePattern: string;
      sourceDirPath?: string | null;
    }>;
  };
}

export interface PowerQueryParameter {
  /** PBI parameter identifier used inside M (e.g. `P_OurSqlServer_Server`). */
  name: string;
  /**
   * `text` / `number` for connector-bound parameters (Task #13).
   * `datetime` for the RangeStart / RangeEnd bookends Power BI Desktop
   * requires for incremental refresh (Task #132). The `datetime` kind
   * renders as `#datetime(y,m,d,h,mi,s)` literals with `Type="DateTime"`
   * in the parameter's meta block — the shape Power BI Desktop emits
   * when the analyst creates the parameters by hand via "Manage
   * Parameters → New parameter (Date/Time)".
   */
  kind: "text" | "number" | "datetime";
  defaultValue: string;
  description: string;
}

export interface ParameterRegistry {
  register(source: ParsedDataSource): RegisteredSource;
  /**
   * Register shared parameters for a QVD-registry upstream binding.
   * Parameter identity is derived from the upstream's REAL identity
   * (server host / TNS / DSN / file path), so every registry entry that
   * points at the same server shares one `_Server` parameter — editing
   * that single value re-points every bound table (the on-prem → Fabric
   * workspace-endpoint story). Database parameters compose server AND
   * database into the name so two databases on one host never collide.
   */
  registerUpstream(hit: QvdRegistryHit): RegisteredSource;
  list(): PowerQueryParameter[];
  /** True when at least one parameter has been registered. */
  hasAny(): boolean;
  /**
   * Task #132 — register a non-connector parameter (RangeStart/RangeEnd
   * for incremental refresh). Idempotent by parameter name.
   */
  pushParameter(p: PowerQueryParameter): void;
}

export interface RegisteredSource {
  serverParam?: string;
  databaseParam?: string;
  schemaParam?: string;
  filePathParam?: string;
  dsnParam?: string;
  sharepointSiteParam?: string;
  /** Task #440 — REST endpoint URL parameter (kind "rest", URL visible in script). */
  urlParam?: string;
}

export function createParameterRegistry(): ParameterRegistry {
  const params = new Map<string, PowerQueryParameter>();

  const upsert = (p: PowerQueryParameter): string => {
    if (!params.has(p.name)) params.set(p.name, p);
    return p.name;
  };

  /**
   * Collision guard for registry-upstream parameters (2026-08-20).
   *
   * Parameter NAMES encode value identity because `upsert` is
   * first-wins — but `sanitizeIdent` is lossy (`edw-prod` and
   * `edw_prod` stem to the same token), so two DIFFERENT raw values
   * could silently share one parameter and bind tables to the wrong
   * host. Ownership map: first raw value to claim a name keeps it;
   * a different raw value that stems to the same name gets a short
   * deterministic FNV-1a tag of its raw value spliced in
   * (`P_EdwProd_a1b2c3d4_Server`), so the same raw value always maps
   * to the same name within a pass and distinct values never merge.
   * Same raw value → same name stays true (shared-server re-pointing
   * remains one edit).
   */
  const nameOwner = new Map<string, string>();
  const claimName = (base: string, suffix: string, rawKey: string): string => {
    const plain = `P_${base}_${suffix}`;
    const owner = nameOwner.get(plain);
    if (owner === undefined || owner === rawKey) {
      nameOwner.set(plain, rawKey);
      return plain;
    }
    const hash = fnv1aHex(rawKey);
    for (let collision = 0; ; collision++) {
      const tag = collision === 0 ? hash : `${hash}_${collision + 1}`;
      const hashed = `P_${base}_${tag}_${suffix}`;
      const hashedOwner = nameOwner.get(hashed);
      if (hashedOwner === undefined || hashedOwner === rawKey) {
        nameOwner.set(hashed, rawKey);
        return hashed;
      }
    }
  };

  return {
    register(source) {
      const conn = sanitizeIdent(
        source.connectionName ||
          source.filePath?.split(/[\\/]/).slice(-2, -1)[0] ||
          source.sourceTable ||
          "DataSource",
      );
      const result: RegisteredSource = {};
      switch (source.kind) {
        case "sql_server":
        case "postgres":
        case "mysql":
          result.serverParam = upsert({
            name: `P_${conn}_Server`,
            kind: "text",
            defaultValue: source.connectionName || "your-server.example.com",
            description: `Hostname / instance for ${source.connectionName || "the SQL source"}.`,
          });
          result.databaseParam = upsert({
            name: `P_${conn}_Database`,
            kind: "text",
            defaultValue: source.database || "YourDatabase",
            description: `Database catalog for ${source.connectionName || "the SQL source"}.`,
          });
          break;
        case "oracle":
          result.serverParam = upsert({
            name: `P_${conn}_TnsName`,
            kind: "text",
            defaultValue: source.connectionName || "ORCL",
            description: `Oracle TNS service name for ${source.connectionName || "the source"}.`,
          });
          break;
        case "odbc":
          result.dsnParam = upsert({
            name: `P_${conn}_DSN`,
            kind: "text",
            defaultValue: source.connectionName || "MyDSN",
            description: `ODBC DSN for ${source.connectionName || "the source"}.`,
          });
          break;
        case "excel":
        case "csv":
        case "xml":
        case "qvd": {
          const fullPath = source.filePath || "C:\\Data\\file.ext";
          const fileName = fullPath.split(/[\\/]/).pop() || "DataSource";
          const readableFileStem = sanitizeIdent(
            fileName.replace(/\.[^.]+$/, "") || fileName,
          ) || "DataSource";
          result.filePathParam = upsert({
            // File identity is the exact full path, never its folder or lossy
            // sanitized stem. claimName keeps names readable while ensuring
            // two same-folder files and sanitization collisions cannot alias.
            // Include the stable full-path hash even for the first claimant:
            // a path's parameter name must not depend on statement order.
            name: claimName(
              `${readableFileStem}_${fnv1aHex(fullPath)}`,
              "FilePath",
              fullPath,
            ),
            kind: "text",
            defaultValue: fullPath,
            description: `Local or UNC path to ${source.filePath || "the file"}.`,
          });
          break;
        }
        case "sharepoint":
          result.sharepointSiteParam = upsert({
            name: `P_${conn}_SiteUrl`,
            kind: "text",
            defaultValue: source.connectionName
              ? `https://${source.connectionName}.sharepoint.com`
              : "https://example.sharepoint.com",
            description: `SharePoint site URL for ${source.connectionName || "the source"}.`,
          });
          break;
        case "rest":
          // Task #440 — endpoint visible in the script (CUSTOM CONNECT url= or
          // a sole-Url WITH CONNECTION override, carried on filePath). Name
          // goes through claimName so two endpoints on the same host can
          // never silently share one parameter (`conn` stems from the host).
          // LIB CONNECT REST sources have no filePath — the endpoint lives in
          // the Qlik connection object — so no parameter is fabricated.
          if (source.filePath) {
            result.urlParam = upsert({
              name: claimName(conn, "Url", source.filePath),
              kind: "text",
              defaultValue: source.filePath,
              description: `REST endpoint URL for ${source.connectionName || "the API source"}. Editing this one value re-points the query.`,
            });
          }
          break;
      }
      return result;
    },
    registerUpstream(hit) {
      // Clean stems: collapse `_` runs and trim edges so hostnames and
      // UNC paths render as readable parameter names in Power BI's
      // Manage-Parameters dialog (e.g. `P_edw_corp_example_org_Server`,
      // not `P__edw_corp_example_org__Server`).
      const stem = (s: string) =>
        sanitizeIdent(s).replace(/_+/g, "_").replace(/^_+|_+$/g, "") || "DataSource";
      const cfg = hit.upstreamConfig;
      const result: RegisteredSource = {};
      switch (hit.upstreamKind) {
        case "sql_server":
        case "fabric_warehouse":
        case "postgres":
        case "mysql": {
          const server = cfg.server ?? "";
          const database = cfg.database ?? "";
          const srv = stem(server);
          const isFabric = hit.upstreamKind === "fabric_warehouse";
          // Hostnames are case-insensitive → lowercase the ownership key so
          // `EDW-PROD` and `edw-prod` share one parameter. Database names
          // stay case-sensitive (Postgres/MySQL can differ by case; a
          // cosmetic split is safe, a silent merge is not).
          const serverKey = server.toLowerCase();
          result.serverParam = upsert({
            name: claimName(srv, "Server", serverKey),
            kind: "text",
            defaultValue: server,
            description: isFabric
              ? `Microsoft Fabric workspace SQL endpoint (${server}). Editing this one value re-points every warehouse table bound through the QVD registry.`
              : `Hostname / instance for ${server} (QVD registry upstream). Editing this one value re-points every table bound to this server.`,
          });
          result.databaseParam = upsert({
            name: claimName(`${srv}_${stem(database)}`, "Database", `${serverKey}|${database}`),
            kind: "text",
            defaultValue: database,
            description: isFabric
              ? `Warehouse (database) ${database} on the Fabric workspace endpoint.`
              : `Database catalog ${database} on ${server}.`,
          });
          break;
        }
        case "oracle": {
          // Config is tnsName XOR (server + serviceName). Easy Connect
          // (`host/service`) is accepted by Oracle.Database directly, so
          // the parameter VALUE must carry the full pair — dropping
          // serviceName would emit an endpoint that cannot reach the
          // configured service.
          const target =
            cfg.tnsName ||
            (cfg.serviceName ? `${cfg.server ?? ""}/${cfg.serviceName}` : (cfg.server ?? ""));
          result.serverParam = upsert({
            name: claimName(stem(target), "TnsName", target),
            kind: "text",
            defaultValue: target,
            description: cfg.tnsName
              ? `Oracle TNS name ${target} (QVD registry upstream).`
              : `Oracle Easy Connect target ${target} (host/service — QVD registry upstream).`,
          });
          break;
        }
        case "odbc": {
          const dsn = cfg.dsn ?? "";
          result.dsnParam = upsert({
            name: claimName(stem(dsn), "DSN", dsn),
            kind: "text",
            defaultValue: dsn,
            description: `ODBC DSN for ${dsn} (QVD registry upstream).`,
          });
          break;
        }
        case "parquet":
        case "csv": {
          const fp = cfg.filePath ?? "";
          result.filePathParam = upsert({
            name: claimName(stem(fp), "FilePath", fp),
            kind: "text",
            defaultValue: fp,
            description: `Local or UNC path to ${fp} (QVD registry upstream).`,
          });
          break;
        }
        case "rest": {
          // Task #468 — the FULL URL is the value identity (rawKey): two
          // entries with the same URL share one parameter (one edit
          // re-points every bound table), while two endpoints on the same
          // host get distinct hashed variants instead of a silent merge.
          const url = cfg.url ?? "";
          let host = "";
          try {
            host = new URL(url).host;
          } catch {
            // Validation rejects unparseable URLs at the write boundary;
            // defensive fallback keeps hand-built test hits from throwing.
          }
          result.urlParam = upsert({
            name: claimName(stem(host || url), "Url", url),
            kind: "text",
            defaultValue: url,
            description: `REST endpoint URL${host ? ` on ${host}` : ""} (QVD registry upstream). Editing this one value re-points every table bound to this endpoint.`,
          });
          break;
        }
      }
      return result;
    },
    list: () => Array.from(params.values()),
    hasAny: () => params.size > 0,
    /**
     * Internal escape hatch (Task #132) — register a parameter that
     * isn't tied to a `ParsedDataSource` (e.g. RangeStart/RangeEnd for
     * incremental refresh). Idempotent by parameter name.
     */
    pushParameter: (p: PowerQueryParameter) => {
      if (!params.has(p.name)) params.set(p.name, p);
    },
  };
}

/**
 * Emit a Power Query M expression for a single LOAD statement, registering
 * any required parameters into the shared registry.
 */
/**
 * Optional QVD-registry lookup. The conversion pipeline supplies a closure
 * over the cached registry list so the emitter can stay synchronous and
 * pure. When the QVD basename matches a registered upstream the emitter
 * returns *real* connector-bound M (Sql.Database / Oracle.Database /
 * Odbc.Query / Parquet / CSV) instead of the QVD placeholder, eliminating
 * a manual rebind step in Power BI Desktop.
 */
export type QvdRegistryHit = {
  upstreamKind:
    | "sql_server"
    | "fabric_warehouse"
    | "postgres"
    | "mysql"
    | "oracle"
    | "odbc"
    | "parquet"
    | "csv"
    | "rest";
  upstreamConfig: {
    server?: string;
    database?: string;
    schema?: string;
    table?: string;
    query?: string;
    dsn?: string;
    filePath?: string;
    tnsName?: string;
    /** Oracle Easy Connect service (paired with `server` when no TNS name). */
    serviceName?: string;
    /** REST (Task #468): endpoint URL — becomes the URL parameter default. */
    url?: string;
    /** REST: absent means GET; validation rejects anything else. */
    method?: string;
    /** REST: custom header NAMES only — values are never stored, so their
     *  presence demotes the emission to an honest manual-review recipe. */
    headerNames?: string[];
    /** REST registry binding: mirror the Qlik connector's missing-field mode. */
    addMissingAsNull?: boolean;
  };
  // Task #417 — match provenance, all optional so hand-built lookups in
  // tests and the visual-fidelity/postprocess paths keep compiling. When
  // present, `matchedBy` flows to the report's dataSources so "matched by
  // name only" bindings are visibly weaker than pinned ones.
  entryId?: string;
  filenamePattern?: string;
  sourceDirPath?: string | null;
  matchedBy?: "path_fingerprint" | "path" | "basename";
};

/**
 * Task #417 — the registry lookup found TWO OR MORE mappings that tie for
 * this QVD and the estate's evidence cannot separate them. Binding to
 * either would be a guess, so the emitter must fall back to the honest
 * placeholder and surface the contenders. Ambiguity also blocks the
 * materialized-Parquet fallback: the snapshot was produced under the same
 * identity confusion, so shipping it would silently pick a side.
 */
export type QvdRegistryAmbiguity = {
  ambiguous: true;
  candidates: Array<{
    entryId: string;
    filenamePattern: string;
    sourceDirPath?: string | null;
  }>;
};

export function isQvdRegistryAmbiguity(
  v: QvdRegistryHit | QvdRegistryAmbiguity | null | undefined,
): v is QvdRegistryAmbiguity {
  return !!v && (v as QvdRegistryAmbiguity).ambiguous === true;
}

export type QvdRegistryLookup = (
  qvdPath: string,
) => QvdRegistryHit | QvdRegistryAmbiguity | null;

/**
 * Task #135 — admin-opt-in lookup that resolves a QVD path to a
 * pre-materialized Parquet snapshot (produced by the .NET QVD-to-Parquet
 * sidecar). When provided AND the QVD has no `QvdRegistryLookup` hit,
 * the emitter writes `Parquet.Document(File.Contents(<path>))` with
 * `fidelity: "real"` and `note: "qvd_materialized_parquet"` instead of
 * the placeholder. Registry hits take priority because a live upstream
 * is more authoritative than a snapshot.
 */
export type QvdMaterializedHit = {
  parquetPath: string;
  sha256?: string;
  materializedAt?: string;
};
export type QvdMaterializedLookup = (qvdPath: string) => QvdMaterializedHit | null;

export interface EmitOptions {
  /**
   * Task #84 — when true, the emitter ships real M for RESIDENT / MAPPING /
   * CONCATENATE / PRECEDING LOAD / BINARY (structured manual-review block)
   * instead of the legacy `Table.FromRows({})` placeholder. Off by default
   * so existing fidelity counts and golden snapshots stay valid.
   *
   * V2 callers pass `{ v2: true }` after reading the env flag with
   * `pbixScriptV2Enabled()` from `./featureFlags`. The emitter takes the
   * boolean directly (instead of reading the env itself) so unit tests
   * can flip the flag without touching `process.env`.
   */
  v2?: boolean;
  /** Exact defining-query multiplicities, when the caller has whole-script scope. */
  externalQueryNameCounts?: ReadonlyMap<string, number>;
  /** Whole-script graph findings keyed by exact generated query identity. */
  externalQueryDependencyIssues?: ReadonlyMap<string, string>;
  /** Stateful whole-script composition decision for this exact statement. */
  compositionDecision?: ScriptCompositionDecision;
}

export interface ExternalQueryContext {
  nameCounts: ReadonlyMap<string, number>;
  dependencyIssues: ReadonlyMap<string, string>;
  compositionDecisions: ReadonlyMap<ParsedLoadStatement, ScriptCompositionDecision>;
  effectiveTableSchemas: ReadonlyMap<string, readonly string[]>;
}

const MAX_EXTERNAL_DEPENDENCY_NODES = 10_000;
const MAX_EXTERNAL_DEPENDENCY_EDGES = 20_000;

/** Build bounded exact-case query multiplicity and dependency-cycle context. */
export function buildExternalQueryContext(
  statements: ParsedLoadStatement[],
): ExternalQueryContext {
  const nameCounts = new Map<string, number>();
  for (const statement of statements) {
    if (statement.concatenateInto) continue;
    nameCounts.set(statement.tableName, (nameCounts.get(statement.tableName) ?? 0) + 1);
  }
  const composition = buildScriptCompositionState(statements);
  const issues = new Map<string, string>();
  const adjacency = new Map<string, Set<string>>();
  const reverse = new Map<string, Set<string>>();
  const contributors = new Map<string, Set<string>>();
  const concatOwners = new Set<string>();
  const rawToEffective = new Map<string, string>();
  const currentVersions = new Map<string, number>();
  const finalVersions = composition.finalTableVersions;
  const residentReads: Array<{
    consumer: string;
    contributor: string;
    dependency: string;
    observedVersion: number;
  }> = [];
  const finalRawToEffective = new Map<string, string>();
  for (const statement of statements) {
    const decision = composition.byStatement.get(statement);
    if (decision?.stateApplied && decision.effectiveTableName) {
      finalRawToEffective.set(statement.tableName, decision.effectiveTableName);
      finalRawToEffective.set(decision.effectiveTableName, decision.effectiveTableName);
    }
  }
  let edgeCount = 0;
  for (const statement of statements) {
    const decision = composition.byStatement.get(statement);
    if (decision?.kind === "automatic_concatenate") {
      issues.set(statement.tableName, "implicit_concatenation_unmaterialized");
    }
    if (!decision?.stateApplied || !decision.effectiveTableName) continue;
    const owner = decision.effectiveTableName;
    if (decision.kind === "explicit_concatenate") concatOwners.add(owner);
    if (!adjacency.has(owner)) adjacency.set(owner, new Set());
    const ownerContributors = contributors.get(owner) ?? new Set<string>();
    ownerContributors.add(statement.tableName);
    contributors.set(owner, ownerContributors);
    if (statement.source.kind === "resident" && statement.source.sourceTable) {
      const sourceIdentity = statement.source.sourceTable;
      const dependency = rawToEffective.get(sourceIdentity)
        ?? (adjacency.has(sourceIdentity) ? sourceIdentity : undefined)
        // Retain bounded whole-script cycle evidence for mutually recursive
        // RESIDENT definitions; these are invalid at the first forward read,
        // but resolving their eventual effective identity reports every SCC
        // member instead of only the first unresolved statement.
        ?? finalRawToEffective.get(sourceIdentity);
      if (!dependency) {
        issues.set(statement.tableName, "resident_external_query_unresolved");
        issues.set(owner, "resident_external_query_unresolved");
      } else {
        adjacency.get(owner)!.add(dependency);
        const incoming = reverse.get(dependency) ?? new Set<string>();
        incoming.add(owner);
        reverse.set(dependency, incoming);
        edgeCount++;
        if (rawToEffective.has(sourceIdentity) || adjacency.has(sourceIdentity)) {
          residentReads.push({
            consumer: owner,
            contributor: statement.tableName,
            dependency,
            observedVersion: currentVersions.get(dependency) ?? 0,
          });
        }
        if (decision.kind === "explicit_concatenate" && dependency === owner) {
          issues.set(statement.tableName, "concat_prior_state_dependency_unsupported");
          issues.set(owner, "concat_prior_state_dependency_unsupported");
        } else if (dependency === owner) {
          issues.set(statement.tableName, "resident_external_query_self_reference");
          issues.set(owner, "resident_external_query_self_reference");
        }
      }
    }
    rawToEffective.set(statement.tableName, owner);
    rawToEffective.set(owner, owner);
    currentVersions.set(owner, decision.effectiveVersionAfter ?? 0);
  }
  if (adjacency.size > MAX_EXTERNAL_DEPENDENCY_NODES || edgeCount > MAX_EXTERNAL_DEPENDENCY_EDGES) {
    for (const name of Array.from(adjacency.keys())) {
      issues.set(name, "external_query_dependency_graph_limit");
      for (const contributor of Array.from(contributors.get(name) ?? [])) {
        issues.set(contributor, "external_query_dependency_graph_limit");
      }
    }
    return {
      nameCounts,
      dependencyIssues: issues,
      compositionDecisions: composition.byStatement,
      effectiveTableSchemas: composition.finalTableSchemas,
    };
  }
  // Iterative Kosaraju SCC pass: bounded above and recursion-free.
  const visited = new Set<string>();
  const finish: string[] = [];
  for (const start of Array.from(adjacency.keys())) {
    if (visited.has(start)) continue;
    visited.add(start);
    const frames: Array<{ name: string; dependencies: string[]; next: number }> = [{
      name: start,
      dependencies: Array.from(adjacency.get(start) ?? []),
      next: 0,
    }];
    while (frames.length) {
      const frame = frames[frames.length - 1];
      const next = frame.dependencies[frame.next++];
      if (next === undefined) {
        finish.push(frame.name);
        frames.pop();
        continue;
      }
      if (visited.has(next) || !adjacency.has(next)) continue;
      visited.add(next);
      frames.push({
        name: next,
        dependencies: Array.from(adjacency.get(next) ?? []),
        next: 0,
      });
    }
  }
  const assigned = new Set<string>();
  for (const start of finish.reverse()) {
    if (assigned.has(start)) continue;
    const component: string[] = [];
    const stack = [start];
    assigned.add(start);
    while (stack.length) {
      const name = stack.pop()!;
      component.push(name);
      for (const prior of Array.from(reverse.get(name) ?? [])) {
        if (assigned.has(prior)) continue;
        assigned.add(prior);
        stack.push(prior);
      }
    }
    const cyclic =
      component.length > 1 ||
      (adjacency.get(component[0])?.has(component[0]) ?? false);
    if (!cyclic) continue;
    const cycleReason = component.some((name) => concatOwners.has(name))
      ? "effective_partition_dependency_cycle"
      : "resident_dependency_cycle";
    for (const name of component) {
      if (
        issues.get(name) !== "concat_prior_state_dependency_unsupported" &&
        issues.get(name) !== "resident_external_query_self_reference"
      ) {
        issues.set(name, cycleReason);
      }
      for (const contributor of Array.from(contributors.get(name) ?? [])) {
        if (
          issues.get(contributor) !== "concat_prior_state_dependency_unsupported" &&
          issues.get(contributor) !== "resident_external_query_self_reference"
        ) {
          issues.set(contributor, cycleReason);
        }
      }
    }
  }
  // A RESIDENT expression emitted as #shared always sees the dependency's
  // final partition. If the dependency changed after this read, that would
  // silently replace Qlik's point-in-script snapshot with later rows.
  const snapshotChanged = new Set<string>();
  for (const read of residentReads) {
    if ((finalVersions.get(read.dependency) ?? read.observedVersion) <= read.observedVersion) {
      continue;
    }
    snapshotChanged.add(read.consumer);
    if (!issues.has(read.consumer)) {
      issues.set(read.consumer, "resident_snapshot_changed_after_read");
    }
    if (!issues.has(read.contributor)) {
      issues.set(read.contributor, "resident_snapshot_changed_after_read");
    }
  }
  // Consumers of a partition whose own snapshot semantics are invalid are
  // invalid transitively as well; their #shared read cannot recover the lost
  // historical state. Iterate over the bounded reverse graph without recursion.
  const queue = Array.from(snapshotChanged);
  for (let i = 0; i < queue.length; i++) {
    const invalidDependency = queue[i];
    for (const consumer of Array.from(reverse.get(invalidDependency) ?? [])) {
      if (snapshotChanged.has(consumer)) continue;
      snapshotChanged.add(consumer);
      queue.push(consumer);
      if (!issues.has(consumer)) {
        issues.set(consumer, "resident_snapshot_changed_after_read");
      }
      for (const contributor of Array.from(contributors.get(consumer) ?? [])) {
        if (!issues.has(contributor)) {
          issues.set(contributor, "resident_snapshot_changed_after_read");
        }
      }
    }
  }
  return {
    nameCounts,
    dependencyIssues: issues,
    compositionDecisions: composition.byStatement,
    effectiveTableSchemas: composition.finalTableSchemas,
  };
}

export function emitPowerQueryM(
  stmt: ParsedLoadStatement,
  registry: ParameterRegistry,
  qvdLookup?: QvdRegistryLookup,
  opts: EmitOptions = {},
  materializedLookup?: QvdMaterializedLookup,
): EmittedM {
  // Task #296 — transform-load prefixes (INTERVALMATCH / GENERIC /
  // HIERARCHY / HIERARCHYBELONGSTO / CROSSTABLE) get an explicit
  // manual-review block on EVERY code path (deliberately NOT gated by
  // v2): before #296 these statements were silently dropped or
  // mis-translated, so honesty here must not depend on a feature flag.
  const layers = stmt.precedingProjectionLayers
    ?? (stmt.precedingOuterFields ? [stmt.precedingOuterFields] : []);
  const primaryProjectionIssue = stmt.isParseable || opts.v2
    ? validateProjectionCapability(stmt.fields, projectionContextForStatement(stmt))
    : undefined;
  const invalidLayer = layers.findIndex((layer) => validateProjectionCapability(layer, "qlik") !== undefined);
  const layerProjectionIssue = invalidLayer >= 0
    ? validateProjectionCapability(layers[invalidLayer], "qlik")
    : undefined;
  const projectionIssue = layerProjectionIssue && layers.length > 1
    ? `nested_preceding_load_unsupported:layer_${invalidLayer + 1}:${layerProjectionIssue}`
    : layerProjectionIssue ?? primaryProjectionIssue;
  const graphDependencyIssue = opts.externalQueryDependencyIssues?.get(stmt.tableName);
  const precedingParserDiagnostics = layers.length
    ? (stmt.parserDiagnostics ?? []).filter((item) =>
        item.code === "expression_without_alias" ||
        item.code === "projection_expression_unsupported"
      )
    : [];
  const statementParserIssue = precedingParserDiagnostics.length
    ? `script_parser_diagnostic:${Array.from(new Set(
        precedingParserDiagnostics.map((item) => item.code),
      )).sort().join(",")}`
    : undefined;
  const compositionDecision = opts.compositionDecision;
  const unmaterializedCompositionIssue =
    compositionDecision?.kind === "automatic_concatenate"
      ? "implicit_concatenation_unmaterialized"
      : compositionDecision?.kind === "review" &&
        (compositionDecision.issueCode === "implicit_concatenate_ambiguity" ||
          compositionDecision.issueCode === "automatic_concatenate_ambiguity")
        ? opts.v2 && compositionDecision.issueCode === "implicit_concatenate_ambiguity"
          ? undefined
          : "implicit_concatenation_unmaterialized"
      : stmt.concatenateInto === "<implicit>"
        ? opts.v2 ? undefined : "implicit_concatenation_unmaterialized"
        : stmt.concatenateInto && !opts.v2
          ? "explicit_concatenation_unmaterialized"
          : undefined;
  const externalCount = (name: string) => opts.externalQueryNameCounts?.get(name) ?? 0;
  const residentDependencyIssue = opts.externalQueryNameCounts && stmt.source.kind === "resident" && stmt.source.sourceTable
    ? externalCount(stmt.source.sourceTable) === 0
      ? "resident_external_query_unresolved"
      : externalCount(stmt.source.sourceTable) !== 1
        ? "resident_external_query_ambiguous"
        : undefined
    : undefined;
  const concatDependencyIssue = opts.externalQueryNameCounts && stmt.concatenateInto && stmt.concatenateInto !== "<implicit>"
    ? stmt.concatenateInto === stmt.tableName
      ? "concatenate_external_query_self_reference"
      : externalCount(stmt.concatenateInto) === 0
      ? "concatenate_external_query_unresolved"
      : externalCount(stmt.concatenateInto) !== 1
        ? "concatenate_external_query_ambiguous"
        : undefined
    : undefined;

  let base: EmittedM | undefined;
  if (stmt.loadPrefix) {
    base = emitTransformPrefixManualReview(stmt);
  } else if (projectionIssue || statementParserIssue || graphDependencyIssue || unmaterializedCompositionIssue || residentDependencyIssue || concatDependencyIssue) {
    base = emitPlaceholder(
      stmt,
      projectionIssue ?? statementParserIssue ?? graphDependencyIssue ?? unmaterializedCompositionIssue ?? residentDependencyIssue ?? concatDependencyIssue!,
    );
  } else if (opts.v2 && !stmt.isParseable) {
    if (stmt.source.kind === "binary" || stmt.binaryPath) {
      base = emitBinaryManualReview(stmt);
    } else if (stmt.mappingKey && stmt.mappingValue) {
      base = emitMappingHelper(stmt, registry, qvdLookup, opts);
    } else if (stmt.source.kind === "resident" && stmt.source.sourceTable) {
      base = emitResidentReference({ ...stmt, precedingOuterFields: undefined, precedingProjectionLayers: undefined });
    } else if (layers.length > 0) {
      const innerStmt: ParsedLoadStatement = {
        ...stmt,
        isParseable: true,
        parseFailReason: undefined,
        precedingOuterFields: undefined,
        precedingProjectionLayers: undefined,
        concatenateInto: undefined,
      };
      const reg = registry.register(innerStmt.source);
      base = dispatchBase(innerStmt, reg, qvdLookup, materializedLookup, registry);
    } else {
      base = emitPlaceholder(stmt, stmt.parseFailReason ?? "unparseable_load");
    }
  } else if (!stmt.isParseable) {
    base = emitPlaceholder(stmt, stmt.parseFailReason ?? "unparseable_load");
  }

  // Registry-bound QVDs bind to upstream parameters registered from the
  // hit itself (see `emitFromRegistryHit`); skip registering the QVD's
  // own file-path parameter so converted PBIX files don't carry a dead
  // `P_..._FilePath` parameter nothing references.
  // Task #417: an AMBIGUOUS lookup is not a hit — the emission falls back
  // to the placeholder, which references the file-path parameter, so the
  // parameter must still be registered.
  if (!base) {
    const registryLookupResult =
      stmt.source.kind === "qvd" && stmt.source.filePath && qvdLookup
        ? qvdLookup(stmt.source.filePath)
        : null;
    const registryHit =
      registryLookupResult && !isQvdRegistryAmbiguity(registryLookupResult)
        ? registryLookupResult
        : null;
    const reg = registryHit ? ({} as RegisteredSource) : registry.register(stmt.source);
    base = dispatchBase(stmt, reg, qvdLookup, materializedLookup, registry);
  }

  if (opts.v2 && !projectionIssue) {
    for (const layer of layers) base = applyPrecedingProjectionLayer(base, layer);
  }

  // V2 — CONCATENATE wraps the just-emitted M in a Table.Combine against
  // the target table. Implicit concatenate ("<implicit>") is annotated
  // but not bound — Qlik resolves the target by field-set match at load
  // time, which Power Query has no equivalent of.
  if (opts.v2 && stmt.concatenateInto && !concatDependencyIssue && !graphDependencyIssue) {
    base = wrapConcatenate(base, stmt.concatenateInto, stmt.tableName);
  }

  return base;
}

function dispatchBase(
  stmt: ParsedLoadStatement,
  reg: RegisteredSource,
  qvdLookup?: QvdRegistryLookup,
  materializedLookup?: QvdMaterializedLookup,
  paramRegistry?: ParameterRegistry,
): EmittedM {
  switch (stmt.source.kind) {
    case "sql_server":
      return emitSqlDatabase(stmt, reg);
    case "postgres":
      return emitPlaceholder(stmt, "sql_connector_native_execution_unverified:postgres");
    case "mysql":
      return emitPlaceholder(stmt, "sql_connector_native_execution_unverified:mysql");
    case "oracle":
      return emitOracleDatabase(stmt, reg);
    case "odbc":
      return emitOdbcQuery(stmt, reg);
    case "excel":
      return emitExcelWorkbook(stmt, reg);
    case "csv":
      return emitCsvDocument(stmt, reg);
    case "xml":
      return emitXmlDocument(stmt, reg);
    case "qvd":
      return emitQvdContents(stmt, reg, qvdLookup, materializedLookup, paramRegistry);
    case "sharepoint":
      return emitSharepointFiles(stmt, reg);
    case "inline":
      return emitInlineTable(stmt);
    case "rest":
      return emitRestWeb(stmt, reg);
    default:
      return emitPlaceholder(stmt, `unknown_source_kind:${stmt.source.kind}`);
  }
}

// ─── Per-connector emitters ─────────────────────────────────────────────────

function emitSqlDatabase(stmt: ParsedLoadStatement, reg: RegisteredSource): EmittedM {
  if (!stmt.source.sourceTable) {
    return emitPlaceholder(stmt, "missing_sql_source_table");
  }
  const params = [reg.serverParam!, reg.databaseParam!];
  const joins = stmt.source.joins ?? [];
  const navigationSafe = isEntireSqlProjectionNavigationSafe(stmt);
  const requiresNativeProjection =
    stmt.source.nativeQueryRequired ||
    !navigationSafe;
  // JOINs and computed/qualified projections cannot be represented exactly
  // by table navigation. Keep simple physical-column selects/renames on the
  // folding navigation path, and execute every other validated projection as
  // native SQL so expressions are never treated as literal column names.
  // fold the whole thing into a `Value.NativeQuery` so the JOIN topology
  // (and any WHERE filter) reaches the database engine intact. Power BI's
  // native-query path requires explicit credentials; analyst will be prompted
  // once at refresh time. EnableFolding=true keeps query-folding through
  // downstream Table.* steps where possible.
  if (joins.length > 0 || requiresNativeProjection) {
    const sql = stmt.source.nativeQuery;
    if (!sql) return emitPlaceholder(stmt, "native_sql_text_unavailable");
    const lines = [
      "let",
      `    Source = Sql.Database(#"${reg.serverParam}", #"${reg.databaseParam}"),`,
      `    Query = Value.NativeQuery(Source, ${encodeMTextLiteral(sql)}, null, [EnableFolding=true])`,
    ];
    // applySelectAndCast=false: native query already projects/filters; we
    // skip the Table.SelectColumns / SelectRows wrappers to avoid double work.
    return assemble(lines, stmt, params, false, "Query");
  }
  const schema = stmt.source.schema || "dbo";
  const table = stmt.source.sourceTable;
  const lines = [
    "let",
    `    Source = Sql.Database(#"${reg.serverParam}", #"${reg.databaseParam}"),`,
    `    Navigation = Source{[Schema="${esc(schema)}", Item="${esc(table)}"]}[Data]`,
  ];
  return assemble(lines, stmt, params, true);
}

function isEntireSqlProjectionNavigationSafe(stmt: ParsedLoadStatement): boolean {
  const fields = stmt.fields;
  const wildcards = fields.filter(
    (field) => (field.projectionKind ?? classifyProjection(field.source, "sql")) === "wildcard",
  );
  if (wildcards.length) return fields.length === 1 && stmt.selectAll;

  const sourceNames: string[] = [];
  const aliases: string[] = [];
  for (const field of fields) {
    if ((field.projectionKind ?? classifyProjection(field.source, "sql")) !== "direct_reference") {
      return false;
    }
    const segments = decodeDirectProjectionReference(field.source);
    if (!segments || segments.length !== 1) return false;
    sourceNames.push(segments[0]);
    aliases.push(field.alias);
  }
  if (new Set(sourceNames).size !== sourceNames.length) return false;
  if (new Set(aliases).size !== aliases.length) return false;
  const sourceSet = new Set(sourceNames);
  for (let index = 0; index < sourceNames.length; index++) {
    if (aliases[index] !== sourceNames[index] && sourceSet.has(aliases[index])) return false;
  }
  return true;
}

function emitOracleDatabase(stmt: ParsedLoadStatement, reg: RegisteredSource): EmittedM {
  if (!stmt.source.sourceTable) {
    return emitPlaceholder(stmt, "missing_sql_source_table");
  }
  if (
    stmt.source.nativeQueryRequired ||
    !isEntireSqlProjectionNavigationSafe(stmt)
  ) {
    return emitPlaceholder(stmt, "sql_projection_expression_unsupported:oracle");
  }
  const params = [reg.serverParam!];
  const schema = stmt.source.schema || "USER";
  const table = stmt.source.sourceTable;
  const lines = [
    "let",
    `    Source = Oracle.Database(#"${reg.serverParam}"),`,
    `    Navigation = Source{[Schema="${esc(schema.toUpperCase())}", Item="${esc(table)}"]}[Data]`,
  ];
  return assemble(lines, stmt, params, true);
}

function emitOdbcQuery(stmt: ParsedLoadStatement, reg: RegisteredSource): EmittedM {
  if (!stmt.source.sourceTable) {
    return emitPlaceholder(stmt, "missing_sql_source_table");
  }
  const params = [reg.dsnParam!];
  const sql = stmt.source.nativeQuery;
  if (!sql) return emitPlaceholder(stmt, "native_sql_text_unavailable:odbc");
  const lines = [
    "let",
    `    Source = Odbc.Query("dsn=" & #"${reg.dsnParam}", ${encodeMTextLiteral(sql)})`,
  ];
  return assemble(lines, stmt, params, false, "Source");
}

function emitExcelWorkbook(stmt: ParsedLoadStatement, reg: RegisteredSource): EmittedM {
  const params = [reg.filePathParam!];
  const sheet = stmt.source.sheet || "Sheet1";
  const promote = stmt.source.hasHeader !== false;
  const lines = [
    "let",
    `    Source = Excel.Workbook(File.Contents(#"${reg.filePathParam}"), null, true),`,
    `    Sheet = Source{[Name="${esc(sheet)}"]}[Data]`,
  ];
  if (promote) lines.push("    , Promoted = Table.PromoteHeaders(Sheet, [PromoteAllScalars=true])");
  return assemble(lines, stmt, params, true, promote ? "Promoted" : "Sheet");
}

function emitCsvDocument(stmt: ParsedLoadStatement, reg: RegisteredSource): EmittedM {
  const params = [reg.filePathParam!];
  const delim = esc(stmt.source.delimiter || ",");
  const promote = stmt.source.hasHeader !== false;
  const lines = [
    "let",
    `    Source = Csv.Document(File.Contents(#"${reg.filePathParam}"), [Delimiter="${delim}", Encoding=65001, QuoteStyle=QuoteStyle.Csv])`,
  ];
  if (promote) lines.push("    , Promoted = Table.PromoteHeaders(Source, [PromoteAllScalars=true])");
  return assemble(lines, stmt, params, true, promote ? "Promoted" : "Source");
}

function emitXmlDocument(stmt: ParsedLoadStatement, reg: RegisteredSource): EmittedM {
  const params = [reg.filePathParam!];
  const lines = [
    "let",
    `    Source = Xml.Tables(File.Contents(#"${reg.filePathParam}"))`,
  ];
  return assemble(lines, stmt, params, true, "Source");
}

function emitQvdContents(
  stmt: ParsedLoadStatement,
  reg: RegisteredSource,
  qvdLookup?: QvdRegistryLookup,
  materializedLookup?: QvdMaterializedLookup,
  paramRegistry?: ParameterRegistry,
): EmittedM {
  // Consult the QVD source registry first. If an admin has mapped this
  // .qvd basename to a real upstream, emit real connector-bound M instead
  // of the placeholder — this is the whole point of the registry feature.
  const qvdPath = stmt.source.filePath || "";
  const lookupResult = qvdLookup && qvdPath ? qvdLookup(qvdPath) : null;

  // Task #417 — ambiguous lookup: two or more mappings tie and the
  // estate's evidence can't separate them. Binding to either would be a
  // guess (the silent-first-match-wins bug this task exists to kill), so
  // emit the honest placeholder, name the contenders, and skip the
  // materialized-Parquet fallback too — the snapshot carries the same
  // identity confusion.
  if (isQvdRegistryAmbiguity(lookupResult)) {
    const params = reg.filePathParam ? [reg.filePathParam] : [];
    // Defense in depth: pattern/dir are schema-validated against control
    // characters, but these strings land inside `//` comments where any
    // line terminator (incl. NEL/LS/PS, which M's lexer honors) would end
    // the comment and turn the rest into executable M. Flatten to one line.
    const oneLine = (s: string) => s.replace(/[\r\n\u0085\u2028\u2029]+/g, " ");
    const contenders = lookupResult.candidates
      .map(
        (c) =>
          `//   - ${oneLine(c.filenamePattern)}${c.sourceDirPath ? ` @ ${oneLine(c.sourceDirPath)}` : ""}`,
      )
      .slice(0, 6);
    const lines = [
      "// QVD source — MULTIPLE registry mappings match this file and the evidence",
      "// on hand cannot tell them apart. Binding to one would be a guess. Pin the",
      "// intended mapping to this file's folder (or content fingerprint) in the",
      "// QVD Source Registry, then re-run the conversion. Candidates:",
      ...contenders,
      "let",
      `    Source = Csv.Document(File.Contents(#"${reg.filePathParam}"), [Delimiter=",", Encoding=65001])`,
    ];
    const emitted = assemble(lines, stmt, params, false, "Source", {
      fidelity: "placeholder",
      note: "qvd_registry_ambiguous",
    });
    return {
      ...emitted,
      registryAmbiguity: {
        candidates: lookupResult.candidates.map((c) => ({
          entryId: c.entryId,
          filenamePattern: c.filenamePattern,
          sourceDirPath: c.sourceDirPath ?? null,
        })),
      },
    };
  }

  const hit = lookupResult;
  if (hit) {
    // `paramRegistry` is always supplied by `emitPowerQueryM` (the only
    // public entry point); the non-null assertion is safe.
    return emitFromRegistryHit(stmt, hit, paramRegistry!);
  }

  // Task #135 — fall back to a pre-materialized Parquet snapshot
  // produced by the QVD-to-Parquet sidecar. Registry hit takes priority
  // (live upstream > snapshot); this branch only fires when no admin has
  // mapped the QVD AND the materialize-as-Parquet opt-in is on.
  const materialized =
    materializedLookup && qvdPath ? materializedLookup(qvdPath) : null;
  if (materialized) {
    const lines = [
      `// QVD materialized to Parquet by the QVD-to-Parquet sidecar`,
      `// at ${materialized.materializedAt ?? "(unknown)"}${materialized.sha256 ? ` (sha256=${materialized.sha256.slice(0, 12)})` : ""}.`,
      `let`,
      `    Source = Parquet.Document(File.Contents("${esc(materialized.parquetPath)}"))`,
    ];
    return assemble(lines, stmt, [], true, "Source", {
      fidelity: "real",
      note: "qvd_materialized_parquet",
    });
  }

  // Power Query has no native QVD reader. Emit a CSV-style stand-in bound
  // to the file-path parameter and flag as placeholder so fidelity counts
  // and the manual-review queue stay honest.
  const params = [reg.filePathParam!];
  const lines = [
    "// QVD source — Power Query has no native QVD reader. Convert to Parquet/CSV",
    "// upstream, or register the QVD in the QVD Source Registry to bind to a real upstream.",
    "let",
    `    Source = Csv.Document(File.Contents(#"${reg.filePathParam}"), [Delimiter=",", Encoding=65001])`,
  ];
  return assemble(lines, stmt, params, false, "Source", {
    fidelity: "placeholder",
    note: "qvd_requires_upstream_conversion",
  });
}

/**
 * Emit real M for a QVD that has been mapped to an upstream by the admin
 * QVD source registry. Each branch produces the same shape as the
 * corresponding native emitter so downstream code (validator, fidelity
 * accounting) treats it as `real`.
 */
function emitFromRegistryHit(
  stmt: ParsedLoadStatement,
  hit: QvdRegistryHit,
  registry: ParameterRegistry,
): EmittedM {
  const cfg = hit.upstreamConfig;
  // Upstream identity (server / TNS / DSN / file path) lands in SHARED
  // report parameters instead of inline literals, so re-pointing an
  // environment — dev → prod, or on-prem SQL Server → the Fabric
  // workspace SQL endpoint — is a single parameter edit in Power BI,
  // not a per-query rewrite. Entries on the same server share one
  // `_Server` parameter by construction (name derived from the host).
  const up = registry.registerUpstream(hit);
  switch (hit.upstreamKind) {
    case "sql_server":
    case "fabric_warehouse":
    case "postgres":
    case "mysql": {
      // Fabric Warehouse speaks T-SQL over the same TDS wire protocol as
      // SQL Server, so it binds through the identical `Sql.Database`
      // connector — only the endpoint (workspace SQL endpoint) and the
      // auth story (Entra ID, prompted by Power BI) differ.
      const isTds = hit.upstreamKind === "sql_server" || hit.upstreamKind === "fabric_warehouse";
      const fn = isTds
        ? "Sql.Database"
        : hit.upstreamKind === "postgres"
          ? "PostgreSQL.Database"
          : "MySQL.Database";
      const params = [up.serverParam!, up.databaseParam!];
      const lines =
        hit.upstreamKind === "fabric_warehouse"
          ? [
              "// Microsoft Fabric Warehouse — bound via the workspace SQL (TDS) endpoint.",
              "// Power BI prompts for Microsoft Entra ID credentials at refresh time.",
              "let",
            ]
          : ["let"];
      if (cfg.query) {
        lines.push(
          `    Source = ${fn}(#"${up.serverParam}", #"${up.databaseParam}"),`,
          `    Query = Value.NativeQuery(Source, "${esc(cfg.query)}", null, [EnableFolding=true])`,
        );
        return finishRegistryQuery(lines, stmt, "Query", `qvd_registry_${hit.upstreamKind}`, params);
      }
      const schema = cfg.schema || (isTds ? "dbo" : "public");
      lines.push(
        `    Source = ${fn}(#"${up.serverParam}", #"${up.databaseParam}"),`,
        `    Navigation = Source{[Schema="${esc(schema)}", Item="${esc(cfg.table ?? "")}"]}[Data]`,
      );
      return assemble(lines, stmt, params, true, "Navigation", {
        fidelity: "real",
        note: `qvd_registry_${hit.upstreamKind}`,
      });
    }
    case "oracle": {
      const params = [up.serverParam!];
      const lines = ["let", `    Source = Oracle.Database(#"${up.serverParam}"),`];
      if (cfg.query) {
        lines.push(`    Query = Value.NativeQuery(Source, "${esc(cfg.query)}", null, [EnableFolding=true])`);
        return finishRegistryQuery(lines, stmt, "Query", "qvd_registry_oracle", params);
      }
      const schema = (cfg.schema || "USER").toUpperCase();
      lines.push(`    Navigation = Source{[Schema="${esc(schema)}", Item="${esc(cfg.table ?? "")}"]}[Data]`);
      return assemble(lines, stmt, params, true, "Navigation", {
        fidelity: "real",
        note: "qvd_registry_oracle",
      });
    }
    case "odbc": {
      const params = [up.dsnParam!];
      const lines = [
        "let",
        `    Source = Odbc.Query("dsn=" & #"${up.dsnParam}", "${esc(cfg.query ?? "")}")`,
      ];
      return finishRegistryQuery(lines, stmt, "Source", "qvd_registry_odbc", params);
    }
    case "parquet": {
      const params = [up.filePathParam!];
      const lines = [
        "let",
        `    Source = Parquet.Document(File.Contents(#"${up.filePathParam}"))`,
      ];
      return assemble(lines, stmt, params, true, "Source", {
        fidelity: "real",
        note: "qvd_registry_parquet",
      });
    }
    case "csv": {
      const params = [up.filePathParam!];
      const lines = [
        "let",
        `    Source = Csv.Document(File.Contents(#"${up.filePathParam}"), [Delimiter=",", Encoding=65001, QuoteStyle=QuoteStyle.Csv]),`,
        "    Promoted = Table.PromoteHeaders(Source, [PromoteAllScalars=true])",
      ];
      return assemble(lines, stmt, params, true, "Promoted", {
        fidelity: "real",
        note: "qvd_registry_csv",
      });
    }
    case "rest": {
      // Task #468 — API-fed QVD bound to its producing REST endpoint. Same
      // safe subset as the direct REST converter's confident path: anonymous
      // GET returning flat JSON. Registry rows carry no pagination settings,
      // so the emission is a single request by design (documented in the M).
      const params = [up.urlParam!];
      const useNull = cfg.addMissingAsNull === true;
      const headerNames = (cfg.headerNames ?? []).map((h) => h.trim()).filter(Boolean);
      if (headerNames.length > 0) {
        // Header names on the row mean the endpoint needs custom request
        // headers whose VALUES are never stored in the registry. Emitting a
        // runnable query would fabricate authentication — flag honestly
        // instead, naming each header so the analyst knows exactly what to
        // re-create (mirrors the direct REST path's rest_custom_headers).
        const headerRecipe = headerNames.map((h) => `#"${h}"="<re-enter value>"`).join(", ");
        const m = [
          "// MANUAL REVIEW REQUIRED — this QVD's registry mapping points at a REST",
          `// endpoint that needs custom request header(s): ${headerNames.join(", ")}.`,
          "// The registry stores header NAMES only — header values are never copied",
          "// into the registry or this script, so a runnable query cannot be emitted",
          "// without fabricating credentials.",
          "// Rebuild recipe (paste into Advanced Editor, then re-enter each value):",
          `//   let Source = Json.Document(Web.Contents(#"${up.urlParam}", [Headers=[${headerRecipe}]]))`,
          "//   in Table.FromRecords(if Value.Is(Source, type list) then Source else {Source})",
          "// If a header carries an API key, prefer Power BI's Web API auth kind over a",
          "// hard-coded header so the secret lives in the credential store, not the query.",
          "// Original Qlik statement preserved below:",
          commentBlock(stmt.rawScript),
          "let",
          `    Source = #table(type table [Note = text], {{"REST-mapped QVD — see comments above for the rebuild recipe."}})`,
          "in",
          "    Source",
        ].join("\n");
        return {
          m,
          fidelity: "manual_review",
          reason: "rest_custom_headers_registry",
          parametersUsed: params,
        };
      }
      const explicitCols =
        !stmt.selectAll && stmt.fields.length > 0 && stmt.fields.every((f) => !f.isComputed)
          ? uniqueRestInputFieldNames(stmt, "qlik").map(encodeMTextLiteral).join(", ")
          : null;
      const missingField = useNull ? ", MissingField.UseNull" : "";
      const lines = [
        "// QVD bound via the QVD Source Registry to its producing REST endpoint (GET, JSON).",
        "// Single request — registry mappings carry no pagination settings; if this feed",
        "// pages, rebuild from the original REST connection instead of the QVD mapping.",
        explicitCols
          ? useNull
            ? "// addMissingAsNull=true carried over: a record missing a selected field loads as null."
            : "// Strict field matching — a record missing a selected field fails the refresh loudly."
          : "// Column set derives from the first record — add an explicit column list if the feed is ragged.",
        "let",
        `    Source = Json.Document(Web.Contents(#"${up.urlParam}")),`,
        explicitCols
          ? `    AsTable = if Value.Is(Source, type list) then Table.FromRecords(Source, {${explicitCols}}${missingField}) else Table.FromRecords({Source}, {${explicitCols}}${missingField})`
          : `    AsTable = if Value.Is(Source, type list) then Table.FromRecords(Source) else Table.FromRecords({Source})`,
      ];
      return assemble(lines, stmt, params, true, "AsTable", {
        fidelity: "real",
        note: "qvd_registry_rest",
      }, useNull);
    }
  }
}

/**
 * Finish a registry query-override emission. The admin-supplied query
 * replaces the QVD's *contents*, but the Qlik statement's load-time WHERE
 * still applies ON TOP of it — dropping it would silently widen the table.
 * Translatable predicates become a `Filtered` step over the query result
 * (same column names as the QVD, per the registry contract); untranslatable
 * ones are preserved as a TODO comment and demote the emission to
 * `manual_review` — the same honesty rule `assemble` applies elsewhere.
 */
function finishRegistryQuery(
  lines: string[],
  stmt: ParsedLoadStatement,
  resultStep: string,
  note: string,
  parametersUsed: string[] = [],
): EmittedM {
  const projectionStmt = stmt.whereClause
    ? { ...stmt, whereClause: undefined }
    : stmt;
  if (stmt.whereClause) {
    const translated = translateWhereToM(stmt.whereClause, resultStep);
    if (translated) {
      lines.push(`    , Filtered = ${translated}`);
      return assemble(lines, projectionStmt, parametersUsed, true, "Filtered", { fidelity: "real", note });
    }
    lines.push(`    // Original WHERE: ${stmt.whereClause.replace(/\n/g, " ")}`);
    lines.push(
      `    // TODO(analyst): translate to Table.SelectRows(${resultStep}, each ...) — rows are UNFILTERED until then.`,
    );
    return assemble(lines, projectionStmt, parametersUsed, true, resultStep, {
      fidelity: "manual_review",
      note: "where_untranslated",
    });
  }
  return assemble(lines, projectionStmt, parametersUsed, true, resultStep, { fidelity: "real", note });
}

function emitSharepointFiles(stmt: ParsedLoadStatement, reg: RegisteredSource): EmittedM {
  const params = [reg.sharepointSiteParam!];
  const relative = (stmt.source.filePath || "").replace(/^lib:\/\/[^/]+\/?/i, "");
  const lastSlash = relative.lastIndexOf("/");
  const fileName = lastSlash >= 0 ? relative.slice(lastSlash + 1) : relative;
  const folderPath = lastSlash >= 0 ? relative.slice(0, lastSlash + 1) : "";
  const lines = [
    "let",
    `    Source = SharePoint.Files(#"${reg.sharepointSiteParam}", [ApiVersion = 15]),`,
  ];
  if (folderPath) {
    lines.push(
      `    Filtered = Table.SelectRows(Source, each Text.EndsWith([Folder Path], "${esc(folderPath)}") and [Name] = "${esc(fileName)}"),`,
    );
  } else {
    lines.push(
      `    Filtered = Table.SelectRows(Source, each [Name] = "${esc(fileName)}"),`,
    );
  }
  lines.push(
    `    Content = Filtered{0}[Content],`,
    `    // TODO(analyst): replace Excel.Workbook with Csv.Document / Xml.Tables / Json.Document if the file is not an .xlsx.`,
    `    Workbook = Excel.Workbook(Content, null, true),`,
    `    Data = Workbook{0}[Data],`,
    `    Promoted = Table.PromoteHeaders(Data, [PromoteAllScalars=true])`,
  );
  return assemble(lines, stmt, params, true, "Promoted");
}

// ─── Task #84 V2 emitters ──────────────────────────────────────────────────

/**
 * RESIDENT LOAD — resolve the upstream query explicitly from `#shared`, then
 * apply projection / rename / cast / WHERE folding. A lexical quoted
 * identifier is deliberately insufficient because a local step with the same
 * name would shadow the model query and can create a cycle.
 */
function emitResidentReference(stmt: ParsedLoadStatement): EmittedM {
  const upstream = stmt.source.sourceTable!;
  if (upstream === stmt.tableName) {
    return emitPlaceholder(stmt, "resident_external_query_self_reference");
  }
  const upstreamRef = externalQueryReference(upstream);
  // Pre-validate WHERE: an untranslatable predicate would otherwise leave the
  // RESIDENT query running unfiltered while the report still claims fidelity
  // "real" — silent semantic drift. If we can't translate it, surface the
  // whole statement as manual_review so the analyst sees the gap explicitly.
  if (stmt.whereClause && translateWhereToM(stmt.whereClause, "Source") === null) {
    const provenance = commentBlock(stmt.rawScript);
    return {
      m: [
        `// MANUAL REVIEW REQUIRED — RESIDENT load WHERE clause could not be safely`,
        `// translated to Power Query. Emitting it as a no-op filter would silently`,
        `// drop the predicate and ship unfiltered upstream rows, so the load is`,
        `// surfaced for analyst translation instead.`,
        `// Original WHERE: ${stmt.whereClause.replace(/\n/g, " ")}`,
        provenance,
        "let",
        `    Source = ${upstreamRef}`,
        "in",
        "    Source",
      ].join("\n"),
      fidelity: "manual_review",
      reason: "resident_where_unsupported",
      parametersUsed: [],
    };
  }
  const lines = ["let", `    Source = ${upstreamRef}`];
  // applySelectAndCast=true so projection/rename/cast/where flow through.
  return assemble(lines, stmt, [], true, "Source", { fidelity: "real", note: "resident_reference" });
}

/**
 * MAPPING LOAD — emit a 2-column helper query the analyst can consume via
 * `Table.NestedJoin` / `Table.ExpandTableColumn` (Power Query equivalent
 * of Qlik's `ApplyMap`). Source binding is whatever the inner LOAD/SELECT
 * resolved to (CSV, SQL, RESIDENT, …); we delegate to the standard
 * dispatcher to emit the body, then layer a 2-column projection comment
 * + a `// USAGE:` annotation showing the analyst the merge pattern.
 */
function emitMappingHelper(
  stmt: ParsedLoadStatement,
  registry: ParameterRegistry,
  qvdLookup: QvdRegistryLookup | undefined,
  _opts: EmitOptions,
): EmittedM {
  if (stmt.fields.length !== 2) {
    return emitPlaceholder(stmt, `mapping_arity_invalid: MAPPING LOAD must declare exactly 2 columns (got ${stmt.fields.length})`);
  }
  // Synthesize a "real" inner LOAD by flipping isParseable on a clone so the
  // base dispatcher emits real M for the mapping's underlying source.
  const innerStmt: ParsedLoadStatement = { ...stmt, isParseable: true, parseFailReason: undefined };
  const reg = registry.register(innerStmt.source);
  const inner = dispatchBase(innerStmt, reg, qvdLookup, undefined, registry);
  const usage = [
    `// MAPPING LOAD helper — consume from another query via:`,
    `//   Merged = Table.NestedJoin(<lhs>, {"<JoinCol>"}, ${externalQueryReference(stmt.tableName)}, {"${stmt.mappingKey}"}, "_map", JoinKind.LeftOuter),`,
    `//   Expanded = Table.ExpandTableColumn(Merged, "_map", {"${stmt.mappingValue}"}, {"${stmt.mappingValue}"})`,
    `// (Power Query equivalent of Qlik's ApplyMap('${stmt.tableName}', <JoinCol>).)`,
  ].join("\n");
  return {
    ...inner,
    m: `${usage}\n${inner.m}`,
    reason: appendReason(inner.reason, "mapping_helper"),
  };
}

/**
 * PRECEDING LOAD — fold a supported outer projection onto the inner LOAD's
 * emitted M using the same collision-free record reconstruction as ordinary
 * Qlik sources. Capability validation rejects unsupported computations before
 * this path, so it can never comment out a requested output and claim fidelity.
 */
function applyPrecedingProjectionLayer(inner: EmittedM, outer: ParsedField[]): EmittedM {
  const lines = inner.m.split("\n");
  const ordinal = lines.filter((line) => /\bPrecedingProjected\d*\s*=/.test(line)).length + 1;
  const projectedStep = ordinal === 1 ? "PrecedingProjected" : `PrecedingProjected${ordinal}`;
  const typedStep = ordinal === 1 ? "PrecedingTyped" : `PrecedingTyped${ordinal}`;
  // Splice one collision-free outer record reconstruction in front of `in`.
  const inIdx = lines.findIndex((l) => /^in\s*$/.test(l.trim()));
  const insertAt = inIdx > 0 ? inIdx : lines.length;
  const lastStep = inIdx > 0 ? lines[inIdx + 1]?.trim() : "Source";
  const appended: string[] = [];
  let cur = lastStep ?? "Source";
  if (!(outer.length === 1 && outer[0].projectionKind === "wildcard")) {
    const projection = buildRecordProjection(outer, cur, "qlik", false);
    if (projection) {
      appended.push(`    , ${projectedStep} = ${projection.expr}`);
      cur = projectedStep;
    }
    const casts = castFields(outer, cur);
    if (casts) {
      appended.push(`    , ${typedStep} = ${casts.expr}`);
      cur = typedStep;
    }
  }
  if (appended.length === 0) {
    return { ...inner, reason: appendReason(inner.reason, "preceding_passthrough") };
  }
  const merged = [...lines.slice(0, insertAt), ...appended, "in", `    ${cur}`].join("\n");
  return {
    ...inner,
    m: merged,
    reason: appendReason(inner.reason, "preceding_folded"),
  };
}

/**
 * BINARY LOAD — Power BI has no "import another model's data" operation
 * (the closest equivalent — dataflow linked entity — requires Premium and
 * doesn't preserve relationships/measures). Ship a structured manual-review
 * block so the analyst sees the gap explicitly instead of a silent drop.
 */
function emitBinaryManualReview(stmt: ParsedLoadStatement): EmittedM {
  const provenance = commentBlock(stmt.rawScript);
  const m = [
    `// MANUAL REVIEW REQUIRED — BINARY LOAD has no Power BI equivalent.`,
    `// Qlik BINARY imports the entire data model of another QVF (tables +`,
    `// fields + script-derived associations). Power BI does not support`,
    `// model-level import. Two migration paths:`,
    `//   1. (Recommended) Migrate the upstream Qlik app first, then point`,
    `//      this app's Power BI dataset at the migrated PBIX as a shared`,
    `//      semantic model (Premium / Fabric required for cross-dataset`,
    `//      composite models).`,
    `//   2. Re-bind every table this app expects from BINARY directly to`,
    `//      its underlying upstream source (DB / file / etc.) — duplicates`,
    `//      load logic but works on PPU / Pro.`,
    `// Original BINARY statement preserved below:`,
    provenance,
    "let",
    `    Source = #table(type table [Note = text], {{"BINARY load — see comments above for migration paths."}})`,
    "in",
    "    Source",
  ].join("\n");
  return {
    m,
    fidelity: "manual_review",
    reason: "binary_load_manual_review",
    parametersUsed: [],
  };
}

/**
 * Task #296 — per-prefix manual-rewrite guidance. Each block names the Qlik
 * semantics, the concrete Power Query / DAX rebuild recipe, and points at
 * the manual-rewrite playbook in docs/conversion-engine.md.
 */
const PREFIX_GUIDANCE: Record<TransformLoadPrefix, string[]> = {
  intervalmatch: [
    "// MANUAL REVIEW REQUIRED — INTERVALMATCH LOAD has no Power BI equivalent.",
    "// Qlik IntervalMatch joins each value to every interval that contains it",
    "// (a range join). Power Query merges are equality-only. Rewrite options:",
    "//   1. Inequality merge in Power Query: cross-join the value table to the",
    "//      interval table (Table.AddColumn + Table.ExpandTableColumn), then",
    "//      Table.SelectRows(each [Value] >= [Start] and [Value] <= [End]).",
    "//   2. DAX bridge: a calculated table via FILTER(CROSSJOIN(...)) with the",
    "//      same range predicate, or measure-level FILTER over the intervals.",
    "// Extended IntervalMatch (key fields) needs the keys in both sides of the",
    "// cross-join predicate as equality terms.",
  ],
  generic: [
    "// MANUAL REVIEW REQUIRED — GENERIC LOAD has no Power BI equivalent.",
    "// Qlik GENERIC pivots key/attribute/value rows into one table PER",
    "// attribute. Rebuild in Power Query: filter the source to one attribute",
    "// (Table.SelectRows), then Table.Pivot the value column — one query per",
    "// attribute — or keep the source long and pivot in a single query with",
    "// Table.Pivot(Table.Distinct(...)) if all attributes share a type.",
  ],
  hierarchy: [
    "// MANUAL REVIEW REQUIRED — HIERARCHY LOAD has no Power BI equivalent.",
    "// Qlik HIERARCHY expands an adjacent-nodes (parent/child) table into",
    "// level columns. Power BI's native pattern is DAX parent-child functions:",
    "//   Path      = PATH(Node[Id], Node[ParentId])",
    "//   Level1..N = PATHITEM([Path], N)  (one calculated column per depth)",
    "// Load the raw adjacent-nodes table as-is, then add the columns in DAX.",
  ],
  hierarchybelongsto: [
    "// MANUAL REVIEW REQUIRED — HIERARCHYBELONGSTO LOAD has no Power BI",
    "// equivalent. Qlik expands an adjacent-nodes table into an ancestor",
    "// bridge (every node × each of its ancestors). Rebuild options:",
    "//   1. DAX: PATH() on the base table + a bridge calculated table using",
    "//      PATHCONTAINS() (GENERATE over depths).",
    "//   2. Power Query: recursive self-merge expansion (List.Generate over",
    "//      parent hops) — works but is harder to maintain.",
  ],
  crosstable: [
    "// MANUAL REVIEW REQUIRED — CROSSTABLE LOAD needs a manual unpivot.",
    "// Qlik CROSSTABLE unpivots attribute columns into (attribute, value)",
    "// rows. Power Query has a first-class equivalent:",
    "//   Table.UnpivotOtherColumns(Source, {<qualifier columns>},",
    "//                             \"Attribute\", \"Value\")",
    "// The number of qualifier columns is the CrossTable() third argument",
    "// (default 1) — keep those columns fixed and unpivot the rest.",
  ],
};

/**
 * Task #296 — transform-load prefix manual-review emission. Mirrors
 * `emitBinaryManualReview`: explicit guidance comments + original statement
 * provenance + a one-row #table stub, `fidelity: "manual_review"` with a
 * per-prefix machine-readable reason. Never a silent drop.
 */
function emitTransformPrefixManualReview(stmt: ParsedLoadStatement): EmittedM {
  const prefix = stmt.loadPrefix!;
  const upper = prefix.toUpperCase();
  const args = stmt.loadPrefixArgs ? ` (${stmt.loadPrefixArgs})` : "";
  const provenance = commentBlock(stmt.rawScript);
  const m = [
    ...PREFIX_GUIDANCE[prefix],
    `// See docs/conversion-engine.md § "Manual rewrite playbook" for the full recipe.`,
    `// Original Qlik statement${args ? ` — prefix arguments:${args}` : ""} preserved below:`,
    provenance,
    "let",
    `    Source = #table(type table [Note = text], {{"${upper} LOAD — see comments above for the manual rewrite."}})`,
    "in",
    "    Source",
  ].join("\n");
  return {
    m,
    fidelity: "manual_review",
    reason: `${prefix}_load_unsupported`,
    parametersUsed: [],
  };
}

/**
 * Task #296 — INLINE table literal → real M. The data IS the statement, so
 * a well-formed literal converts losslessly to `Table.FromRows`. Values are
 * imported as text (Qlik INLINE has no type declarations); a comment points
 * the analyst at Table.TransformColumnTypes for numeric/date typing.
 */
function emitInlineTable(stmt: ParsedLoadStatement): EmittedM {
  const header = stmt.inlineHeader ?? [];
  const rows = stmt.inlineRows ?? [];
  if (header.length === 0) {
    return emitPlaceholder(stmt, "inline_table_unsupported: INLINE literal captured without a header row");
  }
  const colList = header.map((h) => `"${esc(h)}"`).join(", ");
  const rowsExpr =
    rows.length === 0
      ? "{}"
      : `{\n${rows.map((r) => `        {${r.map((v) => `"${esc(v)}"`).join(", ")}}`).join(",\n")}\n    }`;
  const lines = [
    "// INLINE table literal converted to a literal Power Query table.",
    "// Values are imported as text — add Table.TransformColumnTypes if",
    "// numeric/date typing is needed downstream.",
    "let",
    `    Source = Table.FromRows(${rowsExpr}, {${colList}})`,
  ];
  return assemble(lines, stmt, [], true, "Source", { fidelity: "real", note: "inline_table_literal" });
}

// ─── Task #440 — REST / custom-connector emission ───────────────────────────

/** Flatten to one comment-safe line (M honors NEL/LS/PS as line ends). */
function restOneLine(s: string): string {
  return s.replace(/[\r\n\u0085\u2028\u2029]+/g, " ");
}

interface RestBlocker {
  code: string;
  detail: string;
}

/**
 * Task #444 — a deterministic paging loop the emitter can generate. Only the
 * two styles with a precomputable request sequence qualify: `offset` (start
 * query parameter advancing by the page size) and `page` (page-number query
 * parameter advancing by 1). Cursor styles (next URL / next token), custom
 * (WITH CONNECTION-driven), and header-transported paging stay flagged.
 */
interface RestPaginationPlan {
  style: "offset" | "page";
  /** Query-parameter name that carries the offset / page number. */
  paramName: string;
  /** First offset / first page number. */
  start: number;
  /** Advance per request: page size for offset style, 1 for page style. */
  step: number;
  /** Query-parameter name carrying the page size (offset: required; page: optional). */
  sizeParamName?: string;
  /** Page size sent with every request (present iff sizeParamName is). */
  sizeValue?: number;
  /**
   * Data-indicator setting PROVEN to denote the row list itself (path equals
   * the SELECT's table path) — the empty-page stop is then the connector's
   * own termination check. Any other indicator path never reaches a plan.
   */
  indicator?: { key: string; value: string };
  /** `key=value` provenance of the connection settings the loop mirrors. */
  sourceKeys: string;
}
/**
 * The confident subset is ALL-of: CUSTOM CONNECT with the plain REST
 * provider, endpoint URL visible in the script, plain anonymous GET (no
 * credentials/headers/body/pagination), a root-level flat JSON or CSV
 * response, no WHERE, no non-trivial WITH CONNECTION, no computed fields.
 * Anything else returns blockers — each with a machine-readable code and a
 * human detail naming the specific evidence (endpoint, method, provider,
 * setting names). Details never carry credential or header VALUES.
 */
function collectRestBlockers(stmt: ParsedLoadStatement, meta: RestMeta): RestBlocker[] {
  const blockers: RestBlocker[] = [];
  const push = (code: string, detail: string) => blockers.push({ code, detail });

  // Shape first — a SQL-shaped SELECT on a REST connection makes the
  // format-level checks moot (and is exactly the statement class that used
  // to FABRICATE a Sql.Database query before #440).
  if (!meta.format) {
    push(
      "rest_select_shape_unrecognized",
      `the SELECT reads like database SQL${stmt.source.sourceTable ? ` (FROM ${stmt.source.sourceTable})` : ""}, but the connection is a REST/custom connector — if this is really a database connection, rename it to say so and re-run; nothing was fabricated`,
    );
  }

  if (meta.connectStatement === "lib") {
    push(
      "rest_endpoint_not_in_script",
      `REST settings (URL, auth, pagination) live in the Qlik connection object${stmt.source.connectionName ? ` "${stmt.source.connectionName}"` : ""} — not in the script${meta.withConnectionUrl ? `; the SELECT overrides the URL to ${meta.withConnectionUrl}, but auth/pagination remain unknown` : ""}. Open the connection in the Qlik data load editor to copy its settings`,
    );
  } else if (meta.connectStatement === "none") {
    push(
      "rest_endpoint_not_in_script",
      "no CONNECT statement precedes this SELECT in the analyzed script — the REST connection settings are unknown",
    );
  } else if (!meta.url) {
    push("rest_url_missing", "CUSTOM CONNECT string has no url= setting — endpoint unknown");
  }

  // Confidence needs POSITIVE provider evidence: only Provider=QvRestConnector
  // has the plain-HTTP semantics the emitted Web.Contents mirrors. A missing
  // Provider is not "probably REST" — an unknown custom connector can shape
  // requests/responses in ways the generated query would silently ignore.
  if (meta.connectStatement === "custom") {
    if (!meta.provider) {
      push(
        "rest_provider_missing",
        "CUSTOM CONNECT string names no Provider — without an explicit Provider=QvRestConnector there is no evidence of which connector (and which request semantics) produced this data, so no query is generated",
      );
    } else if (!/^QvRestConnector$/i.test(meta.provider)) {
      push(
        "rest_non_rest_provider",
        `connector provider is ${meta.provider}, not QvRestConnector — provider-specific semantics (e.g. Salesforce / SOAP object queries) need their own rebuild`,
      );
    }
  }
  if (meta.method && meta.method !== "GET") {
    push("rest_method_not_get", `HTTP method is ${meta.method} — only a plain GET converts safely`);
  }
  const authenticated =
    (meta.authSchema !== undefined && meta.authSchema !== "anonymous") || meta.hasCredentials;
  if (authenticated) {
    // Task #445 — name the exact credential-dialog choice per authSchema so
    // re-entering credentials is a checkbox, not a research task. The recipe
    // only ever names types and places; credential VALUES are never read.
    const schema =
      meta.authSchema && meta.authSchema !== "anonymous" ? meta.authSchema : undefined;
    push(
      "rest_authenticated",
      `the connection uses ${schema ? `${schema} authentication` : "stored credentials"} — ${restCredentialRecipe(schema)}; credential values are never copied here`,
    );
  }
  if (meta.headerKeys.length > 0) {
    // Task #445 — name the exact header(s) the user must re-create. Only
    // PROVABLY-safe leading names are parsed from the connection string (the
    // list may under-report; values are never captured), so the guidance
    // always points at the Qlik connection for the complete list.
    // On an otherwise-anonymous feed a custom header is how API-key auth
    // manifests, so spell out the Web API-vs-recreated-header choice.
    const namesKnown = meta.headerNames.length > 0;
    const evidence = namesKnown
      ? `${meta.headerNames.join(", ")} — configured via ${meta.headerKeys.join(", ")}; verify the complete header list in the Qlik connection`
      : `configured via ${meta.headerKeys.join(", ")}; the header names could not be read safely from the connection string, so copy them from the Qlik connection`;
    const example = namesKnown ? meta.headerNames[0] : "Header-Name";
    const apiKeyChoice = !authenticated
      ? `; if ${namesKnown ? meta.headerNames.join("/") : "a header"} carries an API key, either keep it as this re-created header with the value held in a report parameter (stored with the report, NOT the credential vault), or — only if the endpoint also accepts the key as a URL query parameter — rebuild with Web.Contents' ApiKeyName option and pick the Web API credential type in Power BI's Data source settings dialog so the key lives in the credential vault`
      : "";
    push(
      "rest_custom_headers",
      `custom request headers are configured (${evidence}) — re-create each header by name in the rebuilt query's Web.Contents Headers option, e.g. Web.Contents(url, [Headers=[#"${example}"="<value you re-enter>"]]); header values live in the Qlik connection and are never copied here${apiKeyChoice}`,
    );
  }
  // Task #444 — offset / page-number pagination with complete, URL-transported
  // companion settings converts to a real List.Generate loop (no blocker here);
  // every other configuration stays flagged, naming the style and exact keys.
  const pagination = assessRestPagination(meta);
  if (pagination.blockerDetail) {
    push("rest_pagination", pagination.blockerDetail);
  }
  if (meta.hasBody) {
    push("rest_body_present", "a request body is configured — the request is not a plain GET");
  }
  if (meta.keyFields.length > 0) {
    push(
      "rest_synthetic_keys",
      `the SELECT loads connector-generated key field${meta.keyFields.length > 1 ? "s" : ""} ${meta.keyFields.join(", ")} — Qlik synthesizes these surrogate values to associate REST parent/child tables and Web.Contents cannot reproduce them; if downstream loads or associations use the key, rebuild by expanding child records/lists inline (Table.ExpandRecordColumn / Table.ExpandListColumn) or add an index column as the join key`,
    );
  }
  if (meta.skipsCertValidation) {
    push(
      "rest_skips_cert_validation",
      "the Qlik connection disables TLS certificate validation (skipServerCertificateValidation) — Power BI's Web.Contents ALWAYS validates certificates and offers no bypass, so a converted query could fail to refresh against this endpoint; give the endpoint a certificate the refresh host trusts (or install its CA on the gateway machine), then rebuild",
    );
  }
  if (meta.exposesResponseHeaders) {
    push(
      "rest_response_headers",
      "the Qlik connection exposes HTTP response headers as loadable fields (allowResponseHeaders) — a Web.Contents body parse cannot read response headers, so verify none of the selected fields come from them before rebuilding",
    );
  }
  if (meta.unrecognizedKeys.length > 0) {
    push(
      "rest_unrecognized_setting",
      `connection settings the converter does not recognize: ${meta.unrecognizedKeys.join(", ")} — their meaning could change the request, so no guess is made`,
    );
  }
  if (meta.format === "xml") {
    push(
      "rest_xml_response",
      "XML response — Xml.Tables' element/attribute shaping rarely matches the Qlik connector's flattening; rebuild and verify column-by-column",
    );
  }
  if (meta.format === "json" || meta.format === "csv") {
    const root = meta.rootPath ?? [];
    const nestedJson =
      meta.format === "json" &&
      (root.length !== 1 || root[0].toLowerCase() !== "root" || meta.fkFields.length > 0);
    const nestedCsv = meta.format === "csv" && root.length !== 1;
    if (nestedJson || nestedCsv) {
      push(
        "rest_nested_structure",
        `the SELECT reads ${root.length > 0 ? `table path ${root.join(".")}` : "no named table"}${meta.fkFields.length > 0 ? ` with child-link fields ${meta.fkFields.join(", ")}` : ""} — nested/child tables need explicit Record/List expansion in Power Query`,
      );
    }
  }
  if (meta.responseType && meta.format && meta.responseType !== meta.format) {
    push(
      "rest_format_mismatch",
      `the connection declares responseType=${meta.responseType} but the SELECT reads FROM ${meta.format.toUpperCase()} — trusting either side would be a guess`,
    );
  }
  if (stmt.whereClause) {
    if (translateWhereToM(stmt.whereClause, "Source") === null) {
      push(
        "rest_where_clause",
        "WHERE on this REST SELECT cannot be translated exactly to Table.SelectRows",
      );
    }
  }
  if (meta.withConnectionKeywords && meta.withConnectionKeywords.length > 0) {
    push(
      "rest_with_connection",
      `WITH CONNECTION overrides ${meta.withConnectionKeywords.join(", ")} — request parameters/headers beyond a plain literal URL override`,
    );
  }
  const computed = stmt.fields.filter((f) => f.isComputed && !/^__(?:KEY|FK)_/i.test(f.alias));
  if (computed.length > 0) {
    push(
      "rest_select_expression",
      `computed expressions in the field list (${computed.map((f) => f.alias).join(", ")}) — the REST connector returns raw fields only, so the intent is unclear`,
    );
  }
  return blockers;
}

/**
 * Task #440 — REST/custom-connector dispatch. The confident subset becomes
 * real `Web.Contents` M; everything else becomes a manual-review block that
 * names the endpoint, method, and every specific blocker — never a bare
 * "custom connectors aren't supported" shrug, and never an approximation.
 */
function emitRestWeb(stmt: ParsedLoadStatement, reg: RegisteredSource): EmittedM {
  const meta = stmt.source.rest;
  if (!meta) {
    // Defensive — the parser always attaches RestMeta to kind "rest".
    return emitPlaceholder(stmt, "rest_meta_missing");
  }
  const blockers = collectRestBlockers(stmt, meta);
  if (blockers.length === 0 && !reg.urlParam) {
    // Defensive — blocker-free implies a script-visible URL, which register()
    // turns into a parameter. If that invariant ever breaks, flag honestly.
    blockers.push({ code: "rest_url_missing", detail: "endpoint parameter was not registered" });
  }
  if (blockers.length === 0) {
    // assessRestPagination is pure — re-derive the plan here rather than
    // threading it through the blocker pass. Blocker-free + paginationType
    // set implies the assessment produced a plan.
    return emitRestConfident(stmt, meta, reg.urlParam!, assessRestPagination(meta).plan);
  }
  return emitRestManualReview(stmt, meta, blockers, reg.urlParam);
}

function emitRestConfident(
  stmt: ParsedLoadStatement,
  meta: RestMeta,
  urlParam: string,
  paginationPlan?: RestPaginationPlan,
): EmittedM {
  const url = restOneLine(meta.withConnectionUrl ?? meta.url ?? "");
  // Synthetic __KEY_/__FK_ fields block confidence in collectRestBlockers —
  // connector-generated surrogate values can't be reproduced, and downstream
  // associations may depend on them — so no statement reaching this emitter
  // carries one. Fields project exactly as Qlik selected them; silently
  // dropping a column while claiming "real" would change the data model.
  const stmtForAssemble: ParsedLoadStatement = {
    ...stmt,
  };

  const header = [
    `// REST source — GET ${url} (anonymous, ${meta.format === "csv" ? "CSV" : "JSON"} response)`,
    `// converted to a live Web.Contents query. The endpoint is parameterized as`,
    `// ${urlParam} so it can be re-pointed without editing this query.`,
  ];

  // Mirror the connection's addMissingAsNull semantics exactly, for BOTH
  // response formats: true = null-fill missing fields; false/absent = the
  // Qlik load FAILS on a missing field, and the strict M defaults do too.
  // Approximating one with the other would silently change refresh behavior.
  const useNull = meta.addMissingAsNull === true;

  if (meta.format === "csv") {
    const delim = esc(meta.delimiter || ",");
    const promote = meta.hasHeader !== false;
    const willProject = !stmtForAssemble.selectAll && stmt.fields.length > 0;
    const lines = [...header];
    if (willProject) {
      lines.push(
        useNull
          ? "// addMissingAsNull=true carried over: a selected column missing from the feed loads as null."
          : "// Strict column matching (addMissingAsNull is off in the Qlik connection): a selected column missing from the feed fails the refresh loudly — same as the Qlik load.",
      );
    }
    lines.push(
      "let",
      `    Source = Csv.Document(Web.Contents(#"${urlParam}"), [Delimiter="${delim}", Encoding=65001, QuoteStyle=QuoteStyle.Csv])`,
    );
    if (promote) lines.push("    , Promoted = Table.PromoteHeaders(Source, [PromoteAllScalars=true])");
    return assemble(
      lines,
      stmtForAssemble,
      [urlParam],
      true,
      promote ? "Promoted" : "Source",
      { fidelity: "real", note: "rest_web_contents" },
      useNull,
    );
  }

  // JSON. The Qlik connector accepts both a top-level array and a single
  // top-level object (one row); mirror that so either shape loads.
  const explicitCols =
    !stmtForAssemble.selectAll && stmt.fields.length > 0 && stmt.fields.every((f) => !f.isComputed)
      ? uniqueRestInputFieldNames(stmt, "rest").map(encodeMTextLiteral).join(", ")
      : null;
  const missingField = useNull ? ", MissingField.UseNull" : "";

  if (paginationPlan) {
    // Task #444 — offset / page-number pagination as a real List.Generate
    // loop. JSON only: assessRestPagination flags CSV+pagination combos, so a
    // plan never coexists with the CSV branch above. The loop is the canonical
    // Power Query paging pattern: state record carries the next position and
    // the fetched rows; `[Field]` inside the `each` reads the PREVIOUS state,
    // bare sibling identifiers read the NEW one.
    const plan = paginationPlan;
    const argName = plan.style === "offset" ? "start" : "page";
    const stateName = plan.style === "offset" ? "Start" : "Page";
    const advance = `[${stateName}] + ${plan.style === "offset" ? "PageSize" : "1"}`;
    // Offset advances by the page size, so it always binds PageSize; page
    // style binds it only when a page-size parameter rides the request.
    const pageSizeBinding = plan.style === "offset" ? plan.step : plan.sizeValue;
    const queryParts = [`#"${esc(plan.paramName)}" = Text.From(${argName})`];
    if (plan.sizeParamName) {
      queryParts.push(`#"${esc(plan.sizeParamName)}" = Text.From(PageSize)`);
    }
    const lines = [
      `// REST source — GET ${url} (anonymous, JSON response, ${plan.style === "offset" ? "offset" : "page-number"} pagination)`,
      `// converted to a live List.Generate paging loop over Web.Contents. The endpoint`,
      `// is parameterized as ${urlParam} so it can be re-pointed without editing this query.`,
      `// Paging mirrors the Qlik connection settings (${plan.sourceKeys}):`,
      `// "${plan.paramName}" starts at ${plan.start} and advances by ${plan.step} per request${plan.sizeParamName ? `; "${plan.sizeParamName}"=${plan.sizeValue} is sent with every request` : ""}.`,
      ...(plan.indicator
        ? [
            "// The loop stops at the first empty page — the connection's data-indicator",
            `// termination (${plan.indicator.key}=${plan.indicator.value}) checks that same row list.`,
          ]
        : ["// The loop stops at the first empty page (the feed's rows are exhausted)."]),
    ];
    if (explicitCols) {
      lines.push(
        useNull
          ? "// addMissingAsNull=true carried over: a record missing a selected field loads it as null."
          : "// Strict field matching (addMissingAsNull is off in the Qlik connection): a record missing a selected field fails the refresh loudly — same as the Qlik load.",
      );
    } else {
      lines.push("// Column set derives from the first record — add an explicit column list if the feed is ragged.");
    }
    lines.push("let");
    if (pageSizeBinding !== undefined) {
      lines.push(`    PageSize = ${pageSizeBinding},`);
    }
    lines.push(
      `    FetchPage = (${argName} as number) =>`,
      `        let Raw = Json.Document(Web.Contents(#"${urlParam}", [Query = [${queryParts.join(", ")}]]))`,
      `        in if Raw = null then {} else if Value.Is(Raw, type list) then Raw else {Raw},`,
      "    Pages = List.Generate(",
      `        () => [${stateName} = ${plan.start}, Rows = FetchPage(${stateName})],`,
      "        each List.Count([Rows]) > 0,",
      `        each [${stateName} = ${advance}, Rows = FetchPage(${stateName})],`,
      "        each [Rows]",
      "    ),",
      "    AllRows = List.Combine(Pages),",
      explicitCols
        ? `    AsTable = Table.FromRecords(AllRows, {${explicitCols}}${missingField})`
        : "    AsTable = Table.FromRecords(AllRows)",
    );
    return assemble(lines, stmtForAssemble, [urlParam], true, "AsTable", {
      fidelity: "real",
      note: "rest_web_contents_paginated",
    }, useNull);
  }

  const lines = [...header];
  if (explicitCols) {
    lines.push(
      useNull
        ? "// addMissingAsNull=true carried over: a record missing a selected field loads it as null."
        : "// Strict field matching (addMissingAsNull is off in the Qlik connection): a record missing a selected field fails the refresh loudly — same as the Qlik load.",
    );
  } else {
    lines.push("// Column set derives from the first record — add an explicit column list if the feed is ragged.");
  }
  lines.push(
    "let",
    `    Source = Json.Document(Web.Contents(#"${urlParam}")),`,
    explicitCols
      ? `    AsTable = if Value.Is(Source, type list) then Table.FromRecords(Source, {${explicitCols}}${missingField}) else Table.FromRecords({Source}, {${explicitCols}}${missingField})`
      : `    AsTable = if Value.Is(Source, type list) then Table.FromRecords(Source) else Table.FromRecords({Source})`,
  );
  return assemble(lines, stmtForAssemble, [urlParam], true, "AsTable", {
    fidelity: "real",
    note: "rest_web_contents",
  }, useNull);
}

function emitRestManualReview(
  stmt: ParsedLoadStatement,
  meta: RestMeta,
  blockers: RestBlocker[],
  urlParam?: string,
): EmittedM {
  const url = meta.withConnectionUrl ?? meta.url;
  const method = meta.method ?? "GET";
  const endpointLines = url
    ? [`// Endpoint: ${method} ${restOneLine(url)}`]
    : meta.connectStatement === "lib"
      ? [
          `// Endpoint: not visible in the script — URL/auth/pagination live in the Qlik`,
          `// connection object${stmt.source.connectionName ? ` "${restOneLine(stmt.source.connectionName)}"` : ""} (Qlik data load editor → connections).`,
        ]
      : ["// Endpoint: unknown — no CONNECT statement precedes this SELECT in the script."];

  const recipeRef = urlParam ? `#"${urlParam}"` : url ? `"${esc(restOneLine(url))}"` : `"https://<endpoint>"`;
  const recipe =
    meta.format === "csv"
      ? `//   let Source = Csv.Document(Web.Contents(${recipeRef}), [Delimiter="${esc(meta.delimiter || ",")}", Encoding=65001]) in Table.PromoteHeaders(Source)`
      : meta.format === "xml"
        ? `//   let Source = Xml.Tables(Web.Contents(${recipeRef})) in Source`
        : `//   let Source = Json.Document(Web.Contents(${recipeRef})) in Table.FromRecords(if Value.Is(Source, type list) then Source else {Source})`;

  const m = [
    "// MANUAL REVIEW REQUIRED — REST/API load was NOT auto-converted.",
    "// Auto-conversion covers only plain anonymous GET endpoints returning flat",
    "// JSON or CSV. This statement fell outside that safe subset:",
    ...blockers.map((b) => `//   - ${b.code}: ${restOneLine(b.detail)}`),
    ...endpointLines,
    ...(meta.provider ? [`// Connector provider: ${restOneLine(meta.provider)}`] : []),
    "// Rebuild starting point (paste into Advanced Editor, then add auth/paging/expansion as flagged above):",
    recipe,
    "// Original Qlik statement preserved below:",
    commentBlock(stmt.rawScript),
    "let",
    `    Source = #table(type table [Note = text], {{"REST/API load — see comments above for the rebuild recipe."}})`,
    "in",
    "    Source",
  ].join("\n");
  return {
    m,
    fidelity: "manual_review",
    reason: blockers.map((b) => b.code).join("+"),
    parametersUsed: urlParam ? [urlParam] : [],
  };
}

/**
 * CONCATENATE wrapper — Qlik's `CONCATENATE (Target) LOAD ...` appends rows
 * to an existing table. Power Query equivalent is `Table.Combine({a, b})`
 * declared on the *target* query; the cleanest emission is to keep this
 * statement as a standalone query (so its source binding is reusable) and
 * surface a `// CONCATENATE INTO:` annotation telling the analyst exactly
 * how to combine on the target's side. Implicit concatenate (Qlik resolves
 * by field-set match) cannot be auto-bound — annotated as such.
 */
function wrapConcatenate(base: EmittedM, target: string, currentTable: string): EmittedM {
  // Implicit concatenate (Qlik resolves by field-set match across the model)
  // cannot be auto-bound — there is no target identity at emit time. Annotate
  // and pass through; analyst combines on the target side once identified.
  if (target === "<implicit>") {
    const note = [
      `// CONCATENATE (implicit) — Qlik appended this to whichever existing`,
      `// table shared the field set. Power Query has no equivalent of`,
      `// implicit-by-shape concatenation. Combine manually on the target side`,
      `// once you've identified it (see other LOAD statements with the same`,
      `// field list).`,
      `// REFERENCE: Table.Combine({<TargetTable>, <thisQuery>}) on the target query.`,
    ].join("\n");
    return {
      ...base,
      m: `${note}\n${base.m}`,
      fidelity: base.fidelity === "placeholder" ? "placeholder" : "manual_review",
      reason: appendReason(base.reason, "implicit_concatenation_unmaterialized"),
    };
  }
  if (target === currentTable) {
    return {
      ...base,
      m: [
        "// MANUAL REVIEW REQUIRED — CONCATENATE target resolves to the current query.",
        "// Binding it would create a self-reference cycle, so no combine step was emitted.",
        base.m,
      ].join("\n"),
      fidelity: base.fidelity === "placeholder" ? "placeholder" : "manual_review",
      reason: appendReason(base.reason, "concatenate_external_query_self_reference"),
    };
  }
  // Explicit CONCATENATE INTO <target> — emit a REAL M Table.Combine step so
  // the resulting query is the appended union (executable, not just an
  // annotation). Schema reconciliation: Power Query's Table.Combine takes the
  // union of columns and fills missing ones with null — same row-additive
  // semantics as Qlik's CONCATENATE. Mismatched columns surface as nulls
  // rather than failing loudly; we annotate the analyst with a reconciliation
  // pointer so column drift is investigated rather than silently absorbed.
  const lines = base.m.split("\n");
  const inIdx = lines.findIndex((l) => /^in\s*$/.test(l.trim()));
  if (inIdx <= 0) {
    return {
      ...base,
      fidelity: base.fidelity === "placeholder" ? "placeholder" : "manual_review",
      reason: appendReason(base.reason, "explicit_concatenation_unmaterialized"),
    };
  }
  const lastStep = lines[inIdx + 1]?.trim() ?? "Source";
  const header = [
    `// CONCATENATE INTO ${target} — appends this query's rows to the existing`,
    `// "${target}" query via Table.Combine. Schema reconciliation note:`,
    `// Table.Combine takes the column union and fills missing columns with`,
    `// null on either side. Verify "${target}" column list matches before`,
    `// taking the result downstream.`,
  ].join("\n");
  const beforeIn = lines.slice(0, inIdx);
  const combineStep = `    , Combined = Table.Combine({${externalQueryReference(target)}, ${lastStep}})`;
  const merged = [header, ...beforeIn, combineStep, "in", "    Combined"].join("\n");
  return {
    ...base,
    m: merged,
    reason: appendReason(base.reason, "concatenate_into"),
  };
}

function appendReason(inner: string | undefined, wrapper: string): string {
  return inner ? `${inner}+${wrapper}` : wrapper;
}

/** Resolve another query from M's shared environment, never lexical locals. */
function externalQueryReference(exactName: string): string {
  return `Record.Field(#shared, ${encodeMTextLiteral(exactName)})`;
}

function emitPlaceholder(stmt: ParsedLoadStatement, reason: string): EmittedM {
  const provenance = commentBlock(stmt.rawScript);
  const m = [
    `// TODO(analyst): real Power Query connector could not be inferred (${reason}).`,
    "// Original Qlik LOAD preserved below for manual reconstruction:",
    provenance,
    "let",
    `    Source = #table(type table [Note = text], {{"Replace this placeholder with a real source binding."}})`,
    "in",
    "    Source",
  ].join("\n");
  return { m, fidelity: "placeholder", reason, parametersUsed: [] };
}

// ─── M assembly helpers ─────────────────────────────────────────────────────

function assemble(
  letBody: string[],
  stmt: ParsedLoadStatement,
  parametersUsed: string[],
  applySelectAndCast: boolean,
  startStep = "Navigation",
  override?: { fidelity: Fidelity; note?: string },
  // Task #440: REST loads with addMissingAsNull=true null-fill missing
  // fields in Qlik; the projection must mirror that instead of the strict
  // default (which fails the refresh). Everyone else keeps strict.
  projectionUseNull = false,
): EmittedM {
  let lastStep = startStep;
  const steps = [...letBody];
  let whereUntranslated = false;

  // WHERE runs FIRST — Qlik evaluates WHERE against source records during
  // load, before aliasing, so the predicate references *source* column
  // names and may use columns the field list doesn't keep. Filtering before
  // projection/rename keeps both properties intact (Task #20; previously
  // the filter ran last, which broke when a predicate referenced a renamed
  // or un-projected column).
  if (stmt.whereClause && applySelectAndCast) {
    // Some emitters (SharePoint) already use a `Filtered` step for file
    // selection — a duplicate variable name would be invalid M.
    const filterStep = steps.some((l) => /^\s*,?\s*Filtered\s*=/.test(l)) ? "WhereFiltered" : "Filtered";
    const translated = translateWhereToM(stmt.whereClause, lastStep);
    if (translated) {
      steps.push(`    , ${filterStep} = ${translated}`);
      lastStep = filterStep;
    } else {
      // Couldn't safely translate — surface the original predicate as a
      // comment + TODO so the analyst knows to translate it manually rather
      // than ship a silently-missing filter.
      steps.push(`    // Original WHERE: ${stmt.whereClause.replace(/\n/g, " ")}`);
      steps.push(`    // TODO(analyst): translate to Table.SelectRows(${lastStep}, each ...) — rows are UNFILTERED until then.`);
      whereUntranslated = true;
    }
  }

  if (applySelectAndCast && !stmt.selectAll && stmt.fields.length > 0) {
    const projectionContext = projectionContextForStatement(stmt);
    const projection = projectionContext === "sql"
      ? projectFields(stmt.fields, lastStep, projectionContext, projectionUseNull)
      : buildRecordProjection(stmt.fields, lastStep, projectionContext, projectionUseNull);
    if (projection) {
      steps.push(`    , ${projection.step} = ${projection.expr}`);
      lastStep = projection.step;
    }
    const renames = projectionContext === "sql"
      ? renameFields(stmt.fields, lastStep, projectionContext)
      : null;
    if (renames) {
      steps.push(`    , ${renames.step} = ${renames.expr}`);
      lastStep = renames.step;
    }
    const casts = castFields(stmt.fields, lastStep);
    if (casts) {
      steps.push(`    , ${casts.step} = ${casts.expr}`);
      lastStep = casts.step;
    }
  }

  const m = [...steps, "in", `    ${lastStep}`].join("\n");
  // Honesty rule (Task #20): an untranslated WHERE means the emitted query
  // returns a SUPERSET of the Qlik table's rows. Claiming `real` fidelity
  // would hide a semantic gap, so demote to manual_review — unless the
  // emission is already a placeholder (fake data is a stronger disclosure
  // than a missing filter on fake data).
  let fidelity = override?.fidelity ?? "real";
  let reason = override?.note;
  if (whereUntranslated && fidelity === "real") {
    fidelity = "manual_review";
    reason = "where_untranslated";
  }
  return {
    m,
    fidelity,
    reason,
    parametersUsed,
  };
}

function projectFields(
  fields: ParsedField[],
  prev: string,
  context: ProjectionContext,
  useNull = false,
): { step: string; expr: string } | null {
  const cols = fields
    .filter((field) =>
      isNavigationProjectionField(field, context) || field.projectionKind === "qlik_literal"
    )
    .map((field) =>
      field.projectionKind === "qlik_literal" ? field.alias : sourceColName(field, context)
    );
  if (cols.length === 0) return null;
  const list = cols.map((c) => `"${esc(c)}"`).join(", ");
  return {
    step: "Selected",
    expr: `Table.SelectColumns(${prev}, {${list}}${useNull ? ", MissingField.UseNull" : ""})`,
  };
}

function buildRecordProjection(
  fields: ParsedField[],
  prev: string,
  context: "qlik" | "rest",
  useNull: boolean,
): { step: string; expr: string } | null {
  if (fields.length === 0) return null;
  const values = fields.map((field) => {
    if (field.projectionKind === "qlik_literal") {
      return qlikLiteralToM(decodeQlikLiteral(field.source)!);
    }
    const source = encodeMTextLiteral(sourceColName(field, context));
    return useNull
      ? `Record.FieldOrDefault(row, ${source}, null)`
      : `Record.Field(row, ${source})`;
  });
  const record = fields
    .map((field, index) => `#"${esc(field.alias)}" = ${values[index]}`)
    .join(", ");
  const type = fields.map((field) => `#"${esc(field.alias)}" = any`).join(", ");
  return {
    step: "Projected",
    expr: `Table.FromRecords(List.Transform(Table.ToRecords(${prev}), (row) => [${record}]), type table [${type}])`,
  };
}

function renameFields(
  fields: ParsedField[],
  prev: string,
  context: ProjectionContext,
): { step: string; expr: string } | null {
  const renames = fields
    .filter((f) =>
      isNavigationProjectionField(f, context) && sourceColName(f, context) !== f.alias
    )
    .map((f) => `{"${esc(sourceColName(f, context))}", "${esc(f.alias)}"}`);
  if (renames.length === 0) return null;
  return { step: "Renamed", expr: `Table.RenameColumns(${prev}, {${renames.join(", ")}})` };
}

function castFields(
  fields: ParsedField[],
  prev: string,
): { step: string; expr: string } | null {
  const casts = fields
    .filter((f) => f.castTo)
    .map((f) => `{"${esc(f.alias)}", ${castToM(f.castTo!)}}`);
  if (casts.length === 0) return null;
  return { step: "Typed", expr: `Table.TransformColumnTypes(${prev}, {${casts.join(", ")}})` };
}

function isNavigationProjectionField(
  field: ParsedField,
  context: ProjectionContext,
): boolean {
  if ((field.projectionKind ?? classifyProjection(field.source, context)) !== "direct_reference") {
    return false;
  }
  return context !== "sql" || decodeDirectProjectionIdentifier(field.source) !== undefined;
}

function sourceColName(f: ParsedField, context: ProjectionContext): string {
  // Qlik/REST dotted names are one exact physical field. Only SQL treats dots
  // as qualification syntax.
  return context === "sql"
    ? decodeDirectProjectionIdentifier(f.source) ?? cleanIdent(f.source)
    : decodeDirectProjectionReference(f.source)?.join(".") ?? cleanIdent(f.source);
}

/** Exact, first-seen physical input schema; output aliases never duplicate it. */
function uniquePhysicalFieldNames(fields: ParsedField[], context: ProjectionContext): string[] {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const field of fields) {
    const name = sourceColName(field, context);
    if (!seen.has(name)) {
      seen.add(name);
      names.push(name);
    }
  }
  return names;
}

/** Selected physical fields plus exact WHERE dependencies, first-seen once. */
function uniqueRestInputFieldNames(
  stmt: ParsedLoadStatement,
  context: ProjectionContext,
): string[] {
  const names = uniquePhysicalFieldNames(stmt.fields, context);
  const seen = new Set(names);
  const tokens = stmt.whereClause ? tokenizeWhere(stmt.whereClause.trim().replace(/;$/, "")) : null;
  for (const token of tokens ?? []) {
    if (token.t === "ident" && !seen.has(token.v)) {
      seen.add(token.v);
      names.push(token.v);
    }
  }
  return names;
}

function projectionContextForStatement(stmt: ParsedLoadStatement): ProjectionContext {
  if (stmt.source.kind === "rest") return "rest";
  if (["sql_server", "postgres", "mysql", "oracle", "odbc"].includes(stmt.source.kind)) {
    return "sql";
  }
  return "qlik";
}

function validateProjectionCapability(
  fields: ParsedField[],
  context: ProjectionContext,
): string | undefined {
  const outputs = new Set<string>();
  for (const field of fields) {
    if (field.projectionKind === "wildcard") continue;
    if (outputs.has(field.alias)) return `projection_output_collision:${field.alias}`;
    outputs.add(field.alias);
    if (context === "sql") continue;
    if (field.projectionKind === "direct_reference") continue;
    if (context === "qlik" && field.projectionKind === "qlik_literal" && decodeQlikLiteral(field.source)) {
      continue;
    }
    return `${context}_projection_expression_unsupported:${field.alias}`;
  }
  return undefined;
}

function qlikLiteralToM(literal: NonNullable<ReturnType<typeof decodeQlikLiteral>>): string {
  switch (literal.kind) {
    case "text":
      return encodeMTextLiteral(literal.value);
    case "number":
      return literal.value;
    case "boolean":
      return literal.value ? "true" : "false";
    case "null":
      return "null";
  }
}

function castToM(cast: NonNullable<ParsedField["castTo"]>): string {
  switch (cast) {
    case "text":
      return "type text";
    case "number":
      return "type number";
    case "date":
      return "type date";
    case "datetime":
      return "type datetime";
  }
}

/**
 * Translate a bounded subset of Qlik/SQL WHERE predicates into a Power Query
 * `Table.SelectRows(prev, each <expr>)` filter (Task #20).
 *
 * Grammar (keywords case-insensitive):
 *   expr    := and ( OR and )*
 *   and     := unary ( AND unary )*
 *   unary   := NOT [ '(' ] term [ ')' ] | '(' expr ')' | term
 *   term    := ident op literal              op ∈ {=, <>, !=, <, <=, >, >=}
 *            | ident IS [NOT] NULL
 *            | ident [NOT] IN '(' literal (',' literal)* ')'
 *            | MATCH '(' ident (',' literal)+ ')'       — case-sensitive
 *            | MIXMATCH '(' ident (',' literal)+ ')'    — case-insensitive
 *   ident   := [bracketed] | "quoted" | bare word
 *   literal := number | 'single-quoted string' | NULL
 *
 * Everything else — LIKE / BETWEEN / wildmatch (wildcards) / arithmetic /
 * unknown or nested function calls / date functions / `$(...)` expansions /
 * set-analysis braces / NOT over a compound group / comparisons against a
 * bare NULL literal — returns null, and the caller ships the original
 * predicate as a TODO comment plus a manual_review demotion. Better an
 * obvious, disclosed gap than a silently-wrong filter.
 *
 * Semantics notes:
 * - `match()` → `List.Contains({...}, [F])`: M's default text equality is
 *   ordinal (case-sensitive), matching Qlik `match`. `mixmatch()` adds
 *   `Comparer.OrdinalIgnoreCase` (text literals only — the comparer is
 *   undefined over numbers). NULL is rejected inside IN/match lists: SQL
 *   `IN (NULL)` never matches, but `List.Contains({null}, …)` WOULD, so
 *   translating it would flip row semantics.
 * - M equality is total (`null = null` is true), so `IS NULL` maps to
 *   `= null`. Ordering comparisons against null yield null, which
 *   `Table.SelectRows` drops — same convention as Qlik/SQL, where unknowns
 *   fail comparison filters.
 * - SQL/Qlik three-valued logic excludes null-valued rows from `<>` filters
 *   and from every negated predicate, but M returns a hard `true` in those
 *   spots (`null <> 5` is true; `not List.Contains({…}, null)` is true). So
 *   every `<>` term, `NOT IN`, and `NOT`-negated term carries an explicit
 *   `[F] <> null and …` guard, and prefix NOT is restricted to a single
 *   term — negating a compound group can't be guarded locally, so it
 *   demotes to manual review instead of silently widening the row set.
 *   (`= NULL` / `<> NULL` comparisons are rejected too: they never match a
 *   row under SQL/Qlik semantics, so translating them would either ship a
 *   filter that matches nothing or, in M's total equality, an IS-NULL test
 *   the analyst didn't write.)
 * - Output preserves source token order. `and`-over-`or` precedence is
 *   identical in Qlik, SQL, and M, so no synthetic parentheses are added
 *   beyond the ones the analyst wrote (kept verbatim) and around NOT
 *   operands (required: M's unary `not` binds tighter than comparisons).
 */
export function translateWhereToM(where: string, prev: string): string | null {
  const cleaned = where.trim().replace(/;$/, "").trim();
  if (!cleaned) return null;
  // Set-analysis braces / dollar-expansions can never be plain row predicates.
  if (/[{}]|\$\(/.test(cleaned)) return null;
  const tokens = tokenizeWhere(cleaned);
  if (!tokens) return null;
  const st: WhereParseState = { tokens, pos: 0 };
  const expr = parseWhereOr(st);
  if (!expr || st.pos !== tokens.length) return null;
  return `Table.SelectRows(${prev}, each ${expr})`;
}

type WhereKeyword = "AND" | "OR" | "NOT" | "IN" | "IS" | "MATCH" | "MIXMATCH";

type WhereToken =
  | { t: "lparen" | "rparen" | "comma" }
  | { t: "op"; v: string }
  | { t: "kw"; v: WhereKeyword }
  | { t: "ident"; v: string }
  /** `v` is the literal already rendered as M source; `str` marks text literals. */
  | { t: "lit"; v: string; str: boolean };

type WhereParseState = { tokens: WhereToken[]; pos: number };

const WHERE_KEYWORDS = new Set<string>(["AND", "OR", "NOT", "IN", "IS", "MATCH", "MIXMATCH"]);

function tokenizeWhere(s: string): WhereToken[] | null {
  const out: WhereToken[] = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === "(") { out.push({ t: "lparen" }); i++; continue; }
    if (c === ")") { out.push({ t: "rparen" }); i++; continue; }
    if (c === ",") { out.push({ t: "comma" }); i++; continue; }
    if (c === "[") {
      const end = s.indexOf("]", i + 1);
      if (end < 0) return null;
      out.push({ t: "ident", v: s.slice(i + 1, end) });
      i = end + 1;
      continue;
    }
    if (c === '"') {
      const end = s.indexOf('"', i + 1);
      if (end < 0) return null;
      out.push({ t: "ident", v: s.slice(i + 1, end) });
      i = end + 1;
      continue;
    }
    if (c === "'") {
      // Single-quoted string literal with '' escaping.
      let j = i + 1;
      let val = "";
      for (;;) {
        if (j >= s.length) return null; // unterminated
        if (s[j] === "'") {
          if (s[j + 1] === "'") { val += "'"; j += 2; continue; }
          break;
        }
        val += s[j];
        j++;
      }
      out.push({ t: "lit", v: encodeMTextLiteral(val), str: true });
      i = j + 1;
      continue;
    }
    const op = /^(<>|!=|<=|>=|=|<|>)/.exec(s.slice(i));
    if (op) {
      out.push({ t: "op", v: op[1] === "!=" ? "<>" : op[1] });
      i += op[1].length;
      continue;
    }
    const num = /^-?\d+(\.\d+)?/.exec(s.slice(i));
    if (num) {
      out.push({ t: "lit", v: num[0], str: false });
      i += num[0].length;
      continue;
    }
    const word = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(s.slice(i));
    if (word) {
      const upper = word[0].toUpperCase();
      if (upper === "NULL") out.push({ t: "lit", v: "null", str: false });
      else if (WHERE_KEYWORDS.has(upper)) out.push({ t: "kw", v: upper as WhereKeyword });
      else out.push({ t: "ident", v: word[0] });
      i += word[0].length;
      continue;
    }
    // Unknown character (%, *, +, &, …) — outside the supported grammar.
    return null;
  }
  return out.length ? out : null;
}

function peekWhereTok(st: WhereParseState): WhereToken | undefined {
  return st.tokens[st.pos];
}

function isWhereKw(tok: WhereToken | undefined, v: WhereKeyword): boolean {
  return tok?.t === "kw" && tok.v === v;
}

function parseWhereOr(st: WhereParseState): string | null {
  const first = parseWhereAnd(st);
  if (!first) return null;
  const parts = [first];
  while (isWhereKw(peekWhereTok(st), "OR")) {
    st.pos++;
    const next = parseWhereAnd(st);
    if (!next) return null;
    parts.push(next);
  }
  return parts.join(" or ");
}

function parseWhereAnd(st: WhereParseState): string | null {
  const first = parseWhereUnary(st);
  if (!first) return null;
  const parts = [first];
  while (isWhereKw(peekWhereTok(st), "AND")) {
    st.pos++;
    const next = parseWhereUnary(st);
    if (!next) return null;
    parts.push(next);
  }
  return parts.join(" and ");
}

function parseWhereUnary(st: WhereParseState): string | null {
  const tok = peekWhereTok(st);
  if (isWhereKw(tok, "NOT")) {
    // `NOT IN` belongs to the term parser (`ident NOT IN (...)`) — a NOT
    // here is prefix negation. Its operand is restricted to a SINGLE term
    // (optionally parenthesized): M's `=` / `List.Contains` return a hard
    // `false` for null-valued fields, so `not (…)` over a compound group
    // would turn that into `true` and silently include rows that Qlik/SQL
    // three-valued logic excludes. A compound operand is rejected instead —
    // the predicate ships as a TODO comment plus manual_review demotion.
    st.pos++;
    let parens = false;
    if (peekWhereTok(st)?.t === "lparen") {
      parens = true;
      st.pos++;
    }
    const term = parseWhereTerm(st);
    if (!term) return null;
    if (parens) {
      if (peekWhereTok(st)?.t !== "rparen") return null;
      st.pos++;
    }
    // `NOT (x NOT IN (…))` — the pre-guarded NOT-IN rendering does not
    // compose under another negation; reject rather than emit wrong rows.
    if (term.negatedMembership) return null;
    // Null tests negate exactly under M's total equality — no guard needed:
    // `not ([F] = null)` is precisely IS NOT NULL.
    if (term.isNullTest) return `not (${term.raw})`;
    // The `<> null` guard replicates SQL/Qlik three-valued logic: a
    // null-valued field fails both the original predicate and its negation.
    // (M's `and` short-circuits, so the guard also protects the negation
    // from null-propagation quirks. Unary `not` binds tighter than
    // comparisons — the operand is always parenthesized.)
    return `(${term.field} <> null and not (${term.raw}))`;
  }
  if (tok?.t === "lparen") {
    st.pos++;
    const inner = parseWhereOr(st);
    if (!inner) return null;
    if (peekWhereTok(st)?.t !== "rparen") return null;
    st.pos++;
    return `(${inner})`;
  }
  const term = parseWhereTerm(st);
  if (!term) return null;
  // `<>` diverges from SQL even unnegated: M's total inequality makes
  // `null <> 5` TRUE, where SQL/Qlik exclude the row. Guard it.
  return term.needsPositiveGuard
    ? `(${term.field} <> null and ${term.raw})`
    : term.raw;
}

/**
 * A parsed atomic predicate. `raw` is the UNGUARDED M rendering; the unary
 * layer picks the null guard per context: `<>` needs one even unnegated
 * (`needsPositiveGuard`), every negated term needs one, IS [NOT] NULL is
 * exempt (`isNullTest` — null-testing is the point), and NOT IN ships
 * pre-guarded (`negatedMembership`) and refuses to compose under prefix NOT.
 */
type WhereTermResult = {
  raw: string;
  field: string;
  needsPositiveGuard: boolean;
  isNullTest: boolean;
  negatedMembership: boolean;
};

function whereTerm(raw: string, field: string, flags?: Partial<WhereTermResult>): WhereTermResult {
  return {
    raw,
    field,
    needsPositiveGuard: false,
    isNullTest: false,
    negatedMembership: false,
    ...flags,
  };
}

function parseWhereTerm(st: WhereParseState): WhereTermResult | null {
  const tok = peekWhereTok(st);
  // match(Field, lit, ...) / mixmatch(Field, lit, ...)
  if (tok?.t === "kw" && (tok.v === "MATCH" || tok.v === "MIXMATCH")) {
    const insensitive = tok.v === "MIXMATCH";
    if (st.tokens[st.pos + 1]?.t !== "lparen") return null;
    st.pos += 2;
    const identTok = peekWhereTok(st);
    if (identTok?.t !== "ident") return null;
    st.pos++;
    const lits: string[] = [];
    while (peekWhereTok(st)?.t === "comma") {
      st.pos++;
      const lit = peekWhereTok(st);
      if (lit?.t !== "lit" || lit.v === "null") return null;
      if (insensitive && !lit.str) return null; // comparer is text-only
      lits.push(lit.v);
      st.pos++;
    }
    if (lits.length === 0 || peekWhereTok(st)?.t !== "rparen") return null;
    st.pos++;
    const field = wrapWhereIdent(identTok.v);
    const raw = insensitive
      ? `List.Contains({${lits.join(", ")}}, ${field}, Comparer.OrdinalIgnoreCase)`
      : `List.Contains({${lits.join(", ")}}, ${field})`;
    return whereTerm(raw, field);
  }
  if (tok?.t !== "ident") return null;
  st.pos++;
  const field = wrapWhereIdent(tok.v);
  const next = peekWhereTok(st);
  // Field IS [NOT] NULL
  if (isWhereKw(next, "IS")) {
    st.pos++;
    let negated = false;
    if (isWhereKw(peekWhereTok(st), "NOT")) {
      negated = true;
      st.pos++;
    }
    const nul = peekWhereTok(st);
    if (nul?.t !== "lit" || nul.v !== "null") return null;
    st.pos++;
    return whereTerm(`${field} ${negated ? "<>" : "="} null`, field, { isNullTest: true });
  }
  // Field [NOT] IN (lit, ...)
  let notIn = false;
  if (isWhereKw(peekWhereTok(st), "NOT")) {
    if (!isWhereKw(st.tokens[st.pos + 1], "IN")) return null;
    notIn = true;
    st.pos++;
  }
  if (isWhereKw(peekWhereTok(st), "IN")) {
    st.pos++;
    if (peekWhereTok(st)?.t !== "lparen") return null;
    st.pos++;
    const lits: string[] = [];
    for (;;) {
      const lit = peekWhereTok(st);
      if (lit?.t !== "lit" || lit.v === "null") return null;
      lits.push(lit.v);
      st.pos++;
      if (peekWhereTok(st)?.t === "comma") {
        st.pos++;
        continue;
      }
      break;
    }
    if (lits.length === 0 || peekWhereTok(st)?.t !== "rparen") return null;
    st.pos++;
    const contains = `List.Contains({${lits.join(", ")}}, ${field})`;
    // SQL `x NOT IN (…)` excludes null-valued rows (unknown), but a bare
    // `not List.Contains(…)` would include them — guard inline.
    return notIn
      ? whereTerm(`(${field} <> null and not ${contains})`, field, { negatedMembership: true })
      : whereTerm(contains, field);
  }
  // Field op literal
  if (next?.t === "op") {
    st.pos++;
    const lit = peekWhereTok(st);
    if (lit?.t !== "lit") return null;
    st.pos++;
    // `= NULL` / `<> NULL` never match a row under SQL/Qlik semantics
    // (comparison with null is unknown) — reject rather than translate to
    // M's total equality, which would instead behave as IS [NOT] NULL.
    if (lit.v === "null") return null;
    return whereTerm(`${field} ${next.v} ${lit.v}`, field, {
      needsPositiveGuard: next.v === "<>",
    });
  }
  return null;
}

function wrapWhereIdent(name: string): string {
  return `[${name.trim().replace(/\]/g, "]]")}]`;
}

function commentBlock(raw: string): string {
  // Redaction at the single comment-emission boundary: EVERY preserved
  // original statement passes through here, so WITH CONNECTION secret
  // values can never ride a provenance comment into generated M/PBIX —
  // including prefix-/mapping-wrapped REST statements that reach other
  // manual-review emitters. No-op for statements without the clause.
  return redactWithConnection(raw)
    .split(/\r?\n/)
    .map((line) => `// ${line}`)
    .join("\n");
}

/**
 * Task #440 — WITH CONNECTION overrides live INSIDE the SELECT statement and
 * carry secrets as quoted VALUES (`HTTPHEADER "X-Token" "tok…"`, `QUERY
 * "apikey" "…"`, `BODY "…"`, `PASSWORD "…"`). Preserving the original
 * statement is required analyst context, but every quoted string inside the
 * WITH CONNECTION parens is redacted EXCEPT the URL value (endpoint — the
 * user's own script content, surfaced elsewhere anyway) and the NAME (first
 * string) after HTTPHEADER/QUERY. Fail-closed: strings after any other or
 * unrecognized keyword are all redacted.
 */
function redactWithConnection(raw: string): string {
  const open = /\bWITH\s+CONNECTION\s*\(/i.exec(raw);
  if (!open) return raw;
  const start = open.index + open[0].length;
  // Walk to the matching ')' honoring double-quoted strings ("" escapes ").
  let i = start;
  let depth = 1;
  while (i < raw.length && depth > 0) {
    const ch = raw[i];
    if (ch === '"') {
      i++;
      while (i < raw.length) {
        if (raw[i] === '"' && raw[i + 1] === '"') {
          i += 2;
          continue;
        }
        if (raw[i] === '"') break;
        i++;
      }
    } else if (ch === "(") depth++;
    else if (ch === ")") depth--;
    i++;
  }
  const end = depth === 0 ? i - 1 : raw.length;
  const inner = raw.slice(start, end);
  const tokens = inner.match(/"(?:[^"]|"")*"|[^\s"]+/g) ?? [];
  let keepNext = 0;
  const redacted = tokens
    .map((t) => {
      if (t.startsWith('"')) {
        if (keepNext > 0) {
          keepNext--;
          return t;
        }
        return '"«redacted»"';
      }
      const kw = t.replace(/,+$/, "").toUpperCase();
      if (kw === "URL") keepNext = 1; // endpoint value kept
      else if (kw === "HTTPHEADER" || kw === "QUERY") keepNext = 1; // NAME kept, value redacted
      else keepNext = 0; // BODY/USERNAME/PASSWORD/unknown → everything redacted
      return t;
    })
    .join(" ");
  return raw.slice(0, start) + redacted + raw.slice(end);
}

function esc(s: string): string {
  return encodeMTextContents(s);
}

export function encodeMTextLiteral(value: string): string {
  return `"${encodeMTextContents(value)}"`;
}

function encodeMTextContents(value: string): string {
  return value
    .replace(/#\(/g, "#(#)(")
    .replace(/\r/g, "#(cr)")
    .replace(/\n/g, "#(lf)")
    .replace(/\t/g, "#(tab)")
    .replace(/"/g, '""');
}

function cleanIdent(s: string): string {
  return s.replace(/^\[|\]$|^"|"$/g, "").trim();
}

/**
 * Deterministic 32-bit FNV-1a hash rendered as 8 hex chars. Used only to
 * disambiguate parameter names whose sanitized stems collide for different
 * raw values — stable across passes and processes (no randomness), so the
 * same registry state always yields the same parameter names.
 */
function fnv1aHex(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

function sanitizeIdent(s: string): string {
  return s.replace(/[^A-Za-z0-9_]/g, "_").replace(/^(\d)/, "_$1") || "DataSource";
}

// ─── Parameter → M expression rendering ─────────────────────────────────────

/**
 * Render the M expressions for the registered parameters in the shape that
 * `DataModelSchema.expressions[]` expects. Each parameter becomes an entry
 * with `kind: "m"` whose expression is a tiny `let _ = "value" meta [...]`
 * block — the canonical Power BI parameter pattern.
 */
export function renderParameterExpressions(
  registry: ParameterRegistry,
): Array<{ name: string; kind: "m"; expression: string[] }> {
  return registry.list().map((p) => ({
    name: p.name,
    kind: "m" as const,
    expression: [
      `${quoteValue(p.defaultValue, p.kind)} meta [IsParameterQuery=true, Type="${parameterTomType(p.kind)}", IsParameterQueryRequired=true]`,
    ],
  }));
}

function parameterTomType(kind: PowerQueryParameter["kind"]): string {
  switch (kind) {
    case "number":
      return "Number";
    case "datetime":
      return "DateTime";
    default:
      return "Text";
  }
}

function quoteValue(v: string, kind: PowerQueryParameter["kind"]): string {
  if (kind === "number") {
    const n = Number(v);
    return Number.isFinite(n) ? String(n) : "0";
  }
  if (kind === "datetime") {
    // `defaultValue` for datetime parameters is already the canonical
    // M literal form (`#datetime(y,m,d,h,mi,s)`) emitted by
    // `formatDateTimeLiteral`. We render it verbatim so Power BI
    // Desktop accepts the expression as a Date/Time parameter.
    return v;
  }
  return encodeMTextLiteral(v);
}

// ─── Incremental-refresh wrap (Task #132) ───────────────────────────────────

/**
 * Format an ISO-ish date as the canonical Power Query `#datetime(...)`
 * literal Power BI Desktop emits for Date/Time parameters.
 */
function formatDateTimeLiteral(d: Date): string {
  return `#datetime(${d.getUTCFullYear()}, ${d.getUTCMonth() + 1}, ${d.getUTCDate()}, 0, 0, 0)`;
}

/**
 * Register the canonical RangeStart / RangeEnd Date/Time parameters
 * Power BI Desktop requires for incremental refresh, returning their
 * names. Idempotent — the registry's underlying Map dedupes by name
 * so multiple incremental-refresh tables share one pair.
 */
export function registerRangeStartEnd(registry: ParameterRegistry): {
  rangeStartParam: string;
  rangeEndParam: string;
} {
  // Defaults are dev-time placeholders only. The actual rolling window
  // at refresh time is governed by the table's `refreshPolicy.rollingWindowPeriods`
  // (Task #132); these literals just have to satisfy Power BI Desktop's
  // "parameter has a default value of the right type" check.
  const start = new Date(Date.UTC(2020, 0, 1));
  const end = new Date(Date.UTC(2030, 0, 1));
  // The parameter registry exposes `register(source)` for upstream
  // connector params. Range parameters live OUTSIDE that namespace —
  // they're not connector-bound — so we reach through to the same
  // upsert by registering a synthetic source and then overlaying the
  // parameters via the internal map. Easier path: use the registry's
  // `list()` to detect prior registration and otherwise mutate via a
  // tiny shim. Keep it explicit: walk the list, and only add when
  // missing.
  const existing = new Set(registry.list().map((p) => p.name));
  const ranges: PowerQueryParameter[] = [
    {
      name: "RangeStart",
      kind: "datetime",
      defaultValue: formatDateTimeLiteral(start),
      description:
        "Incremental refresh window lower bound (inclusive). Required by Power BI Desktop for incremental refresh policies.",
    },
    {
      name: "RangeEnd",
      kind: "datetime",
      defaultValue: formatDateTimeLiteral(end),
      description:
        "Incremental refresh window upper bound (exclusive). Required by Power BI Desktop for incremental refresh policies.",
    },
  ];
  for (const p of ranges) {
    if (!existing.has(p.name)) registry.pushParameter(p);
  }
  return { rangeStartParam: "RangeStart", rangeEndParam: "RangeEnd" };
}

/**
 * Wrap an emitted partition's M body with the canonical incremental-refresh
 * `Table.SelectRows` filter against `[dateColumn]` between `RangeStart` and
 * `RangeEnd`. Returns the wrapped EmittedM with RangeStart/RangeEnd added
 * to `parametersUsed`. Power BI Desktop's policy validator REQUIRES this
 * exact predicate shape (`>= RangeStart and < RangeEnd`) before it lets
 * the analyst attach a refresh policy to the table.
 *
 * The wrap is structural: it splices a `RangeFiltered = Table.SelectRows(...)`
 * step in front of the closing `in` line and rewires the result step. Works
 * for any prior shape the emitter produces (real connector M, RESIDENT,
 * MAPPING wrapper, placeholder).
 */
export function wrapPartitionForIncrementalRefresh(
  base: EmittedM,
  dateColumn: string,
  registry: ParameterRegistry,
): EmittedM {
  const { rangeStartParam, rangeEndParam } = registerRangeStartEnd(registry);
  const lines = base.m.split("\n");
  const inIdx = lines.findIndex((l) => /^in\s*$/.test(l.trim()));
  if (inIdx <= 0) {
    // Defensive — malformed M shouldn't reach here, but never throw out
    // of the emit path.
    return base;
  }
  const lastStep = (lines[inIdx + 1] ?? "").trim() || "Source";
  const safeCol = esc(dateColumn);
  const filterExpr =
    `Table.SelectRows(${lastStep}, each [#"${safeCol}"] >= ${rangeStartParam} and [#"${safeCol}"] < ${rangeEndParam})`;
  // Splice an additional comma-prefixed step in front of `in`. The
  // emitter's existing M shape is `let\n    Source = ...\n    , Step2 = ...\n    ...\nin\n    LastStep`,
  // so a leading `, ` is always the safe joiner regardless of whether
  // the prior body already uses comma-prefix continuation.
  const stepLine = `    , RangeFiltered = ${filterExpr}`;
  const merged = [
    ...lines.slice(0, inIdx),
    stepLine,
    "in",
    "    RangeFiltered",
  ].join("\n");
  return {
    m: merged,
    fidelity: base.fidelity,
    reason: base.reason ? `${base.reason}+incremental_refresh` : "incremental_refresh",
    parametersUsed: Array.from(new Set([...base.parametersUsed, rangeStartParam, rangeEndParam])),
  };
}

/** Convenience: kinds the emitter recognizes as DB sources (vs file). */
export function isDbSource(kind: SourceKind): boolean {
  return kind === "sql_server" || kind === "oracle" || kind === "postgres" || kind === "mysql" || kind === "odbc";
}

/** Stable rendering order for pagination evidence in flags and comments. */
const REST_PAGINATION_CONCEPT_ORDER: RestPaginationConcept[] = [
  "startParamName",
  "startInitialValue",
  "countParamName",
  "countInitialValue",
  "pageParamName",
  "pageInitialValue",
  "pageSizeParamName",
  "pageSizeInitialValue",
  "totalRecordsPath",
  "dataIndicatorPath",
  "nextUrlFieldPath",
  "nextTokenFieldPath",
  "nextTokenParamName",
];

/** Render captured pagination settings as `key=value` pairs (values are structural, never secrets). */
function describePaginationKeys(ev: RestMeta["pagination"]): string {
  if (!ev) return "none";
  const s = ev.settings;
  const parts: string[] = [];
  for (const concept of REST_PAGINATION_CONCEPT_ORDER) {
    const setting = s[concept];
    if (setting) parts.push(`${setting.key}=${restOneLine(setting.value)}`);
  }
  for (const k of ev.viaHeaderKeys) parts.push(`${k} (via header)`);
  return parts.length > 0 ? parts.join(", ") : "none";
}

/** Query-parameter names already baked into the endpoint URL's query string. */
function urlQueryParamNames(url: string | undefined): Set<string> {
  const names = new Set<string>();
  const noFragment = (url ?? "").split("#")[0];
  const queryPart = noFragment.split("?").slice(1).join("?");
  if (!queryPart) return names;
  for (const pair of queryPart.split("&")) {
    const name = pair.split("=")[0].trim();
    if (name) names.add(name);
  }
  return names;
}

/**
 * Task #444 — decide whether the configured pagination has a deterministic
 * Power Query port. Returns a `plan` when it does; otherwise a
 * `blockerDetail` naming the style and the exact connection-string keys
 * involved. No pagination configured at all → both absent.
 *
 * The generated loop's stop condition is "first empty page". A configured
 * termination setting is honored only when that is PROVABLY the same check:
 * a data-indicator path that IS the SELECT's own row-list path (the element
 * whose presence/emptiness the loop already observes). Any other indicator
 * path, and any total-records path, reads a response element the flat rows
 * cannot see — envelope territory — so those stay flagged rather than
 * approximated (a mis-read termination would silently truncate data or loop
 * forever).
 */
function assessRestPagination(meta: RestMeta): { plan?: RestPaginationPlan; blockerDetail?: string } {
  const ev = meta.pagination;
  const style = meta.paginationType;
  if (!style && !ev) return {};
  const seen = describePaginationKeys(ev);
  if (!style) {
    return {
      blockerDetail: `pagination companion settings are present (${seen}) but no paginationType is set — contradictory evidence, so no paging loop is generated; fix the connection string and re-run`,
    };
  }

  const settings = ev?.settings ?? {};
  const get = (c: RestPaginationConcept) => settings[c];
  const styleNorm = style.replace(/[^a-z0-9]/g, "");

  if (styleNorm !== "offset" && styleNorm !== "page" && styleNorm !== "nextpage") {
    if (styleNorm === "nexturl") {
      const p = get("nextUrlFieldPath");
      return {
        blockerDetail: `pagination is configured (${style}) — each response supplies the URL of the next page${p ? ` (${p.key}=${restOneLine(p.value)})` : ""}, so the request sequence is response-driven and cannot be precomputed; rebuild with a List.Generate loop that reads the next-URL field from each page`,
      };
    }
    if (styleNorm === "nexttoken") {
      const involved = [get("nextTokenFieldPath"), get("nextTokenParamName")]
        .filter((s): s is { key: string; value: string } => Boolean(s))
        .map((s) => `${s.key}=${restOneLine(s.value)}`)
        .join(", ");
      return {
        blockerDetail: `pagination is configured (${style}) — each response supplies a cursor token for the next request${involved ? ` (${involved})` : ""}, so the request sequence is response-driven and cannot be precomputed; rebuild with a List.Generate loop that carries the token forward`,
      };
    }
    if (styleNorm === "custom") {
      return {
        blockerDetail: `pagination is configured (custom) — paging is driven by WITH CONNECTION overrides in the load script, not by connection settings, so there is no deterministic loop to generate; port the script's paging logic manually`,
      };
    }
    return {
      blockerDetail: `pagination is configured (${style}) — a pagination style the converter does not recognize, so no paging loop is generated. Pagination keys seen: ${seen}`,
    };
  }

  // Offset / page-number: deterministic IF the companion settings are
  // complete, URL-transported, and unmixed. Every gap is named exactly.
  const kind: "offset" | "page" = styleNorm === "offset" ? "offset" : "page";
  const problems: string[] = [];
  if (ev && ev.conflictingKeys.length > 0) {
    problems.push(`duplicate settings disagree with each other (${ev.conflictingKeys.join(", ")})`);
  }
  if (ev && ev.viaHeaderKeys.length > 0) {
    problems.push(
      `paging values are passed via request headers (${ev.viaHeaderKeys.join(", ")}) — only URL query-parameter paging is auto-converted`,
    );
  }
  const allowed: RestPaginationConcept[] =
    kind === "offset"
      ? ["startParamName", "startInitialValue", "countParamName", "countInitialValue", "dataIndicatorPath"]
      : ["pageParamName", "pageInitialValue", "pageSizeParamName", "pageSizeInitialValue", "dataIndicatorPath"];
  for (const concept of REST_PAGINATION_CONCEPT_ORDER) {
    const setting = settings[concept];
    if (!setting || allowed.includes(concept)) continue;
    if (concept === "totalRecordsPath") {
      problems.push(
        `the stop condition reads a total-record count from the response envelope (${setting.key}=${restOneLine(setting.value)}) — the flat feeds this conversion covers have no envelope, so that termination cannot be reproduced`,
      );
    } else {
      problems.push(`${setting.key}=${restOneLine(setting.value)} belongs to a different pagination style`);
    }
  }

  // A data-indicator path is only acceptable when it denotes the row list the
  // SELECT itself reads — then "element present with rows" ≡ "page non-empty",
  // and the loop's empty-page stop IS the connector's termination check. Any
  // other path (an envelope field like root/meta/hasMore, or a sibling
  // element) cannot be observed from the flat rows: converting anyway could
  // wrap envelope records as rows or never terminate. Fail closed, name it.
  const indicatorSetting = get("dataIndicatorPath");
  if (indicatorSetting) {
    const indicatorSegments = indicatorSetting.value
      .split("/")
      .map((s) => s.trim())
      .filter((s) => s !== "");
    const tableSegments = meta.rootPath ?? [];
    const matchesRowList =
      tableSegments.length > 0 &&
      indicatorSegments.length === tableSegments.length &&
      indicatorSegments.every((s, i) => s.toLowerCase() === tableSegments[i].toLowerCase());
    if (!matchesRowList) {
      problems.push(
        `the stop condition checks ${indicatorSetting.key}=${restOneLine(indicatorSetting.value)}, which is not the row list the SELECT reads (${tableSegments.join("/") || "unknown"}) — that element is invisible from the flat rows, so the connector's termination cannot be reproduced`,
      );
    }
  }

  const parseIntSetting = (
    setting: { key: string; value: string } | undefined,
    min: number,
  ): number | undefined => {
    if (!setting) return undefined;
    if (!/^\d+$/.test(setting.value) || Number.parseInt(setting.value, 10) < min) {
      problems.push(`${setting.key}=${restOneLine(setting.value)} is not a usable whole number`);
      return undefined;
    }
    return Number.parseInt(setting.value, 10);
  };

  let paramName: string | undefined;
  let start: number | undefined;
  let step: number | undefined;
  let sizeParamName: string | undefined;
  let sizeValue: number | undefined;

  if (kind === "offset") {
    const startName = get("startParamName");
    const countName = get("countParamName");
    const countValue = get("countInitialValue");
    if (!startName) {
      problems.push("the start query-parameter name is missing (no paginationStartParameterName-style key)");
    }
    if (!countName) {
      problems.push("the count/limit query-parameter name is missing (no paginationCountParameterName-style key)");
    }
    if (!countValue) {
      problems.push(
        "the page-size value is missing (no paginationCountInitialValue-style key), so the loop cannot know how far to advance the offset",
      );
    }
    const size = parseIntSetting(countValue, 1);
    const startValue = get("startInitialValue");
    // Absent start value = start from the beginning (offset 0) — the only
    // deterministic default; an explicit value must parse cleanly.
    start = startValue ? parseIntSetting(startValue, 0) : 0;
    paramName = startName?.value;
    sizeParamName = countName?.value;
    sizeValue = size;
    step = size;
  } else {
    const pageName = get("pageParamName");
    const pageValue = get("pageInitialValue");
    if (!pageName) {
      problems.push("the page-number query-parameter name is missing (no paginationNextPageParameterName-style key)");
    }
    if (!pageValue) {
      // APIs disagree on whether pages start at 0 or 1 — guessing would be
      // silent-wrong, so the explicit initial value is required.
      problems.push(
        "the first page number is missing (no paginationNextPageInitialValue-style key) — page numbering starts at 0 for some APIs and 1 for others, so no default is safe",
      );
    }
    start = parseIntSetting(pageValue, 0);
    const sizeName = get("pageSizeParamName");
    const sizeVal = get("pageSizeInitialValue");
    if (sizeName && !sizeVal) {
      problems.push(
        `${sizeName.key}=${restOneLine(sizeName.value)} names a page-size parameter but its value is missing (no paginationPageSizeInitialValue-style key)`,
      );
    } else if (!sizeName && sizeVal) {
      problems.push(
        `${sizeVal.key}=${restOneLine(sizeVal.value)} sets a page size but the page-size parameter name is missing (no paginationPageSizeParameterName-style key)`,
      );
    }
    paramName = pageName?.value;
    sizeParamName = sizeName?.value;
    sizeValue = sizeName && sizeVal ? parseIntSetting(sizeVal, 1) : undefined;
    if (sizeName && sizeVal && sizeValue === undefined) {
      // parseIntSetting already named the bad value.
      sizeParamName = undefined;
    }
    step = 1;
  }

  // The loop combines page ARRAYS — a CSV body per page would need per-page
  // header handling, which is connector-specific. Only JSON feeds are looped.
  if (meta.format === "csv") {
    problems.push("the response is CSV — combining paged CSV bodies is connector-specific, so only JSON feeds get the paging loop");
  }

  // A paging parameter already baked into the endpoint URL would be sent
  // twice (Web.Contents appends Query entries) — ambiguous, so flagged.
  const urlParams = urlQueryParamNames(meta.withConnectionUrl ?? meta.url);
  for (const p of [paramName, sizeParamName]) {
    if (p && urlParams.has(p)) {
      problems.push(`the endpoint URL already carries "${p}" in its query string — the paging loop would send it twice`);
    }
  }

  if (problems.length > 0) {
    return {
      blockerDetail: `pagination is configured (${style}) but the paging loop cannot be generated deterministically: ${problems.join("; ")}. Pagination keys seen: ${seen}`,
    };
  }
  return {
    plan: {
      style: kind,
      paramName: restOneLine(paramName!),
      start: start!,
      step: step!,
      sizeParamName: sizeParamName ? restOneLine(sizeParamName) : undefined,
      sizeValue,
      indicator: indicatorSetting
        ? { key: indicatorSetting.key, value: restOneLine(indicatorSetting.value) }
        : undefined,
      sourceKeys: seen,
    },
  };
}
