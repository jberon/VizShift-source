/**
 * Default credential-aware DB probe for the QVD registry validator
 * (Task #38). Implements real `SELECT … LIMIT 0` checks for the three
 * relational kinds that ship with a pure-JS driver:
 *
 *   - sql_server → tedious      (already a runtime dep)
 *   - postgres   → pg           (added Task #38; no native build step)
 *   - mysql      → mysql2       (added Task #38; pure JS)
 *   - oracle     → oracledb     (Task #63; **thin mode** — pure-JS,
 *                                no Oracle Instant Client required)
 *
 * Task #63 closes the last credential-aware probe gap. We deliberately
 * use `oracledb`'s thin-mode driver (default in `oracledb` 6.x on
 * Node 18+) so the on-prem install does **not** require shipping the
 * Oracle Instant Client native libraries. Thin mode supports
 * password authentication and Easy Connect connect strings against
 * Oracle Database 12.1+ — covers hospital EDW + clinical
 * Oracle estates. Wallet-based auth + Oracle Cloud Autonomous DB
 * mTLS are explicitly out of scope (operators use username/password
 * for the read-only probe role).
 *
 * Strategy per kind: connect with the stored read-only login → run a
 * `SELECT … LIMIT 0` (or wrap the configured `query` as a subquery).
 * Each driver's "object not found" code is mapped to `tableMissing`
 * (the drift mode the credential-free probe could never detect);
 * everything else (ELOGIN, network, etc.) maps to `unreachable`.
 *
 * Security defaults: every network kind attempts encrypted transport.
 * SQL Server / Fabric (TDS) always encrypt — TDS servers universally
 * support it — with full certificate validation (never skippable for
 * Fabric). Postgres / MySQL attempt TLS with full certificate AND
 * hostname verification first (mysql2 needs `verifyIdentity: true` for
 * the hostname half — `rejectUnauthorized` alone checks only the
 * chain). There is NO automatic plaintext fallback: when a server
 * declares pre-auth that it has no TLS, the probe fails closed with an
 * actionable error unless the stored credential explicitly sets
 * `allowPlaintext: true` — an auditable per-credential opt-in — in
 * which case exactly one plaintext retry runs inside the original
 * probe deadline and the success detail discloses the unencrypted
 * transport. Certificate-verification failures never fall back — an
 * active MITM presenting a bogus cert must not be able to force a
 * downgrade. Self-signed certs are an opt-in per credential
 * (`trustServerCertificate: true` in the stored credential blob) —
 * never the default — so the validator can't be tricked into trusting
 * a MITM by a misconfigured registry row.
 */
import type { DbProbeFn } from "./qvdRegistryProbe";
import {
  normalizeFabricAuthMode,
  scrubPemMaterial,
  type FabricAuthMode,
} from "@shared/fabricProbeAuth";

// SQL Server error number for "Invalid object name 'foo.bar'" — both
// "table renamed" and "table dropped" land here.
const SQL_INVALID_OBJECT = 208;
// And for "Invalid column name" / "Invalid schema name", same family.
const SQL_INVALID_COLUMN = 207;

// Postgres SQLSTATEs — undefined_table / undefined_column / bad_schema.
const PG_TABLE_MISSING = new Set(["42P01", "42703", "3F000"]);
// MySQL "Table doesn't exist" / "Unknown column".
const MYSQL_TABLE_MISSING = new Set([1146, 1054, 1049]);

// Oracle ORA codes that mean "the named object isn't there" — the drift
// mode the credential-free TCP probe could never detect. Includes:
//   ORA-00942 — table or view does not exist
//   ORA-00904 — invalid identifier (column referenced in `query` is gone)
//   ORA-12154 — TNS could not resolve the connect identifier
//                (configured tnsName no longer in tnsnames.ora — i.e.
//                 the named target is gone, same drift class)
//   ORA-04043 — object does not exist (alt form some servers emit)
const ORACLE_TABLE_MISSING = new Set([942, 904, 12154, 4043]);

/**
 * Transport-security helpers shared by the Postgres/MySQL probes and the
 * similar-tables suggester.
 *
 * Both ecosystems — unlike TDS — genuinely ship servers with TLS turned
 * off, so the connect strategy is TLS-first, with ONE plaintext retry
 * permitted only when (a) the server itself declares it has no TLS and
 * (b) the stored credential explicitly allows plaintext
 * (`allowPlaintext: true`). The declaration happens before any
 * credential leaves the client (Postgres answers the SSLRequest
 * pre-auth; MySQL advertises capability flags in the pre-auth handshake
 * packet), so the retry can never double a failed-login counter or lock
 * an account. Without the opt-in the probe fails closed — an active
 * on-path attacker can fake the "no TLS" answer, so silent downgrade
 * would hand them the credential exchange.
 */
