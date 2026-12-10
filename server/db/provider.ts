// Database provider resolution — the single decision point for which
// database engine this process runs against.
//
//   * `sqlite` (DEFAULT) — embedded, zero-configuration, local-first. The
//     database is a single file under the app data directory. This is what
//     individual analysts and small teams run.
//   * `mssql` — enterprise mode for hospital/on-prem deployments with an
//     external SQL Server. Requires MSSQL_CONNECTION_STRING. Must be chosen
//     EXPLICITLY via DB_PROVIDER=mssql — enterprise mode is never inferred.
//
// Safety guard (both directions):
//   An existing install that has MSSQL configured but has not yet set
//   DB_PROVIDER must NOT silently boot a fresh, empty SQLite file — that
//   would look like total data loss. Conversely we never silently "upgrade"
//   someone to enterprise mode just because a connection string is lying
//   around. If MSSQL config is present and DB_PROVIDER is unset, we refuse
//   to start and say exactly how to choose.

import { getSecretSync } from "../services/secrets/provider";

export type DbProvider = "sqlite" | "mssql";

function hasMssqlConfig(): boolean {
  if (getSecretSync("MSSQL_CONNECTION_STRING")) return true;
  const url = process.env.DATABASE_URL;
  return !!url && /^(mssql|sqlserver):\/\//i.test(url);
}

let cached: DbProvider | null = null;

export function resolveDbProvider(): DbProvider {
  if (cached) return cached;
  const raw = (process.env.DB_PROVIDER ?? "").trim().toLowerCase();
  if (raw === "sqlite" || raw === "mssql") {
    cached = raw;
    return cached;
  }
  if (raw !== "") {
    throw new Error(
      `DB_PROVIDER='${process.env.DB_PROVIDER}' is not a supported value. ` +
        `Use 'sqlite' (default, embedded) or 'mssql' (enterprise SQL Server).`,
    );
  }
  if (hasMssqlConfig()) {
    throw new Error(
      "SQL Server connection configuration was found (MSSQL_CONNECTION_STRING " +
        "or an mssql:// DATABASE_URL) but DB_PROVIDER is not set. VizShift now " +
        "defaults to an embedded SQLite database, and refusing to guess protects " +
        "your existing data: booting SQLite here would start from an EMPTY " +
        "database. To keep using SQL Server, set DB_PROVIDER=mssql. To switch to " +
        "SQLite, remove the SQL Server configuration (see docs/database.md for " +
        "the data migration tool).",
    );
  }
  cached = "sqlite";
  return cached;
}

/** Test seam — provider resolution is cached because it must not change
 *  mid-process. Tests that exercise both branches reset the cache. */
export function __resetDbProviderCacheForTests(): void {
  cached = null;
}
