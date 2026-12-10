/**
 * Qlik LOAD statement parser — Task #13.
 *
 * Parses a Qlik load script into a structured list of `ParsedLoadStatement`
 * records that the Power Query emitter (`powerQueryEmitter.ts`) consumes to
 * generate real M. Replaces the previous regex-only metadata extraction in
 * `scriptAnalyzer.ts::parsePrecedingLoads`, which only recovered enough
 * structure for the heuristic-flattening UI but not enough for genuine
 * connector binding.
 *
 * Scope (per task #13 spec):
 *   - LOAD ... FROM [path] (qualifier);    → file source (qvd/csv/excel/xml)
 *   - SQL SELECT ... FROM ...;             → DB source (sql_server/oracle/odbc),
 *                                            optionally preceded by LIB CONNECT TO 'name'
 *   - LOAD ... RESIDENT TableName;         → marked unparseable (placeholder)
 *   - LOAD * INLINE [ ... ];               → parsed to a literal row set (Task #296);
 *                                            malformed literals fall back to placeholder
 *   - mapping LOAD / preceding LOAD        → marked unparseable (placeholder)
 *   - INTERVALMATCH / GENERIC / HIERARCHY / HIERARCHYBELONGSTO / CROSSTABLE
 *     prefixed loads                       → captured with `loadPrefix` and marked
 *                                            unparseable so the emitter surfaces an
 *                                            explicit manual-review finding (Task #296 —
 *                                            previously paren-arg forms were silently
 *                                            DROPPED and paren-less forms were silently
 *                                            swallowed as plain loads)
 *
 * Out of scope (per task #13 "Out of scope"):
 *   - Full preceding-load flattening (kept in scriptAnalyzer.ts for the UI flow).
 *   - IncrementalLoad / partition refresh wiring.
 *
 * Task #440 — custom-connector (REST/API) loads are now parsed structurally:
 * `CUSTOM CONNECT TO "Provider=QvRestConnector;url=…"` is consumed as
 * connection state (like LIB CONNECT) and REST-shaped SELECTs
 * (`SELECT … FROM JSON (wrap on) "root" PK "__KEY_root"`) route to
 * `parseRestSelect`, which captures endpoint/method/auth/pagination evidence
 * on `source.rest`. The emitter decides fidelity: a tight confident subset
 * (plain anonymous GET returning flat JSON/CSV) becomes real `Web.Contents`
 * M; everything else is flagged WITH the captured specifics. REST-shape
 * detection runs even when the connection kind was mis-inferred, so a REST
 * master-table SELECT can never fabricate a SQL query against a table
 * literally named "JSON" (the pre-#440 silent-wrong bug).
 */

export type SourceKind =
  | "sql_server"
  | "oracle"
  | "postgres"
  | "mysql"
  | "odbc"
  | "excel"
  | "csv"
  | "xml"
  | "parquet"
  | "sharepoint"
  | "qvd"
  | "rest"
  | "resident"
  | "inline"
  | "mapping"
  | "binary"
  | "preceding"
  | "unknown";

/**
 * Task #296 — Qlik transform-load prefixes that have NO safe Power Query
 * equivalent. Statements carrying one of these are surfaced as explicit
 * per-statement manual-review findings (never silently dropped or
 * swallowed as plain loads).
 */
export type TransformLoadPrefix =
  | "intervalmatch"
  | "generic"
  | "hierarchy"
  | "hierarchybelongsto"
  | "crosstable";

export interface ParsedJoin {
  /** "inner" | "left" | "right" | "full" — Qlik calls these "JOIN" / "LEFT JOIN" / etc. */
  type: "inner" | "left" | "right" | "full";
  /** Schema-qualified joined table name (post-cleanIdent). */
  schema?: string;
  table: string;
  /** Optional alias declared on the joined table (`JOIN dbo.Orders o ⇒ "o"`). */
  alias?: string;
  /** Verbatim ON clause text (preserved so the emitter can pass it to NativeQuery untouched). */
  on: string;
}

export type ExactStatementResolution =
  | { status: "matched"; statement: ParsedLoadStatement }
  | { status: "missing" }
  | { status: "ambiguous"; statements: ParsedLoadStatement[] };

export function resolveUniqueExactStatement(
  statements: ParsedLoadStatement[],
  tableName: string,
): ExactStatementResolution {
  const matches = statements.filter(
    (statement) => statement.tableName === tableName && !statement.concatenateInto,
  );
  if (matches.length === 0) return { status: "missing" };
  if (matches.length === 1) return { status: "matched", statement: matches[0] };
  return { status: "ambiguous", statements: matches };
}

export interface ParsedDataSource {
  kind: SourceKind;
  /** Connection name from `LIB CONNECT TO 'X'` or `lib://X/...`. */
  connectionName?: string;
  /** File path for file-class sources (csv, excel, qvd, xml). */
  filePath?: string;
  /** Excel sheet/table extracted from `(ooxml, ..., table is Sheet1)`. */
  sheet?: string;
  /** CSV delimiter — defaults to "," for `(txt, ...)` if not stated. */
  delimiter?: string;
  /** Whether the file qualifier declared `embedded labels` (i.e. has a header row). */
  hasHeader?: boolean;
  /** SQL Server / Oracle / etc. database (post LIB CONNECT decode if available). */
  database?: string;
  /** Schema for SQL sources. */
  schema?: string;
  /** Source table name in the DB (FROM clause of SQL SELECT, or item from FROM in LOAD). */
  sourceTable?: string;
  /**
   * Optional alias declared on the FROM table (`FROM dbo.Customers c` ⇒ `"c"`).
   * Preserved verbatim so JOIN ON predicates that reference it survive into
   * the synthesized native SQL.
   */
  sourceTableAlias?: string;
  /** Verbatim FROM/SQL text (kept for placeholder provenance). */
  raw: string;
  /** Parsed JOINs from a SQL SELECT (empty when no JOINs). */
  joins?: ParsedJoin[];
  /** Exact executable SELECT text, beginning with SELECT. */
  nativeQuery?: string;
  /** Clause/projection semantics that table navigation cannot reproduce. */
  nativeQueryRequired?: boolean;
  /**
   * Task #440 — REST/custom-connector evidence (kind === "rest"). One flat
   * bag combining what the CONNECT statement disclosed (endpoint, method,
   * auth, pagination — only visible for CUSTOM CONNECT; LIB CONNECT keeps
   * these in the Qlik connection object) with what the SELECT disclosed
   * (response format, table path, synthetic key fields). The emitter reads
   * this to decide confident-vs-flagged and to name specifics in flags.
   * SECURITY: never carries credential/header VALUES — booleans and key
   * names only (the url is the analyst's own script content and is kept).
   */
  rest?: RestMeta;
}

/** Task #440 — see `ParsedDataSource.rest`. */
export interface RestMeta {
  /** How the connection was declared. "none" = REST-shaped SELECT with no preceding CONNECT. */
  connectStatement: "custom" | "lib" | "none";
  /** Connector provider from the CUSTOM CONNECT string (e.g. QvRestConnector, QvSalesforceConnector). */
  provider?: string;
  /** Endpoint URL — from the CUSTOM CONNECT string, possibly overridden by a sole-Url WITH CONNECTION. */
  url?: string;
  /** HTTP method from the connection string, uppercased (absent = connector default GET). */
  method?: string;
  /** authSchema from the connection string, lowercased (absent = anonymous). */
  authSchema?: string;
  /** True when userName/password/XUserId/XPassword material is present (values NEVER captured). */
  hasCredentials: boolean;
  /** Connection-string keys carrying custom headers (names only, never values). */
  headerKeys: string[];
  /**
   * Task #445 — HTTP header NAMES parsed fail-closed from those settings
   * (values NEVER captured), so manual-review guidance can say exactly
   * which header to re-create in Power BI. The connector encodes
   * `Name%value[%Name%value…]`, but a raw `%` inside a value shifts that
   * alternation and value fragments can look exactly like header tokens —
   * so ONLY the leading segment of each setting (provably a name under the
   * encoding) is ever kept; later pairs are never inferred. The list may
   * under-report; it can never contain value material.
   */
  headerNames: string[];
  /** paginationType from the connection string, lowercased. */
  paginationType?: string;
  /**
   * Task #444 — the pagination companion settings Qlik stores alongside
   * paginationType (start/count query-parameter names and initial values,
   * page-number equivalents, termination paths, cursor field paths).
   * Captured as structured evidence so the emitter can either generate a
   * deterministic List.Generate loop (offset / page-number styles) or name
   * the exact keys in the flag. Values here are structural — query-parameter
   * names, integers, response paths — never credentials.
   */
  pagination?: RestPaginationEvidence;
  /** True when a request body is configured (bodyContent/body non-empty). */
  hasBody: boolean;
  /** responseType from the connection string, lowercased (json/csv/xml). */
  responseType?: string;
  /** CSV delimiter from the connection string. */
  delimiter?: string;
  /** CSV header flag from the connection string. */
  hasHeader?: boolean;
  /**
   * addMissingAsNull from the connection string. Semantics matter: true =
   * records missing a selected field load as null; false/absent = the Qlik
   * load FAILS on a missing field. The emitter must mirror whichever mode
   * is configured (MissingField.UseNull vs the strict FromRecords default).
   */
  addMissingAsNull?: boolean;
  /**
   * skipServerCertificateValidation is set (any value other than an explicit
   * false). Web.Contents ALWAYS validates TLS certificates — the bypass
   * cannot be honored, so this blocks confidence rather than emitting a
   * "real" query that fails to refresh against the original endpoint.
   */
  skipsCertValidation?: boolean;
  /**
   * allowResponseHeaders is set (any value other than an explicit false) —
   * the Qlik connector can expose HTTP response headers as loadable fields,
   * which a Web.Contents body parse cannot see. Blocks confidence.
   */
  exposesResponseHeaders?: boolean;
  /** Connection-string keys we don't recognize (names only) — meaning could shift, so they block confidence. */
  unrecognizedKeys: string[];
  /** Response format named by the SELECT's FROM clause. Absent = SELECT wasn't REST-shaped. */
  format?: "json" | "csv" | "xml";
  /** Quoted table path from the FROM clause (["root"] or ["root","items"]). */
  rootPath?: string[];
  /** True when the FROM qualifier said `wrap on`. */
  wrap?: boolean;
  /** PK "__KEY_…" clause field, when present. */
  pkField?: string;
  /** Synthetic __KEY_* fields in the field list (connector-generated surrogates — selecting one blocks confidence). */
  keyFields: string[];
  /** Synthetic __FK_* fields in the field list (child-table links — nested structure, flagged). */
  fkFields: string[];
  /** WITH CONNECTION override keywords present (URL/QUERY/HTTPHEADER/BODY… — names only, never values). */
  withConnectionKeywords?: string[];
  /** WITH CONNECTION consisted solely of a literal Url override — safe to honor. */
  withConnectionUrl?: string;
}

/**
 * Task #444 — pagination setting concepts the converter understands, mirroring
 * the Qlik REST connector's pagination dialog (doc-verified 2026-08): Offset
 * carries 'Start'/'Count' parameter names + initial values, Next page carries
 * page-number/page-size equivalents, termination is either a 'Total records'
 * path or a Data indicator path, and the cursor styles (Next URL / Next token)
 * carry response field paths.
 */
export type RestPaginationConcept =
  | "startParamName"
  | "startInitialValue"
  | "countParamName"
  | "countInitialValue"
  | "pageParamName"
  | "pageInitialValue"
  | "pageSizeParamName"
  | "pageSizeInitialValue"
  | "totalRecordsPath"
  | "dataIndicatorPath"
  | "nextUrlFieldPath"
  | "nextTokenFieldPath"
  | "nextTokenParamName";
export interface ParsedField {
  /** Output column name (post-AS, or the bare field if no AS). */
  alias: string;
  /** Source expression — bare column name or computed (Sum(Sales), etc.). */
  source: string;
  /** True when source contains a function call. */
  isComputed: boolean;
  projectionKind?: ProjectionKind;
  /** Inferred type cast from Qlik wrappers (Date#, Num#, Money, Timestamp#, Text). */
  castTo?: "text" | "number" | "date" | "datetime";
}

export type ProjectionKind =
  | "wildcard"
  | "direct_reference"
  | "qlik_literal"
  | "sql_expression"
  | "unsupported";

export interface ParsedLoadStatement {
  tableName: string;
  source: ParsedDataSource;
  fields: ParsedField[];
  selectAll: boolean;
  whereClause?: string;
  isParseable: boolean;
  parseFailReason?: string;
  /** Original Qlik statement text — used by emitter for provenance comments. */
  rawScript: string;
  /**
   * Task #84 V2 — when this LOAD was prefixed with `CONCATENATE [(Target)]`,
   * Qlik appends the resulting rows onto an existing table rather than
   * defining a new one. The V2 PowerQuery emitter consumes this to fold
   * the statement into a `Table.Combine(...)` against the target table.
   * Implicit concatenate (no explicit target — Qlik silently appends to
   * any existing table with the same field set) is captured as
   * `concatenateInto: "<implicit>"`.
   */
  concatenateInto?: string;
  /** Explicitly prevents Qlik automatic concatenation. */
  noConcatenate?: boolean;
  /**
   * Task #84 V2 — for `MAPPING LOAD`, Qlik produces a 2-column lookup
   * table consumed by `ApplyMap()`. The first parsed field is the key,
   * the second the value. Captured here (instead of inferring from
   * `fields[0]/fields[1]` in the emitter) so a mis-shaped MAPPING LOAD
   * (1 field, 3+ fields) explicitly fails fast.
   */
  mappingKey?: string;
  mappingValue?: string;
  /**
   * Task #84 V2 — for `BINARY [path]`, Qlik loads the entire data model
   * of another QVF. Power BI has no equivalent (no "import another PBIX's
   * model" operation). The V2 emitter ships a structured manual-review
   * block instead of silently dropping the statement.
   */
  binaryPath?: string;
  /**
   * Task #84 V2 — for `PRECEDING LOAD` (LOAD over LOAD), the outer
   * LOAD's field list is captured here so the emitter can stack
   * Table.AddColumn / Table.SelectColumns over the inner source's M.
   * Inner LOAD's source binding is preserved on `source` (this is the
   * inner LOAD's source — the outer LOAD only renames/projects).
   */
  precedingOuterFields?: ParsedField[];
  /**
   * Ordered inner-to-outer projection layers for nested preceding LOADs.
   * `precedingOuterFields` remains the outermost layer for compatibility.
   */
  precedingProjectionLayers?: ParsedField[][];
  /**
   * Task #296 — transform-load prefix (INTERVALMATCH / GENERIC / HIERARCHY /
   * HIERARCHYBELONGSTO / CROSSTABLE) detected on this statement. When set,
   * the emitter ships a structured manual-review block instead of either
   * silently dropping the statement (paren-arg forms) or mis-translating it
   * as a plain load (paren-less forms) — both were the pre-#296 behavior.
   */
  loadPrefix?: TransformLoadPrefix;
  /** Verbatim text inside the prefix parens (`IntervalMatch(Foo)` → "Foo"). */
  loadPrefixArgs?: string;
  /**
   * Task #296 — INLINE table literal capture. When the literal is
   * well-formed (header row + rectangular data rows) the statement is
   * parseable and the emitter produces real `Table.FromRows` M.
   */
  inlineHeader?: string[];
  inlineRows?: string[][];
  /** Conservative tokenizer findings. Consumers which infer model associations
   * must ignore uncertain fields and surface these for manual review. */
  parserDiagnostics?: LoadParserDiagnostic[];
}