export function isNoTlsSupportError(err: unknown): boolean {
  const e = err as { code?: string; message?: string } | null;
  if (!e) return false;
  if (e.code === "HANDSHAKE_NO_SSL_SUPPORT") return true; // mysql2, pre-auth capability flags
  // node-postgres: "The server does not support SSL connections" (the
  // server answered 'N' to the pre-auth SSLRequest).
  return /does not support (ssl|secure) connection/i.test(e.message ?? "");
}

// OpenSSL/Node certificate-verification failure codes — the "server has
// TLS but its cert can't be trusted" family. These must NOT trigger the
// plaintext fallback (an attacker could present a bogus cert exactly to
// force a downgrade); they get an actionable hint instead.
const TLS_CERT_ERROR_CODES = new Set([
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "UNABLE_TO_GET_ISSUER_CERT",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
  "CERT_HAS_EXPIRED",
  "CERT_NOT_YET_VALID",
  "CERT_SIGNATURE_FAILURE",
  "ERR_TLS_CERT_ALTNAME_INVALID",
  "HOSTNAME_MISMATCH",
]);

export function isTlsCertVerificationError(err: unknown): boolean {
  const e = err as { code?: string; message?: string } | null;
  if (!e) return false;
  if (e.code && TLS_CERT_ERROR_CODES.has(e.code)) return true;
  return /certificate/i.test(e.message ?? "");
}

export const TLS_TRUST_HINT =
  ' — the server presented a certificate this host does not trust; if it uses a self-signed CA, enable "trust server certificate" on the stored credential';

export const NO_TLS_FAIL_CLOSED_ERROR =
  'tls_unavailable: the server does not offer TLS and unencrypted connections are off by default — enable "Allow unencrypted connection" on the stored credential to permit plaintext for this host';

/**
 * Minimum connect budget (ms) left over for the permitted plaintext
 * retry. A hostile peer could otherwise stall its pre-auth "no TLS"
 * answer until just before the first timeout and grant itself a second
 * full connect window — the retry must fit inside the ORIGINAL probe
 * deadline or not happen at all.
 */
export const MIN_FALLBACK_BUDGET_MS = 250;

/** Quote an Oracle identifier with double quotes (case-sensitive). */
function quoteOracle(part: string): string {
  return `"${part.replace(/"/g, '""')}"`;
}

/**
 * Build the verification query for Oracle. Always returns 0 rows.
 * Oracle has no `LIMIT 0`/`TOP 0` — the canonical zero-row probe is
 * `SELECT * FROM (...) WHERE 1=0`, which the optimizer short-circuits
 * without touching data blocks.
 */
export function buildOracleProbeSql(cfg: {
  schema?: string;
  table?: string;
  query?: string;
}): string {
  if (cfg.query && cfg.query.trim()) {
    return `SELECT * FROM (${cfg.query.replace(/;\s*$/, "")}) qvd_probe_q WHERE 1=0`;
  }
  if (!cfg.table) {
    throw new Error("oracle probe needs either `table` or `query`");
  }
  const schema = cfg.schema ? `${quoteOracle(cfg.schema)}.` : "";
  return `SELECT * FROM ${schema}${quoteOracle(cfg.table)} WHERE 1=0`;
}

function quoteSqlServer(part: string): string {
  if (part.includes("]")) return "[invalid_identifier]";
  return `[${part}]`;
}

function quotePg(part: string): string {
  // Standard SQL identifier quoting — escape inner double quotes.
  return `"${part.replace(/"/g, '""')}"`;
}

function quoteMysql(part: string): string {
  // MySQL backtick identifier — escape inner backticks.
  return `\`${part.replace(/`/g, "``")}\``;
}

/** Build the verification query for SQL Server. Always returns 0 rows. */
export function buildSqlServerProbeSql(cfg: {
  schema?: string;
  table?: string;
  query?: string;
}): string {
  if (cfg.query && cfg.query.trim()) {
    return `SELECT TOP 0 * FROM (${cfg.query.replace(/;\s*$/, "")}) AS qvd_probe_q`;
  }
  if (!cfg.table) {
    throw new Error("sql_server probe needs either `table` or `query`");
  }
  const schema = cfg.schema ? `${quoteSqlServer(cfg.schema)}.` : "";
  return `SELECT TOP 0 * FROM ${schema}${quoteSqlServer(cfg.table)}`;
}

