/**
 * QVD lineage walker — Task #135.
 *
 * The QVD source registry only fixes a QVD that an admin has explicitly
 * mapped. In a 10-year Qlik estate that's typically thousands of QVDs,
 * many of which are themselves loaded from upstream QVDs in a chain
 * (`Mart_Sales.qvd` from `Stage_Sales.qvd` from `Sql.Database`). This
 * module walks those chains with cycle detection and surfaces the
 * detected leaf source as a one-click registry suggestion.
 *
 * Pure logic — no DB I/O. The caller (admin route or worker) hands in
 * a producer map built from existing job load scripts and asks for
 * either (a) a single walk by basename or (b) a bulk walk over every
 * QVD known to the producer map.
 *
 * Out of scope (per Task #135): encrypted-QVD reverse engineering,
 * real-time streaming.
 */

import { createHash } from "node:crypto";
import {
  parseLoadStatements,
  type ParsedLoadStatement,
  type SourceKind,
} from "./loadStatementParser";
import { extractStoreStatements } from "./qvdSuggestionMiner";
import { computeSignature } from "./qvdSuggestionMiner";
import type {
  InsertQvdRegistrySuggestion,
  QvdUpstreamConfig,
  QvdUpstreamKind,
  SuggestionConfidence,
} from "@shared/schema";

/** A LOAD statement that produced a QVD via STORE — the unit of lineage. */
export interface QvdProducer {
  /** Lowercase basename like `mart_sales.qvd` (stripped of any path). */
  qvdBasename: string;
  /** The LOAD/SELECT that hydrated the source table the STORE persisted. */
  producer: ParsedLoadStatement;
  /** Job that contributed this producer (for audit / suggestion provenance). */
  sourceJobId: string | null;
  /** 1-based line of the STORE in the originating script. */
  sourceLine: number | null;
}

export interface WalkResult {
  /** Always lowercase. */
  qvdBasename: string;
  /** Hop list: walked QVDs from the entry-point down to the producer of the leaf. */
  chain: string[];
  /** Resolved leaf source. `null` when the chain dead-ends at an unmapped QVD or unparseable LOAD. */
  leaf:
    | {
        kind: SourceKind;
        connectionName?: string;
        database?: string;
        schema?: string;
        sourceTable?: string;
        filePath?: string;
        /** True when the walker terminated because it hit a cycle. */
        cycleDetected: boolean;
      }
    | null;
  /** Reason the walk stopped (helpful for the admin UI). */
  terminalReason:
    | "leaf_resolved"
    | "no_producer"
    | "unparseable_producer"
    | "cycle_detected"
    | "max_depth_exceeded";
  /** Source job id of the producer that yielded the leaf (best effort). */
  resolvedFromJobId: string | null;
  /** Source line of the STORE that produced the leaf-yielding QVD. */
  resolvedFromLine: number | null;
}

export interface WalkOptions {
  /** Cap walk depth — defends against pathological estates. Default 25. */
  maxDepth?: number;
}

/**
 * Build a producer map from a corpus of `(jobId, loadScript)` records.
 *
 * For every STORE in every script, we find the LOAD that produced the
 * stored table and record it under the QVD basename.
 *
 * **Multi-producer aware (Task #135 — drift-resistant).** A QVD
 * basename can legitimately be produced by more than one script in a
 * 10-year Qlik estate (e.g. the same `mart_sales.qvd` is rebuilt by
 * two parallel pipelines hitting different upstream tables, or
 * Dev/Test/Prod variants of the same job all STORE under the same
 * basename). Returning only the first producer would silently hide
 * the other(s) and surface the wrong leaf source as a "high
 * confidence" suggestion. Instead we keep ALL producers and let the
 * walker emit one walk per `(basename, producer)` tuple; downstream
 * `lineageWalkToSuggestions` dedupes by signature so two producers
 * that resolve to the same upstream collapse to a single suggestion,
 * while two producers that resolve to DIFFERENT upstreams BOTH
 * surface for analyst review.
 *
 * The producer list is sorted deterministically by `(sourceJobId,
 * sourceLine)` so two runs over the same corpus produce byte-stable
 * walk output (audit-friendly).
 */
