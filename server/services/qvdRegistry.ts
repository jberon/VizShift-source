/**
 * QVD source registry — pure logic.
 *
 * The registry is the bridge that turns "Power BI can't read .qvd" from a
 * deal-breaker into a one-time admin step. An admin (analyst+ in the UI,
 * admin role to mutate) registers a mapping like:
 *
 *   filename_pattern: "Sales_*.qvd"
 *   upstream_kind:    "sql_server"
 *   upstream_config:  { server: "warehouse", database: "EDW",
 *                       schema: "dbo", table: "fact_sales" }
 *
 * When the conversion engine encounters a `LOAD ... FROM Sales_2024.qvd`,
 * the M emitter looks up the basename against the registry and emits real
 * `Sql.Database` M against the warehouse instead of a placeholder.
 *
 * Pattern matching is intentionally simple: case-insensitive equality OR
 * single trailing `*` glob on the basename. No regex — admins should be
 * able to look at a row and predict what it matches.
 */
import { z } from "zod";
import { matchPattern, patternSpecificity } from "@shared/qvdPatternMatch";

export const qvdUpstreamKinds = [
  "sql_server",
  // Microsoft Fabric Warehouse — T-SQL over the workspace SQL endpoint.
  // Emits the same `Sql.Database` M as sql_server; kept as its own kind so
  // registry rows say what they actually point at (and so probe/UI logic
  // can treat cloud endpoints differently from on-prem SQL Server).
  "fabric_warehouse",
  "postgres",
  "mysql",
  "oracle",
  "odbc",
  "parquet",
  "csv",
  // Task #468 — REST/Web API endpoint. API-fed QVDs bind to a live
  // `Web.Contents` GET behind a shared URL parameter, mirroring how
  // database-fed QVDs bind to Sql.Database. GET-only by validation;
  // header NAMES are recordable guidance, header VALUES never persist.
  "rest",
] as const;
export type QvdUpstreamKind = (typeof qvdUpstreamKinds)[number];

// Identity fields (server/database/schema/table/dsn/tnsName/serviceName/
// filePath) become parameter default values in emitted Power Query and are
// rendered verbatim into the downloadable deployment checklist. None of them
// legitimately contains a control character, newline, or backtick, so we
// reject those at the boundary: it removes any Markdown-injection foothold in
// the exported checklist and hardens against future inlining regressions in
// the M emitter. `query` is genuinely free-form SQL (multi-line, MySQL
// backtick identifiers) so it is only length-bounded and stripped of the
// dangerous C0 controls, keeping tab/newline/carriage-return.
const CONTROL_OR_BACKTICK = /[\u0000-\u001F\u007F`]/;
const HARD_CONTROLS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
export const identityField = (label: string, max = 256) =>
  z
    .string()
    .max(max, `${label} is too long (max ${max} characters)`)
    .refine(
      (v) => !CONTROL_OR_BACKTICK.test(v),
      `${label} may not contain control characters, newlines, or backticks`,
    );

export const qvdUpstreamConfigSchema = z
  .object({
    server: identityField("server").optional(),
    database: identityField("database").optional(),
    schema: identityField("schema").optional(),
    table: identityField("table").optional(),
    query: z
      .string()
      .max(100000, "query is too long (max 100000 characters)")
      .refine(
        (v) => !HARD_CONTROLS.test(v),
        "query may not contain control characters (tab/newline are allowed)",
      )
      .optional(),
    dsn: identityField("dsn").optional(),
    filePath: identityField("filePath", 1024).optional(),
    tnsName: identityField("tnsName", 4096).optional(),
    serviceName: identityField("serviceName").optional(),
    // REST (Task #468). `url` is an identity field like server/dsn — it
    // becomes a parameter default in emitted M and renders into the
    // deployment checklist verbatim, so the same control/backtick boundary
    // applies. Shape (http(s), GET-only, names-only headers) is enforced
    // in validateUpstreamConfig where the kind is known.
    url: identityField("url", 2048).optional(),
    method: identityField("method", 16).optional(),
    headerNames: z
      .array(identityField("headerNames entry", 256))
      .max(32, "headerNames is too long (max 32 entries)")
      .optional(),
    addMissingAsNull: z.boolean().optional(),
  })
  .strict();

export type QvdUpstreamConfig = z.infer<typeof qvdUpstreamConfigSchema>;

export const qvdRegistryInsertSchema = z.object({
  filenamePattern: z
    .string()
    .min(1)
    .max(255)
    // Disallow path separators — patterns match basename only.
    .refine((p) => !/[\\/]/.test(p), "Pattern must be a basename (no path separators)")
    .refine((p) => (p.match(/\*/g) || []).length <= 1, "Only one '*' wildcard is allowed")
    // Patterns are interpolated into emitted M comments (ambiguity
    // contender lists) and exported checklists — same boundary rule as
    // the identity fields: a newline here could terminate an M `//`
    // comment and inject executable M.
    .refine(
      (p) => !CONTROL_OR_BACKTICK.test(p),
      "Pattern may not contain control characters, newlines, or backticks",
    ),
  upstreamKind: z.enum(qvdUpstreamKinds),
  upstreamConfig: qvdUpstreamConfigSchema,
  // Task #417 — optional composite-identity pins. The dir pin is a real
  // folder path (separators allowed, unlike the pattern) but never a glob;
  // the fingerprint pin is a full sha256 in hex. Empty strings normalize to
  // null so "cleared the field" and "never set" persist identically.
  sourceDirPath: z
    .string()
    .max(512)
    .refine((d) => !d.includes("*"), "Directory pin must be a literal path (no '*' wildcard)")
    // Dir pins are rendered into emitted M comments (ambiguity contender
    // lists) — reject line controls so they can't terminate the comment.
    .refine(
      (d) => !CONTROL_OR_BACKTICK.test(d),
      "Directory pin may not contain control characters, newlines, or backticks",
    )
    .nullable()
    .optional()
    .transform((d) => {
      const t = d?.trim();
      return t ? t : null;
    }),
  contentSha256: z
    .string()
    .nullable()
    .optional()
    .transform((h) => {
      const t = h?.trim().toLowerCase();
      return t ? t : null;
    })
    .refine(
      (h) => h === null || h === undefined || /^[0-9a-f]{64}$/.test(h),
      "Content fingerprint must be a 64-character hex sha256",
    ),
  notes: z.string().max(2000).nullable().optional(),
  createdBy: z.string().nullable().optional(),
});