export interface LoadParserDiagnostic {
  code: string;
  message: string;
  tableName?: string;
}

export interface ParseLoadStatementsResult {
  statements: ParsedLoadStatement[];
  diagnostics: LoadParserDiagnostic[];
  truncated: boolean;
  parserVersion: "load-v2";
}

export const LOAD_PARSER_LIMITS = {
  maxScriptChars: 1_000_000,
  maxStatements: 5_000,
  maxFieldsPerStatement: 1_000,
  maxFieldListChars: 100_000,
  maxNestingDepth: 64,
  maxRecursiveDispatchDepth: 64,
} as const;

// ─── Tokenization ────────────────────────────────────────────────────────────

const IDENTIFIER_START_PATTERN = String.raw`[\p{L}_$]`;
const IDENTIFIER_CONTINUE_PATTERN = String.raw`[\p{L}\p{N}\p{M}_$]`;
const BARE_IDENTIFIER_PATTERN = `${IDENTIFIER_START_PATTERN}${IDENTIFIER_CONTINUE_PATTERN}*`;
const QUALIFIED_IDENTIFIER_PATTERN = `${BARE_IDENTIFIER_PATTERN}(?:\\.${BARE_IDENTIFIER_PATTERN})*`;
const IDENTIFIER_CONTINUE_RE = new RegExp(`^${IDENTIFIER_CONTINUE_PATTERN}$`, "u");
const URI_SCHEME_RE = /^[A-Za-z][A-Za-z0-9+.-]*$/;

function codePointBefore(text: string, index: number): string {
  if (index <= 0) return "";
  const end = index - 1;
  const code = text.charCodeAt(end);
  const prior = end > 0 ? text.charCodeAt(end - 1) : 0;
  const start = code >= 0xDC00 && code <= 0xDFFF &&
    prior >= 0xD800 && prior <= 0xDBFF
    ? end - 1
    : end;
  return text.slice(start, index);
}

function codePointAt(text: string, index: number): string {
  if (index >= text.length) return "";
  const value = text.codePointAt(index);
  return value === undefined ? "" : String.fromCodePoint(value);
}

function isIdentifierContinuation(value: string): boolean {
  return !!value && IDENTIFIER_CONTINUE_RE.test(value);
}

function isUriBoundary(ch: string): boolean {
  return !ch || /\s/.test(ch) || ch === ";" || ch === "," || ch === "(" || ch === ")";
}

function isUriSchemeSlashes(text: string, slashIndex: number): boolean {
  if (text[slashIndex] !== "/" || text[slashIndex + 1] !== "/") return false;
  let start = slashIndex - 2;
  if (text[slashIndex - 1] !== ":") return false;
  while (start >= 0 && /[A-Za-z0-9+.-]/.test(text[start])) start--;
  if (start >= 0 && !/[\s(\[,=]/.test(text[start])) return false;
  return URI_SCHEME_RE.test(text.slice(start + 1, slashIndex - 1));
}

/**
 * Split a Qlik script into top-level statements. Respects:
 *   - `// ...` and `/* ... *\/` comments (stripped)
 *   - `REM ... ;` block comments (stripped)
 *   - single- and double-quoted strings (semicolons inside are not separators)
 *   - bracket literals `[...]` (semicolons inside are not separators — Qlik
 *     uses `[` for both identifier quoting and INLINE table literals)
 */
export function splitStatements(script: string): string[] {
  const lexical = splitStatementsDetailed(script);
  return lexical.diagnostics.length ? [] : lexical.statements;
}

function splitStatementsDetailed(script: string): {
  statements: string[];
  diagnostics: LoadParserDiagnostic[];
} {
  const out: string[] = [];
  let cur = "";
  let quote: string | null = null;
  let blockComment = false;
  let lineComment = false;
  let uriToken = false;
  for (let i = 0; i < script.length; i++) {
    const ch = script[i];
    if (uriToken && isUriBoundary(ch)) uriToken = false;
    if (lineComment) {
      if (ch === "\n") {
        lineComment = false;
        cur += "\n";
      }
      continue;
    }
    if (blockComment) {
      if (ch === "*" && script[i + 1] === "/") {
        blockComment = false;
        i++;
        // Comments are whitespace in Qlik grammar. Preserve a separator so
        // `K/*comment*/AS X` cannot collapse into the invented token `KAS`.
        cur += " ";
      } else if (ch === "\n") cur += "\n";
      continue;
    }
    if (quote) {
      const close = quote === "[" ? "]" : quote;
      if (ch === close) {
        if (script[i + 1] === close) {
          cur += ch + script[++i];
          continue;
        }
        quote = null;
      }
    } else if (
      ch === "/" &&
      script[i + 1] === "/" &&
      !uriToken &&
      isUriSchemeSlashes(script, i)
    ) {
      // RFC-style scheme:// begins a URI token, not a Qlik line comment.
      // Keep this state through path-internal // and release it at lexical
      // whitespace or the statement semicolon.
      uriToken = true;
    } else if (ch === "/" && script[i + 1] === "/" && !uriToken) {
      lineComment = true;
      i++;
      continue;
    } else if (ch === "/" && script[i + 1] === "*") {
      blockComment = true;
      i++;
      continue;
    } else if (ch === "'" || ch === '"' || ch === "`" || ch === "[") {
      quote = ch;
    }

    if (ch === ";" && !quote) {
      const trimmed = cur.trim();
      if (trimmed) out.push(trimmed);
      cur = "";
      continue;
    }
    cur += ch;
  }
  if (blockComment || quote) {
    return {
      statements: [],
      diagnostics: [{
        code: blockComment ? "unterminated_block_comment" : "unterminated_quoted_literal",
        message: blockComment
          ? "Unterminated block comment; no partial script was inferred"
          : "Unterminated string or quoted identifier; no partial script was inferred",
      }],
    };
  }
  const tail = cur.trim();
  if (tail) out.push(tail);
  // REM is a comment only when it begins a complete top-level statement.
  const withoutRem = out.filter((statement) => !/^\s*REM(?:\s|$)/i.test(statement));
  return {
    statements: splitControlFlowStatements(withoutRem),
    diagnostics: [],
  };
}

function splitControlFlowStatements(statements: string[]): string[] {
  const out: string[] = [];
  for (const statement of statements) {
    const stripped = stripControlFlowLines(statement).trim();
    if (stripped) out.push(stripped);
  }
  return out;
}

/**
 * Task #296 (review follow-up) — Qlik control-flow clauses carry no
 * semicolons, so without removal they merge into the adjacent statement,
 * whose body then starts with `IF`/`END IF`/… and fails every
 * start-anchored dispatch regex — silently dropping the load (the exact
 * gap class this task closes). A line is stripped only when it is
 * ENTIRELY a control-flow clause, and only at top level (never inside a
 * string or `[...]` literal, so INLINE data rows like `ELSE` survive).
 * The analyzer does NOT evaluate the control flow — every guarded load is
 * analyzed exactly once, unconditionally; `computeParseCompleteness`
 * discloses this. A load written on the SAME line as a control-flow
 * clause (`IF x THEN LOAD …`) is not rescued — the line is kept whole and
 * the caveat message covers that residual honestly.
 */
export const CONTROL_FLOW_LINE_RE =
  /^\s*(?:IF\b[\s\S]*\bTHEN|ELSEIF\b[\s\S]*\bTHEN|ELSE|END\s*IF|FOR\s+(?:EACH\s+)?[\s\S]*|NEXT(?:\s+\w+)?|DO(?:\s+(?:WHILE|UNTIL)\b[\s\S]*)?|LOOP(?:\s+(?:WHILE|UNTIL)\b[\s\S]*)?|SUB\s+\w[\s\S]*|END\s*SUB|EXIT\s+(?:SCRIPT|SUB|FOR|DO)\b[\s\S]*|CALL\s+\w[\s\S]*)\s*;?\s*$/i;

/**
 * Replace every character inside `'…'` / `"…"` strings and `[...]` bracket
 * literals with a space (the delimiters themselves and newlines are kept), so
 * line- or keyword-anchored scans can never fire on string content or INLINE
 * data rows. Shared by the control-flow strip below and by
 * `computeParseCompleteness`'s control-flow counter (which would otherwise
 * emit a false `control_flow_not_evaluated` caveat for an INLINE row whose
 * value happens to be `ELSE`/`NEXT`).
 */
export function maskStringAndBracketLiterals(script: string): string {
  let out = "";
  let inSingle = false;
  let inDouble = false;
  let bracketDepth = 0;
  for (let i = 0; i < script.length; i++) {
    const ch = script[i];
    if (inSingle && ch === "'" && script[i + 1] === "'") {
      out += "  ";
      i++;
    } else if (!inDouble && !bracketDepth && ch === "'") {
      inSingle = !inSingle;
      out += ch;
    } else if (inDouble && ch === '"' && script[i + 1] === '"') {
      out += "  ";
      i++;
    } else if (!inSingle && !bracketDepth && ch === '"') {
      inDouble = !inDouble;
      out += ch;
    } else if (!inSingle && !inDouble && ch === "[") {
      bracketDepth++;
      out += ch;
    } else if (!inSingle && !inDouble && ch === "]" && bracketDepth > 0) {
      bracketDepth--;
      out += ch;
    } else if (ch === "\n" || (!inSingle && !inDouble && bracketDepth === 0)) {
      out += ch;
    } else {
      out += " ";
    }
  }
  return out;
}

function stripControlFlowLines(script: string): string {
  const lines = script.split("\n");
  const maskedLines = maskStringAndBracketLiterals(script).split("\n");
  const kept: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    // Test against the MASKED line: content inside strings/brackets is
    // spaced out, so an INLINE data row `ELSE` never matches, and a line
    // that is mid-literal can never look like a control-flow clause.
    if (CONTROL_FLOW_LINE_RE.test(maskedLines[i])) continue;
    kept.push(lines[i]);
  }
  return kept.join("\n");
}

// ─── Statement parsing ──────────────────────────────────────────────────────

const LIB_CONNECT_RE = /^\s*LIB\s+CONNECT\s+TO\s+['"]([^'"]+)['"]/i;
// Task #440 — custom-connector connect: `CUSTOM CONNECT TO "Provider=QvRestConnector;url=…;"`.
// The connection string is quoted, so splitStatements keeps its inner
// semicolons intact. Credentials may trail the quote as `XUserId is …` —
// detected by presence only, values never captured.
const CUSTOM_CONNECT_RE = /^\s*CUSTOM\s+CONNECT\s+TO\s+(['"])([\s\S]*?)\1/i;
// Task #440 — REST-shaped SELECT markers. Shape 1: `FROM JSON (wrap on) "root"`
// (format keyword followed by a qualifier paren, quoted table, or bracketed
// table — plain `FROM JSON` alone stays SQL: a DB table named JSON is
// representable, and flagging it here would break real SQL selects).
// Shape 2: the connector's synthetic key fields / PK clause (`"__KEY_root"`,
// `__FK_items`) — these never occur in hand-written warehouse SQL, and they
// are what a REST master-table SELECT looks like when the connect kind was
// mis-inferred (the pre-#440 fabricated-Sql.Database bug).
const REST_SELECT_SHAPE_RE = /\bFROM\s+(?:JSON|CSV|XML)\b\s*(?:\(|"|\[)/i;
const REST_SYNTHETIC_MARKER_RE = /__(?:KEY|FK)_\w|\bPK\s+"__KEY_/i;
// WITH CONNECTION is web-connector syntax and can carry secret values
// (HTTPHEADER/QUERY/BODY/PASSWORD) — its presence alone routes to the REST
// path so the statement is flagged with specifics and its preserved script
// goes through value redaction, never through the SQL emitters.
const REST_WITH_CONNECTION_RE = /\bWITH\s+CONNECTION\s*\(/i;
// FROM (JSON|CSV|XML) [(qualifier)] ["path" | [path]] ("." more segments)*
const REST_FROM_RE =
  /\bFROM\s+(JSON|CSV|XML)\b\s*(?:\(([^)]*)\))?\s*((?:"[^"]+"|\[[^\]]+\])(?:\s*\.\s*(?:"[^"]+"|\[[^\]]+\]))*)?/i;
const SQL_SELECT_RE = /^\s*(?:SQL\s+)?SELECT\s+/i;
const LOAD_RE = /^\s*(?:DIRECT\s+QUERY\s+|MAPPING\s+|HIERARCHY\s+|HIERARCHYBELONGSTO\s+|INTERVALMATCH\s+|GENERIC\s+|CROSSTABLE\s+)?LOAD\s+/i;
// Task #84 V2 — CONCATENATE prefix can appear with or without explicit
// target table (`CONCATENATE (Sales) LOAD ...` vs implicit `CONCATENATE LOAD ...`).
// Task #84 V2 — BINARY [path] is always a top-level statement (Qlik enforces
// it must be the very first non-CONNECT statement). We still accept anywhere
// in the script for robustness; the V2 emitter notes the misuse.
const BINARY_RE = /^\s*BINARY\s*\[?([^;\]]+?)\]?\s*$/i;
// Capture the FROM-table identifier and an optional alias (`FROM dbo.Customers c`
// or `FROM dbo.Customers AS c`). Alias is preserved verbatim so JOIN ON
// predicates that reference it (`ON c.Id = o.CustomerId`) survive into
// `Value.NativeQuery` as valid SQL.
// Alias capture excludes SQL keywords that would otherwise be hoovered up as
// "aliases" (`FROM legacy.t WHERE c=1` ⇒ "WHERE" is NOT the alias). Keyword
// list mirrors the JOIN/clause-boundary set used downstream.
// Task #296 — transform-load prefixes with no safe Power Query equivalent.
// Matches both the paren-arg forms (`IntervalMatch(Field) LOAD …`,
// `CrossTable(Attr, Data, 2) LOAD …`) and the paren-less form
// (`GENERIC LOAD …`), optionally preceded by a JOIN or KEEP qualifier
// (`INNER JOIN IntervalMatch(Field) LOAD …` is the canonical Qlik idiom;
// `LEFT KEEP IntervalMatch(Field) LOAD …` is equally legal and was a
// silent drop until the review fix — KEEP shares JOIN's full qualifier
// grammar, including the optional `(TableName)` target).
// HIERARCHYBELONGSTO must precede HIERARCHY in the alternation or the
// longer keyword never matches. The trailing lookahead keeps the inner
// LOAD/SELECT intact for recursive source-binding capture.
const TRANSFORM_PREFIX_RE =
  /^\s*(?:(?:INNER|LEFT|RIGHT|OUTER)\s+)?(?:(?:JOIN|KEEP)\s*(?:\(\s*[^)]+\s*\))?\s+)?(INTERVALMATCH|GENERIC|HIERARCHYBELONGSTO|HIERARCHY|CROSSTABLE)\s*(?:\(([^)]*)\))?\s+(?=(?:LOAD\s|SQL\s+SELECT\s|SELECT\s))/i;