export function buildProducerMap(
  scripts: Array<{ jobId: string | null; loadScript: string | null | undefined }>,
): Map<string, QvdProducer[]> {
  const out = new Map<string, QvdProducer[]>();
  for (const { jobId, loadScript } of scripts) {
    if (!loadScript || !loadScript.trim()) continue;
    let parsed: ParsedLoadStatement[];
    try {
      parsed = parseLoadStatements(loadScript);
    } catch {
      continue;
    }
    let stores: ReturnType<typeof extractStoreStatements>;
    try {
      stores = extractStoreStatements(loadScript);
    } catch {
      continue;
    }
    for (const s of stores) {
      const key = s.qvdBasename.toLowerCase();
      const producer = parsed.find(
        (p) => p.tableName.toLowerCase() === s.tableName.toLowerCase(),
      );
      if (!producer) continue;
      const entry: QvdProducer = {
        qvdBasename: key,
        producer,
        sourceJobId: jobId,
        sourceLine: s.line,
      };
      const existing = out.get(key);
      if (existing) existing.push(entry);
      else out.set(key, [entry]);
    }
  }
  // Deterministic ordering — `(sourceJobId, sourceLine)` lexicographic.
  // Null job ids sort first; null lines sort first.
  for (const list of Array.from(out.values())) {
    list.sort((a, b) => {
      const aj = a.sourceJobId ?? "";
      const bj = b.sourceJobId ?? "";
      if (aj !== bj) return aj < bj ? -1 : 1;
      const al = a.sourceLine ?? -1;
      const bl = b.sourceLine ?? -1;
      return al - bl;
    });
  }
  return out;
}

/**
 * Walk the lineage of a single QVD basename starting from a specific
 * producer (`startProducerIndex`, default 0 = the deterministically-
 * first producer for that basename). Returns the leaf source with the
 * full chain and a terminal-reason code.
 *
 * Inner hops (i.e. when a producer's source is itself a QVD) follow
 * the FIRST producer of the next QVD. Branching at every level would
 * be combinatorial; the entry-point branching above is enough to
 * surface "this QVD has multiple distinct upstream chains" to the
 * analyst.
 */
