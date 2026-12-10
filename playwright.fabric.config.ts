import { defineConfig, devices } from "@playwright/test";

// Dedicated config for the self-contained Fabric movement e2e
// (e2e/fabric-movement.spec.ts). That spec boots its OWN app child on a
// spare port (fresh sqlite scratch + in-process stub Fabric), so the
// shared playwright.config.ts's :5000 webServer and admin-bootstrap
// globalSetup are deliberately ABSENT here — running this suite must not
// depend on (or boot) the main dev server or a SQL Server container.
//
//   npx playwright test --config playwright.fabric.config.ts
//
// On NixOS-style hosts where Playwright's bundled chromium can't run,
// point E2E_CHROMIUM_PATH at a system chromium binary (same escape hatch
// as the shared config).
const isCI = !!process.env.CI;

export default defineConfig({
  testDir: "./e2e",
  testMatch: "fabric-movement.spec.ts",
  timeout: 60_000,
  retries: isCI ? 2 : 0,
  workers: 1,
  // CI also writes an HTML report (uploaded next to the shared config's
  // report — separate folder so neither run clobbers the other's output).
  reporter: isCI
    ? [["list"], ["html", { outputFolder: "playwright-report-fabric", open: "never" }]]
    : [["list"]],
  use: {
    ...devices["Desktop Chrome"],
    screenshot: "only-on-failure",
    video: "retain-on-failure",
    ...(process.env.E2E_CHROMIUM_PATH
      ? { launchOptions: { executablePath: process.env.E2E_CHROMIUM_PATH } }
      : {}),
  },
});