// Task #296 — INLINE literal body: bracket content + optional format qualifier.
const INLINE_BODY_RE = /\bINLINE\s*\[([\s\S]*?)\]\s*(?:\(([^)]*)\))?/i;

function extractTablePrefix(text: string): { name: string; length: number } | undefined {
  let i = 0;
  while (/\s/.test(text[i] ?? "")) i++;
  const start = i;
  if (text[i] === "[" || text[i] === '"' || text[i] === "`") {
    const open = text[i++];
    const close = open === "[" ? "]" : open;
    let raw = open;
    let closed = false;
    while (i < text.length) {
      const ch = text[i++];
      raw += ch;
      if (ch === close) {
        if (text[i] === close) raw += text[i++];
        else { closed = true; break; }
      }
    }
    if (!closed) return undefined;
    while (/\s/.test(text[i] ?? "")) i++;
    if (text[i] !== ":") return undefined;
    i++;
    while (/\s/.test(text[i] ?? "")) i++;
    return { name: cleanAssociationIdent(raw), length: i };
  }
  const match = text.slice(start).match(new RegExp(
    `^(${BARE_IDENTIFIER_PATTERN})\\s*:\\s*`,
    "u",
  ));
  if (!match) return undefined;
  return { name: match[1], length: start + match[0].length };
}

export interface ParseOptions {
  /**
   * Carry-forward `LIB CONNECT TO` connection name → kind hint. The parser
   * tracks the most recent CONNECT name and tags subsequent SQL SELECTs.
   */
  defaultConnectionKind?: SourceKind;
}

/**
 * Parse a full Qlik script. Returns one `ParsedLoadStatement` per
 * LOAD/SELECT block; CONNECT statements are consumed as state and not
 * returned.
 */
export function parseLoadStatements(script: string, opts: ParseOptions = {}): ParsedLoadStatement[] {
  return parseLoadStatementsDetailed(script, opts).statements;
}

export function parseLoadStatementsDetailed(
  script: string,
  opts: ParseOptions = {},
): ParseLoadStatementsResult {
  const diagnostics: LoadParserDiagnostic[] = [];
  let truncated = false;
  if (script.length > LOAD_PARSER_LIMITS.maxScriptChars) {
    diagnostics.push({
      code: "script_size_limit",
      message: `Script exceeds ${LOAD_PARSER_LIMITS.maxScriptChars} characters; no partial model was inferred`,
    });
    return { statements: [], diagnostics, truncated: true, parserVersion: "load-v2" };
  }
  const lexical = splitStatementsDetailed(script);
  diagnostics.push(...lexical.diagnostics);
  if (lexical.diagnostics.length) {
    return { statements: [], diagnostics, truncated: true, parserVersion: "load-v2" };
  }
  let statements = lexical.statements;
  if (statements.length > LOAD_PARSER_LIMITS.maxStatements) {
    diagnostics.push({
      code: "statement_limit",
      message: `Script exceeds ${LOAD_PARSER_LIMITS.maxStatements} statements; no partial model was inferred`,
    });
    statements = [];
    truncated = true;
  }
  const out: ParsedLoadStatement[] = [];
  let connectName: string | undefined;
  let connectKind: SourceKind = opts.defaultConnectionKind ?? "sql_server";
  // Task #440 — most recent CUSTOM/LIB CONNECT's REST evidence, attached to
  // subsequent SELECTs the same way connectName/connectKind carry forward.
  let restConnect: RestMeta | undefined;

  for (const raw of statements) {
    const cleaned = raw.trim();
    if (!cleaned) continue;
    const connectMatch = cleaned.match(LIB_CONNECT_RE);
    if (connectMatch) {
      connectName = connectMatch[1];
      connectKind = inferKindFromConnectionName(connectMatch[1]);
      // LIB CONNECT to a REST-named connection: endpoint/auth/pagination live
      // in the Qlik connection object, NOT in the script — the meta records
      // only how the connection was declared (the emitter flags accordingly).
      restConnect = connectKind === "rest" ? emptyRestMeta("lib") : undefined;
      continue;
    }

    const customMatch = cleaned.match(CUSTOM_CONNECT_RE);
    if (customMatch) {
      const parsed = parseCustomConnect(customMatch[2], cleaned);
      restConnect = parsed.meta;
      connectName = parsed.connectionName;
      connectKind = "rest";
      continue;
    }

    // BINARY is its own top-level statement form (no LOAD/SELECT keyword),
    // so it has to be matched before the table-prefix strip + LOAD/SELECT
    // dispatch below. The trailing path may or may not be bracketed.
    const binaryMatch = cleaned.match(BINARY_RE);
    if (binaryMatch) {
      out.push(parseBinaryStatement(binaryMatch[1].trim(), raw));
      continue;
    }

    // Strip optional `TableName:` prefix before dispatch — Qlik allows
    // (and convention encourages) tagging a LOAD/SELECT with the target
    // table name, which would otherwise hide the LOAD/SELECT keyword from
    // our regexes.
    const tablePrefix = extractTablePrefix(cleaned);
    if (!tablePrefix && /^\s*'(?:[^']|'')+'\s*:/.test(cleaned)) {
      diagnostics.push({
        code: "unsupported_table_label",
        message: `Single-quoted table label is ambiguous and was omitted: ${cleaned.slice(0, 80)}`,
      });
      continue;
    }
    let body = tablePrefix ? cleaned.slice(tablePrefix.length) : cleaned;
    const tableName = tablePrefix ? tablePrefix.name : deriveTableName(cleaned);
    let noConcatenate = false;
    const noConcatMatch = matchLeadingKeyword(body, "NOCONCATENATE");
    if (noConcatMatch) {
      noConcatenate = true;
      let end = noConcatMatch.end;
      while (/\s/.test(body[end] ?? "")) end++;
      body = body.slice(end);
    }
    const associationChanging = [
      "QUALIFY", "UNQUALIFY", "RENAME", "DROP", "LOOSEN",
      "INNER", "LEFT", "RIGHT", "OUTER", "JOIN", "KEEP",
    ].some((keyword) => !!matchLeadingKeyword(body, keyword));
    if (associationChanging) {
      diagnostics.push({
        code: "association_semantics_unsupported",
        message: `Association-changing statement is not modeled: ${body.slice(0, 80)}`,
        tableName,
      });
      if (!TRANSFORM_PREFIX_RE.test(body)) continue;
    }
    if (matchLeadingKeyword(body, "FIRST")) {
      diagnostics.push({
        code: "first_load_prefix_unsupported",
        message: `FIRST-prefixed LOAD for "${tableName}" requires manual review and was omitted`,
        tableName,
      });
      continue;
    }

    // Task #84 V2 — CONCATENATE is a prefix on a LOAD; strip it and remember
    // the target so the emitter can fold this into Table.Combine(target, this).
    let concatenateInto: string | undefined;
    const concatPrefix = parseConcatenatePrefix(body);
    if (concatPrefix) {
      concatenateInto = concatPrefix.target ?? "<implicit>";
      body = body.slice(concatPrefix.length);
    }

    // Task #296 — TRANSFORM_PREFIX_RE must participate in dispatch: the
    // paren-arg prefixed forms (`CrossTable(a,b) LOAD …`) do NOT match
    // LOAD_RE (its optional prefix group is paren-less only), so before
    // this check they fell through the dispatch entirely — a silent drop.
    if (LOAD_RE.test(body) || SQL_SELECT_RE.test(body) || TRANSFORM_PREFIX_RE.test(body)) {
      const stmt = parseOneStatement(tableName, body, cleaned, connectName, connectKind, restConnect);
      if (concatenateInto) stmt.concatenateInto = concatenateInto;
      if (noConcatenate) stmt.noConcatenate = true;
      const dispatchResult = stmt.parseFailReason?.startsWith("parser_dispatch_depth_limit")
        ? [{
            code: "parser_dispatch_depth_limit",
            message: stmt.parseFailReason,
            tableName,
          }]
        : [];
      const fieldResult = dispatchResult.length ? [] : validateAssociationFieldParse(stmt);
      const statementDiagnostics = [
        ...(stmt.parserDiagnostics ?? []).map((item) => ({
          ...item,
          tableName: item.tableName ?? tableName,
        })),
        ...dispatchResult,
        ...fieldResult,
      ];
      stmt.parserDiagnostics = statementDiagnostics.length ? statementDiagnostics : undefined;
      diagnostics.push(...statementDiagnostics);
      out.push(stmt);
    } else if (findTopLevelKeyword(body, "LOAD") >= 0) {
      diagnostics.push({
        code: "unparsed_load_bearing_statement",
        message: `LOAD-bearing statement was not recognized and was omitted: ${body.slice(0, 120)}`,
        tableName,
      });
    }
  }

  const definingLabels = new Set(out.filter((statement) => !statement.concatenateInto).map((statement) => statement.tableName));
  let duplicateDiagnostics = 0;
  for (const tableName of Array.from(definingLabels)) {
    const resolution = resolveUniqueExactStatement(out, tableName);
    if (resolution.status !== "ambiguous") continue;
    const message = `Table label "${tableName}" is defined by ${resolution.statements.length} statements; binding is ambiguous`;
    for (const statement of resolution.statements) {
      statement.isParseable = false;
      statement.parseFailReason = `duplicate_table_label: ${message}`;
      statement.parserDiagnostics = [
        ...(statement.parserDiagnostics ?? []),
        { code: "duplicate_table_label", message, tableName },
      ];
    }
    if (duplicateDiagnostics++ < 100) {
      diagnostics.push({ code: "duplicate_table_label", message, tableName });
    }
  }
  return { statements: out, diagnostics, truncated, parserVersion: "load-v2" };
}

function validateAssociationFieldParse(stmt: ParsedLoadStatement): LoadParserDiagnostic[] {
  const out: LoadParserDiagnostic[] = [];
  if (stmt.precedingOuterFields || stmt.precedingProjectionLayers?.length) {
    const layers = stmt.precedingProjectionLayers
      ?? (stmt.precedingOuterFields ? [stmt.precedingOuterFields] : []);
    for (const [index, layer] of Array.from([stmt.fields, ...layers].entries())) {
      for (const field of layer) {
        if (field.projectionKind !== "unsupported") continue;
        const alreadyReported = (stmt.parserDiagnostics ?? []).some((item) =>
          item.message.includes(field.source) || item.message.includes(field.alias)
        );
        if (!alreadyReported) {
          out.push({
            code: "projection_expression_unsupported",
            message: `Preceding LOAD layer ${index + 1} contains unsupported projection "${field.source}"`,
            tableName: stmt.tableName,
          });
        }
      }
    }
    return out;
  }
  const fieldText = fieldListForStatement(stmt.rawScript);
  if (fieldText !== undefined) {
    const parsed = parseFieldListDetailed(fieldText);
    for (const diagnostic of parsed.diagnostics) {
      out.push({ ...diagnostic, tableName: stmt.tableName });
    }
  }
  return out;
}

function fieldListForStatement(raw: string): string | undefined {
  const load = findTopLevelKeyword(raw, "LOAD");
  if (load < 0) return undefined;
  const start = load + 4;
  const boundaries = ["FROM", "RESIDENT", "INLINE", "AUTOGENERATE"]
    .map((word) => findTopLevelKeyword(raw, word, start))
    .filter((index) => index >= 0);
  if (!boundaries.length) return raw.slice(start);
  return raw.slice(start, Math.min(...boundaries));
}

function parseBinaryStatement(path: string, raw: string): ParsedLoadStatement {
  return {
    tableName: deriveTableName(path) || "BinarySource",
    source: { kind: "binary", raw: raw.trim(), filePath: path },
    fields: [],
    selectAll: false,
    isParseable: false,
    parseFailReason:
      "binary_load_unsupported: BINARY load — Power BI has no equivalent " +
      "(model-import). Re-point the upstream Qlik app's data sources directly.",
    rawScript: raw,
    binaryPath: path,
  };
}

function parseOneStatement(
  tableName: string,
  body: string,
  raw: string,
  connectName: string | undefined,
  connectKind: SourceKind,
  restMeta?: RestMeta,
  dispatchDepth = 0,
): ParsedLoadStatement {
  if (dispatchDepth >= LOAD_PARSER_LIMITS.maxRecursiveDispatchDepth) {
    return placeholder(
      tableName,
      raw,
      "parser_dispatch_depth_limit",
      `Parser recursive dispatch exceeds ${LOAD_PARSER_LIMITS.maxRecursiveDispatchDepth} layers`,
    );
  }
  // Semantic eligibility always precedes source-shape dispatch. In
  // particular, MAPPING LOAD ... INLINE/RESIDENT/FROM must remain a mapping
  // table rather than leaking its source fields into associations.
  if (/^\s*MAPPING\s+/i.test(body)) {
    return parseMappingLoadStructured(
      tableName,
      body,
      raw,
      connectName,
      connectKind,
      restMeta,
      dispatchDepth + 1,
    );
  }

  // Task #296 — transform-load prefixes FIRST. This must run before every
  // other shape check: the paren-less `GENERIC LOAD …` form matches LOAD_RE
  // (and would be swallowed as a plain load), and an inner
  // `… LOAD a, b RESIDENT T` tail would otherwise route to the RESIDENT
  // branch with the prefix silently discarded.
  const prefixMatch = body.match(TRANSFORM_PREFIX_RE);
  if (prefixMatch) {
    return parseTransformPrefixStructured(tableName, body, raw, connectName, connectKind, prefixMatch, restMeta, dispatchDepth + 1);
  }

  // Unparseable shapes — Task #84 V2 captures structured data on the
  // placeholder so the V2 PowerQuery emitter (gated by PBIX_SCRIPT_V2)
  // can ship real M while V1 callers continue to see `isParseable: false`
  // and emit the legacy `Table.FromRows({})` shell.
  // Outer LOAD over inner LOAD or SELECT — Qlik's PRECEDING LOAD lets the
  // outer statement layer renames/computed fields over either an inner
  // LOAD or an inner SQL SELECT. Both shapes route to the same structured
  // parser; the V2 emitter recurses through `dispatchBase` so the inner
  // SELECT becomes a real Sql.Database query and the outer becomes
  // Table.RenameColumns / Table.AddColumn over it.
  const firstLoad = findTopLevelKeyword(body, "LOAD");
  const nextLoad = firstLoad >= 0 ? findTopLevelKeyword(body, "LOAD", firstLoad + 4) : -1;
  const nextSelect = firstLoad >= 0 ? findTopLevelKeyword(body, "SELECT", firstLoad + 4) : -1;
  if (firstLoad >= 0 && (nextLoad >= 0 || nextSelect >= 0)) {
    return parsePrecedingLoadStructured(tableName, body, raw, connectName, connectKind, restMeta, dispatchDepth + 1);
  }
  if (findTopLevelKeyword(body, "INLINE") >= 0) {
    return parseInlineStructured(tableName, body, raw);
  }
  // MAPPING eligibility must win over source shape: MAPPING LOAD RESIDENT is
  // still a mapping table and must never leak into associative relationships.
  const residentIndex = findTopLevelKeyword(body, "RESIDENT");
  if (residentIndex >= 0) {
    const residentTable = parseIdentifierAt(body, residentIndex + "RESIDENT".length);
    const residentTail = residentTable ? skipWhitespace(body, residentTable.end) : -1;
    if (!residentTable || (
      residentTail < body.length &&
      body[residentTail] !== ";" &&
      !["WHERE", "GROUP", "ORDER"].some((keyword) => keywordAt(body, residentTail, keyword))
    )) {
      return placeholder(tableName, raw, "resident_table_ambiguous", "RESIDENT without a supported table identifier");
    }
    return parseResidentStructured(tableName, body, raw, residentTable.value);
  }
  // Check `body` (post table-prefix strip) — `Map1: MAPPING LOAD ...` would
  // otherwise slip through and be mis-classified as a normal LOAD.
  const isSqlSelect = SQL_SELECT_RE.test(body);
  if (isSqlSelect) {
    const topLevelFrom = findTopLevelKeyword(body, "FROM");
    const sourceTail = topLevelFrom >= 0 ? body.slice(topLevelFrom) : "";
    const topLevelWith = findTopLevelKeyword(body, "WITH");
    const withTail = topLevelWith >= 0 ? body.slice(topLevelWith) : "";
    // Task #440 — REST routing. Two triggers, either alone suffices:
    //   1. The active connection is a REST/custom connector (kind "rest").
    //   2. The SELECT itself is REST-shaped (`FROM JSON (wrap on) "root"`,
    //      synthetic __KEY_/__FK_ fields, `PK "__KEY_…"`) — this catches
    //      REST master-table SELECTs even when the connect kind was
    //      mis-inferred, which previously FABRICATED a real Sql.Database
    //      query against a table literally named "JSON" (silent-wrong).
    if (
      connectKind === "rest" ||
      REST_SELECT_SHAPE_RE.test(sourceTail) ||
      REST_SYNTHETIC_MARKER_RE.test(body) ||
      REST_WITH_CONNECTION_RE.test(withTail)
    ) {
      return parseRestSelect(tableName, body, raw, connectName, restMeta);
    }
    return parseSqlSelect(tableName, body, raw, connectName, connectKind);
  }

  // Bare LOAD against a file source.
  return parseFileLoad(tableName, body, raw);
}