/** Build the verification query for Postgres. Always returns 0 rows. */
export function buildPostgresProbeSql(cfg: {
  schema?: string;
  table?: string;
  query?: string;
}): string {
  if (cfg.query && cfg.query.trim()) {
    return `SELECT * FROM (${cfg.query.replace(/;\s*$/, "")}) AS qvd_probe_q LIMIT 0`;
  }
  if (!cfg.table) {
    throw new Error("postgres probe needs either `table` or `query`");
  }
  const schema = cfg.schema ? `${quotePg(cfg.schema)}.` : "";
  return `SELECT * FROM ${schema}${quotePg(cfg.table)} LIMIT 0`;
}

/** Build the verification query for MySQL. Always returns 0 rows. */
export function buildMysqlProbeSql(cfg: {
  schema?: string;
  table?: string;
  query?: string;
}): string {
  if (cfg.query && cfg.query.trim()) {
    return `SELECT * FROM (${cfg.query.replace(/;\s*$/, "")}) AS qvd_probe_q LIMIT 0`;
  }
  if (!cfg.table) {
    throw new Error("mysql probe needs either `table` or `query`");
  }
  // MySQL uses `database`.`table` (no separate schema concept).
  const schema = cfg.schema ? `${quoteMysql(cfg.schema)}.` : "";
  return `SELECT * FROM ${schema}${quoteMysql(cfg.table)} LIMIT 0`;
}

type DbProbeOk = { supported: true; ok?: boolean; tableMissing?: boolean; error?: string; detail?: string };

async function probeSqlServer(input: Parameters<DbProbeFn>[0]): Promise<DbProbeOk> {
  let sql: string;
  try {
    sql = buildSqlServerProbeSql(input.cfg);
  } catch (err) {
    return { supported: true, ok: false, tableMissing: false, error: (err as Error).message };
  }
  const Tedious: typeof import("tedious") = await import("tedious");
  const { Connection, Request } = Tedious;
  // Default-secure: full cert validation. The stored credential can opt
  // in to `trustServerCertificate: true` for self-signed prod CAs.
  const trustServerCertificate =
    (input.credentials as { trustServerCertificate?: boolean }).trustServerCertificate === true;
  return await new Promise<DbProbeOk>((resolve) => {
    let settled = false;
    const finish = (r: Omit<DbProbeOk, "supported">) => {
      if (settled) return;
      settled = true;
      try {
        connection.close();
      } catch {
        /* ignore */
      }
      resolve({ supported: true, ...r });
    };
    const connection = new Connection({
      server: input.host,
      authentication: {
        type: "default",
        options: { userName: input.credentials.user, password: input.credentials.password },
      },
      options: {
        port: input.port,
        database: input.credentials.database ?? input.cfg.database,
        encrypt: true,
        trustServerCertificate,
        connectTimeout: input.timeoutMs,
        requestTimeout: input.timeoutMs,
        rowCollectionOnDone: false,
        readOnlyIntent: true,
      },
    });
    const guard = setTimeout(() => finish({ ok: false, error: `probe timed out after ${input.timeoutMs}ms` }), input.timeoutMs + 250);
    guard.unref?.();
    connection.on("error", (err: any) => finish({ ok: false, error: err?.message ?? "connection error" }));
    connection.connect((connErr: any) => {
      if (connErr) {
        finish({ ok: false, error: `${connErr.code ?? "connect_failed"}: ${connErr.message ?? "connection failed"}` });
        return;
      }
      const req = new Request(sql, (reqErr: any) => {
        clearTimeout(guard);
        if (reqErr) {
          const num = reqErr?.number;
          if (num === SQL_INVALID_OBJECT || num === SQL_INVALID_COLUMN) {
            finish({ ok: false, tableMissing: true, error: reqErr.message ?? "invalid object" });
            return;
          }
          finish({ ok: false, error: `${num ?? reqErr?.code ?? "request_failed"}: ${reqErr?.message ?? "query failed"}` });
          return;
        }
        finish({ ok: true, detail: "SELECT TOP 0 succeeded" });
      });
      try {
        connection.execSql(req);
      } catch (err) {
        finish({ ok: false, error: (err as Error).message });
      }
    });
  });
}

