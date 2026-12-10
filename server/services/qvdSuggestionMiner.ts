/**
 * QVD registry auto-suggestion miner — Task #27.
 *
 * After every successful conversion, the worker hands the raw Qlik load
 * script to `mineQvdSuggestions`. We:
 *
 *   1. Walk the script for STORE statements: `STORE [TableName] INTO
 *      [path/file.qvd] (qvd);` — these declare which QVD a given
 *      logical table was persisted to.
 *   2. Cross-reference each STORE target with the parsed load
 *      statements (`parseLoadStatements`) for the same `tableName`. If
 *      the upstream is a real connector (sql_server, postgres, oracle,
 *      odbc, parquet, csv) we have everything needed to suggest a
 *      registry mapping.
 *   3. Score each candidate (`high` / `medium` / `low`) based on how
 *      much we actually parsed vs. inferred.
 *   4. Compute a stable signature (sha256 of normalized pattern + kind
 *      + sorted key config fields) so the storage layer can dedup
 *      against existing registry rows AND prior suggestions.
 *
 * Pure logic — no DB I/O. The worker calls the storage layer with the
 * returned candidates; storage handles dedup + insert.
 */
import { createHash } from "node:crypto";
import { normalizeQvdDir } from "@shared/qvdPatternMatch";
import {
  parseLoadStatements,
  type ParsedLoadStatement,
  type SourceKind,
} from "./loadStatementParser";
import type {
  QvdUpstreamKind,
  QvdUpstreamConfig,
  SuggestionConfidence,
  InsertQvdRegistrySuggestion,
} from "@shared/schema";

export interface MinedCandidate {
  filenamePattern: string;
  upstreamKind: QvdUpstreamKind;
  upstreamConfig: QvdUpstreamConfig;
  sourceLine: number | null;
  confidence: SuggestionConfidence;
  signature: string;
}

interface StoreStatement {
  tableName: string;
  qvdBasename: string;
  line: number;
  /** Character offset in the *original* script — used for block-locality scoring. */
  offset: number;
  /**
   * Task #412 — directory part of the STORE INTO path (everything before the
   * last separator, trailing separators trimmed); null when the path is bare.
   * Collision evidence for the job_qvd_index store rows; since Task #417 it
   * also rides onto the suggestion as `sourceDirPath` (and into the
   * signature) so same-named QVDs in different folders yield DISTINCT
   * suggestions instead of first-writer-wins.
   */
  qvdDirPath: string | null;
}

/** Public entry point. Returns one candidate per (STORE, real-upstream) pair. */
export function mineQvdSuggestions(
  loadScript: string,
  opts: { sourceJobId?: string | null } = {},
): InsertQvdRegistrySuggestion[] {
  if (!loadScript || !loadScript.trim()) return [];
  const stores = extractStoreStatements(loadScript);
  if (stores.length === 0) return [];

  let parsed: ParsedLoadStatement[];
  try {
    parsed = parseLoadStatements(loadScript);
  } catch {
    return [];
  }

  const candidates: InsertQvdRegistrySuggestion[] = [];
  const seenSignatures = new Set<string>();

  for (const store of stores) {
    const upstream = parsed.find(
      (p) =>
        p.tableName.toLowerCase() === store.tableName.toLowerCase() &&
        p.isParseable &&
        isRealUpstream(p.source.kind),
    );
    if (!upstream) continue;

    const mapped = mapToUpstream(upstream);
    if (!mapped) continue;

    const filenamePattern = store.qvdBasename;
    const signature = computeSignature(
      filenamePattern,
      mapped.kind,
      mapped.config,
      store.qvdDirPath,
    );
    if (seenSignatures.has(signature)) continue;
    seenSignatures.add(signature);

    // Block locality: was the STORE in the *same script block* as the
    // matching LOAD/SQL statement (i.e. no blank line between them in
    // the original script)? Same-block STOREs are the strongest signal
    // — the analyst literally wrote `STORE Foo INTO ...` directly
    // after loading it. LIB-CONNECT inferred mappings (the upstream
    // came from an earlier scope) get downgraded to "medium".
    const sameBlock = isStoreInSameBlock(loadScript, upstream, store);

    candidates.push({
      filenamePattern,
      upstreamKind: mapped.kind,
      upstreamConfig: mapped.config,
      // Task #417 — where the producer STOREs the file. Rides onto the
      // registry entry as a dir pin when the suggestion is accepted.
      sourceDirPath: store.qvdDirPath,
      sourceJobId: opts.sourceJobId ?? null,
      sourceLine: store.line,
      confidence: scoreCandidate(upstream, mapped, filenamePattern, sameBlock),
      signature,
    });
  }

  return candidates;
}