// ─── Task #296 — transform-load prefixes + INLINE literals ─────────────────

/**
 * Short per-prefix detail for `parseFailReason` — kept in sync with the
 * emitter's manual-review guidance and the manual-rewrite playbook in
 * `docs/conversion-engine.md`.
 */
const TRANSFORM_PREFIX_DETAIL: Record<TransformLoadPrefix, string> = {
  intervalmatch:
    "INTERVALMATCH LOAD (interval/range join) — no Power BI equivalent; rewrite as an inequality merge (see manual-rewrite playbook)",
  generic:
    "GENERIC LOAD (key/attribute/value pivot into per-attribute tables) — rebuild with Table.Pivot per attribute (see manual-rewrite playbook)",
  hierarchy:
    "HIERARCHY LOAD (adjacent-nodes expansion into level columns) — rebuild with DAX PATH()/PATHITEM() calculated columns (see manual-rewrite playbook)",
  hierarchybelongsto:
    "HIERARCHYBELONGSTO LOAD (ancestor bridge table) — rebuild with DAX PATH() + PATHCONTAINS() or a self-join expansion (see manual-rewrite playbook)",
  crosstable:
    "CROSSTABLE LOAD (unpivot) — rebuild with Table.UnpivotOtherColumns in Power Query (see manual-rewrite playbook)",
};

/**
 * Transform-load prefix (INTERVALMATCH / GENERIC / HIERARCHY /
 * HIERARCHYBELONGSTO / CROSSTABLE) — capture the prefix + args, recursively
 * parse the inner LOAD/SELECT so the upstream source binding survives for
 * provenance, and mark the statement unparseable with an explicit
 * per-prefix reason. The emitter turns this into a structured
 * manual-review block (never a silent drop).
 */
function parseTransformPrefixStructured(
  tableName: string,
  body: string,
  raw: string,
  connectName: string | undefined,
  connectKind: SourceKind,
  match: RegExpMatchArray,
  restMeta?: RestMeta,
  dispatchDepth = 1,
): ParsedLoadStatement {
  const prefix = match[1].toLowerCase() as TransformLoadPrefix;
  const args = (match[2] ?? "").trim() || undefined;
  const innerBody = body.slice((match.index ?? 0) + match[0].length);
  let inner: ParsedLoadStatement | undefined;
  if (LOAD_RE.test(innerBody) || SQL_SELECT_RE.test(innerBody)) {
    inner = parseOneStatement(tableName, innerBody, raw, connectName, connectKind, restMeta, dispatchDepth);
  }
  return {
    tableName,
    source: inner ? { ...inner.source, raw: raw.trim() } : { kind: "unknown", raw: raw.trim() },
    fields: inner?.fields ?? [],
    selectAll: inner?.selectAll ?? false,
    whereClause: inner?.whereClause,
    isParseable: false,
    parseFailReason: `${prefix}_load_unsupported: ${TRANSFORM_PREFIX_DETAIL[prefix]}`,
    rawScript: raw,
    loadPrefix: prefix,
    loadPrefixArgs: args,
  };
}

/**
 * INLINE table literal — semantics are unambiguous (the data IS the
 * statement), so a well-formed literal parses to `inlineHeader` +
 * `inlineRows` and the emitter produces real `Table.FromRows` M.
 * Malformed literals (empty body, blank header cell, a row wider than the
 * header) fall back to an explicit `inline_table_unsupported` placeholder —
 * flagged, never silently dropped. Rows narrower than the header are padded
 * with empty strings (Qlik treats missing trailing INLINE values as null).
 */
function parseInlineStructured(tableName: string, body: string, raw: string): ParsedLoadStatement {
  const m = body.match(INLINE_BODY_RE);
  if (!m) {
    return placeholder(tableName, raw, "inline_table_unsupported", "INLINE keyword without a bracketed literal — paste the values manually");
  }
  const qualifier = (m[2] ?? "").trim();
  const delimMatch = qualifier.match(/delimiter\s+is\s+'?([^',)]+)'?/i);
  const delim = delimMatch ? delimMatch[1].trim() || "," : ",";
  const contentLines = m[1]
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (contentLines.length === 0) {
    return placeholder(tableName, raw, "inline_table_unsupported", "INLINE table literal is empty — nothing to convert");
  }
  const header = splitInlineRow(contentLines[0], delim);
  if (header.length === 0 || header.some((h) => !h)) {
    return placeholder(tableName, raw, "inline_table_unsupported", "INLINE header row has a blank column name — fix the literal or paste manually");
  }
  const rows: string[][] = [];
  for (let i = 1; i < contentLines.length; i++) {
    const cells = splitInlineRow(contentLines[i], delim);
    if (cells.length > header.length) {
      return placeholder(
        tableName,
        raw,
        "inline_table_unsupported",
        `INLINE data row ${i} has ${cells.length} values but the header declares ${header.length} columns — fix the literal or paste manually`,
      );
    }
    while (cells.length < header.length) cells.push("");
    rows.push(cells);
  }

  // Field list between LOAD and INLINE (usually `*`, occasionally explicit).
  const stripped = body.replace(LOAD_RE, "");
  const inlineIdx = findTopLevelKeyword(stripped, "INLINE");
  const fields = parseFieldList(inlineIdx >= 0 ? stripped.slice(0, inlineIdx) : "*");

  // Optional WHERE after the closing bracket/qualifier.
  const literalMatch = inlineIdx >= 0 ? stripped.slice(inlineIdx).match(INLINE_BODY_RE) : null;
  const afterLiteral = literalMatch
    ? stripped.slice(inlineIdx + (literalMatch.index ?? 0) + literalMatch[0].length)
    : "";
  const whereClause = clauseAfterTopLevelKeyword(afterLiteral, "WHERE");

  return {
    tableName,
    source: { kind: "inline", raw: raw.trim() },
    fields,
    selectAll: fields.length === 1 && fields[0].projectionKind === "wildcard",
    whereClause,
    isParseable: true,
    rawScript: raw,
    inlineHeader: header,
    inlineRows: rows,
  };
}

/** Split one INLINE row on the delimiter, honoring `'…'` / `"…"` quoting. */
function splitInlineRow(line: string, delim: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuote: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuote) {
      if (ch === inQuote) {
        inQuote = null;
        continue;
      }
      cur += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      inQuote = ch;
      continue;
    }
    if (ch === delim) {
      out.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  out.push(cur.trim());
  return out;
}

// ─── Task #84 V2 — structured capture for placeholder-class statements ─────

/**
 * RESIDENT LOAD — capture field projection list and WHERE clause so the V2
 * Power Query emitter can build `#"<SourceTable>"` reference + Table.* steps.
 * Still marked `isParseable: false` to preserve V1 emitter behaviour.
 */
function parseResidentStructured(
  tableName: string,
  body: string,
  raw: string,
  sourceTable: string,
): ParsedLoadStatement {
  const stripped = body.replace(LOAD_RE, "");
  const residentIdx = findTopLevelKeyword(stripped, "RESIDENT");
  const fieldText = residentIdx >= 0 ? stripped.slice(0, residentIdx) : stripped;
  const projection = parseFieldListDetailed(fieldText);
  const fields = projection.fields;
  const whereClause = clauseAfterTopLevelKeyword(stripped, "WHERE");
  return {
    tableName,
    source: { kind: "resident", raw: raw.trim(), sourceTable },
    fields,
    selectAll: fields.length === 1 && fields[0].projectionKind === "wildcard",
    whereClause,
    isParseable: false,
    parseFailReason: `resident_load_unsupported: RESIDENT load from ${sourceTable} — model the upstream source instead`,
    rawScript: raw,
    parserDiagnostics: projection.diagnostics.length ? projection.diagnostics : undefined,
  };
}

/**
 * MAPPING LOAD — capture exactly two fields (key, value). A MAPPING LOAD with
 * !=2 fields is invalid Qlik; the V2 emitter rejects with `mapping_arity_invalid`.
 */
function parseMappingLoadStructured(
  tableName: string,
  body: string,
  raw: string,
  connectName: string | undefined,
  connectKind: SourceKind,
  restMeta?: RestMeta,
  dispatchDepth = 1,
): ParsedLoadStatement {
  // Strip MAPPING + LOAD to recover the underlying field list + FROM/RESIDENT.
  const noMapping = body.replace(/^\s*MAPPING\s+/i, "");
  // Reuse SQL/file/resident parsing on the inner body to capture upstream
  // binding (mappings can come from CSV/SQL/RESIDENT just like a regular LOAD).
  const inner = parseOneStatement(tableName, noMapping, raw, connectName, connectKind, restMeta, dispatchDepth);
  const fields = inner.fields;
  const stmt: ParsedLoadStatement = {
    tableName,
    source: { ...inner.source, kind: inner.source.kind === "unknown" ? "mapping" : inner.source.kind },
    fields,
    selectAll: false,
    whereClause: inner.whereClause,
    isParseable: false,
    parseFailReason: "mapping_load_unsupported: MAPPING LOAD — convert to a Power Query merge or DAX RELATED()",
    parserDiagnostics: [{
      code: "mapping_load_unsupported",
      message: "MAPPING LOAD requires manual relationship/model review",
      tableName,
    }],
    rawScript: raw,
    mappingKey: fields[0]?.alias,
    mappingValue: fields[1]?.alias,
  };
  return stmt;
}

/**
 * PRECEDING LOAD — Qlik's `outer LOAD` over `inner LOAD/SELECT`. Capture the
 * outer field projections + the inner statement (via recursive parse so the
 * inner LOAD/SELECT's source binding flows through unchanged).
 */
function parsePrecedingLoadStructured(
  tableName: string,
  body: string,
  raw: string,
  connectName: string | undefined,
  connectKind: SourceKind,
  restMeta?: RestMeta,
  dispatchDepth = 1,
): ParsedLoadStatement {
  // Find the boundary between outer LOAD and inner LOAD/SELECT. Outer LOAD
  // ends at the second LOAD/SELECT keyword (the inner one). Anything between
  // the first LOAD and the second LOAD is the outer field-projection list.
  const outerIndex = findTopLevelKeyword(body, "LOAD");
  const nextLoad = outerIndex >= 0 ? findTopLevelKeyword(body, "LOAD", outerIndex + 4) : -1;
  const nextSelect = outerIndex >= 0 ? findTopLevelKeyword(body, "SELECT", outerIndex + 4) : -1;
  const innerIndex = [nextLoad, nextSelect].filter((index) => index >= 0).sort((a, b) => a - b)[0] ?? -1;
  if (outerIndex < 0 || innerIndex < 0) {
    return placeholder(tableName, raw, "preceding_load_unsupported", "Preceding load (LOAD over LOAD) — manual flatten required");
  }
  const innerKeyword = body.slice(innerIndex, innerIndex + 6).toUpperCase().startsWith("SELECT")
    ? "SELECT"
    : "LOAD";
  let outerFieldText = body.slice(outerIndex + 4, innerIndex);
  // If the inner statement is `SQL SELECT ...`, the trailing `SQL` keyword
  // sits between the outer field list and the inner SELECT — strip it so it
  // doesn't get parsed as part of the last outer field's source expression.
  const trailingSql = findTrailingTopLevelKeyword(outerFieldText, "SQL");
  if (trailingSql >= 0) outerFieldText = outerFieldText.slice(0, trailingSql);
  let innerBody = body.slice(innerIndex);
  if (innerKeyword === "SELECT") {
    // Re-attach the `SQL ` prefix if the original body had it, so the
    // downstream `parseSqlSelect` handler recognizes the dialect.
    const beforeInner = body.slice(0, innerIndex);
    if (findTrailingTopLevelKeyword(beforeInner, "SQL") >= 0) innerBody = `SQL ${innerBody}`;
  }
  const outerProjection = parseFieldListDetailed(outerFieldText);
  const outerFields = outerProjection.fields;
  const inner = parseOneStatement(tableName, innerBody, raw, connectName, connectKind, restMeta, dispatchDepth);
  if (inner.parseFailReason?.startsWith("parser_dispatch_depth_limit")) return inner;
  return {
    tableName,
    source: { ...inner.source, kind: inner.source.kind === "unknown" ? "preceding" : inner.source.kind },
    fields: inner.fields,
    selectAll: inner.selectAll,
    whereClause: inner.whereClause,
    isParseable: false,
    parseFailReason: "preceding_load_unsupported: Preceding load (LOAD over LOAD) — manual flatten required",
    rawScript: raw,
    precedingOuterFields: outerFields,
    precedingProjectionLayers: [
      ...(inner.precedingProjectionLayers ?? (inner.precedingOuterFields ? [inner.precedingOuterFields] : [])),
      outerFields,
    ],
    concatenateInto: inner.concatenateInto,
    parserDiagnostics: [
      ...outerProjection.diagnostics.map((item) => ({
        ...item,
        message: `Preceding LOAD outer layer: ${item.message}`,
      })),
      ...(inner.parserDiagnostics ?? []).map((item) => ({
        ...item,
        message: `Preceding LOAD inner layer: ${item.message}`,
      })),
    ],
  };
}