export function walkLineage(
  startBasename: string,
  producers: Map<string, QvdProducer[]>,
  opts: WalkOptions & { startProducerIndex?: number } = {},
): WalkResult {
  const maxDepth = Math.max(1, opts.maxDepth ?? 25);
  const startIndex = Math.max(0, opts.startProducerIndex ?? 0);
  const chain: string[] = [];
  const visited = new Set<string>();
  let current = startBasename.toLowerCase();
  let lastResolvedFromJobId: string | null = null;
  let lastResolvedFromLine: number | null = null;
  let isFirstHop = true;

  for (let depth = 0; depth < maxDepth; depth++) {
    chain.push(current);
    if (visited.has(current)) {
      return {
        qvdBasename: startBasename.toLowerCase(),
        chain,
        leaf: null,
        terminalReason: "cycle_detected",
        resolvedFromJobId: lastResolvedFromJobId,
        resolvedFromLine: lastResolvedFromLine,
      };
    }
    visited.add(current);
    const producerList = producers.get(current);
    // Pick the starting producer for hop 0; first-wins for inner hops.
    const producer = producerList
      ? isFirstHop
        ? (producerList[startIndex] ?? producerList[0])
        : producerList[0]
      : undefined;
    isFirstHop = false;
    if (!producer) {
      return {
        qvdBasename: startBasename.toLowerCase(),
        chain,
        leaf: null,
        terminalReason: "no_producer",
        resolvedFromJobId: lastResolvedFromJobId,
        resolvedFromLine: lastResolvedFromLine,
      };
    }
    const stmt = producer.producer;
    lastResolvedFromJobId = producer.sourceJobId;
    lastResolvedFromLine = producer.sourceLine;

    // Producer's source is itself a QVD — hop to it.
    if (stmt.source.kind === "qvd" && stmt.source.filePath) {
      const next = basenameOf(stmt.source.filePath).toLowerCase();
      if (!next) {
        return {
          qvdBasename: startBasename.toLowerCase(),
          chain,
          leaf: null,
          terminalReason: "unparseable_producer",
          resolvedFromJobId: lastResolvedFromJobId,
          resolvedFromLine: lastResolvedFromLine,
        };
      }
      current = next;
      continue;
    }

    // Producer is unparseable for non-QVD reasons (RESIDENT/INLINE/etc.)
    if (!stmt.isParseable) {
      return {
        qvdBasename: startBasename.toLowerCase(),
        chain,
        leaf: null,
        terminalReason: "unparseable_producer",
        resolvedFromJobId: lastResolvedFromJobId,
        resolvedFromLine: lastResolvedFromLine,
      };
    }

    // Real leaf — terminate.
    return {
      qvdBasename: startBasename.toLowerCase(),
      chain,
      leaf: {
        kind: stmt.source.kind,
        ...(stmt.source.connectionName ? { connectionName: stmt.source.connectionName } : {}),
        ...(stmt.source.database ? { database: stmt.source.database } : {}),
        ...(stmt.source.schema ? { schema: stmt.source.schema } : {}),
        ...(stmt.source.sourceTable ? { sourceTable: stmt.source.sourceTable } : {}),
        ...(stmt.source.filePath ? { filePath: stmt.source.filePath } : {}),
        cycleDetected: false,
      },
      terminalReason: "leaf_resolved",
      resolvedFromJobId: lastResolvedFromJobId,
      resolvedFromLine: lastResolvedFromLine,
    };
  }

  return {
    qvdBasename: startBasename.toLowerCase(),
    chain,
    leaf: null,
    terminalReason: "max_depth_exceeded",
    resolvedFromJobId: lastResolvedFromJobId,
    resolvedFromLine: lastResolvedFromLine,
  };
}

/**
 * Walk every QVD known to the producer map. **Multi-producer
 * aware** — emits one `WalkResult` per `(basename, producer)` tuple,
 * not one per basename, so a QVD with two distinct upstream chains
 * surfaces two walks for analyst review. Downstream
 * `lineageWalkToSuggestions` then dedupes by upstream signature, so
 * the analyst only sees a separate suggestion when the producers
 * resolve to genuinely different upstream sources.
 */
export function walkAllLineages(
  producers: Map<string, QvdProducer[]>,
  opts: WalkOptions = {},
): WalkResult[] {
  const out: WalkResult[] = [];
  // Deterministic outer iteration — sort basenames so repeated runs
  // over the same map produce byte-stable walk arrays.
  const basenames = Array.from(producers.keys()).sort();
  for (const basename of basenames) {
    const list = producers.get(basename) ?? [];
    if (list.length === 0) continue;
    for (let i = 0; i < list.length; i++) {
      out.push(walkLineage(basename, producers, { ...opts, startProducerIndex: i }));
    }
  }
  return out;
}

/**
 * Convert lineage walk results into registry-suggestion candidates.
 * Reuses the `qvd_registry_suggestions` shape so the existing accept /
 * dismiss flow handles them with no UI changes.
 *
 * **Signature-dedupe (Task #135 — drift-resistant).** Walks from
 * different producers of the same basename collapse to a single
 * suggestion when they resolve to the same upstream signature
 * (`(filenamePattern, upstreamKind, upstreamConfig)`). When they
 * resolve to DIFFERENT upstreams both suggestions are emitted so the
 * analyst sees the conflict and decides which producer is canonical.
 *
 * Walks that didn't resolve to a real upstream are skipped — the admin
 * UI surfaces the unresolved ones via a separate "lineage gaps" view.
 */
