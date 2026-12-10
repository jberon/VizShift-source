import { getSecretSync } from "./services/secrets/provider";

// SQL Server (MSSQL 2016+) database client built on Kysely + tedious.
//
// This is the sole production DB client. `server/db.ts` is a thin
// re-export of this module so legacy import paths keep working. The
// Postgres → SQL Server re-platform completed 2026-05-07; there is no
// Postgres driver in the dependency tree any more (see
// `docs/changelog.md`).
//
// Connection string is taken from `MSSQL_CONNECTION_STRING` (preferred)
// or `DATABASE_URL` if it begins with `mssql://` / `sqlserver://`
// (kept as a compatibility alias for hosts that only allow one env var
// name). The supported formats are:
//
//   1. ADO-style key/value pairs (the format SQL Server tooling emits):
//        Server=host,1433;Database=vizshift;User Id=u;Password=p;Encrypt=true;TrustServerCertificate=false
//
//   2. URL-style (mirrors how DATABASE_URL is used by other drivers):
//        sqlserver://user:pass@host:1433/vizshift?encrypt=true&trustServerCertificate=false
//
// Both are parsed into the tedious `ConnectionConfiguration` shape.

import { Kysely, MssqlDialect } from "kysely";
import * as Tedious from "tedious";
import * as Tarn from "tarn";
import type { Database } from "@shared/schema.mssql";

type ParsedConfig = {
  server: string;
  port: number;
  user: string;
  password: string;
  database: string;
  encrypt: boolean;
  trustServerCertificate: boolean;
};

function parseAdoString(s: string): Partial<ParsedConfig> {
  const out: Record<string, string> = {};
  for (const pair of s.split(";")) {
    if (!pair.trim()) continue;
    const idx = pair.indexOf("=");
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim().toLowerCase().replace(/\s+/g, "");
    out[key] = pair.slice(idx + 1).trim();
  }
  const serverRaw = out.server ?? out.datasource ?? out.host ?? "localhost";
  let server = serverRaw;
  let port = 1433;
  if (serverRaw.includes(",")) {
    const [h, p] = serverRaw.split(",");
    server = h;
    port = Number(p) || 1433;
  } else if (out.port) {
    port = Number(out.port) || 1433;
  }
  return {
    server,
    port,
    user: out.userid ?? out.user ?? out.uid ?? "",
    password: out.password ?? out.pwd ?? "",
    database: out.database ?? out.initialcatalog ?? "",
    encrypt: (out.encrypt ?? "true").toLowerCase() === "true",
    trustServerCertificate:
      (out.trustservercertificate ?? "false").toLowerCase() === "true",
  };
}