function parseSqlSelect(
  tableName: string,
  body: string,
  raw: string,
  connectName: string | undefined,
  connectKind: SourceKind,
): ParsedLoadStatement {
  const queryMatch = body.match(/^\s*(?:SQL\s+)?(SELECT\b[\s\S]*)$/i);
  if (!queryMatch) {
    return placeholder(tableName, raw, "native_sql_text_unavailable", "Exact SQL SELECT text could not be extracted");
  }
  const nativeQuery = queryMatch[1].trim();
  // Strip SELECT and bounded row/set modifiers only for projection parsing;
  // native execution retains their exact original spelling and whitespace.
  let select = nativeQuery.replace(/^SELECT\s+/i, "");
  let hasSelectModifier = false;
  const modifier = select.match(
    /^(?:DISTINCT\s+|ALL\s+|TOP\s+(?:\(\s*\d+\s*\)|\d+)(?:\s+PERCENT)?(?:\s+WITH\s+TIES)?\s+)/i,
  );
  if (modifier) {
    hasSelectModifier = true;
    select = select.slice(modifier[0].length);
  }
  const fromIdx = findTopLevelKeyword(select, "FROM");
  if (fromIdx === -1) {
    return placeholder(tableName, raw, "sql_select_no_from", "SQL SELECT without FROM clause");
  }
  const fieldList = select.slice(0, fromIdx);
  const afterFrom = select.slice(fromIdx);
  const parsedSource = parseSqlSource(afterFrom);
  if (!parsedSource) {
    const failed = placeholder(
      tableName,
      raw,
      "sql_source_identifier_unsupported",
      "SQL FROM source is not a complete supported qualified identifier",
    );
    failed.parserDiagnostics = [{
      code: "sql_source_identifier_unsupported",
      message: "SQL FROM source is not a complete supported qualified identifier; no substitute table was inferred",
      tableName,
    }];
    return failed;
  }
  const sourceTableAlias = parsedSource.alias;
  const whereClause = clauseAfterTopLevelKeyword(afterFrom, "WHERE");
  const projection = parseSelectFieldListDetailed(fieldList);
  const fields = projection.fields;
  const seenOutputNames = new Set<string>();
  for (const field of fields) {
    if (field.projectionKind === "wildcard") continue;
    if (seenOutputNames.has(field.alias)) {
      projection.diagnostics.push({
        code: "duplicate_projection_output",
        message: `SQL projection returns duplicate output name "${field.alias}"`,
        tableName,
      });
    }
    seenOutputNames.add(field.alias);
  }
  const joins = parseJoins(afterFrom);
  if (countTopLevelKeyword(afterFrom, "JOIN") !== joins.length) {
    const failed = placeholder(
      tableName,
      raw,
      "sql_join_identifier_unsupported",
      "SQL JOIN source is not a complete supported qualified identifier",
    );
    failed.parserDiagnostics = [{
      code: "sql_join_identifier_unsupported",
      message: "SQL JOIN source is not a complete supported qualified identifier; no partial join was inferred",
      tableName,
    }];
    return failed;
  }

  const sourceSegments = parsedSource.identifier.segments;
  const schema = sourceSegments.length >= 2 ? sourceSegments[sourceSegments.length - 2] : undefined;
  const table = sourceSegments[sourceSegments.length - 1];

  return {
    tableName,
    source: {
      kind: connectKind === "unknown" ? "sql_server" : connectKind,
      connectionName: connectName,
      schema,
      sourceTable: table,
      sourceTableAlias,
      raw: afterFrom.trim(),
      joins,
      nativeQuery,
      nativeQueryRequired:
        hasSelectModifier ||
        joins.length > 0 ||
        ["WHERE", "GROUP", "HAVING", "ORDER", "UNION"].some(
          (keyword) => findTopLevelKeyword(afterFrom, keyword) >= 0,
        ) ||
        fields.some((field) =>
          field.projectionKind !== "direct_reference" &&
          field.projectionKind !== "wildcard"
        ) ||
        fields.some((field) => {
          if (field.projectionKind !== "direct_reference") return false;
          const parsed = parseIdentifierAt(field.source.trim(), 0);
          return (parsed?.segments.length ?? 0) > 1;
        }),
    },
    fields,
    selectAll: fields.length === 1 && fields[0].projectionKind === "wildcard",
    whereClause,
    isParseable: projection.diagnostics.length === 0,
    parseFailReason: projection.diagnostics.length
      ? "sql_projection_unsupported"
      : undefined,
    rawScript: raw,
    parserDiagnostics: projection.diagnostics.length ? projection.diagnostics : undefined,
  };
}

const SQL_SOURCE_CLAUSE_WORDS = [
  "WHERE", "INNER", "LEFT", "RIGHT", "FULL", "JOIN", "ON",
  "GROUP", "ORDER", "HAVING", "UNION",
];

function keywordAt(text: string, index: number, keyword: string): boolean {
  const end = index + keyword.length;
  return text.slice(index, end).toUpperCase() === keyword &&
    !isIdentifierContinuation(codePointBefore(text, index)) &&
    !isIdentifierContinuation(codePointAt(text, end));
}

function parseSqlSource(
  afterFrom: string,
): { identifier: NonNullable<ReturnType<typeof parseIdentifierAt>>; alias?: string } | undefined {
  const from = matchLeadingKeyword(afterFrom, "FROM");
  if (!from) return undefined;
  const identifier = parseIdentifierAt(afterFrom, from.end);
  if (!identifier || identifier.segments.length > 2) return undefined;
  let index = identifier.end;
  const hadWhitespace = /\s/.test(afterFrom[index] ?? "");
  while (/\s/.test(afterFrom[index] ?? "")) index++;
  if (!afterFrom[index] || afterFrom[index] === ";") return { identifier };
  if (SQL_SOURCE_CLAUSE_WORDS.some((word) => keywordAt(afterFrom, index, word))) {
    return { identifier };
  }
  let alias: string | undefined;
  if (keywordAt(afterFrom, index, "AS")) {
    index += 2;
    const parsedAlias = parseIdentifierSegmentAt(afterFrom, skipWhitespace(afterFrom, index));
    if (!parsedAlias) return undefined;
    alias = parsedAlias.value;
    index = parsedAlias.end;
  } else if (hadWhitespace) {
    const parsedAlias = parseIdentifierSegmentAt(afterFrom, index);
    if (!parsedAlias) return undefined;
    alias = parsedAlias.value;
    index = parsedAlias.end;
  } else {
    return undefined;
  }
  index = skipWhitespace(afterFrom, index);
  if (afterFrom[index] && afterFrom[index] !== ";" &&
    !SQL_SOURCE_CLAUSE_WORDS.some((word) => keywordAt(afterFrom, index, word))) return undefined;
  return { identifier, alias };
}

function skipWhitespace(text: string, index: number): number {
  while (/\s/.test(text[index] ?? "")) index++;
  return index;
}

function clauseAfterTopLevelKeyword(text: string, keyword: string): string | undefined {
  const index = findTopLevelKeyword(text, keyword);
  if (index < 0) return undefined;
  return text.slice(index + keyword.length).replace(/;\s*$/, "").trim();
}

function countTopLevelKeyword(text: string, keyword: string): number {
  let count = 0;
  let offset = 0;
  while (offset < text.length) {
    const found = findTopLevelKeyword(text, keyword, offset);
    if (found < 0) break;
    count++;
    offset = found + keyword.length;
  }
  return count;
}

/**
 * Parse JOIN clauses out of a SQL SELECT body. Recognizes `[INNER|LEFT|RIGHT|
 * FULL [OUTER]] JOIN <table> ON <pred>`. ON predicate is captured verbatim
 * up to the next JOIN/WHERE/GROUP/ORDER/HAVING/end-of-string boundary so the
 * emitter can pass it untouched to `Value.NativeQuery`.
 */
function parseJoins(afterFrom: string): ParsedJoin[] {
  const joins: ParsedJoin[] = [];
  let searchFrom = 0;
  while (true) {
    const joinIndex = findTopLevelKeyword(afterFrom, "JOIN", searchFrom);
    if (joinIndex < 0) break;
    const source = parseIdentifierAt(afterFrom, joinIndex + 4);
    if (!source || source.segments.length > 2) break;
    let index = skipWhitespace(afterFrom, source.end);
    let alias: string | undefined;
    if (keywordAt(afterFrom, index, "AS")) {
      const parsedAlias = parseIdentifierSegmentAt(afterFrom, skipWhitespace(afterFrom, index + 2));
      if (!parsedAlias) break;
      alias = parsedAlias.value;
      index = skipWhitespace(afterFrom, parsedAlias.end);
    } else if (!keywordAt(afterFrom, index, "ON")) {
      const parsedAlias = parseIdentifierSegmentAt(afterFrom, index);
      if (!parsedAlias) break;
      alias = parsedAlias.value;
      index = skipWhitespace(afterFrom, parsedAlias.end);
    }
    if (!keywordAt(afterFrom, index, "ON")) break;
    const predicateStart = skipWhitespace(afterFrom, index + 2);
    const boundaries = ["JOIN", "WHERE", "GROUP", "ORDER", "HAVING", "UNION"]
      .map((keyword) => findTopLevelKeyword(afterFrom, keyword, predicateStart))
      .filter((boundary) => boundary >= 0);
    let predicateEnd = boundaries.length ? Math.min(...boundaries) : afterFrom.length;
    if (keywordAt(afterFrom, predicateEnd, "JOIN")) {
      const beforeJoin = afterFrom.slice(predicateStart, predicateEnd);
      for (const modifier of ["LEFT", "RIGHT", "FULL", "INNER"]) {
        const modifierIndex = findLastTopLevelKeyword(beforeJoin, modifier);
        if (modifierIndex >= 0 &&
          /^(?:\s+OUTER)?\s*$/i.test(beforeJoin.slice(modifierIndex + modifier.length))) {
          predicateEnd = predicateStart + modifierIndex;
          break;
        }
      }
    }
    const predicate = afterFrom.slice(predicateStart, predicateEnd).replace(/;\s*$/, "").trim();
    const prefix = afterFrom.slice(0, joinIndex);
    const kind = ["LEFT", "RIGHT", "FULL", "INNER"].find((word) => {
      const wordIndex = findLastTopLevelKeyword(prefix, word);
      return wordIndex >= 0 && /^(?:\s+OUTER)?\s*$/i.test(prefix.slice(wordIndex + word.length));
    }) ?? "";
    const type: ParsedJoin["type"] = kind.startsWith("LEFT")
      ? "left"
      : kind.startsWith("RIGHT")
        ? "right"
        : kind.startsWith("FULL")
          ? "full"
          : "inner";
    const segments = source.segments;
    joins.push({
      type,
      schema: segments.length >= 2 ? segments[segments.length - 2] : undefined,
      table: segments[segments.length - 1],
      alias,
      on: predicate,
    });
    searchFrom = predicateEnd > joinIndex ? predicateEnd : source.end;
  }
  return joins;
}

// ─── Task #440 — REST / custom-connector parsing ────────────────────────────

function emptyRestMeta(connectStatement: RestMeta["connectStatement"]): RestMeta {
  return {
    connectStatement,
    hasCredentials: false,
    headerKeys: [],
    headerNames: [],
    unrecognizedKeys: [],
    keyFields: [],
    fkFields: [],
    hasBody: false,
  };
}

/**
 * Connection-string keys the engine understands. Split into two groups:
 * settings that are read and acted on (url/method/authSchema/…) and settings
 * that are known-benign for a plain GET (timeouts, response sniffing, key
 * generation). ANYTHING ELSE lands in `unrecognizedKeys` and blocks the
 * confident path — an unknown setting could change what the request means,
 * and the rule is flag, never approximate.
 */
const REST_KNOWN_CS_KEYS = new Set([
  // read and acted on
  "provider",
  "url",
  "method",
  "authschema",
  "usewindowsauth",
  "username",
  "userid",
  "password",
  "xuserid",
  "xpassword",
  "queryheaders",
  "securityheaders",
  "httpheaders",
  "paginationtype",
  "body",
  "bodycontent",
  "responsetype",
  "delimiter",
  "hasheader",
  // known-benign for a plain anonymous GET
  "timeout",
  "autodetectresponsetype",
  "checkresponsetypes",
  "keygenerationstrategy",
  "addmissingasnull",
  "skipservercertificatevalidation",
  "allowresponseheaders",
  "allowhttpsonly",
]);

/**
 * Task #444 — alias spellings for each pagination concept, matched against
 * connection-string keys normalized to bare alphanumerics (lowercase, dots/
 * underscores/spaces stripped). Every alias is UNAMBIGUOUS: `…parametername` /
 * `…paramname` / `…parameter` / `…param` / `…name` suffixes always mean "the
 * query parameter's NAME", `…initialvalue` / `…value` / `…initial` always mean
 * the starting value. A real-world spelling missing from this table lands in
 * `unrecognizedKeys` and blocks conversion (fail-closed) — the cost of a
 * missing alias is a flag; the cost of a WRONG alias would be silent-wrong M,
 * so no ambiguous spelling (e.g. bare `paginationstart`) is listed.
 */