/**
 * Fabric Warehouse probe — same TDS wire protocol and probe SQL as SQL
 * Server, but sign-in is Microsoft Entra ID (Task #418 — three modes):
 *
 *   - `client_secret` (default; legacy rows have no `authMode`):
 *     tedious' `azure-active-directory-service-principal-secret` —
 *     `user` carries the app registration's client ID, `password` the
 *     client secret, `tenantId` the directory ID.
 *   - `certificate`: `@azure/identity` ClientCertificateCredential with
 *     the stored PEM bundle (certificate + private key); no shared
 *     secret stored. Works from any host, including on-prem installs.
 *   - `default_azure`: DefaultAzureCredential — managed identity or
 *     AZURE_* environment variables; no secret material stored at all.
 *     Only works when the VizShift host itself runs in Azure (or has
 *     those variables set); `user` may carry a user-assigned managed
 *     identity client ID.
 *
 * The two token modes acquire a `https://database.windows.net/.default`
 * scoped access token (bounded by the probe deadline), then hand it to
 * tedious as `azure-active-directory-access-token`. TLS is
 * always on and certificate validation is never skippable — Fabric
 * endpoints present Microsoft-issued certs, so honoring a
 * `trustServerCertificate` override here could only mask a
 * man-in-the-middle.
 */
async function probeFabricWarehouse(input: Parameters<DbProbeFn>[0]): Promise<DbProbeOk> {
  let sql: string;
  try {
    // Fabric warehouses speak T-SQL — reuse the SQL Server builder.
    sql = buildSqlServerProbeSql(input.cfg);
  } catch (err) {
    return { supported: true, ok: false, tableMissing: false, error: (err as Error).message };
  }
  const creds = input.credentials as {
    user: string;
    password: string;
    database?: string;
    tenantId?: string;
    authMode?: string;
    certificatePem?: string;
  };
  const mode = normalizeFabricAuthMode(creds.authMode);
  let authentication:
    | {
        type: "azure-active-directory-service-principal-secret";
        options: { clientId: string; clientSecret: string; tenantId: string };
      }
    | { type: "azure-active-directory-access-token"; options: { token: string } };
  if (mode === "client_secret") {
    const tenantId = creds.tenantId?.trim();
    if (!tenantId) {
      return {
        supported: true,
        ok: false,
        tableMissing: false,
        error:
          "stored credential is missing tenantId — Entra service-principal sign-in needs tenant ID + client ID + client secret",
      };
    }
    authentication = {
      type: "azure-active-directory-service-principal-secret",
      options: { clientId: creds.user, clientSecret: creds.password, tenantId },
    };
  } else {
    // Task #418 — certificate / default_azure: acquire the Entra token
    // ourselves, then hand it to tedious. Token acquisition is bounded
    // by the probe deadline separately from the TDS phase below (same
    // spirit as the existing outer guard: tedious' own internal token
    // fetch was never strictly bounded by connectTimeout either).
    const acquired = await acquireFabricAccessToken(creds, input.timeoutMs);
    if ("error" in acquired) {
      return { supported: true, ok: false, tableMissing: false, error: acquired.error };
    }
    authentication = {
      type: "azure-active-directory-access-token",
      options: { token: acquired.token },
    };
  }
  const Tedious: typeof import("tedious") = await import("tedious");
  const { Connection, Request } = Tedious;
  return await new Promise<DbProbeOk>((resolve) => {
    let settled = false;
    const finish = (r: Omit<DbProbeOk, "supported">) => {
      if (settled) return;
      settled = true;
      try {
        connection.close();
      } catch {
        /* ignore */
      }
      resolve({ supported: true, ...r });
    };
    const connection = new Connection({
      server: input.host,
      authentication,
      options: {
        port: input.port,
        database: input.credentials.database ?? input.cfg.database,
        encrypt: true,
        connectTimeout: input.timeoutMs,
        requestTimeout: input.timeoutMs,
        rowCollectionOnDone: false,
        // No readOnlyIntent: ApplicationIntent routing is a SQL Server
        // availability-group concept; the warehouse SQL endpoint is
        // analytics-facing already.
      },
    });
    // The Entra token fetch happens inside tedious' connect phase and is
    // not strictly bounded by connectTimeout — the outer guard bounds
    // the whole probe regardless.
    const guard = setTimeout(() => finish({ ok: false, error: `probe timed out after ${input.timeoutMs}ms` }), input.timeoutMs + 250);
    guard.unref?.();
    connection.on("error", (err: any) => finish({ ok: false, error: err?.message ?? "connection error" }));
    connection.connect((connErr: any) => {
      if (connErr) {
        finish({ ok: false, error: `${connErr.code ?? "connect_failed"}: ${connErr.message ?? "connection failed"}` });
        return;
      }
      const req = new Request(sql, (reqErr: any) => {
        clearTimeout(guard);
        if (reqErr) {
          const num = reqErr?.number;
          if (num === SQL_INVALID_OBJECT || num === SQL_INVALID_COLUMN) {
            finish({ ok: false, tableMissing: true, error: reqErr.message ?? "invalid object" });
            return;
          }
          finish({ ok: false, error: `${num ?? reqErr?.code ?? "request_failed"}: ${reqErr?.message ?? "query failed"}` });
          return;
        }
        finish({ ok: true, detail: FABRIC_PROBE_DETAIL[mode] });
      });
      try {
        connection.execSql(req);
      } catch (err) {
        finish({ ok: false, error: (err as Error).message });
      }
    });
  });
}