function parseUrlString(s: string): Partial<ParsedConfig> {
  const u = new URL(s.replace(/^sqlserver:\/\//, "mssql://"));
  return {
    server: u.hostname,
    port: u.port ? Number(u.port) : 1433,
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    database: u.pathname.replace(/^\//, ""),
    encrypt: (u.searchParams.get("encrypt") ?? "true").toLowerCase() === "true",
    trustServerCertificate:
      (u.searchParams.get("trustServerCertificate") ?? "false").toLowerCase() ===
      "true",
  };
}

export function loadMssqlConfig(): ParsedConfig {
  return loadConfig();
}

function loadConfig(): ParsedConfig {
  const raw =
    getSecretSync("MSSQL_CONNECTION_STRING") ??
    (process.env.DATABASE_URL?.match(/^(mssql|sqlserver):\/\//i)
      ? process.env.DATABASE_URL
      : undefined);
  if (!raw) {
    throw new Error(
      "MSSQL_CONNECTION_STRING is not set. Provide an ADO-style or sqlserver:// connection string. See LOCAL_SETUP.md.",
    );
  }
  const parsed = raw.includes("://") ? parseUrlString(raw) : parseAdoString(raw);
  if (!parsed.server || !parsed.database || !parsed.user) {
    throw new Error(
      "MSSQL_CONNECTION_STRING is missing required fields (server, database, user).",
    );
  }
  return {
    server: parsed.server,
    port: parsed.port ?? 1433,
    user: parsed.user,
    password: parsed.password ?? "",
    database: parsed.database,
    encrypt: parsed.encrypt ?? true,
    trustServerCertificate: parsed.trustServerCertificate ?? false,
  };
}

// Lazy initialization: defer config loading + Kysely construction until the
// first DB call. This lets the dev workflow boot on Replit (where there is
// no SQL Server) so we can validate that the build compiles and the HTTP
// server starts. The first query will throw the same clear error as before.
let _db: Kysely<Database> | null = null;
function realDb(): Kysely<Database> {
  if (_db) return _db;
  const cfg = loadConfig();
  _db = new Kysely<Database>({
    dialect: new MssqlDialect({
      tarn: {
        ...Tarn,
        options: {
          min: 0,
          max: 10,
          // Fail fast when SQL Server is unreachable instead of hanging for
          // tarn's 30s default acquire timeout (which matches the 30s request
          // timeout, so every DB-backed endpoint would hang the full window
          // and starve the browser's per-origin connection pool).
          // propagateCreateError makes a failed connection attempt (e.g.
          // ECONNREFUSED with the DB down) reject the acquire immediately
          // rather than being retried until the acquire timeout.
          acquireTimeoutMillis: Number(process.env.MSSQL_ACQUIRE_TIMEOUT_MS ?? 5_000),
          propagateCreateError: true,
        },
      },
      tedious: {
        ...Tedious,
        // Kysely's MSSQL driver binds every JS `Date` parameter with
        // `TYPES.DateTime` — the LEGACY SQL Server type with 1/300-second
        // (~3.33ms) tick rounding. Every timestamp column in our schema is
        // DATETIME2(3), so legacy binding silently drifts stored values by
        // milliseconds from what the app wrote (this is exactly what broke
        // audit-chain verification — see docs/audit-integrity.md). The
        // driver takes its TYPES from THIS object, so remapping DateTime →
        // DateTime2 here fixes the binding for every query app-wide.
        // tedious resolves DateTime2 scale to 7 for non-null values, which
        // represents JS millisecond precision exactly (no rounding), and
        // SQL Server converts scale 7 → a DATETIME2(3) column losslessly
        // because a JS Date carries nothing below the millisecond.
        TYPES: {
          ...Tedious.TYPES,
          DateTime: Tedious.TYPES.DateTime2,
        },
        connectionFactory: () =>
          new Tedious.Connection({
            server: cfg.server,
            authentication: {
              type: "default",
              options: { userName: cfg.user, password: cfg.password },
            },
            options: {
              database: cfg.database,
              port: cfg.port,
              encrypt: cfg.encrypt,
              trustServerCertificate: cfg.trustServerCertificate,
              rowCollectionOnRequestCompletion: true,
              useUTC: true,
              // Cap the TCP/TLS connect attempt (tedious default is 15s) so a
              // routable-but-dead host can't hold the pool's acquire window.
              connectTimeout: Number(process.env.MSSQL_CONNECT_TIMEOUT_MS ?? 5_000),
            },
          }),
      },
    }),
  });
  return _db;
}

export const db: Kysely<Database> = new Proxy({} as Kysely<Database>, {
  get(_t, prop) {
    // Bind the receiver to the real Kysely instance. Kysely 0.28 stores
    // its internal state in ES private fields (`#props`); accessing those
    // through a Proxy receiver throws "Cannot read private member #props
    // from an object whose class did not declare it". Forwarding both the
    // receiver AND binding returned methods to the real instance keeps
    // `this` pointed at the class instance that declared the private field
    // — including when `db` is passed to `sql`.raw(...).execute(db)`.
    const real = realDb();
    const value = Reflect.get(real, prop, real);
    return typeof value === "function" ? value.bind(real) : value;
  },
});

export async function withTx<T>(
  fn: (trx: Kysely<Database>) => Promise<T>,
): Promise<T> {
  return db.transaction().execute(fn);
}

// Lightweight `SELECT 1` for /api/health probes.
export async function ping(): Promise<void> {
  await db.executeQuery({
    sql: "SELECT 1 AS ok",
    parameters: [],
    query: { kind: "RawNode" } as never,
  } as never);
}