const REST_PAGINATION_VALUE_ALIASES: ReadonlyArray<{
  concept: RestPaginationConcept;
  aliases: readonly string[];
}> = [
  {
    concept: "startParamName",
    aliases: [
      "paginationstartparametername",
      "paginationstartparamname",
      "paginationstartparameter",
      "paginationstartparam",
      "paginationstartname",
    ],
  },
  {
    concept: "startInitialValue",
    aliases: ["paginationstartinitialvalue", "paginationstartvalue", "paginationstartinitial"],
  },
  {
    concept: "countParamName",
    aliases: [
      "paginationcountparametername",
      "paginationcountparamname",
      "paginationcountparameter",
      "paginationcountparam",
      "paginationcountname",
    ],
  },
  {
    concept: "countInitialValue",
    aliases: ["paginationcountinitialvalue", "paginationcountvalue", "paginationcountinitial"],
  },
  {
    concept: "pageParamName",
    aliases: [
      "paginationnextpageparametername",
      "paginationnextpageparamname",
      "paginationnextpageparameter",
      "paginationnextpageparam",
      "paginationnextpagename",
      "paginationpageparametername",
      "paginationpageparamname",
      "paginationpageparameter",
      "paginationpageparam",
    ],
  },
  {
    concept: "pageInitialValue",
    aliases: [
      "paginationnextpageinitialvalue",
      "paginationnextpagevalue",
      "paginationnextpageinitial",
      "paginationpageinitialvalue",
      "paginationpagevalue",
    ],
  },
  {
    concept: "pageSizeParamName",
    aliases: [
      "paginationpagesizeparametername",
      "paginationpagesizeparamname",
      "paginationpagesizeparameter",
      "paginationpagesizeparam",
      "paginationpagesizename",
    ],
  },
  {
    concept: "pageSizeInitialValue",
    aliases: ["paginationpagesizeinitialvalue", "paginationpagesizevalue", "paginationpagesizeinitial"],
  },
  {
    concept: "totalRecordsPath",
    aliases: ["paginationtotalrecordspath", "paginationtotalpath", "totalrecordspath"],
  },
  {
    concept: "dataIndicatorPath",
    aliases: ["paginationdataindicatorpath", "dataindicatorpath"],
  },
  {
    concept: "nextUrlFieldPath",
    aliases: ["nexturlfieldpath", "paginationnexturlfieldpath", "paginationnexturlpath"],
  },
  {
    concept: "nextTokenFieldPath",
    aliases: ["nexttokenfieldpath", "paginationnexttokenfieldpath", "paginationnexttokenpath"],
  },
  {
    concept: "nextTokenParamName",
    aliases: [
      "paginationnexttokenparametername",
      "paginationnexttokenparamname",
      "paginationnexttokenparam",
      "nexttokenparametername",
    ],
  },
];
/**
 * Split a `key=value;key=value` connection string. Values may themselves
 * contain `=` (URL query strings) — only the FIRST `=` separates key from
 * value — and may contain `;` (rare, but URLs allow it): a segment without
 * any `=` is treated as a continuation of the previous value.
 */
function parseConnectionStringParams(cs: string): Map<string, string> {
  const params = new Map<string, string>();
  let lastKey: string | undefined;
  for (const segment of cs.split(";")) {
    const eq = segment.indexOf("=");
    if (eq === -1) {
      if (lastKey !== undefined && segment.trim()) {
        params.set(lastKey, `${params.get(lastKey)};${segment.trim()}`);
      }
      continue;
    }
    const key = segment.slice(0, eq).trim().toLowerCase();
    let value = segment.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    }
    if (!key) continue;
    params.set(key, value);
    lastKey = key;
  }
  return params;
}

/**
 * Task #445 — the provably-safe header NAME from one header-setting value.
 * The connector stores `Name%value` pairs joined with `%` (e.g.
 * `X-Api-Key%abc` or `Accept%application/json%X-Tenant%t42`). Names would
 * sit at even positions — but a raw `%` inside ANY value shifts the
 * alternation, and a shifted value fragment can be indistinguishable from a
 * legitimate header token (`X-Api-Key%part%secretPart%tail` would surface
 * `secretPart` as a "name"). No escaping rule reliably disambiguates the
 * delimiter from value content, so extraction is maximally conservative:
 * keep ONLY the leading segment — always a name under this encoding — and
 * only when it is itself token-shaped; NEVER infer later pairs.
 * Under-reporting is fine (guidance points at the Qlik connection for the
 * full list); leaking a value fragment is not.
 */
const HEADER_NAME_TOKEN = /^[A-Za-z][A-Za-z0-9_-]*$/;
function extractHeaderNames(raw: string): string[] {
  const parts = raw.split("%").map((p) => p.trim());
  if (parts.length < 2) return [];
  return HEADER_NAME_TOKEN.test(parts[0]) ? [parts[0]] : [];
}

/**
 * Parse a `CUSTOM CONNECT TO "…"` connection string into REST evidence.
 * SECURITY: credential and header VALUES are never captured — only the fact
 * that they exist (booleans / key names / validated header names). The URL
 * itself IS captured: it is the analyst's own script content and the whole
 * point of the conversion.
 */
function parseCustomConnect(
  cs: string,
  fullStatement: string,
): { meta: RestMeta; connectionName: string } {
  const params = parseConnectionStringParams(cs);
  const get = (k: string): string | undefined => {
    const v = params.get(k);
    return v !== undefined && v !== "" ? v : undefined;
  };

  const meta = emptyRestMeta("custom");
  meta.provider = get("provider");
  meta.url = get("url");
  const method = get("method");
  if (method) meta.method = method.toUpperCase();
  const authSchema = get("authschema");
  if (authSchema) meta.authSchema = authSchema.toLowerCase();
  // useWindowsAuth=true is an auth mode even when authSchema is absent.
  if (!meta.authSchema && /^true$/i.test(get("usewindowsauth") ?? "")) {
    meta.authSchema = "windows";
  }
  meta.hasCredentials =
    Boolean(get("username") || get("userid") || get("password") || get("xuserid") || get("xpassword")) ||
    // Sense exports append `XUserId is …` / `XPassword is …` after the quoted
    // connection string — presence check only, values never read.
    /\bXUserId\b|\bXPassword\b/i.test(fullStatement.replace(cs, ""));
  meta.headerKeys = ["queryheaders", "securityheaders", "httpheaders"].filter((k) => get(k));
  meta.headerNames = Array.from(
    new Set(meta.headerKeys.flatMap((k) => extractHeaderNames(get(k)!))),
  );
  const pagination = get("paginationtype");
  if (pagination && pagination.toLowerCase() !== "none") {
    meta.paginationType = pagination.toLowerCase();
  }
  // Task #444 — capture the companion pagination settings (start/count key
  // names, initial values, termination paths, cursor paths) as structured
  // evidence. Recognized pagination keys are consumed here instead of landing
  // in unrecognizedKeys; anything pagination-ish we can't map stays
  // unrecognized and blocks conversion.
  meta.pagination = capturePaginationEvidence(params);
  meta.hasBody = Boolean(get("body") || get("bodycontent"));
  const responseType = get("responsetype");
  if (responseType) meta.responseType = responseType.toLowerCase();
  meta.delimiter = get("delimiter");
  const hasHeader = get("hasheader");
  if (hasHeader !== undefined) meta.hasHeader = /^true$/i.test(hasHeader);
  meta.unrecognizedKeys = Array.from(params.keys()).filter(
    (k) => !REST_KNOWN_CS_KEYS.has(k) && !isRecognizedPaginationKey(k) && (params.get(k) ?? "") !== "",
  );
  // addMissingAsNull changes load semantics (null-fill vs fail on a missing
  // field), so the value is captured — not treated as benign — and anything
  // other than a clean true/false blocks confidence as unrecognized.
  const addMissingAsNull = get("addmissingasnull");
  if (addMissingAsNull !== undefined) {
    if (/^true$/i.test(addMissingAsNull)) meta.addMissingAsNull = true;
    else if (/^false$/i.test(addMissingAsNull)) meta.addMissingAsNull = false;
    else meta.unrecognizedKeys.push("addmissingasnull");
  }
  // Fail-closed booleans: anything other than an explicit false counts as
  // set. Both change what a converted query can faithfully reproduce, so
  // presence is recorded as evidence and the emitter blocks confidence.
  const skipCert = get("skipservercertificatevalidation");
  if (skipCert !== undefined && !/^false$/i.test(skipCert)) meta.skipsCertValidation = true;
  const respHeaders = get("allowresponseheaders");
  if (respHeaders !== undefined && !/^false$/i.test(respHeaders)) meta.exposesResponseHeaders = true;

  let host: string | undefined;
  if (meta.url) {
    try {
      host = new URL(meta.url).host || undefined;
    } catch {
      host = undefined;
    }
  }
  return { meta, connectionName: host || meta.provider || "CustomConnector" };
}

/** Extract quoted/bracketed segments from a REST FROM table path (`"root"."items"`). */
function parseQuotedPath(pathText: string): string[] {
  const out: string[] = [];
  const re = /"([^"]+)"|\[([^\]]+)\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(pathText)) !== null) out.push((m[1] ?? m[2]).trim());
  return out;
}

/**
 * Task #440 — REST/custom-connector SELECT. Always `isParseable: true` with
 * evidence on `source.rest` (mirroring the QVD pattern: the statement is
 * structurally understood; the EMITTER decides whether the conversion is
 * confident or flagged). A SELECT without any FROM clause still falls back
 * to the generic placeholder — there is nothing structural to report.
 */
function parseRestSelect(
  tableName: string,
  body: string,
  raw: string,
  connectName: string | undefined,
  connectMeta: RestMeta | undefined,
): ParsedLoadStatement {
  const select = body.replace(/^\s*SQL\s+/i, "").replace(/^\s*SELECT\s+/i, "");
  const fromIdx = findTopLevelKeyword(select, "FROM");
  if (fromIdx === -1) {
    return placeholder(tableName, raw, "sql_select_no_from", "SQL SELECT without FROM clause");
  }
  const fieldText = select.slice(0, fromIdx);
  const afterFrom = select.slice(fromIdx);
  const projection = parseSelectFieldListDetailed(fieldText, "rest");
  // Projection parsing is per-field: retain every safely understood field
  // even when a sibling projection is omitted with a diagnostic. Falling
  // back wholesale would re-admit the unsafe sibling through the legacy path.
  const fields = projection.fields;

  const meta: RestMeta = {
    ...emptyRestMeta(connectName ? "lib" : "none"),
    ...(connectMeta ?? {}),
  };

  const restFrom = afterFrom.match(REST_FROM_RE);
  if (restFrom) {
    meta.format = restFrom[1].toLowerCase() as NonNullable<RestMeta["format"]>;
    const qualifier = restFrom[2] ?? "";
    meta.wrap = /\bwrap\s+on\b/i.test(qualifier);
    meta.rootPath = parseQuotedPath(restFrom[3] ?? "");
    // CSV qualifier can carry `header on` + `delimiter is ','` inline.
    if (meta.format === "csv") {
      if (/\bheader\s+on\b/i.test(qualifier)) meta.hasHeader = true;
      if (/\bheader\s+off\b/i.test(qualifier)) meta.hasHeader = false;
      const delimMatch = qualifier.match(/delimiter\s+is\s+(?:'([^']*)'|"([^"]*)"|([^,\s)]+))/i);
      if (delimMatch) meta.delimiter = delimMatch[1] ?? delimMatch[2] ?? delimMatch[3];
    }
    const pkMatch = afterFrom.match(/\bPK\s+"([^"]+)"/i);
    if (pkMatch) meta.pkField = pkMatch[1];
  }

  // SQL-shaped SELECT routed here because the connection is REST: capture the
  // FROM target so the emitter's flag can NAME what the statement reads —
  // nothing else is inferred from it.
  let fallbackTable: string | undefined;
  if (!meta.format) {
    const genericFrom = afterFrom.match(/\bFROM\s+([^\s;,()]+)/i);
    if (genericFrom) fallbackTable = genericFrom[1];
  }

  const withMatch = afterFrom.match(/\bWITH\s+CONNECTION\s*\(([\s\S]*)\)/i);
  if (withMatch) {
    const content = withMatch[1];
    const soleUrl = content.match(/^\s*URL\s+"([^"]+)"\s*$/i);
    if (soleUrl) {
      meta.withConnectionUrl = soleUrl[1];
    } else {
      // Names of the override keywords only — QUERY/HTTPHEADER values can
      // carry API keys and must never be copied into evidence or M comments.
      const kws = content.match(/\b(URL|QUERY|HTTPHEADER|BODY|USERNAME|PASSWORD|CACHE)\b/gi);
      meta.withConnectionKeywords = kws
        ? Array.from(new Set(kws.map((k) => k.toUpperCase())))
        : ["(unrecognized)"];
    }
  }

  const isSynthetic = (f: ParsedField, prefix: RegExp): boolean =>
    prefix.test(f.alias) || prefix.test(cleanIdent(f.source));
  meta.keyFields = fields.filter((f) => isSynthetic(f, /^__KEY_/i)).map((f) => f.alias);
  meta.fkFields = fields.filter((f) => isSynthetic(f, /^__FK_/i)).map((f) => f.alias);

  // WHERE in a REST SELECT has no defined connector semantics — captured so
  // the emitter can flag it (rest_where_clause), never silently dropped.
  const whereClause = clauseAfterTopLevelKeyword(afterFrom, "WHERE");

  const url = meta.withConnectionUrl ?? meta.url;
  return {
    tableName,
    source: {
      kind: "rest",
      connectionName: connectName,
      filePath: url,
      sourceTable: meta.rootPath && meta.rootPath.length > 0 ? meta.rootPath.join(".") : fallbackTable,
      delimiter: meta.delimiter,
      hasHeader: meta.hasHeader,
      raw: afterFrom.trim() || raw.trim(),
      rest: meta,
    },
    fields,
    selectAll: fields.length === 1 && fields[0].projectionKind === "wildcard",
    whereClause,
    isParseable: true,
    rawScript: raw,
    parserDiagnostics: projection.diagnostics.length ? projection.diagnostics : undefined,
  };
}

function parseFileLoad(tableName: string, body: string, raw: string): ParsedLoadStatement {
  // Strip the "LOAD " keyword.
  const stripped = body.replace(LOAD_RE, "");
  const fromIdx = findTopLevelKeyword(stripped, "FROM");
  const parsedSource = fromIdx >= 0 ? parseFileSource(stripped, fromIdx) : undefined;
  if (!parsedSource) {
    return placeholder(tableName, raw, "load_no_from_clause", "LOAD without FROM clause — likely preceding load");
  }
  const { filePath, qualifier } = parsedSource;
  const fieldText = stripped.slice(0, fromIdx);
  const projection = parseFieldListDetailed(fieldText);
  const fields = projection.fields;

  const whereClause = clauseAfterTopLevelKeyword(stripped, "WHERE");

  const { kind, sheet, delimiter, hasHeader, connectionName } = classifyFileSource(filePath, qualifier);

  return {
    tableName,
    source: {
      kind,
      filePath,
      sheet,
      delimiter,
      hasHeader,
      connectionName,
      raw: `FROM ${filePath}${qualifier ? ` (${qualifier})` : ""}`,
    },
    fields,
    selectAll: fields.length === 1 && fields[0].projectionKind === "wildcard",
    whereClause,
    isParseable: true,
    rawScript: raw,
    parserDiagnostics: projection.diagnostics.length ? projection.diagnostics : undefined,
  };
}

function parseFileSource(
  text: string,
  fromIndex: number,
): { filePath: string; qualifier: string } | undefined {
  if (!keywordAt(text, fromIndex, "FROM")) return undefined;
  let index = skipWhitespace(text, fromIndex + 4);
  let filePath = "";
  if (text[index] === "[") {
    const parsed = parseIdentifierSegmentAt(text, index);
    if (!parsed) return undefined;
    filePath = parsed.value;
    index = parsed.end;
  } else {
    const start = index;
    while (index < text.length && !isUriBoundary(text[index])) index++;
    filePath = text.slice(start, index);
  }
  if (!filePath) return undefined;
  index = skipWhitespace(text, index);
  let qualifier = "";
  if (text[index] === "(") {
    const close = findMatchingParen(text, index);
    if (close < 0) return undefined;
    qualifier = text.slice(index + 1, close).trim();
    index = skipWhitespace(text, close + 1);
  }
  if (text[index] === ";") index = skipWhitespace(text, index + 1);
  if (index < text.length && !keywordAt(text, index, "WHERE")) return undefined;
  return { filePath, qualifier };
}

