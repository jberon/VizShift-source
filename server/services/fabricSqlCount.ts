/**
 * Task #491 — destination row count over the lakehouse SQL analytics
 * endpoint (TDS via tedious), signed in with the stored movement
 * credential.
 *
 * This is the "prove the data landed" primitive: after a Copy job run
 * reports Completed, the movement verify route counts rows in the landing
 * spec's SUGGESTED destination table and compares against the converted
 * QVD copy's header count. Honesty rules:
 *
 *  - The count is a real `SELECT COUNT_BIG(*)` the endpoint returned —
 *    never synthesized, never cached.
 *  - Failures classify into a fixed vocabulary (signin / table_not_found /
 *    query / transport) so the route can persist an honest unverifiable
 *    reason; the raw driver message rides along for the admin surface but
 *    is stripped from exports (probe-message export boundary).
 *  - TLS is always on and certificate validation is never skippable —
 *    Fabric endpoints present Microsoft-issued certs (same posture as the
 *    registry's fabric_warehouse probe).
 *
 * Token audience is the SQL resource (`https://database.windows.net/
 * .default`) — NOT the Fabric REST scope; see acquireFabricToken. All
 * three movement auth modes (client_secret / certificate / default_azure)
 * acquire the token via @azure/identity and hand it to tedious as
 * `azure-active-directory-access-token`.
 */

import {
  acquireFabricToken,
  type FabricApiDeps,
  type FabricMovementCredential,
} from "./fabricApi";
import { untrustedFabricSqlHostReason } from "@shared/fabricMovement";

/** Entra resource scope for lakehouse/warehouse SQL access tokens. */
export const FABRIC_SQL_TOKEN_SCOPE = "https://database.windows.net/.default";

/** T-SQL error 208: invalid object name — the one code that honestly
 * means "this table does not exist here" (same constant the registry
 * probe keys tableMissing on). */
const SQL_INVALID_OBJECT = 208;

export interface FabricCountArgs {
  host: string;
  database: string;
  schema: string;
  table: string;
  credential: FabricMovementCredential;
  timeoutMs: number;
}

export type FabricCountFailureKind = "signin" | "table_not_found" | "query" | "transport";

export type FabricCountResult =
  | { ok: true; rows: number }
  | { ok: false; kind: FabricCountFailureKind; error: string };

export interface FabricSqlCountDeps {
  /** Test seam: replaces @azure/identity credential construction. */
  credentialFactory?: FabricApiDeps["credentialFactory"];
  /** Test seam: replaces the lazy tedious import. */
  tediousModule?: () => Promise<typeof import("tedious")>;
}

/** Bracket-escape a T-SQL identifier (only `]` needs doubling). */
export function bracketIdent(name: string): string {
  return `[${name.replace(/\]/g, "]]")}]`;
}

/**
 * Split a landing-spec suggestion ("schema.table") at the FIRST dot.
 * A dotless suggestion falls back to the lakehouse SQL endpoint's
 * documented default schema `dbo` — the record always states exactly
 * what was counted, so the fallback is visible, never silent.
 */
export function splitSuggestedTable(suggested: string): { schema: string; table: string } {
  const trimmed = suggested.trim();
  const dot = trimmed.indexOf(".");
  if (dot > 0 && dot < trimmed.length - 1) {
    return { schema: trimmed.slice(0, dot), table: trimmed.slice(dot + 1) };
  }
  return { schema: "dbo", table: trimmed };
}

/** SQL identifiers: non-empty, ≤128 chars (SQL Server limit), no control chars. */
function validIdent(v: string): boolean {
  return v.length > 0 && v.length <= 128 && !/[\u0000-\u001f]/.test(v);
}

function classifyConnectError(msg: string): FabricCountFailureKind {
  // AADSTS = Entra refused the principal; 18456 / "Login failed" = the
  // endpoint refused the login. Both are sign-in refusals, not transport.
  return /login failed|AADSTS|18456/i.test(msg) ? "signin" : "transport";
}

type FabricQueryOutcome<T> =
  | { ok: true; value: T }
  | { ok: false; kind: FabricCountFailureKind; error: string };

