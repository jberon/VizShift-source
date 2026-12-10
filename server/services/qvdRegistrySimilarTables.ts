/**
 * Task #58 — Information-schema query helper for the rebind suggester.
 *
 * Lists tables on the same upstream that share a stem with the broken
 * table name. Reuses the existing probe-credential infrastructure so
 * an admin who already configured drift detection (Task #38) gets
 * rebind suggestions for free.
 *
 * Driver coverage mirrors `qvdRegistryDbProbe.ts`:
 *   - sql_server → tedious      (INFORMATION_SCHEMA.TABLES)
 *   - postgres   → pg           (information_schema.tables)
 *   - mysql      → mysql2       (information_schema.tables)
 *   - odbc / files              → not supported (returns [])
 *   - oracle                    → not supported here (similar-tables suggester is sql_server / postgres / mysql only); credentialed drift probing is supported in Task #63 via oracledb thin mode.
 *
 * The query is bounded server-side: we filter `WHERE TABLE_NAME LIKE
 * '<stem>%'` and cap the result set so a database with 50k tables
 * doesn't stream half of them through us. Stem is the longest
 * leading prefix of length ≥ 3; if the broken name is shorter we fall
 * back to a 1-char prefix (rebind suggestions for `OK` are inherently
 * noisy and the scorer will filter them).
 */
import type { QvdUpstreamConfig, QvdUpstreamKind } from "@shared/schema";
import { parseHostPort } from "./qvdRegistryProbe";
import { getProbeCredentialFor } from "./qvdProbeCredentials";
import { isNoTlsSupportError, MIN_FALLBACK_BUDGET_MS } from "./qvdRegistryDbProbe";
import type { CandidateTable, ListSimilarTablesFn } from "./rebindSuggester";

const DEFAULT_PORTS: Partial<Record<QvdUpstreamKind, number>> = {
  sql_server: 1433,
  postgres: 5432,
  mysql: 3306,
};

const ROW_CAP = 200;
const QUERY_TIMEOUT_MS = 5_000;

function leadingStem(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length >= 3) return trimmed.slice(0, Math.min(8, trimmed.length));
  return trimmed.slice(0, 1);
}

