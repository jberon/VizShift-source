/**
 * Playwright globalSetup: bootstraps the e2e admin user before any
 * spec runs. Skips silently when MSSQL_CONNECTION_STRING is unset
 * (e.g. running specs against a hosted instance via E2E_BASE_URL).
 *
 * The actual bootstrap logic lives in `scripts/e2e-bootstrap.ts` so
 * CI can also invoke it as an explicit step with a clearer failure
 * surface.
 */
import { spawnSync } from "node:child_process";

export default async function globalSetup(): Promise<void> {
  if (!process.env.MSSQL_CONNECTION_STRING) {
    // eslint-disable-next-line no-console
    console.log("[playwright globalSetup] MSSQL_CONNECTION_STRING unset — skipping admin bootstrap");
    return;
  }
  const result = spawnSync("npx", ["tsx", "scripts/e2e-bootstrap.ts"], {
    stdio: "inherit",
    env: process.env,
  });
  if (result.status !== 0 && result.status !== null) {
    throw new Error(`[playwright globalSetup] e2e-bootstrap failed (exit ${result.status})`);
  }
}