/** Per-kind config validator — enforces that the right shape is supplied. */
export function validateUpstreamConfig(
  kind: QvdUpstreamKind,
  cfg: QvdUpstreamConfig,
): { ok: true } | { ok: false; error: string } {
  switch (kind) {
    case "sql_server":
    case "fabric_warehouse":
    case "postgres":
    case "mysql":
      if (!cfg.server) return { ok: false, error: `${kind} requires 'server'` };
      if (!cfg.database) return { ok: false, error: `${kind} requires 'database'` };
      if (!cfg.table && !cfg.query)
        return { ok: false, error: `${kind} requires 'table' or 'query'` };
      return { ok: true };
    case "oracle":
      // Task #63: probeOracle needs either a TNS name (alias / full
      // descriptor) OR Easy Connect (server + serviceName). server-only
      // (no serviceName) cannot build a connect string.
      if (!cfg.tnsName && !cfg.server)
        return { ok: false, error: "oracle requires 'tnsName' or 'server'+'serviceName'" };
      if (cfg.tnsName && cfg.server)
        // Task #63 hardening: forbid setting both. The connect-string
        // builder would silently prefer tnsName, hiding operator intent.
        return {
          ok: false,
          error: "oracle accepts EITHER 'tnsName' OR 'server'+'serviceName', not both",
        };
      if (!cfg.tnsName && cfg.server && !cfg.serviceName)
        return { ok: false, error: "oracle Easy Connect requires 'serviceName' (host:port/service)" };
      if (!cfg.table && !cfg.query)
        return { ok: false, error: "oracle requires 'table' or 'query'" };
      return { ok: true };
    case "odbc":
      if (!cfg.dsn) return { ok: false, error: "odbc requires 'dsn'" };
      if (!cfg.query) return { ok: false, error: "odbc requires 'query'" };
      return { ok: true };
    case "parquet":
    case "csv":
      if (!cfg.filePath)
        return { ok: false, error: `${kind} requires 'filePath'` };
      return { ok: true };
    case "rest": {
      // Task #468 — REST endpoint. Fail-closed on everything outside the
      // shipped safe subset: http(s) URL, GET only, header NAMES only.
      if (!cfg.url) return { ok: false, error: "rest requires 'url'" };
      let parsed: URL;
      try {
        parsed = new URL(cfg.url);
      } catch {
        return { ok: false, error: `rest 'url' is not a valid URL: '${cfg.url}'` };
      }
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:")
        return { ok: false, error: "rest 'url' must use http:// or https://" };
      // Same honesty guard as headerNames, applied to the URL itself: the
      // registry never stores credentials. A user:password@ prefix would be
      // persisted, echoed on every registry read, and emitted verbatim as
      // the Power BI parameter default — reject it at the write boundary.
      if (parsed.username || parsed.password)
        return {
          ok: false,
          error:
            "rest 'url' must not embed credentials (user:password@) — secrets are never stored in the registry; Power BI supplies auth at refresh time (for header-based auth, list the header name in headerNames)",
        };
      // Best-effort tripwire for the query-string variant of the same paste
      // (?api_key=…, ?access_token=…). Exact-match on normalized names plus
      // credential suffixes — deliberately NOT contains-matching, so
      // ?author=… or ?monkey=… stay legal. False negatives are possible;
      // this is a write-boundary honesty guard, not a scanner.
      for (const qName of Array.from(parsed.searchParams.keys())) {
        const norm = qName.toLowerCase().replace(/[-_]/g, "");
        const exact = new Set([
          "key", "apikey", "token", "auth", "authorization", "password",
          "passwd", "pwd", "secret", "sig", "signature", "bearer",
          "credential", "credentials", "accesskey", "sas", "saskey",
        ]);
        // Suffix matching (never contains) also catches the prefixed
        // signed-URL families — X-Amz-Signature / X-Amz-Credential /
        // X-Amz-Security-Token (AWS SigV4), AWSAccessKeyId (SigV2),
        // X-Goog-Signature / X-Goog-Credential (GCS), x-signature, x-sig,
        // Azure SAS `sig` — a signed URL IS the credential.
        const suffixes = [
          "token", "secret", "password", "apikey", "signature", "sig",
          "credential", "credentials", "accesskey", "accesskeyid", "authkey",
        ];
        if (exact.has(norm) || suffixes.some((s) => norm.endsWith(s)))
          return {
            ok: false,
            error: `rest 'url' query parameter '${qName}' looks like a credential — secrets are never stored in the registry; remove it and let Power BI supply auth at refresh time (Web API key or query re-added in Power BI's own credential prompt)`,
          };
      }
      if (cfg.method && cfg.method.trim().toUpperCase() !== "GET")
        return {
          ok: false,
          error:
            "rest supports method 'GET' only — a non-GET request can't be safely re-issued on every scheduled refresh, so it can never bind to a refreshable query",
        };
      for (const h of cfg.headerNames ?? []) {
        const t = h.trim();
        if (!t) return { ok: false, error: "headerNames entries must not be empty" };
        // The single most important honesty guard on this kind: a pasted
        // "X-Api-Key: abc123" pair must never smuggle a secret VALUE into
        // the registry row. Reject the classic paste shapes explicitly…
        if (t.includes(":") || t.includes("="))
          return {
            ok: false,
            error: `headerNames entries are header NAMES only (got '${t}') — values are re-entered in Power BI and are never stored in the registry`,
          };
        // …then require an RFC 7230 token (backtick excluded — identity
        // fields ban it globally), so names embed safely in emitted M.
        if (!/^[!#$%&'*+.^_|~0-9A-Za-z-]+$/.test(t))
          return { ok: false, error: `'${t}' is not a valid HTTP header name` };
      }
      return { ok: true };
    }
  }
}

// Pattern matching lives in shared/qvdPatternMatch.ts (Task #405: the client
// highlights suggestion rows for a ?file= deep link with the SAME matcher the
// server uses for its suggestion↔file join). Re-exported here so server-side
// callers keep their historical import path.
export { matchPattern };

/**
 * Extract the basename from a Qlik-style path (handles \ and /).
 *
 * INDEX LOCKSTEP (Task #397): every `job_qvd_index` basename flows through
 * this function (both extractors + the bare-.qvd upload fallback). If its
 * behavior changes, bump JOB_QVD_INDEX_BACKFILL_MARKER_KEY in
 * server/storage/jobQvdIndexSync.ts — jobQvdIndexParserLockstep.test.ts
 * hashes this function's source and fails until that decision is made.
 */
export function basenameOf(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

export type QvdRegistryEntry = {
  id: string;
  filenamePattern: string;
  upstreamKind: QvdUpstreamKind;
  upstreamConfig: QvdUpstreamConfig;
};

/**
 * Pick the best registry entry for a given QVD path. Specificity beats
 * pattern order: an exact pattern wins over a wildcard, and a longer
 * non-wildcard segment wins over a shorter one. This makes admin intent
 * predictable when overlapping patterns exist (e.g. `Sales_*.qvd` and
 * `Sales_2024.qvd` both registered).
 *
 * @deprecated Task #417 — this is the silent first-match-wins lookup:
 * two entries tied on specificity resolve to whichever sorts first, with
 * no ambiguity signal and no pin awareness. Binding decisions must go
 * through `matchQvdComposite` (shared/qvdPatternMatch.ts), which returns
 * zero/one/MANY and honors dir/fingerprint pins — see
 * `buildQvdLookup` (qvdRegistryLookup.ts) for the canonical wiring.
 * Retained for callers that need a quick advisory "is there any mapping
 * for this name?" answer and for existing tests.
 */
export function lookupQvdRegistry<T extends QvdRegistryEntry>(
  entries: T[],
  qvdPath: string,
): T | null {
  const base = basenameOf(qvdPath);
  const matches = entries.filter((e) => matchPattern(e.filenamePattern, base));
  if (matches.length === 0) return null;
  matches.sort(
    (a, b) => patternSpecificity(b.filenamePattern) - patternSpecificity(a.filenamePattern),
  );
  return matches[0];
}