/** Escape `_` and `%` so the LIKE pattern matches literally. */
function escapeLike(part: string): string {
  return part.replace(/[\\%_\[]/g, (ch) => `\\${ch}`);
}

async function listSqlServer(
  cfg: QvdUpstreamConfig,
  brokenTable: string,
): Promise<CandidateTable[]> {
  const cred = await getProbeCredentialFor("sql_server", cfg);
  if (!cred) return [];
  if (!cfg.server) return [];
  const hp = parseHostPort(cfg.server, DEFAULT_PORTS.sql_server!);
  if (!hp) return [];
  const Tedious = await import("tedious");
  const { Connection, Request, TYPES } = Tedious;
  const trustServerCertificate =
    (cred as { trustServerCertificate?: boolean }).trustServerCertificate === true;
  return await new Promise<CandidateTable[]>((resolve) => {
    let settled = false;
    const out: CandidateTable[] = [];
    const finish = (rows: CandidateTable[]) => {
      if (settled) return;
      settled = true;
      try { connection.close(); } catch { /* ignore */ }
      resolve(rows);
    };
    const connection = new Connection({
      server: hp.host,
      authentication: {
        type: "default",
        options: { userName: cred.user, password: cred.password },
      },
      options: {
        port: hp.port,
        database: cred.database ?? cfg.database,
        encrypt: true,
        trustServerCertificate,
        connectTimeout: QUERY_TIMEOUT_MS,
        requestTimeout: QUERY_TIMEOUT_MS,
        rowCollectionOnDone: false,
      },
    });
    const guard = setTimeout(() => finish([]), QUERY_TIMEOUT_MS + 250);
    guard.unref?.();
    connection.on("error", () => finish([]));
    connection.connect((err: any) => {
      if (err) return finish([]);
      // Parameterized: G6 (threat model) requires no raw SQL — all
      // values flow through Tedious named parameters. The only
      // string-interpolated value is the row cap (a hardcoded module
      // constant — not user-controlled).
      const stem = escapeLike(leadingStem(brokenTable));
      const schemaPredicate = cfg.schema ? "AND TABLE_SCHEMA = @schema" : "";
      const sql = `SELECT TOP ${ROW_CAP} TABLE_SCHEMA, TABLE_NAME FROM INFORMATION_SCHEMA.TABLES
                   WHERE TABLE_NAME LIKE @pat ESCAPE '\\' ${schemaPredicate}
                   ORDER BY TABLE_NAME`;
      const req = new Request(sql, (reqErr: any) => {
        clearTimeout(guard);
        if (reqErr) finish([]);
        else finish(out);
      });
      req.addParameter("pat", TYPES.NVarChar, `${stem}%`);
      if (cfg.schema) req.addParameter("schema", TYPES.NVarChar, cfg.schema);
      req.on("row", (cols: any[]) => {
        out.push({
          schema: String(cols[0]?.value ?? "") || null,
          table: String(cols[1]?.value ?? ""),
        });
      });
      try { connection.execSql(req); } catch { finish([]); }
    });
  });
}

async function listPostgres(
  cfg: QvdUpstreamConfig,
  brokenTable: string,
): Promise<CandidateTable[]> {
  const cred = await getProbeCredentialFor("postgres", cfg);
  if (!cred) return [];
  if (!cfg.server) return [];
  const hp = parseHostPort(cfg.server, DEFAULT_PORTS.postgres!);
  if (!hp) return [];
  const pg = await import("pg");
  const { Client } = pg;
  const trust =
    (cred as { trustServerCertificate?: boolean }).trustServerCertificate === true;
  const allowPlaintext =
    (cred as { allowPlaintext?: boolean }).allowPlaintext === true;
  const makeClient = (ssl: { rejectUnauthorized: boolean } | undefined, connectTimeoutMs: number) =>
    new Client({
      host: hp.host,
      port: hp.port,
      user: cred.user,
      password: cred.password,
      database: cred.database ?? cfg.database ?? cred.user,
      connectionTimeoutMillis: connectTimeoutMs,
      statement_timeout: QUERY_TIMEOUT_MS,
      query_timeout: QUERY_TIMEOUT_MS,
      application_name: "vizshift-rebind-similar",
      ...(ssl ? { ssl } : {}),
    });
  // TLS-first; plaintext only when the server has no TLS AND the stored
  // credential explicitly allows it, inside the original deadline —
  // mirrors qvdRegistryDbProbe's fail-closed transport posture. The
  // suggester's silent-[] failure contract is preserved.
  const started = Date.now();
  let client = makeClient({ rejectUnauthorized: !trust }, QUERY_TIMEOUT_MS);
  try {
    await client.connect();
  } catch (err) {
    if (!isNoTlsSupportError(err) || !allowPlaintext) return [];
    const remaining = QUERY_TIMEOUT_MS - (Date.now() - started);
    if (remaining < MIN_FALLBACK_BUDGET_MS) return [];
    client = makeClient(undefined, remaining);
    try { await client.connect(); } catch { return []; }
  }
  try {
    const stem = leadingStem(brokenTable);
    const params: unknown[] = [`${stem}%`];
    let where = "table_name LIKE $1";
    if (cfg.schema) { where += " AND table_schema = $2"; params.push(cfg.schema); }
    const r = await client.query(
      `SELECT table_schema, table_name FROM information_schema.tables
       WHERE ${where} ORDER BY table_name LIMIT ${ROW_CAP}`,
      params,
    );
    return r.rows.map((row: any) => ({
      schema: row.table_schema ?? null,
      table: String(row.table_name),
    }));
  } catch {
    return [];
  } finally {
    try { await client.end(); } catch { /* ignore */ }
  }
}

async function listMysql(
  cfg: QvdUpstreamConfig,
  brokenTable: string,
): Promise<CandidateTable[]> {
  const cred = await getProbeCredentialFor("mysql", cfg);
  if (!cred) return [];
  if (!cfg.server) return [];
  const hp = parseHostPort(cfg.server, DEFAULT_PORTS.mysql!);
  if (!hp) return [];
  const mysql = await import("mysql2/promise");
  const trust =
    (cred as { trustServerCertificate?: boolean }).trustServerCertificate === true;
  const allowPlaintext =
    (cred as { allowPlaintext?: boolean }).allowPlaintext === true;
  // verifyIdentity: mysql2 skips hostname verification without it.
  const connectWith = (
    ssl: { rejectUnauthorized: boolean; verifyIdentity: boolean } | undefined,
    connectTimeoutMs: number,
  ) =>
    mysql.createConnection({
      host: hp.host,
      port: hp.port,
      user: cred.user,
      password: cred.password,
      database: cred.database ?? cfg.database,
      connectTimeout: connectTimeoutMs,
      ...(ssl ? { ssl } : {}),
    });
  // TLS-first; plaintext only on pre-auth HANDSHAKE_NO_SSL_SUPPORT AND
  // explicit credential opt-in, inside the original deadline — mirrors
  // qvdRegistryDbProbe's fail-closed posture.
  const started = Date.now();
  let conn: import("mysql2/promise").Connection | null = null;
  try {
    conn = await connectWith(
      { rejectUnauthorized: !trust, verifyIdentity: !trust },
      QUERY_TIMEOUT_MS,
    );
  } catch (err) {
    if (!isNoTlsSupportError(err) || !allowPlaintext) return [];
    const remaining = QUERY_TIMEOUT_MS - (Date.now() - started);
    if (remaining < MIN_FALLBACK_BUDGET_MS) return [];
    try { conn = await connectWith(undefined, remaining); } catch { return []; }
  }
  try {
    const stem = leadingStem(brokenTable);
    const dbName = cred.database ?? cfg.database ?? cfg.schema;
    if (!dbName) return [];
    // MySQL 8.0 returns information_schema columns in their canonical
    // UPPERCASE (TABLE_NAME) regardless of the case written in the
    // SELECT list — 5.7 echoed the query's casing. Explicit aliases are
    // echoed as written on every version, so alias to lowercase and
    // keep an uppercase fallback read for belt-and-suspenders. Found
    // against a real MySQL 8 server (Task #372): without this, every
    // candidate mapped to {schema:null, table:"undefined"}.
    const [rows] = await conn.query(
      `SELECT TABLE_SCHEMA AS table_schema, TABLE_NAME AS table_name
       FROM information_schema.tables
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME LIKE ?
       ORDER BY TABLE_NAME LIMIT ${ROW_CAP}`,
      [dbName, `${stem}%`],
    );
    return (
      rows as Array<{
        table_schema?: string;
        table_name?: string;
        TABLE_SCHEMA?: string;
        TABLE_NAME?: string;
      }>
    )
      .map((r) => ({
        schema: r.table_schema ?? r.TABLE_SCHEMA ?? null,
        table: String(r.table_name ?? r.TABLE_NAME ?? ""),
      }))
      .filter((c) => c.table.length > 0);
  } catch {
    return [];
  } finally {
    try { await conn.end(); } catch { /* ignore */ }
  }
}

export const defaultListSimilarTables: ListSimilarTablesFn = async (input) => {
  switch (input.kind) {
    case "sql_server":
      return listSqlServer(input.cfg, input.brokenTable);
    case "postgres":
      return listPostgres(input.cfg, input.brokenTable);
    case "mysql":
      return listMysql(input.cfg, input.brokenTable);
    default:
      return [];
  }
};