// ─── Fabric Entra token modes (Task #418) ───────────────────────────────

/** Entra resource scope for Fabric warehouse / SQL access tokens. */
const FABRIC_TOKEN_SCOPE = "https://database.windows.net/.default";

/** Success detail per sign-in mode — surfaces in the validator message. */
const FABRIC_PROBE_DETAIL: Record<FabricAuthMode, string> = {
  client_secret: "SELECT TOP 0 succeeded (Entra service principal)",
  certificate: "SELECT TOP 0 succeeded (Entra service principal, certificate)",
  default_azure: "SELECT TOP 0 succeeded (Entra managed identity / environment)",
};

function withDeadline<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`${label} timed out after ${ms}ms`)),
      ms,
    );
    (timer as unknown as { unref?: () => void }).unref?.();
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

/**
 * Acquire an Entra access token for the `certificate` / `default_azure`
 * sign-in modes via `@azure/identity` (lazy import — same pattern as the
 * KEK provider and the Azure OpenAI client). Returns `{ error }` instead
 * of throwing so the probe surfaces token failures through the normal
 * `ok:false` path, with AADSTS codes flowing through verbatim (they name
 * the actual fix: wrong tenant, certificate not registered on the app,
 * no managed identity on this host, …).
 *
 * Bounded by the probe deadline: a hung IMDS endpoint (managed identity
 * probed from a non-Azure host) must not stall a validator run.
 */
async function acquireFabricAccessToken(
  creds: { user: string; tenantId?: string; certificatePem?: string; authMode?: string },
  timeoutMs: number,
): Promise<{ token: string } | { error: string }> {
  const mode = normalizeFabricAuthMode(creds.authMode);
  try {
    const identity = await import("@azure/identity");
    let credential: {
      getToken: (scope: string) => Promise<{ token: string } | null>;
    };
    if (mode === "certificate") {
      const tenantId = creds.tenantId?.trim();
      const pem = creds.certificatePem?.trim();
      if (!tenantId) {
        return {
          error:
            "entra_token_failed: stored credential is missing tenantId — certificate sign-in needs tenant ID + client ID + PEM certificate",
        };
      }
      if (!pem) {
        return {
          error:
            "entra_token_failed: stored credential is missing its PEM certificate — re-save it with the certificate + private key bundle",
        };
      }
      credential = new identity.ClientCertificateCredential(tenantId, creds.user, {
        certificate: pem,
      });
    } else {
      // default_azure — managed identity or AZURE_* environment
      // variables. A user-assigned managed identity's client ID rides in
      // the stored `user` field (optional).
      const miClientId = creds.user?.trim();
      credential = new identity.DefaultAzureCredential(
        miClientId ? { managedIdentityClientId: miClientId } : {},
      );
    }
    const token = await withDeadline(
      credential.getToken(FABRIC_TOKEN_SCOPE),
      timeoutMs,
      "Entra token acquisition",
    );
    if (!token?.token) {
      return { error: "entra_token_failed: the credential returned no access token" };
    }
    return { token: token.token };
  } catch (err) {
    // Scrub PEM material at the SOURCE: this string flows verbatim into
    // validator probe notes, Test responses, and persisted probe history.
    // @azure/identity is the only library that ever sees the PEM (tedious
    // only receives the finished token), so a cert-parse exception echoing
    // the bundle is the one path a private key could take into an error
    // message — close it here so every downstream consumer is safe.
    return {
      error: `entra_token_failed: ${scrubPemMaterial(
        (err as Error).message ?? "token acquisition failed",
        creds.certificatePem,
      )}`,
    };
  }
}