// ─── STORE parsing ──────────────────────────────────────────────────────────
//
// INDEX LOCKSTEP (Task #397): `extractStoreStatements` output is persisted
// per job as `job_qvd_index` rows (relation='store') at conversion time —
// producer lookups read those rows instead of re-parsing scripts. If you
// change what it extracts (STORE_RE, comment stripping, the .qvd filter),
// bump JOB_QVD_INDEX_BACKFILL_MARKER_KEY in server/storage/jobQvdIndexSync.ts
// so existing installs re-index on next boot —
// server/storage/jobQvdIndexParserLockstep.test.ts fails until that decision
// is made. (Suggestion mining/scoring elsewhere in this file does NOT feed
// the index.)

const STORE_RE =
  // STORE [Table] INTO [path/file.qvd] (qvd);
  // STORE Table  INTO 'path/file.qvd' (qvd);
  // STORE * FROM Table INTO [file.qvd];
  /\bSTORE\b\s+(?:\*\s+FROM\s+)?\[?([A-Za-z_][\w]*)\]?\s+INTO\s+(?:\[([^\]]+)\]|'([^']+)'|"([^"]+)"|([^\s;()]+))/gi;

export function extractStoreStatements(script: string): StoreStatement[] {
  const out: StoreStatement[] = [];
  // Pre-strip block + line comments so STORE inside `// STORE ...` is
  // ignored — but PRESERVE byte offsets so that `m.index` on the
  // cleaned string still aligns with the original script for both
  // line-number and block-locality purposes.
  const cleaned = stripCommentsPreservingOffsets(script);
  let m: RegExpExecArray | null;
  while ((m = STORE_RE.exec(cleaned)) !== null) {
    const tableName = m[1];
    const filePath = m[2] || m[3] || m[4] || m[5];
    if (!filePath) continue;
    const basename = filePath.split(/[\\/]/).pop() || filePath;
    if (!/\.qvd$/i.test(basename)) continue;
    const line = lineOfOffset(script, m.index);
    // Task #412 — keep the directory part as collision evidence. Computed on
    // a trimmed copy so `[ path\file.qvd ]` padding doesn't leak; basename
    // extraction above is untouched (index parity).
    const trimmedPath = filePath.trim();
    const sepIdx = Math.max(trimmedPath.lastIndexOf("/"), trimmedPath.lastIndexOf("\\"));
    const qvdDirPath =
      sepIdx > 0 ? trimmedPath.slice(0, sepIdx).replace(/[\\/]+$/, "") || null : null;
    out.push({ tableName, qvdBasename: basename, line, offset: m.index, qvdDirPath });
  }
  return out;
}

/**
 * Replace every comment character with a space, EXCEPT newlines,
 * which are preserved verbatim. This keeps the cleaned string the
 * same length as the original (so `RegExp.exec(cleaned).index` lines
 * up with offsets in `script`) and keeps line counts intact for
 * `lineOfOffset` and the block-locality check.
 */
function stripCommentsPreservingOffsets(script: string): string {
  const out = script.split("");
  // Block comments /* ... */
  for (let i = 0; i < out.length - 1; i++) {
    if (out[i] === "/" && out[i + 1] === "*") {
      let j = i + 2;
      while (j < out.length - 1 && !(out[j] === "*" && out[j + 1] === "/")) j++;
      const end = Math.min(j + 2, out.length);
      for (let k = i; k < end; k++) {
        if (out[k] !== "\n") out[k] = " ";
      }
      i = end - 1;
    }
  }
  // Line comments // ... \n  (skip URLs like http://)
  for (let i = 0; i < out.length - 1; i++) {
    if (out[i] === "/" && out[i + 1] === "/" && (i === 0 || out[i - 1] !== ":")) {
      let j = i;
      while (j < out.length && out[j] !== "\n") j++;
      for (let k = i; k < j; k++) out[k] = " ";
      i = j;
    }
  }
  return out.join("");
}

/**
 * True if `store` and the matching `upstream` LOAD statement appear in
 * the same Qlik script block — meaning there is no blank line between
 * them in the original script.
 *
 * `parseLoadStatements` does not return offsets, so we re-anchor by
 * searching the script for the upstream's table label or `SQL SELECT`
 * head NEAREST AT-OR-BEFORE the STORE offset. Robust enough for the
 * scoring decision; a wrong guess only changes high↔medium, never
 * affects correctness.
 */
