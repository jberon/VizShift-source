/**
 * E2E test bootstrap: provision the admin user the Playwright suite
 * authenticates as.
 *
 * Why this script exists:
 *   server/seed.ts is intentionally a no-op on MSSQL (the dev/Replit
 *   Postgres seeder was retired during the SQL Server re-platform —
 *   see the seed.ts header). Open self-registration was removed in
 *   Task #279 (accounts come from first-run bootstrap, admin invite
 *   links, or SSO JIT), so the e2e suite cannot self-bootstrap an
 *   admin user via the public API.
 *
 *   This script writes one admin row directly through the storage
 *   layer using the same scrypt hashing used by Passport local. It is
 *   idempotent — re-running against an already-bootstrapped DB is a
 *   no-op.
 *
 * Invocation:
 *   - CI: `.github/workflows/ci.yml` `e2e` job calls this after
 *     migrations and before `npx playwright test`.
 *   - Local: run once after `npm run db:push` if you want to exercise
 *     the e2e suite against your dev DB:
 *       `npx tsx scripts/e2e-bootstrap.ts`
 *
 * Reads env: `MSSQL_CONNECTION_STRING` (required),
 *            `E2E_ADMIN_USERNAME` (default "admin"),
 *            `E2E_ADMIN_PASSWORD` (default "admin1234").
 *
 * Safety: refuses to run when `NODE_ENV=production`. The credentials
 *         this script provisions MUST NEVER be re-used for a real
 *         deployment.
 */
import { hashPassword } from "../server/middleware/auth";
import { storage } from "../server/storage";

async function main(): Promise<void> {
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "scripts/e2e-bootstrap.ts refuses to run with NODE_ENV=production — " +
        "this script provisions a well-known test admin and must never run against prod.",
    );
  }
  if (!process.env.MSSQL_CONNECTION_STRING) {
    throw new Error("MSSQL_CONNECTION_STRING is required");
  }

  const username = process.env.E2E_ADMIN_USERNAME ?? "admin";
  const password = process.env.E2E_ADMIN_PASSWORD ?? "admin1234";

  const existing = await storage.getUserByUsername(username);
  if (existing) {
    if (existing.role !== "admin") {
      // eslint-disable-next-line no-console
      console.warn(
        `[e2e-bootstrap] user "${username}" exists with role=${existing.role}; ` +
          `not modifying — set E2E_ADMIN_USERNAME to a fresh name or fix the row manually`,
      );
      process.exit(2);
    }
    // eslint-disable-next-line no-console
    console.log(`[e2e-bootstrap] admin "${username}" already exists — no-op`);
    process.exit(0);
  }

  const hashed = await hashPassword(password);
  await storage.createUser({
    username,
    password: hashed,
    role: "admin",
    email: `${username}@e2e.local`,
  } as Parameters<typeof storage.createUser>[0]);

  // eslint-disable-next-line no-console
  console.log(`[e2e-bootstrap] created admin "${username}"`);
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error("[e2e-bootstrap] failed:", err);
  process.exit(1);
});