async function probePostgres(input: Parameters<DbProbeFn>[0]): Promise<DbProbeOk> {
  let sql: string;
  try {
    sql = buildPostgresProbeSql(input.cfg);
  } catch (err) {
    return { supported: true, ok: false, tableMissing: false, error: (err as Error).message };
  }
  const pg: typeof import("pg") = await import("pg");
  const { Client } = pg;
  const trustServerCertificate =
    (input.credentials as { trustServerCertificate?: boolean }).trustServerCertificate === true;
  const allowPlaintext =
    (input.credentials as { allowPlaintext?: boolean }).allowPlaintext === true;
  const makeClient = (ssl: { rejectUnauthorized: boolean } | undefined, connectTimeoutMs: number) =>
    new Client({
      host: input.host,
      port: input.port,
      user: input.credentials.user,
      password: input.credentials.password,
      database: input.credentials.database ?? input.cfg.database ?? input.credentials.user,
      connectionTimeoutMillis: connectTimeoutMs,
      statement_timeout: input.timeoutMs,
      query_timeout: input.timeoutMs,
      application_name: "vizshift-registry-probe",
      ...(ssl ? { ssl } : {}),
    });
  // TLS-first (full verification unless the credential opted in to a
  // self-signed CA). Fail closed on the pre-auth "server has no TLS"
  // signal unless the credential explicitly allows plaintext; the
  // permitted retry must fit inside the original deadline. Verification
  // failures never downgrade.
  const started = Date.now();
  let client = makeClient({ rejectUnauthorized: !trustServerCertificate }, input.timeoutMs);
  let transport = trustServerCertificate ? "TLS, unverified certificate" : "TLS";
  try {
    await client.connect();
  } catch (err) {
    if (isNoTlsSupportError(err)) {
      if (!allowPlaintext) {
        return { supported: true, ok: false, error: NO_TLS_FAIL_CLOSED_ERROR };
      }
      const remaining = input.timeoutMs - (Date.now() - started);
      if (remaining < MIN_FALLBACK_BUDGET_MS) {
        return {
          supported: true,
          ok: false,
          error: "connect_timeout: TLS negotiation consumed the probe budget before the permitted plaintext retry could start",
        };
      }
      client = makeClient(undefined, remaining);
      transport = "no TLS — plaintext allowed by stored credential";
      try {
        await client.connect();
      } catch (err2) {
        const code2 = (err2 as NodeJS.ErrnoException).code ?? "";
        return { supported: true, ok: false, error: `${code2 || "connect_failed"}: ${(err2 as Error).message}` };
      }
    } else {
      const code = (err as NodeJS.ErrnoException).code ?? "";
      const hint = isTlsCertVerificationError(err) ? TLS_TRUST_HINT : "";
      return { supported: true, ok: false, error: `${code || "connect_failed"}: ${(err as Error).message}${hint}` };
    }
  }
  try {
    await client.query(sql);
    return { supported: true, ok: true, detail: `SELECT … LIMIT 0 succeeded (${transport})` };
  } catch (err) {
    const e = err as { code?: string; message?: string };
    if (e.code && PG_TABLE_MISSING.has(e.code)) {
      return { supported: true, ok: false, tableMissing: true, error: e.message ?? `postgres ${e.code}` };
    }
    return { supported: true, ok: false, error: `${e.code ?? "request_failed"}: ${e.message ?? "query failed"}` };
  } finally {
    try {
      await client.end();
    } catch {
      /* ignore */
    }
  }
}