function isStoreInSameBlock(
  script: string,
  upstream: ParsedLoadStatement,
  store: StoreStatement,
): boolean {
  const before = script.slice(0, store.offset);
  // Find the latest occurrence of either the table label (`Foo:`) or
  // a SQL SELECT / LOAD that mentions the source table.
  const tableLabelRe = new RegExp(
    `(?:^|\\n)\\s*${escapeRegex(upstream.tableName)}\\s*:`,
    "gi",
  );
  let labelIdx = -1;
  let m: RegExpExecArray | null;
  while ((m = tableLabelRe.exec(before)) !== null) labelIdx = m.index;
  if (labelIdx < 0) return false;
  // No blank line between the label and the STORE → same block.
  const between = script.slice(labelIdx, store.offset);
  return !/\n\s*\n/.test(between);
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function lineOfOffset(text: string, offset: number): number {
  // 1-based line number of the character at `offset`.
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i++) {
    if (text[i] === "\n") line++;
  }
  return line;
}

// ─── Upstream → registry config mapping ─────────────────────────────────────

function isRealUpstream(kind: SourceKind): boolean {
  return (
    kind === "sql_server" ||
    kind === "postgres" ||
    kind === "mysql" ||
    kind === "oracle" ||
    kind === "odbc" ||
    kind === "csv" ||
    kind === "excel" || // mapped to csv-like file path; may be lifted later
    kind === "parquet"
  );
}

/**
 * Pull `database` out of an over-qualified Qlik table reference.
 *
 * Qlik load scripts frequently use 3-part SQL Server identifiers like
 * `EDW.dbo.fact_sales` — by the time `parseLoadStatements` returns, the
 * leading database has typically collapsed into `schema` (because the
 * parser only splits on the LAST dot). We post-process here so a
 * 3-part identifier yields a clean {database, schema, table} triple.
 *
 * Returns `null` for the database part if we can't recover one — the
 * caller falls back to the LIB CONNECT name (Qlik convention).
 */
function splitThreePartIdent(
  schema: string | undefined,
  table: string,
): { database: string | null; schema: string | undefined; table: string } {
  if (!schema) return { database: null, schema, table };
  // Schema may itself be `database.schema` if the parser saw `db.schema.table`.
  const parts = schema.split(".").map((p) => p.trim()).filter(Boolean);
  if (parts.length >= 2) {
    return { database: parts[0], schema: parts.slice(1).join("."), table };
  }
  return { database: null, schema, table };
}

interface MappedUpstream {
  kind: QvdUpstreamKind;
  config: QvdUpstreamConfig;
}

function mapToUpstream(stmt: ParsedLoadStatement): MappedUpstream | null {
  const s = stmt.source;
  switch (s.kind) {
    case "sql_server":
    case "postgres":
    case "mysql": {
      if (!s.sourceTable) return null;
      // Recover `database` from a 3-part identifier (`EDW.dbo.sales`),
      // otherwise fall back to the LIB CONNECT name. Qlik connection
      // names at hospital sites are conventionally `<DBNAME>` or
      // `<SERVER>_<DBNAME>` — using the connection name as the
      // database is a reasonable best-effort that produces an
      // accept-ready candidate (validation requires `database`). The
      // admin still sees the row in the Suggestions tab and can edit
      // before accepting if the convention doesn't apply.
      const split = splitThreePartIdent(s.schema, s.sourceTable);
      const database =
        split.database ??
        (s.connectionName ? s.connectionName : null);
      const config: QvdUpstreamConfig = {
        ...(s.connectionName ? { server: s.connectionName } : {}),
        ...(database ? { database } : {}),
        ...(split.schema ? { schema: split.schema } : {}),
        table: split.table,
      };
      return { kind: s.kind, config };
    }
    case "oracle": {
      if (!s.sourceTable) return null;
      return {
        kind: "oracle",
        config: {
          ...(s.connectionName ? { tnsName: s.connectionName } : {}),
          ...(s.schema ? { schema: s.schema } : {}),
          table: s.sourceTable,
        },
      };
    }
    case "odbc": {
      if (!s.sourceTable) return null;
      return {
        kind: "odbc",
        config: {
          ...(s.connectionName ? { dsn: s.connectionName } : { dsn: "REVIEW_ME" }),
          query: `SELECT * FROM ${s.schema ? `${s.schema}.` : ""}${s.sourceTable}`,
        },
      };
    }
    case "csv":
    case "excel": {
      if (!s.filePath) return null;
      return {
        kind: "csv",
        config: { filePath: s.filePath },
      };
    }
    case "parquet": {
      if (!s.filePath) return null;
      return {
        kind: "parquet",
        config: { filePath: s.filePath },
      };
    }
    default:
      // Includes `rest` producers (Task #468): auto-suggesting a rest
      // mapping means asserting the URL is a plain re-issuable GET, which
      // the miner can't judge from a STORE line — admins create rest
      // mappings deliberately (or a future miner task adds the guards).
      return null;
  }
}