interface FabricQuerySpec<T> {
  sql: string;
  /** Optional NVarChar parameters bound via tedious TYPES.NVarChar. */
  params?: { name: string; value: string }[];
  onRow: (columns: { value: unknown }[]) => void;
  /** Build the success outcome after the request completes without error. */
  result: () => FabricQueryOutcome<T>;
  /** Human name for the timeout message ("row-count query", …). */
  label: string;
}

/**
 * One shared TDS execution path for every query this module runs — the
 * identifier validation, host trust boundary, TLS posture, token
 * audience, timeout guard, and failure classification live HERE exactly
 * once so the count and column-list queries can never drift apart
 * (registry-hardening lock-step rule). Never throws; every exit is a
 * classified outcome.
 */
async function runFabricTableQuery<T>(
  args: FabricCountArgs,
  deps: FabricSqlCountDeps,
  spec: FabricQuerySpec<T>,
): Promise<FabricQueryOutcome<T>> {
  if (!validIdent(args.schema) || !validIdent(args.table)) {
    return {
      ok: false,
      kind: "query",
      error: `invalid destination identifier "${args.schema}.${args.table}" — schema and table must each be 1-128 characters with no control characters`,
    };
  }
  // Defense-in-depth mirror of the discovery-time check: never mint a
  // SQL-audience token — let alone open TDS — toward a host that is not
  // a bare hostname on Microsoft's SQL endpoint domains.
  const untrustedHost = untrustedFabricSqlHostReason(args.host);
  if (untrustedHost) {
    return {
      ok: false,
      kind: "transport",
      error: `refused to open a SQL session: ${untrustedHost}`,
    };
  }
  const token = await acquireFabricToken(args.credential, FABRIC_SQL_TOKEN_SCOPE, args.timeoutMs, {
    credentialFactory: deps.credentialFactory,
  });
  if ("error" in token) return { ok: false, kind: "signin", error: token.error };

  const loadTedious = deps.tediousModule ?? (() => import("tedious"));
  const tedious = await loadTedious();
  const { Connection, Request } = tedious;
  const nvarcharType = (tedious as { TYPES?: { NVarChar?: unknown } }).TYPES?.NVarChar;
  if (spec.params && spec.params.length > 0 && !nvarcharType) {
    return {
      ok: false,
      kind: "query",
      error: "tedious TYPES.NVarChar unavailable — cannot bind query parameters",
    };
  }

  return await new Promise<FabricQueryOutcome<T>>((resolve) => {
    let settled = false;
    let connection: InstanceType<typeof Connection> | null = null;
    const finish = (r: FabricQueryOutcome<T>) => {
      if (settled) return;
      settled = true;
      try {
        connection?.close();
      } catch {
        /* ignore */
      }
      resolve(r);
    };
    // Outer guard: tedious' token/connect phases are not all strictly
    // bounded by connectTimeout — the guard bounds the whole call.
    const guard = setTimeout(
      () =>
        finish({
          ok: false,
          kind: "transport",
          error: `${spec.label} timed out after ${args.timeoutMs}ms`,
        }),
      args.timeoutMs + 250,
    );
    (guard as unknown as { unref?: () => void }).unref?.();
    try {
      connection = new Connection({
        server: args.host,
        authentication: {
          type: "azure-active-directory-access-token",
          options: { token: token.token },
        },
        options: {
          port: 1433,
          database: args.database,
          encrypt: true,
          trustServerCertificate: false, // Microsoft-issued certs only — never skippable
          connectTimeout: args.timeoutMs,
          requestTimeout: args.timeoutMs,
          rowCollectionOnDone: false,
        },
      });
    } catch (err) {
      clearTimeout(guard);
      finish({ ok: false, kind: "transport", error: (err as Error).message });
      return;
    }
    connection.on("error", (err: unknown) =>
      finish({
        ok: false,
        kind: "transport",
        error: (err as Error)?.message ?? "connection error",
      }),
    );
    connection.connect((connErr: unknown) => {
      if (connErr) {
        const e = connErr as { code?: string; message?: string };
        const msg = `${e.code ?? "connect_failed"}: ${e.message ?? "connection failed"}`;
        finish({ ok: false, kind: classifyConnectError(msg), error: msg });
        return;
      }
      const req = new Request(spec.sql, (reqErr: unknown) => {
        clearTimeout(guard);
        if (reqErr) {
          const e = reqErr as { number?: number; message?: string };
          if (e.number === SQL_INVALID_OBJECT) {
            finish({
              ok: false,
              kind: "table_not_found",
              error: e.message ?? "invalid object name",
            });
            return;
          }
          finish({
            ok: false,
            kind: "query",
            error: `${e.number ?? "request_failed"}: ${e.message ?? "query failed"}`,
          });
          return;
        }
        finish(spec.result());
      });
      (spec.params ?? []).forEach((p) => {
        (req as unknown as { addParameter: (n: string, t: unknown, v: string) => void }).addParameter(
          p.name,
          nvarcharType,
          p.value,
        );
      });
      req.on("row", spec.onRow);
      try {
        connection!.execSql(req);
      } catch (err) {
        finish({ ok: false, kind: "query", error: (err as Error).message });
      }
    });
  });
}