async function probeMysql(input: Parameters<DbProbeFn>[0]): Promise<DbProbeOk> {
  let sql: string;
  try {
    sql = buildMysqlProbeSql(input.cfg);
  } catch (err) {
    return { supported: true, ok: false, tableMissing: false, error: (err as Error).message };
  }
  const mysql: typeof import("mysql2/promise") = await import("mysql2/promise");
  const trustServerCertificate =
    (input.credentials as { trustServerCertificate?: boolean }).trustServerCertificate === true;
  const allowPlaintext =
    (input.credentials as { allowPlaintext?: boolean }).allowPlaintext === true;
  // mysql2 subtlety: `rejectUnauthorized` validates only the CHAIN;
  // hostname verification requires `verifyIdentity: true` (mysql2
  // otherwise installs a no-op checkServerIdentity). Both on by
  // default; both off together under the self-signed opt-in (a
  // self-signed cert won't carry a matching hostname anyway).
  const connectWith = (
    ssl: { rejectUnauthorized: boolean; verifyIdentity: boolean } | undefined,
    connectTimeoutMs: number,
  ) =>
    mysql.createConnection({
      host: input.host,
      port: input.port,
      user: input.credentials.user,
      password: input.credentials.password,
      database: input.credentials.database ?? input.cfg.database,
      connectTimeout: connectTimeoutMs,
      ...(ssl ? { ssl } : {}),
      // mysql2 doesn't have a per-query timeout option — the connection
      // timeout above + the LIMIT 0 short-circuit keep this bounded.
    });
  // TLS-first; fail closed on the pre-auth HANDSHAKE_NO_SSL_SUPPORT
  // signal unless the credential explicitly allows plaintext, and the
  // permitted retry must fit inside the original deadline. Verification
  // failures never downgrade. TLS-first also unbreaks servers with
  // require_secure_transport=ON, which the old plaintext-only connect
  // could never reach.
  const started = Date.now();
  let conn: import("mysql2/promise").Connection | null = null;
  let transport = trustServerCertificate ? "TLS, unverified certificate" : "TLS";
  try {
    conn = await connectWith(
      {
        rejectUnauthorized: !trustServerCertificate,
        verifyIdentity: !trustServerCertificate,
      },
      input.timeoutMs,
    );
  } catch (err) {
    if (isNoTlsSupportError(err)) {
      if (!allowPlaintext) {
        return { supported: true, ok: false, error: NO_TLS_FAIL_CLOSED_ERROR };
      }
      const remaining = input.timeoutMs - (Date.now() - started);
      if (remaining < MIN_FALLBACK_BUDGET_MS) {
        return {
          supported: true,
          ok: false,
          error: "connect_timeout: TLS negotiation consumed the probe budget before the permitted plaintext retry could start",
        };
      }
      transport = "no TLS — plaintext allowed by stored credential";
      try {
        conn = await connectWith(undefined, remaining);
      } catch (err2) {
        const e2 = err2 as { code?: string; errno?: number; message?: string };
        return { supported: true, ok: false, error: `${e2.code ?? e2.errno ?? "connect_failed"}: ${e2.message ?? "connection failed"}` };
      }
    } else {
      const e = err as { code?: string; errno?: number; message?: string };
      const hint = isTlsCertVerificationError(err) ? TLS_TRUST_HINT : "";
      return { supported: true, ok: false, error: `${e.code ?? e.errno ?? "connect_failed"}: ${e.message ?? "connection failed"}${hint}` };
    }
  }
  try {
    await conn.query(sql);
    return { supported: true, ok: true, detail: `SELECT … LIMIT 0 succeeded (${transport})` };
  } catch (err) {
    const e = err as { code?: string; errno?: number; message?: string };
    if (e.errno !== undefined && MYSQL_TABLE_MISSING.has(e.errno)) {
      return { supported: true, ok: false, tableMissing: true, error: e.message ?? `mysql ${e.errno}` };
    }
    return { supported: true, ok: false, error: `${e.errno ?? e.code ?? "request_failed"}: ${e.message ?? "query failed"}` };
  } finally {
    try {
      await conn.end();
    } catch {
      /* ignore */
    }
  }
}

/**
 * Build the Oracle connect string from the registry config:
 *   - Easy Connect (preferred): `host:port/serviceName`
 *   - TNS alias / full descriptor: use `cfg.tnsName` verbatim
 *
 * For Easy Connect we always require a `serviceName` — Oracle's SID-only
 * legacy form (`host:port:SID`) is deliberately not supported because
 * SIDs are deprecated for new deployments. If neither shape is
 * configured, throws and the probe records a `supported:true, ok:false,
 * error:"oracle probe needs …"` result so the row turns red rather
 * than silently falling back to TCP.
 */
export function buildOracleConnectString(
  cfg: { server?: string; serviceName?: string; tnsName?: string },
  hp: { host: string; port: number },
): string {
  if (cfg.tnsName && cfg.tnsName.trim()) return cfg.tnsName.trim();
  if (cfg.serviceName && cfg.serviceName.trim()) {
    return `${hp.host}:${hp.port}/${cfg.serviceName.trim()}`;
  }
  throw new Error(
    "oracle probe needs either `serviceName` (with server) or `tnsName`",
  );
}