// ─── Scoring + signature ────────────────────────────────────────────────────

function scoreCandidate(
  stmt: ParsedLoadStatement,
  mapped: MappedUpstream,
  filenamePattern: string,
  sameBlock: boolean,
): SuggestionConfidence {
  const s = stmt.source;

  // Wildcard penalty — patterns containing `*` are inherently fuzzier
  // than exact basenames. The miner currently emits exact basenames,
  // but the contract reserves "low" for this case so a future pass
  // that generalizes patterns (e.g. Sales_2024.qvd → Sales_*.qvd)
  // gets the right score automatically.
  if (filenamePattern.includes("*")) return "low";

  const isSqlKind =
    mapped.kind === "sql_server" ||
    mapped.kind === "postgres" ||
    mapped.kind === "mysql" ||
    mapped.kind === "oracle";

  // High: STORE↔SQL in the same script block AND fully-qualified
  // (LIB CONNECT name + schema + table, all parsed straight from the
  // script). This is the strongest possible signal.
  if (
    isSqlKind &&
    sameBlock &&
    s.connectionName &&
    s.schema &&
    s.sourceTable
  ) {
    return "high";
  }

  // Medium: inferred — either the upstream came from a LIB CONNECT in
  // an earlier scope (sameBlock=false) but we still have table+conn,
  // OR the schema couldn't be parsed but everything else lines up,
  // OR a file source where we have a concrete path.
  if ((mapped.kind === "csv" || mapped.kind === "parquet") && mapped.config.filePath) {
    return "medium";
  }
  if (s.sourceTable && (s.connectionName || s.schema)) return "medium";

  return "low";
}

/**
 * Stable signature for dedup. Normalizes:
 *   - pattern → lowercase, trimmed.
 *   - kind    → as-is (already canonical).
 *   - config  → JSON of an object with sorted keys, lowercase string
 *               values for case-insensitive identity. Empty / undefined
 *               fields are dropped.
 */
export function computeSignature(
  pattern: string,
  kind: QvdUpstreamKind,
  config: QvdUpstreamConfig,
  /**
   * Task #417 — the STORE directory, when known. Normalized (lowercase,
   * forward slashes, no trailing separator) so `Data\Out` and `data/out/`
   * dedup to one suggestion.
   *
   * BACK-COMPAT CONTRACT: when null/undefined/blank, the canonical JSON is
   * byte-identical to the pre-#417 scheme (the `d` key is simply absent),
   * so every signature already stored in qvd_registry_suggestions remains
   * valid under this function — no re-signing migration is needed for
   * dir-less rows, and dir-less mining keeps deduping against them.
   * Dir-carrying candidates are genuinely NEW identities; the storage
   * layer upgrades a matching dir-less pending row in place instead of
   * inserting a near-duplicate (see bulkInsertQvdRegistrySuggestions).
   */
  sourceDirPath?: string | null,
): string {
  const normalized: Record<string, string> = {};
  for (const [k, v] of Object.entries(config)) {
    if (typeof v === "string" && v.trim()) {
      normalized[k] = v.trim().toLowerCase();
    }
  }
  const sortedKeys = Object.keys(normalized).sort();
  // Blank/whitespace dir = no dir (BACK-COMPAT: the `d` key must be absent,
  // keeping the canonical JSON byte-identical to the pre-#417 scheme).
  const dir = sourceDirPath?.trim() ? normalizeQvdDir(sourceDirPath.trim()) : "";
  const canonical = JSON.stringify({
    p: pattern.trim().toLowerCase(),
    k: kind,
    c: sortedKeys.map((k) => [k, normalized[k]]),
    ...(dir ? { d: dir } : {}),
  });
  return createHash("sha256").update(canonical).digest("hex");
}