export function lineageWalkToSuggestions(
  results: WalkResult[],
): InsertQvdRegistrySuggestion[] {
  const out: InsertQvdRegistrySuggestion[] = [];
  const seenSignatures = new Set<string>();
  for (const r of results) {
    if (r.terminalReason !== "leaf_resolved" || !r.leaf) continue;
    const mapped = leafToUpstream(r.leaf);
    if (!mapped) continue;
    const filenamePattern = r.qvdBasename;
    const signature = computeSignature(filenamePattern, mapped.kind, mapped.config);
    if (seenSignatures.has(signature)) continue;
    seenSignatures.add(signature);
    // Hop count → confidence: a single hop is essentially the same
    // signal as the existing miner ("STORE on top of LOAD"); 2+ hops
    // through QVDs is medium because each hop lowers our certainty;
    // anything beyond 4 hops is low.
    const hops = r.chain.length;
    let confidence: SuggestionConfidence;
    if (hops <= 1) confidence = "high";
    else if (hops <= 4) confidence = "medium";
    else confidence = "low";
    out.push({
      filenamePattern,
      upstreamKind: mapped.kind,
      upstreamConfig: mapped.config,
      sourceJobId: r.resolvedFromJobId,
      sourceLine: r.resolvedFromLine,
      confidence,
      signature,
    });
  }
  return out;
}

interface MappedUpstream {
  kind: QvdUpstreamKind;
  config: QvdUpstreamConfig;
}

function leafToUpstream(leaf: NonNullable<WalkResult["leaf"]>): MappedUpstream | null {
  switch (leaf.kind) {
    case "sql_server":
    case "postgres":
    case "mysql": {
      if (!leaf.sourceTable) return null;
      const config: QvdUpstreamConfig = {
        ...(leaf.connectionName ? { server: leaf.connectionName } : {}),
        ...(leaf.database
          ? { database: leaf.database }
          : leaf.connectionName
            ? { database: leaf.connectionName }
            : {}),
        ...(leaf.schema ? { schema: leaf.schema } : {}),
        table: leaf.sourceTable,
      };
      return { kind: leaf.kind, config };
    }
    case "oracle": {
      if (!leaf.sourceTable) return null;
      return {
        kind: "oracle",
        config: {
          ...(leaf.connectionName ? { tnsName: leaf.connectionName } : {}),
          ...(leaf.schema ? { schema: leaf.schema } : {}),
          table: leaf.sourceTable,
        },
      };
    }
    case "odbc": {
      if (!leaf.sourceTable) return null;
      return {
        kind: "odbc",
        config: {
          ...(leaf.connectionName ? { dsn: leaf.connectionName } : { dsn: "REVIEW_ME" }),
          query: `SELECT * FROM ${leaf.schema ? `${leaf.schema}.` : ""}${leaf.sourceTable}`,
        },
      };
    }
    case "csv":
    case "excel":
      return leaf.filePath ? { kind: "csv", config: { filePath: leaf.filePath } } : null;
    case "parquet":
      return leaf.filePath ? { kind: "parquet", config: { filePath: leaf.filePath } } : null;
    default:
      // Includes `rest` producers (Task #468): a lineage-mined rest mapping
      // would need the URL and header names lifted out of the producer
      // script with pagination/auth caveats the walker can't judge — left
      // to the admin (or a future miner task) rather than auto-suggested.
      return null;
  }
}

function basenameOf(p: string): string {
  return (p.split(/[\\/]/).pop() ?? p).trim();
}

/** Stable hash for a walk result (audit + dedup). */
export function hashWalkResult(r: WalkResult): string {
  const canonical = JSON.stringify({
    b: r.qvdBasename,
    c: r.chain,
    l: r.leaf,
    t: r.terminalReason,
  });
  return createHash("sha256").update(canonical).digest("hex");
}