function findMatchingParen(text: string, open: number): number {
  let depth = 0;
  let quote: string | null = null;
  for (let index = open; index < text.length; index++) {
    const ch = text[index];
    if (quote) {
      const close = quote === "[" ? "]" : quote;
      if (ch === close) {
        if (text[index + 1] === close) index++;
        else quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`" || ch === "[") quote = ch;
    else if (ch === "(") depth++;
    else if (ch === ")" && --depth === 0) return index;
  }
  return -1;
}

function parseIdentifierAt(
  text: string,
  offset: number,
): { value: string; end: number; segments: string[] } | undefined {
  let i = offset;
  while (/\s/.test(text[i] ?? "")) i++;
  const segments: string[] = [];
  while (true) {
    const segment = parseIdentifierSegmentAt(text, i);
    if (!segment) return undefined;
    segments.push(segment.value);
    i = segment.end;
    let next = i;
    while (/\s/.test(text[next] ?? "")) next++;
    if (text[next] !== ".") {
      return { value: segments.join("."), end: i, segments };
    }
    i = next + 1;
    while (/\s/.test(text[i] ?? "")) i++;
  }
}

/** Whether text is exactly one physical-column identifier. */
export function isDirectProjectionIdentifier(text: string): boolean {
  return decodeDirectProjectionIdentifier(text) !== undefined;
}

/** Decoded physical-column name, when text is exactly one identifier. */
export function decodeDirectProjectionIdentifier(text: string): string | undefined {
  const parsed = parseIdentifierAt(text, 0);
  return parsed && parsed.segments.length === 1 && text.slice(parsed.end).trim() === ""
    ? parsed.segments[0]
    : undefined;
}

function parseIdentifierSegmentAt(
  text: string,
  offset: number,
): { value: string; end: number } | undefined {
  let i = offset;
  if (text[i] === "[" || text[i] === '"' || text[i] === "`") {
    const open = text[i++];
    const close = open === "[" ? "]" : open;
    let raw = open;
    while (i < text.length) {
      const ch = text[i++];
      raw += ch;
      if (ch === close) {
        if (text[i] === close) raw += text[i++];
        else {
          const value = cleanAssociationIdent(raw);
          return value.length > 0 ? { value, end: i } : undefined;
        }
      }
    }
    return undefined;
  }
  const match = text.slice(i).match(new RegExp(
    `^(${BARE_IDENTIFIER_PATTERN})`,
    "u",
  ));
  return match ? { value: match[1], end: i + match[0].length } : undefined;
}

function parseConcatenatePrefix(
  body: string,
): { target?: string; length: number } | undefined {
  const keyword = matchLeadingKeyword(body, "CONCATENATE");
  if (!keyword) return undefined;
  let index = keyword.end;
  while (/\s/.test(body[index] ?? "")) index++;
  if (body[index] !== "(") return { length: index };
  index++;
  while (/\s/.test(body[index] ?? "")) index++;
  const parsedTarget = parseIdentifierAt(body, index);
  if (!parsedTarget) return undefined;
  const target = parsedTarget.value;
  index = parsedTarget.end;
  while (/\s/.test(body[index] ?? "")) index++;
  if (body[index] !== ")") return undefined;
  index++;
  while (/\s/.test(body[index] ?? "")) index++;
  return { target, length: index };
}

// ─── Field list parsing ─────────────────────────────────────────────────────

const QLIK_CAST_FUNCS: Record<string, NonNullable<ParsedField["castTo"]>> = {
  "date#": "date",
  date: "date",
  "timestamp#": "datetime",
  timestamp: "datetime",
  "num#": "number",
  num: "number",
  money: "number",
  "money#": "number",
  text: "text",
};

export function parseFieldList(text: string): ParsedField[] {
  return parseFieldListDetailed(text).fields;
}

function splitImplicitSelectAlias(
  part: string,
): { source: string; alias: string } | undefined {
  const trimmed = part.trim();
  let aliasStart = -1;
  const last = trimmed[trimmed.length - 1];
  if (last === "]" || last === '"' || last === "`") {
    const open = last === "]" ? "[" : last;
    aliasStart = trimmed.lastIndexOf(open, trimmed.length - 2);
  } else {
    const match = trimmed.match(new RegExp(
      `${QUALIFIED_IDENTIFIER_PATTERN}$`,
      "u",
    ));
    if (match?.index !== undefined) aliasStart = match.index;
  }
  if (aliasStart <= 0 || !/\s/.test(trimmed[aliasStart - 1])) return undefined;
  const source = trimmed.slice(0, aliasStart).trim();
  const aliasText = trimmed.slice(aliasStart).trim();
  const quotedAlias = /^(?:\[|"|`)/.test(aliasText);
  if (
    !source ||
    findTrailingTopLevelKeyword(source, "AS") >= 0 ||
    !isQuotedOrBareIdentifier(aliasText) ||
    (!quotedAlias && !new RegExp(
      `^${BARE_IDENTIFIER_PATTERN}$`,
      "u",
    ).test(aliasText)) ||
    !isCompleteSelectExpression(source) ||
    (!quotedAlias && SQL_RESERVED_ALIAS_WORDS.has(aliasText.toUpperCase()))
  ) return undefined;
  return { source, alias: cleanAssociationIdent(aliasText) };
}

const SQL_RESERVED_ALIAS_WORDS = new Set([
  "AND", "AS", "ASC", "BETWEEN", "BY", "CASE", "DESC", "DISTINCT", "ELSE",
  "END", "FROM", "GROUP", "HAVING", "IN", "IS", "JOIN", "LIKE", "NOT",
  "NULL", "ON", "OR", "ORDER", "OVER", "SELECT", "THEN", "WHEN", "WHERE",
]);

function isCompleteSelectExpression(source: string): boolean {
  const balanced = splitTopLevelDetailed(source);
  if (balanced.error || balanced.parts.length !== 1) return false;
  const trimmed = source.trim();
  const identifierPart = `(?:${BARE_IDENTIFIER_PATTERN}#?|"(?:[^"]|"")*"|\\[(?:[^\\]]|\\]\\])+\\]|` +
    String.raw`\x60(?:[^\x60]|\x60\x60)*\x60)`;
  if (new RegExp(`^${identifierPart}(?:\\s*\\.\\s*${identifierPart})*$`, "u").test(trimmed)) return true;
  if (/^(?:NULL|TRUE|FALSE|CURRENT_(?:DATE|TIME|TIMESTAMP)|LOCALTIME|LOCALTIMESTAMP|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|'(?:[^']|'')*')$/i.test(trimmed)) return true;

  const functionHead = trimmed.match(new RegExp(
    `^${identifierPart}(?:\\s*\\.\\s*${identifierPart})*\\s*\\(`,
    "u",
  ));
  if (functionHead) {
    const openIndex = functionHead[0].lastIndexOf("(");
    if (matchingCloseParenIsEnd(trimmed, openIndex)) return true;
  }
  if (trimmed.startsWith("(") && matchingCloseParenIsEnd(trimmed, 0)) return true;

  // CASE is the only supported free-form implicit-alias expression. Mask
  // literals/quoted identifiers and require the outer CASE to end at END.
  const masked = source.replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"|\[(?:[^\]]|\]\])*\]|`(?:[^`]|``)*`/g, " ");
  if (!matchLeadingKeyword(masked, "CASE") || findTrailingTopLevelKeyword(masked, "END") < 0) return false;
  const words: string[] = [];
  let wordOffset = 0;
  while (wordOffset < masked.length) {
    const nextCase = findTopLevelKeyword(masked, "CASE", wordOffset);
    const nextEnd = findTopLevelKeyword(masked, "END", wordOffset);
    const candidates = [
      nextCase >= 0 ? { index: nextCase, word: "CASE" } : undefined,
      nextEnd >= 0 ? { index: nextEnd, word: "END" } : undefined,
    ].filter((item): item is { index: number; word: string } => !!item)
      .sort((a, b) => a.index - b.index);
    if (!candidates.length) break;
    words.push(candidates[0].word);
    wordOffset = candidates[0].index + candidates[0].word.length;
  }
  let caseDepth = 0;
  for (const word of words) {
    if (word.toUpperCase() === "CASE") caseDepth++;
    else if (--caseDepth < 0) return false;
  }
  return caseDepth === 0;
}

export type ProjectionContext = "qlik" | "sql" | "rest";

export function classifyProjection(
  source: string,
  context: ProjectionContext = "qlik",
): ProjectionKind {
  const trimmed = source.trim();
  if (trimmed === "*" || (context === "sql" && isQualifiedWildcard(trimmed))) return "wildcard";
  if (
    context === "sql" &&
    /^(?:NULL|TRUE|FALSE|CURRENT_(?:DATE|TIME|TIMESTAMP|USER)|SYSTEM_USER|SESSION_USER|USER|LOCALTIME|LOCALTIMESTAMP)$/i.test(trimmed)
  ) {
    return "sql_expression";
  }
  if (context === "qlik" && decodeQlikLiteral(source) !== undefined) {
    return "qlik_literal";
  }
  const identifier = parseIdentifierAt(trimmed, 0);
  if (identifier && trimmed.slice(identifier.end).trim() === "") {
    return "direct_reference";
  }
  if (isCompleteSelectExpression(trimmed)) return "sql_expression";
  const balanced = splitTopLevelDetailed(trimmed);
  if (
    !balanced.error &&
    balanced.parts.length === 1 &&
    /(?:\+|-|\*|\/)/.test(trimmed) &&
    !/[;\u0000]/.test(trimmed)
  ) return "sql_expression";
  return "unsupported";
}

function isQualifiedWildcard(text: string): boolean {
  const star = text.match(/\.\s*\*$/);
  if (!star?.index) return false;
  const qualifier = text.slice(0, star.index);
  const parsed = parseIdentifierAt(qualifier, 0);
  return !!parsed && qualifier.slice(parsed.end).trim() === "";
}

export function decodeDirectProjectionReference(text: string): string[] | undefined {
  const parsed = parseIdentifierAt(text.trim(), 0);
  return parsed && text.trim().slice(parsed.end).trim() === ""
    ? parsed.segments
    : undefined;
}

export type DecodedQlikLiteral =
  | { kind: "text"; value: string }
  | { kind: "number"; value: string }
  | { kind: "boolean"; value: boolean }
  | { kind: "null"; value: null };

export function decodeQlikLiteral(source: string): DecodedQlikLiteral | undefined {
  const trimmed = source.trim();
  if (/^'(?:[^']|'')*'$/.test(trimmed)) {
    return {
      kind: "text",
      value: trimmed.slice(1, -1).replace(/''/g, "'"),
    };
  }
  if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(trimmed)) {
    return { kind: "number", value: trimmed };
  }
  if (/^TRUE$/i.test(trimmed)) return { kind: "boolean", value: true };
  if (/^FALSE$/i.test(trimmed)) return { kind: "boolean", value: false };
  if (/^NULL$/i.test(trimmed)) return { kind: "null", value: null };
  return undefined;
}

function matchingCloseParenIsEnd(text: string, openIndex: number): boolean {
  let depth = 0;
  let quote: "'" | '"' | "`" | "]" | null = null;
  for (let i = openIndex; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      const close = quote === "]" ? "]" : quote;
      if (ch === close) {
        if (text[i + 1] === close) i++;
        else quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") quote = ch;
    else if (ch === "[") quote = "]";
    else if (ch === "(") depth++;
    else if (ch === ")" && --depth === 0) return i === text.length - 1;
  }
  return false;
}

/**
 * SQL permits an implicit projection alias (`source Alias`) unlike Qlik LOAD.
 * Reuse the bounded top-level comma parser, then recover only a lexically
 * isolated final identifier; all genuinely unsupported projections retain
 * the normal field-parser diagnostics.
 */
function parseSelectFieldListDetailed(
  text: string,
  context: "sql" | "rest" = "sql",
): {
  fields: ParsedField[];
  diagnostics: LoadParserDiagnostic[];
} {
  if (text.length > LOAD_PARSER_LIMITS.maxFieldListChars) return parseFieldListDetailed(text, context);
  const split = splitTopLevelDetailed(text.replace(/^\s*,?/, "").trim());
  if (split.error) return { fields: [], diagnostics: [split.error] };
  const fields: ParsedField[] = [];
  const diagnostics: LoadParserDiagnostic[] = [];
  for (const rawPart of split.parts) {
    const part = rawPart.trim().replace(/,$/, "").trim();
    if (!part) continue;
    if (part === "*") {
      fields.push({ alias: "*", source: "*", isComputed: false, projectionKind: "wildcard" });
      continue;
    }
    const direct = parseFieldListDetailed(part, context);
    if (direct.diagnostics.length === 0) {
      fields.push(...direct.fields);
      continue;
    }
    const implicit = splitImplicitSelectAlias(part);
    if (implicit) {
      const projectionKind = classifyProjection(implicit.source, context);
      fields.push({
        alias: implicit.alias,
        source: implicit.source,
        projectionKind,
        isComputed: projectionKind === "sql_expression",
      });
    } else {
      diagnostics.push(...direct.diagnostics);
    }
  }
  appendMixedWildcardDiagnostic(fields, diagnostics);
  return { fields, diagnostics };
}

export function parseFieldListDetailed(
  text: string,
  context: ProjectionContext = "qlik",
): {
  fields: ParsedField[];
  diagnostics: LoadParserDiagnostic[];
} {
  const diagnostics: LoadParserDiagnostic[] = [];
  if (text.length > LOAD_PARSER_LIMITS.maxFieldListChars) {
    return {
      fields: [],
      diagnostics: [{
        code: "field_list_size_limit",
        message: `Field list exceeds ${LOAD_PARSER_LIMITS.maxFieldListChars} characters and was omitted`,
      }],
    };
  }
  const cleaned = text.replace(/^\s*,?/, "").trim();
  if (!cleaned || cleaned === "*") {
    return {
      fields: cleaned === "*"
        ? [{ alias: "*", source: "*", isComputed: false, projectionKind: "wildcard" }]
        : [],
      diagnostics: [],
    };
  }
  const split = splitTopLevelDetailed(cleaned);
  if (split.error) return { fields: [], diagnostics: [split.error] };
  const parts = split.parts;
  const out: ParsedField[] = [];
  for (const rawPart of parts) {
    if (out.length >= LOAD_PARSER_LIMITS.maxFieldsPerStatement) {
      return {
        fields: [],
        diagnostics: [{
          code: "field_limit",
          message: `Field list exceeds ${LOAD_PARSER_LIMITS.maxFieldsPerStatement} fields and was omitted`,
        }],
      };
    }
    const part = rawPart.trim().replace(/,$/, "").trim();
    if (!part) continue;
    const asIndex = findLastTopLevelKeyword(part, "AS");
    let alias: string;
    let source: string;
    if (asIndex >= 0) {
      source = part.slice(0, asIndex).trim();
      const aliasText = part.slice(asIndex + 2).trim();
      if (!source || !isQuotedOrBareIdentifier(aliasText)) {
        diagnostics.push({ code: "ambiguous_alias", message: `Unsupported or ambiguous alias in field "${part}"` });
        continue;
      }
      alias = cleanAssociationIdent(aliasText);
    } else {
      source = part;
      const kind = classifyProjection(source, context);
      if (kind === "wildcard") {
        alias = "*";
      } else if (kind === "direct_reference") {
        const segments = decodeDirectProjectionReference(source);
        alias = context === "sql"
          ? segments?.[segments.length - 1] ?? cleanAssociationIdent(part)
          : segments?.join(".") ?? cleanAssociationIdent(part);
      } else {
        diagnostics.push({
          code: "expression_without_alias",
          message: `Computed expression without AS alias was omitted: "${part}"`,
        });
        continue;
      }
    }
    const projectionKind = classifyProjection(source, context);
    if (projectionKind === "unsupported") {
      diagnostics.push({
        code: "sql_projection_unsupported",
        message: `Unsupported projection expression was omitted: "${part}"`,
      });
      continue;
    }
    const isComputed = projectionKind === "sql_expression" || projectionKind === "qlik_literal";
    let castTo: ParsedField["castTo"];
    const fnMatch = source.match(/^\s*(\w+#?)\s*\(/i);
    if (fnMatch) {
      const fn = fnMatch[1].toLowerCase();
      if (QLIK_CAST_FUNCS[fn]) castTo = QLIK_CAST_FUNCS[fn];
    }
    out.push({
      alias,
      source,
      isComputed,
      projectionKind,
      ...(castTo ? { castTo } : {}),
    });
  }
  appendMixedWildcardDiagnostic(out, diagnostics);
  return { fields: out, diagnostics };
}

function appendMixedWildcardDiagnostic(
  fields: ParsedField[],
  diagnostics: LoadParserDiagnostic[],
): void {
  if (
    fields.length > 1 &&
    fields.some((field) => field.projectionKind === "wildcard")
  ) {
    diagnostics.push({
      code: "mixed_wildcard_projection",
      message: "Wildcard mixed with named or computed projections has an unresolved output schema",
    });
  }
}

/** Split a comma-separated field list, respecting parens and brackets. */
function splitTopLevelDetailed(text: string): {
  parts: string[];
  error?: LoadParserDiagnostic;
} {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  let inStr: string | null = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      const close = inStr === "[" ? "]" : inStr;
      if (ch === close) {
        if (text[i + 1] === close) {
          cur += ch + text[++i];
          continue;
        }
        inStr = null;
      }
      cur += ch;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`" || ch === "[") {
      inStr = ch;
      cur += ch;
      continue;
    }
    if (ch === "(") {
      depth++;
      if (depth > LOAD_PARSER_LIMITS.maxNestingDepth) {
        return { parts: [], error: { code: "nesting_depth_limit", message: `Field nesting exceeds ${LOAD_PARSER_LIMITS.maxNestingDepth}` } };
      }
    } else if (ch === ")") {
      if (--depth < 0) return { parts: [], error: { code: "unbalanced_field_list", message: "Unexpected closing parenthesis in field list" } };
    }
    if (ch === "," && depth === 0) {
      out.push(cur);
      cur = "";
      continue;
    }
    cur += ch;
  }
  if (inStr || depth !== 0) {
    return { parts: [], error: { code: "unbalanced_field_list", message: "Unbalanced quote, identifier, or parentheses in field list" } };
  }
  if (cur.trim()) out.push(cur);
  return { parts: out };
}

function isQuotedOrBareIdentifier(text: string): boolean {
  const value = text.trim();
  if (new RegExp(
    `^${QUALIFIED_IDENTIFIER_PATTERN}$`,
    "u",
  ).test(value)) return true;
  if (/^\[(?:[^\]]|\]\])+\]$/.test(value)) return true;
  if (/^"(?:[^"]|"")+"$/.test(value)) return true;
  return /^`(?:[^`]|``)+`$/.test(value);
}

function cleanAssociationIdent(text: string): string {
  const value = text.trim();
  if (value.startsWith("[") && value.endsWith("]")) return value.slice(1, -1).replace(/\]\]/g, "]");
  if (value.startsWith('"') && value.endsWith('"')) return value.slice(1, -1).replace(/""/g, '"');
  if (value.startsWith("`") && value.endsWith("`")) return value.slice(1, -1).replace(/``/g, "`");
  return value;
}

function matchLeadingKeyword(
  text: string,
  keyword: string,
): { start: number; end: number } | undefined {
  let start = 0;
  while (/\s/.test(text[start] ?? "")) start++;
  const end = start + keyword.length;
  if (text.slice(start, end).toUpperCase() !== keyword.toUpperCase()) return undefined;
  if (isIdentifierContinuation(codePointBefore(text, start))) return undefined;
  if (isIdentifierContinuation(codePointAt(text, end))) return undefined;
  return { start, end };
}

/** Finds a keyword outside strings, quoted identifiers, and parentheses. */
function findTopLevelKeyword(text: string, keyword: string, from = 0): number {
  const upper = keyword.toUpperCase();
  let depth = 0;
  let quote: string | null = null;
  let uriToken = false;
  for (let i = from; i <= text.length - upper.length; i++) {
    const ch = text[i];
    if (uriToken) {
      if (!isUriBoundary(ch)) continue;
      uriToken = false;
    }
    if (quote) {
      const close = quote === "[" ? "]" : quote;
      if (ch === close) {
        if (text[i + 1] === close) { i++; continue; }
        quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`" || ch === "[") { quote = ch; continue; }
    if (ch === "/" && text[i + 1] === "/" && isUriSchemeSlashes(text, i)) {
      uriToken = true;
      i++;
      continue;
    }
    if (ch === "(") { depth++; continue; }
    if (ch === ")") { depth = Math.max(0, depth - 1); continue; }
    if (depth === 0 && text.slice(i, i + upper.length).toUpperCase() === upper &&
      !isIdentifierContinuation(codePointBefore(text, i)) &&
      !isIdentifierContinuation(codePointAt(text, i + upper.length))) return i;
  }
  return -1;
}

function findLastTopLevelKeyword(text: string, keyword: string): number {
  let found = -1;
  let offset = 0;
  while (offset < text.length) {
    const next = findTopLevelKeyword(text, keyword, offset);
    if (next < 0) break;
    found = next;
    offset = next + keyword.length;
  }
  return found;
}

function findTrailingTopLevelKeyword(text: string, keyword: string): number {
  const found = findLastTopLevelKeyword(text, keyword);
  return found >= 0 && !text.slice(found + keyword.length).trim() ? found : -1;
}

// ─── Source classification ──────────────────────────────────────────────────

function classifyFileSource(
  filePath: string,
  qualifier: string,
): {
  kind: SourceKind;
  sheet?: string;
  delimiter?: string;
  hasHeader?: boolean;
  connectionName?: string;
} {
  const q = qualifier.toLowerCase();
  const ext = (filePath.match(/\.(\w+)(?:\?|$|\s)/) || [])[1]?.toLowerCase();
  const libMatch = filePath.match(/^lib:\/\/([^/]+)/i);
  const connectionName = libMatch ? libMatch[1] : undefined;

  // SharePoint connection by name convention (Qlik treats SP as a lib path
  // typically named like "SharePoint_<site>").
  if (connectionName && /sharepoint/i.test(connectionName)) {
    return { kind: "sharepoint", connectionName };
  }

  if (ext === "qvd" || /\bqvd\b/.test(q)) return { kind: "qvd", connectionName };
  if (ext === "parquet" || /\bparquet\b/.test(q)) return { kind: "parquet", connectionName };
  if (ext === "xlsx" || ext === "xlsm" || ext === "xls" || /\b(ooxml|biff)\b/.test(q)) {
    const sheetMatch = qualifier.match(/table\s+is\s+([^,)]+)/i);
    return {
      kind: "excel",
      sheet: sheetMatch ? sheetMatch[1].trim().replace(/^['"[]|['"\]]$/g, "") : undefined,
      hasHeader: /embedded\s+labels/i.test(q),
      connectionName,
    };
  }
  if (ext === "xml" || /\bxml\b/.test(q)) return { kind: "xml", connectionName };
  if (ext === "csv" || ext === "txt" || ext === "tsv" || /\btxt\b/.test(q)) {
    const delimMatch = qualifier.match(/delimiter\s+is\s+'?([^',)]+)'?/i);
    return {
      kind: "csv",
      delimiter: delimMatch ? delimMatch[1].trim() : ",",
      hasHeader: /embedded\s+labels/i.test(q),
      connectionName,
    };
  }
  return { kind: "unknown", connectionName };
}

function inferKindFromConnectionName(name: string): SourceKind {
  const n = name.toLowerCase();
  if (/oracle|orcl/.test(n)) return "oracle";
  if (/postgres|psql/.test(n)) return "postgres";
  if (/mysql|mariadb/.test(n)) return "mysql";
  if (/odbc|dsn/.test(n)) return "odbc";
  if (/sharepoint|spo/.test(n)) return "sharepoint";
  // Task #440 — REST/API connections by name. Token-wise, not substring:
  // "REST_Countries" splits to ["rest","countries"] and matches, while
  // "Restore_DB" stays one token ("restore") and correctly does not.
  const tokens = n.split(/[^a-z0-9]+/);
  if (
    tokens.some(
      (t) => t === "rest" || t === "api" || t === "webapi" || t === "restapi" || t === "http" || t === "https",
    )
  ) {
    return "rest";
  }
  return "sql_server";
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function deriveTableName(raw: string): string {
  if (SQL_SELECT_RE.test(raw)) {
    const from = findTopLevelKeyword(raw, "FROM");
    const identifier = from >= 0 ? parseIdentifierAt(raw, from + 4) : undefined;
    const table = identifier?.segments[identifier.segments.length - 1];
    if (table) return table;
  }
  // Try to derive from FROM clause filename.
  const fromMatch = raw.match(/\bFROM\s+\[?([^\];\s]+)/i);
  if (fromMatch) {
    const path = fromMatch[1];
    const file = path.split(/[\\/]/).pop() || "Table";
    return file.replace(/\.\w+$/, "").replace(/[^A-Za-z0-9_]/g, "_") || "Table";
  }
  return "Table";
}

function cleanIdent(raw: string): string {
  return raw.replace(/^\[|\]$|^"|"$/g, "").trim();
}

function splitSchemaAndTable(qualified: string | undefined): { schema?: string; table?: string } {
  if (!qualified) return {};
  const parts = qualified.replace(/[[\]"]/g, "").split(".");
  if (parts.length >= 2) {
    return { schema: parts[parts.length - 2], table: parts[parts.length - 1] };
  }
  return { table: parts[0] };
}

function placeholder(
  tableName: string,
  raw: string,
  reason: string,
  detail: string,
): ParsedLoadStatement {
  return {
    tableName,
    source: { kind: "unknown", raw: raw.trim() },
    fields: [],
    selectAll: false,
    isParseable: false,
    parseFailReason: `${reason}: ${detail}`,
    rawScript: raw,
  };
}

/** True when the key is recognized pagination vocabulary (either bucket). */
function isRecognizedPaginationKey(key: string): boolean {
  const n = normalizePaginationKey(key);
  return restPaginationConceptByAlias.has(n) || restPaginationHeaderFlagAliases.has(n);
}

/** Pass-via-header / look-in-header flag spellings (boolean semantics: set unless explicit false). */
const REST_PAGINATION_HEADER_FLAG_ALIASES: readonly string[] = [
  "paginationpassviaheader",
  "paginationstartpassviaheader",
  "paginationstartviaheader",
  "paginationcountpassviaheader",
  "paginationcountviaheader",
  "paginationnextpagepassviaheader",
  "paginationnextpageviaheader",
  "paginationpagepassviaheader",
  "paginationpageviaheader",
  "paginationpagesizepassviaheader",
  "paginationpagesizeviaheader",
  "paginationtotalrecordslookinheader",
  "paginationtotallookinheader",
  "paginationlookinheader",
];

const restPaginationHeaderFlagAliases = new Set<string>(REST_PAGINATION_HEADER_FLAG_ALIASES);

/** Task #444 — see `RestMeta.pagination`. */
export interface RestPaginationEvidence {
  /**
   * Recognized pagination settings, keyed by concept. `key` is the exact
   * connection-string key that supplied the value (lowercased, as the parser
   * stores all keys) so flags can name it verbatim.
   */
  settings: Partial<Record<RestPaginationConcept, { key: string; value: string }>>;
  /**
   * Pass-via-header / look-in-header pagination flags that are SET (any value
   * other than an explicit false). Key names only. Header-transported paging
   * is never auto-converted, so presence blocks the loop.
   */
  viaHeaderKeys: string[];
  /**
   * Two different key spellings supplied DIFFERENT values for the same
   * concept — contradictory evidence, blocks the loop (names both keys).
   */
  conflictingKeys: string[];
}

/**
 * Task #444 — collect structured pagination evidence from the parsed
 * connection-string params. Returns undefined when no pagination companion
 * settings are present at all (paginationType itself stays on `RestMeta`).
 */
function capturePaginationEvidence(params: Map<string, string>): RestPaginationEvidence | undefined {
  const settings: RestPaginationEvidence["settings"] = {};
  const viaHeaderKeys: string[] = [];
  const conflictingKeys: string[] = [];
  params.forEach((rawValue, key) => {
    const value = rawValue.trim();
    if (value === "") return;
    const normalized = normalizePaginationKey(key);
    const concept = restPaginationConceptByAlias.get(normalized);
    if (concept) {
      const existing = settings[concept];
      if (existing && existing.value !== value) {
        // Two spellings, two different values — contradictory evidence.
        if (!conflictingKeys.includes(existing.key)) conflictingKeys.push(existing.key);
        conflictingKeys.push(key);
      } else if (!existing) {
        settings[concept] = { key, value };
      }
      return;
    }
    if (restPaginationHeaderFlagAliases.has(normalized)) {
      // Fail-closed boolean, same rule as skipServerCertificateValidation:
      // anything other than an explicit false counts as set.
      if (!/^false$/i.test(value)) viaHeaderKeys.push(key);
    }
  });
  if (Object.keys(settings).length === 0 && viaHeaderKeys.length === 0 && conflictingKeys.length === 0) {
    return undefined;
  }
  return { settings, viaHeaderKeys, conflictingKeys };
}

/** Normalize a (already lowercased) connection-string key for alias matching. */
function normalizePaginationKey(key: string): string {
  return key.replace(/[^a-z0-9]/g, "");
}

const restPaginationConceptByAlias = (() => {
  const map = new Map<string, RestPaginationConcept>();
  for (const { concept, aliases } of REST_PAGINATION_VALUE_ALIASES) {
    for (const a of aliases) map.set(a, concept);
  }
  return map;
})();
