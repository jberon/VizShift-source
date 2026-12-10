/**
 * Vitest setup for the server/shared/scripts suites.
 *
 * Strip ambient auth-bypass flags so tests are hermetic regardless of the
 * host environment: the Replit dev workspace exports AUTH_DISABLED=true,
 * which would otherwise make every unauthenticated-request test fail (the
 * auth middleware reads these per-call and would call next() instead of
 * returning 401). Tests that exercise the bypass behavior set the flag
 * explicitly and restore it afterwards.
 *
 * loadEnv runs FIRST so the RUN_MSSQL_INTEGRATION=1 gated suites see the
 * on-prem/.env MSSQL_CONNECTION_STRING exactly like the app and CLIs do
 * (loadEnv never overrides variables already present, so CI env wins).
 * The AUTH_DISABLED/PORTAL_ONLY strips below run AFTER it on purpose —
 * hermeticity beats whatever a local .env sets.
 */
import { scrubAfterDotenvLoad } from "./testEnvHermeticity";

/**
 * Hermeticity: loadEnv imports the ENTIRE on-prem `.env` (connection
 * string, and on hospital installs SESSION_SECRET / gate password / S3 /
 * Vault / CyberArk settings…). Unit tests must not inherit ANY of it —
 * ambient deployment config silently flips mocked paths to live ones
 * (a leaked connection string connects storage to a real SQL Server and
 * freezes vi.useFakeTimers() tests on tedious' connect timers). So:
 * snapshot env keys, run loadEnv, then revert everything it added except
 * what the RUN_MSSQL_INTEGRATION=1 gated suites are entitled to (the
 * connection string). The snapshot lives in its own module because ESM
 * evaluates side-effecting imports in source order — importing
 * testEnvSnapshot BEFORE loadEnv guarantees the snapshot precedes the
 * `.env` injection without needing a top-level await (which tsc forbids
 * under this project's module target).
 */
import { keysBeforeDotenv } from "./testEnvSnapshot";
import "./loadEnv";

scrubAfterDotenvLoad(
  keysBeforeDotenv,
  process.env,
  process.env.RUN_MSSQL_INTEGRATION === "1",
);

delete process.env.AUTH_DISABLED;
delete process.env.PORTAL_ONLY;

/**
 * Strip ambient outbound-proxy vars for the same reason: health/diagnostics
 * tests assert the "not_configured" contract, and a dev box behind a real
 * corporate proxy would flake them. proxySupport.test.ts sets these
 * explicitly per test and restores them afterwards.
 */
for (const k of ["HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "no_proxy"]) {
  // Reflect.deleteProperty instead of `delete process.env[...]` so the
  // secrets-provider guard (which bans dynamic process.env[<ident>] reads
  // in anything it scans) stays clean without an exclusion carve-out.
  Reflect.deleteProperty(process.env, k);
}

/**
 * Database-provider pin: the server unit suites were written against the
 * MSSQL dialect branch — they `vi.mock("../db.mssql")` and assert T-SQL
 * query shapes — so the provider-dispatching barrel (server/db.ts) must
 * resolve to mssql here, NOT fall back to the sqlite default and touch a
 * real .data/vizshift.db file from inside a unit test. SQLite-specific
 * suites opt in explicitly: set DB_PROVIDER=sqlite and call
 * __resetDbProviderCacheForTests(), restoring both afterwards.
 */
process.env.DB_PROVIDER = "mssql";