async function probeOracle(input: Parameters<DbProbeFn>[0]): Promise<Awaited<ReturnType<DbProbeFn>>> {
  let sql: string;
  let connectString: string;
  try {
    sql = buildOracleProbeSql(input.cfg);
    connectString = buildOracleConnectString(input.cfg, {
      host: input.host,
      port: input.port,
    });
  } catch (err) {
    return { supported: true, ok: false, tableMissing: false, error: (err as Error).message };
  }
  // Local minimal types ship in `server/types/oracledb.d.ts` so we
  // get real typing on the small surface we use (no `@types/oracledb`
  // exists upstream). Thin mode is the oracledb 6.x default.
  type OracledbModule = typeof import("oracledb");
  let oracledb: OracledbModule;
  try {
    const mod = (await import("oracledb")) as OracledbModule & {
      default?: OracledbModule;
    };
    // ESM/CJS interop: oracledb publishes its namespace as the CJS
    // module.exports; under TS module-interop it surfaces on `.default`.
    oracledb = mod.default ?? mod;
  } catch {
    // Driver missing → surface as not_supported (matches the
    // "TCP-fallback" semantics other kinds use when the bespoke driver
    // isn't available), so the operator sees the same yellow status
    // instead of a red error.
    return { supported: false };
  }
  // Hard ceiling: oracledb's connect/execute settings vary across thin/thick
  // builds, so we wrap each call in a Promise.race against `timeoutMs` to
  // bound probe runtime under bad network conditions (matches the hard
  // ceiling promised in the function comments).
  const withTimeout = async <T>(p: Promise<T>, label: string): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(Object.assign(new Error(`${label} timed out after ${input.timeoutMs}ms`), { errorNum: 12170 })),
        input.timeoutMs,
      );
    });
    try {
      return await Promise.race([p, timeout]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  };
  let conn: import("oracledb").OracleConnection | null = null;
  try {
    // Thin mode is the oracledb 6.x default; no Instant Client required.
    conn = await withTimeout(
      oracledb.getConnection({
        user: input.credentials.user,
        password: input.credentials.password,
        connectString,
      }),
      "oracle connect",
    );
  } catch (err) {
    const code = (err as { errorNum?: number }).errorNum;
    const msg = (err as Error).message ?? "connection failed";
    // ORA-12154 (TNS resolve) emitted at connect time is the canonical
    // "the named upstream is gone" signal — surface as tableMissing so
    // the admin sees the same red status as a renamed table.
    if (code !== undefined && ORACLE_TABLE_MISSING.has(code)) {
      return { supported: true, ok: false, tableMissing: true, error: `ORA-${pad5(code)}: ${msg}` };
    }
    return {
      supported: true,
      ok: false,
      error: code !== undefined ? `ORA-${pad5(code)}: ${msg}` : `connect_failed: ${msg}`,
    };
  }
  try {
    await withTimeout(conn.execute(sql), "oracle execute");
    return { supported: true, ok: true, detail: "SELECT … WHERE 1=0 succeeded" };
  } catch (err) {
    const code = (err as { errorNum?: number }).errorNum;
    const msg = (err as Error).message ?? "query failed";
    if (code !== undefined && ORACLE_TABLE_MISSING.has(code)) {
      return { supported: true, ok: false, tableMissing: true, error: `ORA-${pad5(code)}: ${msg}` };
    }
    return {
      supported: true,
      ok: false,
      error: code !== undefined ? `ORA-${pad5(code)}: ${msg}` : `request_failed: ${msg}`,
    };
  } finally {
    try {
      await conn.close();
    } catch {
      /* ignore */
    }
  }
}

function pad5(n: number): string {
  const s = String(n);
  return s.length >= 5 ? s : "0".repeat(5 - s.length) + s;
}

export const defaultDbProbe: DbProbeFn = async (input) => {
  switch (input.kind) {
    case "sql_server":
      return probeSqlServer(input);
    case "fabric_warehouse":
      return probeFabricWarehouse(input);
    case "postgres":
      return probePostgres(input);
    case "mysql":
      return probeMysql(input);
    case "oracle":
      return probeOracle(input);
    default:
      // Other kinds are file/dsn-based and never reach here (the
      // orchestrator handles those before consulting dbProbe).
      return { supported: false };
  }
};
