/**
 * Test-env hermeticity helper (used by server/test-setup.ts).
 *
 * loadEnv side-effect-imports the ENTIRE on-prem `.env` into process.env.
 * Unit tests must not inherit deployment configuration — on a hospital box
 * that file carries SESSION_SECRET, SHARED_GATE_PASSWORD, S3/Vault/CyberArk
 * settings, and more. Any of those leaking in can silently flip tests from
 * mocked to production-like behavior (a leaked MSSQL_CONNECTION_STRING, for
 * example, connects the storage layer to a real SQL Server and freezes
 * fake-timer tests on tedious' connect timers).
 *
 * Strategy: snapshot the env keys BEFORE loadEnv runs, then revert every
 * key it added except an explicit allowlist. Only the RUN_MSSQL_INTEGRATION=1
 * gated suites are entitled to see the connection string; nothing else from
 * `.env` is ever entitled to leak into a test process.
 */

/** Keys the RUN_MSSQL_INTEGRATION=1 gated integration suites may keep. */
export const GATED_DOTENV_ALLOWLIST = ["MSSQL_CONNECTION_STRING"] as const;

/**
 * Remove every key `loadEnv` added beyond the allowlist, and force the
 * connection string out entirely outside gated runs (even when it was
 * ambient before loadEnv — e.g. an exported shell var on a dev box).
 * Returns the list of scrubbed keys (for diagnostics/tests).
 */
export function scrubAfterDotenvLoad(
  beforeKeys: ReadonlySet<string>,
  env: NodeJS.ProcessEnv,
  gated: boolean,
): string[] {
  const allow = new Set<string>(gated ? GATED_DOTENV_ALLOWLIST : []);
  const scrubbed: string[] = [];
  for (const key of Object.keys(env)) {
    if (!beforeKeys.has(key) && !allow.has(key)) {
      Reflect.deleteProperty(env, key);
      scrubbed.push(key);
    }
  }
  if (!gated && env.MSSQL_CONNECTION_STRING !== undefined) {
    Reflect.deleteProperty(env, "MSSQL_CONNECTION_STRING");
    scrubbed.push("MSSQL_CONNECTION_STRING");
  }
  return scrubbed;
}
