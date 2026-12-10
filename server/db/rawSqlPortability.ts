/**
 * Raw-SQL portability scanner — catches SQL Server-only constructs hiding in
 * raw `` sql`…` `` templates before they crash a SQLite (local install) boot.
 *
 * Why: TypeScript stays green and the mssql-pinned unit suite never executes
 * these templates, so an unported DATEDIFF/MERGE/sp_getapplock only fails at a
 * customer's first boot under the sqlite default (dashboard stats 500'd with
 * "no such column: SECOND" the day the dev workspace flipped, 2026-08-05).
 *
 * What it does: extracts every `sql`-tagged template literal (and
 * `sql.raw("…")` string argument, including ones nested inside a template's
 * interpolations) and flags any that contains an MSSQL-only construct
 * without a nearby `isMssql()` / `isSqlite()` provider branch.
 *
 * Consumed by:
 *   - server/db/rawSqlPortability.guard.test.ts (vitest, runs with `npm test`)
 *   - scripts/preflight.ts check `portable-raw-sql`
 *
 * This module is intentionally fs/pure-only (no server imports) so scripts
 * can import it without booting the server (CLI/server import boundary).
 */

export interface RawSqlOffender {
  file: string;
  line: number;
  construct: string;
  snippet: string;
}

/** Constructs that parse-fail or silently misbehave on SQLite. */
export const MSSQL_ONLY_CONSTRUCTS: ReadonlyArray<{ name: string; re: RegExp }> = [
  { name: "DATEDIFF()", re: /\bDATEDIFF\s*\(/i },
  { name: "DATEADD()", re: /\bDATEADD\s*\(/i },
  { name: "CONVERT(VARCHAR…)", re: /\bCONVERT\s*\(\s*N?VARCHAR/i },
  { name: "HOLDLOCK hint", re: /\bHOLDLOCK\b/i },
  { name: "sp_getapplock", re: /\bsp_getapplock\b/i },
  { name: "UPDLOCK hint", re: /\bUPDLOCK\b/i },
  { name: "READPAST hint", re: /\bREADPAST\b/i },
  { name: "SYSUTCDATETIME()", re: /\bSYSUTCDATETIME\s*\(/i },
];

/**
 * Files where MSSQL-only SQL is legitimate WITHOUT a provider branch.
 * Every entry needs a reason — this list is the audited exemption record.
 */
export const RAW_SQL_SCAN_ALLOWLIST: ReadonlyArray<{ pattern: RegExp; reason: string }> = [
  {
    pattern: /(^|\/)server\/db\/sqlCompat\.ts$/,
    reason: "the sanctioned provider-branch module itself",
  },
  {
    pattern: /(^|\/)server\/auth\/samlCacheProvider\.ts$/,
    reason:
      "SAML replay cache — unreachable under sqlite (local single-user mode never engages SSO)",
  },
  {
    pattern: /(^|\/)server\/services\/qvdRegistry/,
    reason:
      "external SQL Server probes — they always speak T-SQL to the customer's SQL Server, regardless of the app's own provider",
  },
  {
    pattern: /mssql/i,
    reason:
      "intrinsically-mssql tooling/modules (db.mssql, schema.mssql, mssql-migrate/rollback, mssql-table-count, …)",
  },
  {
    pattern: /(^|\/)scripts\/(setup-db|restore-drill|migration-dry-run|generate-sqlite-baseline)\.ts$/,
    reason: "maintenance tooling that intentionally targets SQL Server only",
  },
];

export function isAllowlisted(file: string): { reason: string } | null {
  const normalized = file.replace(/\\/g, "/");
  for (const entry of RAW_SQL_SCAN_ALLOWLIST) {
    if (entry.pattern.test(normalized)) return { reason: entry.reason };
  }
  return null;
}

/** How many lines ABOVE a template we search for an isMssql()/isSqlite()
 *  branch. Covers the `if (isMssql()) { … }` / ternary shapes in the
 *  codebase while staying local enough that a branch guarding one template
 *  doesn't accidentally bless an unrelated one far below it. */
const GUARD_WINDOW_LINES = 45;

const GUARD_RE = /\bis(?:Mssql|Sqlite)\s*\(/;

interface TemplateSpan {
  /** 0-based char offset of the opening backtick / quote. */
  start: number;
  /** 0-based char offset one past the closing backtick / quote. */
  end: number;
  /** Raw template body (interpolations included verbatim). */
  body: string;
}

/**
 * Extract `sql`-tagged template literals from TypeScript source.
 *
 * Deliberately simple: a template span runs from an opening backtick whose
 * preceding code ends with the `sql` tag (optionally with a generic
 * parameter, possibly spanning lines) or with `sql.raw(`, to the next
 * unescaped backtick. Interpolation bodies are kept verbatim so nested
 * `sql.raw("…mssql-only…")` strings are scanned too. Known limitation:
 * a backtick inside an interpolation would truncate the span — the codebase
 * has none, and the guard test's fixture coverage keeps us honest.
 */
export function extractSqlTemplateSpans(source: string): TemplateSpan[] {
  const spans: TemplateSpan[] = [];
  for (let i = 0; i < source.length; i++) {
    if (source[i] !== "`") continue;
    // Is this backtick opening an sql-tagged template?
    const prefix = source.slice(Math.max(0, i - 600), i);
    const tagged =
      /\bsql\s*$/.test(prefix) || // sql`
      /\bsql\s*<[\s\S]{0,560}?>\s*$/.test(prefix) || // sql<{…}>`
      /\bsql\s*\.\s*raw\s*\(\s*$/.test(prefix); // sql.raw(`
    // Find the closing unescaped backtick either way, so untagged templates
    // are skipped as a whole (their bodies are not SQL).
    let j = i + 1;
    while (j < source.length) {
      if (source[j] === "\\") {
        j += 2;
        continue;
      }
      if (source[j] === "`") break;
      j++;
    }
    if (tagged && j < source.length) {
      spans.push({ start: i, end: j + 1, body: source.slice(i + 1, j) });
    }
    i = j; // resume after the closing backtick
  }
  // sql.raw("…") / sql.raw('…') string arguments (they may sit inside a
  // template interpolation — already covered above — or stand alone).
  const rawStr = /\bsql\s*\.\s*raw\s*\(\s*(["'])((?:\\.|(?!\1)[^\\])*)\1/g;
  let m: RegExpExecArray | null;
  while ((m = rawStr.exec(source)) !== null) {
    const start = m.index;
    const insideExisting = spans.some((s) => start > s.start && start < s.end);
    if (!insideExisting) {
      spans.push({ start, end: start + m[0].length, body: m[2] });
    }
  }
  return spans.sort((a, b) => a.start - b.start);
}

function lineOfOffset(source: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < source.length; i++) {
    if (source[i] === "\n") line++;
  }
  return line;
}

/**
 * Scan one file's source. Returns an offender per (template, construct)
 * where the construct appears in an sql-tagged raw template and NO
 * isMssql()/isSqlite() branch exists in the template itself or within
 * GUARD_WINDOW_LINES above it.
 */
export function scanSourceForUnbranchedMssqlSql(
  source: string,
  file: string,
): RawSqlOffender[] {
  const offenders: RawSqlOffender[] = [];
  const lines = source.split("\n");
  for (const span of extractSqlTemplateSpans(source)) {
    const hits = MSSQL_ONLY_CONSTRUCTS.filter((c) => c.re.test(span.body));
    if (hits.length === 0) continue;
    const startLine = lineOfOffset(source, span.start);
    const endLine = lineOfOffset(source, span.end);
    const windowStart = Math.max(0, startLine - 1 - GUARD_WINDOW_LINES);
    const window = lines.slice(windowStart, endLine).join("\n");
    if (GUARD_RE.test(window)) continue;
    for (const hit of hits) {
      offenders.push({
        file,
        line: startLine,
        construct: hit.name,
        snippet: span.body.trim().slice(0, 120),
      });
    }
  }
  return offenders;
}

/** Walk dirs (sync fs supplied by caller-agnostic import) and scan every
 *  non-test .ts file that is not allowlisted. */
export async function scanTreeForUnbranchedMssqlSql(
  roots: string[],
): Promise<RawSqlOffender[]> {
  const { promises: fs } = await import("node:fs");
  const path = await import("node:path");
  const offenders: RawSqlOffender[] = [];
  async function walk(dir: string): Promise<void> {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name === "node_modules" || e.name === "dist") continue;
        await walk(p);
      } else if (
        e.name.endsWith(".ts") &&
        !e.name.endsWith(".test.ts") &&
        !e.name.endsWith(".spec.ts") &&
        !isAllowlisted(p)
      ) {
        const src = await fs.readFile(p, "utf8");
        offenders.push(...scanSourceForUnbranchedMssqlSql(src, p));
      }
    }
  }
  for (const root of roots) await walk(root);
  return offenders;
}
