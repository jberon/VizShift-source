/**
 * Captures the process-env key set at module-evaluation time.
 *
 * server/test-setup.ts imports THIS module immediately before importing
 * `./loadEnv`; ESM evaluates side-effecting imports in document order, so
 * this snapshot is guaranteed to run before loadEnv injects the `.env`
 * contents. That ordering is what lets `scrubAfterDotenvLoad` revert
 * exactly the keys loadEnv added (see server/testEnvHermeticity.ts) —
 * without a top-level await, which tsc forbids under this project's
 * module target.
 */
export const keysBeforeDotenv: ReadonlySet<string> = new Set(
  Object.keys(process.env),
);