/**
 * Run `SELECT COUNT_BIG(*)` against one table on a Fabric SQL analytics
 * endpoint. Never throws; every exit is a classified result. Bounded by
 * `timeoutMs` end to end (token, connect, and query phases each inherit
 * it, plus an outer guard like the registry probe's).
 */
export async function countFabricTableRows(
  args: FabricCountArgs,
  deps: FabricSqlCountDeps = {},
): Promise<FabricCountResult> {
  let rows: number | null = null;
  const out = await runFabricTableQuery<number>(args, deps, {
    sql: `SELECT COUNT_BIG(*) AS [row_count] FROM ${bracketIdent(args.schema)}.${bracketIdent(args.table)}`,
    label: "row-count query",
    onRow: (columns) => {
      // tedious surfaces bigint columns as strings; Number() is exact
      // for any realistic row count (< 2^53).
      const v = columns?.[0]?.value;
      const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
      if (Number.isFinite(n)) rows = n;
    },
    result: () =>
      rows === null
        ? { ok: false, kind: "query", error: "COUNT_BIG returned no row" }
        : { ok: true, value: rows },
  });
  return out.ok ? { ok: true, rows: out.value } : out;
}

// ─── Landed column list (Task #506) ─────────────────────────────────────

export interface FabricLandedColumn {
  name: string;
  /** INFORMATION_SCHEMA DATA_TYPE, verbatim (e.g. "bigint", "varchar"). */
  sqlType: string;
}

export type FabricColumnsResult =
  | { ok: true; columns: FabricLandedColumn[] }
  | { ok: false; kind: FabricCountFailureKind; error: string };

/**
 * Read one table's column names and DATA_TYPEs from INFORMATION_SCHEMA
 * on a Fabric SQL analytics endpoint (parameterized — identifiers never
 * concatenate into this query's WHERE clause). Same trust boundary,
 * TLS posture, and classification as the row count; a failure here is
 * reported on its own and must never degrade what the count proved.
 */
export async function describeFabricTableColumns(
  args: FabricCountArgs,
  deps: FabricSqlCountDeps = {},
): Promise<FabricColumnsResult> {
  const collected: FabricLandedColumn[] = [];
  const out = await runFabricTableQuery<FabricLandedColumn[]>(args, deps, {
    sql:
      "SELECT COLUMN_NAME AS [column_name], DATA_TYPE AS [data_type] " +
      "FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = @schema AND TABLE_NAME = @table " +
      "ORDER BY ORDINAL_POSITION",
    params: [
      { name: "schema", value: args.schema },
      { name: "table", value: args.table },
    ],
    label: "column-list query",
    onRow: (columns) => {
      const name = columns?.[0]?.value;
      const sqlType = columns?.[1]?.value;
      if (typeof name === "string" && typeof sqlType === "string") {
        collected.push({ name, sqlType });
      }
    },
    result: () =>
      collected.length === 0
        ? {
            ok: false,
            kind: "query",
            error:
              "INFORMATION_SCHEMA.COLUMNS returned no rows for the destination table — the endpoint reports no visible columns to compare",
          }
        : { ok: true, value: collected },
  });
  return out.ok ? { ok: true, columns: out.value } : out;
}
