import { defineConfig, devices } from "@playwright/test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { VISUAL_E2E_GATE_PASSWORD } from "./e2e/fixtures/visual-env";

/**
 * Browser-level e2e test suite — Task #122.
 *
 * Specs live in `e2e/`. The `client` + `server` + `shared` tsconfig
 * include lists do NOT cover `e2e/`, so these files are ignored by
 * `tsc --noEmit` and by the vitest unit/integration runners — they
 * are exercised only by `npx playwright test`.
 *
 * Local dev: `npx playwright install --with-deps chromium` once, then
 *            `npx playwright test`. The `webServer` block boots
 *            `npm run dev` on port 5000 and waits until /api/health
 *            returns 200 before any spec runs.
 *
 * CI: see `.github/workflows/ci.yml` `e2e` job — runs across chromium
 *     + firefox, reuses the MSSQL service container from the quality
 *     job, uploads the HTML report unconditionally and trace files
 *     only on failure (cost control).
 */

const isCI = !!process.env.CI;
const PORT = Number(process.env.E2E_PORT ?? 5000);
const BASE_URL = process.env.E2E_BASE_URL ?? `http://localhost:${PORT}`;
const VISUAL_PORT = Number(process.env.E2E_VISUAL_PORT ?? PORT + 1);
const VISUAL_BASE_URL =
  process.env.E2E_VISUAL_BASE_URL ?? `http://localhost:${VISUAL_PORT}`;
if (BASE_URL === VISUAL_BASE_URL) {
  throw new Error("E2E_BASE_URL and E2E_VISUAL_BASE_URL must be different");
}
const VISUAL_DATA_DIR = process.env.E2E_VISUAL_BASE_URL
  ? undefined
  : mkdtempSync(join(tmpdir(), "vizshift-playwright-visual-"));

export default defineConfig({
  testDir: "./e2e",
  // fabric-movement.spec.ts is self-contained (own app child + stub
  // Fabric) and runs ONLY via its dedicated playwright.fabric.config.ts —
  // excluded here so the shared webServer/globalSetup never double-runs it.
  testIgnore: "**/fabric-movement.spec.ts",
  // Provisions the e2e admin user against the configured MSSQL DB.
  // CI also runs this as an explicit pre-step (so the failure mode is
  // a clearer log line); the globalSetup hook makes local
  // `npx playwright test` runs work too without the operator
  // remembering to invoke the bootstrap script by hand.
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 2 : 0,
  workers: isCI ? 2 : undefined,
  reporter: isCI
    ? [
        ["github"],
        ["html", { outputFolder: "playwright-report", open: "never" }],
        ["junit", { outputFile: "reports/junit/playwright.xml" }],
      ]
    : [["html", { outputFolder: "playwright-report", open: "never" }], ["list"]],

  timeout: 30_000,
  expect: { timeout: 5_000 },

  use: {
    baseURL: BASE_URL,
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    colorScheme: "light",
    locale: "en-US",
    timezoneId: "UTC",
    reducedMotion: "reduce",
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
    actionTimeout: 10_000,
    navigationTimeout: 15_000,
  },

  projects: [
    {
      name: "chromium",
      testIgnore: [
        "**/fabric-movement.spec.ts",
        "**/visual-baselines.spec.ts",
      ],
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1440, height: 900 },
        deviceScaleFactor: 1,
        colorScheme: "light",
        locale: "en-US",
        timezoneId: "UTC",
        reducedMotion: "reduce",
        // CI points this at the reviewed Chrome-for-Testing binary that matches
        // committed baselines. It is also the local NixOS escape hatch when
        // Playwright's downloaded Ubuntu binary cannot load system libraries.
        ...(process.env.E2E_CHROMIUM_PATH
          ? { launchOptions: { executablePath: process.env.E2E_CHROMIUM_PATH } }
          : {}),
      },
    },
    // Firefox is only run in CI to keep local iteration fast; `npx
    // playwright test --project=firefox` opts in locally.
    ...(isCI
      ? [{
          name: "firefox",
          testIgnore: [
            "**/fabric-movement.spec.ts",
            "**/visual-baselines.spec.ts",
          ],
          use: {
            ...devices["Desktop Firefox"],
            viewport: { width: 1440, height: 900 },
            deviceScaleFactor: 1,
            colorScheme: "light" as const,
            locale: "en-US",
            timezoneId: "UTC",
            reducedMotion: "reduce" as const,
          },
        }]
      : []),
    {
      name: "visual-chromium",
      testMatch: "**/visual-baselines.spec.ts",
      // Preserve the reviewed filenames from the original Chromium project;
      // changing project isolation must not require re-rasterizing baselines.
      snapshotPathTemplate:
        "{testDir}/{testFilePath}-snapshots/{arg}-chromium-{platform}{ext}",
      use: {
        ...devices["Desktop Chrome"],
        baseURL: VISUAL_BASE_URL,
        viewport: { width: 1440, height: 900 },
        deviceScaleFactor: 1,
        colorScheme: "light",
        locale: "en-US",
        timezoneId: "UTC",
        reducedMotion: "reduce",
        ...(process.env.E2E_CHROMIUM_PATH
          ? { launchOptions: { executablePath: process.env.E2E_CHROMIUM_PATH } }
          : {}),
      },
    },
  ],

  // Functional and visual projects deliberately use separate app processes.
  // The visual process always gets a unique temporary SQLite estate unless
  // the caller explicitly supplies E2E_VISUAL_BASE_URL.
  webServer: [
    ...(!process.env.E2E_BASE_URL ? [{
        command: "npm run dev",
        url: `${BASE_URL}/api/health`,
        reuseExistingServer: !isCI,
        timeout: 60_000,
        stdout: "pipe",
        stderr: "pipe",
        env: {
          PORT: String(PORT),
          NODE_ENV: "development",
          // The `vizshift_e2e` DB is provisioned by the CI bootstrap
          // step; locally the dev DB is reused.
          MSSQL_CONNECTION_STRING:
            process.env.MSSQL_CONNECTION_STRING ?? "",
          SESSION_SECRET:
            process.env.SESSION_SECRET ?? "e2e-session-secret-32-chars-min-not-real",
          SHARED_GATE_PASSWORD: process.env.SHARED_GATE_PASSWORD ?? "vizshift",
        },
      }] : []),
    ...(!process.env.E2E_VISUAL_BASE_URL ? [{
      command: "npm run dev",
      url: `${VISUAL_BASE_URL}/api/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      stdout: "pipe" as const,
      stderr: "pipe" as const,
      env: {
        PORT: String(VISUAL_PORT),
        NODE_ENV: "development",
        DB_PROVIDER: "sqlite",
        VIZSHIFT_DATA_DIR: VISUAL_DATA_DIR!,
        SQLITE_DB_PATH: join(VISUAL_DATA_DIR!, "visual-e2e.db"),
        DOTENV_PATH: join(VISUAL_DATA_DIR!, "no-project-dotenv"),
        AUTH_DISABLED: "true",
        PORTAL_ONLY: "false",
        MSSQL_CONNECTION_STRING: "",
        DATABASE_URL: "",
        SECRETS_PROVIDER: "env",
        KEK_PROVIDER: "local",
        AI_INTEGRATIONS_OPENAI_API_KEY: "",
        AI_INTEGRATIONS_OPENAI_BASE_URL: "",
        OPENAI_API_KEY: "",
        DEFAULT_OBJECT_STORAGE_BUCKET_ID: "",
        PRIVATE_OBJECT_DIR: "",
        PUBLIC_OBJECT_SEARCH_PATHS: "",
        SESSION_SECRET: "visual-e2e-session-secret-32-chars-not-real",
        SHARED_GATE_PASSWORD: VISUAL_E2E_GATE_PASSWORD,
      },
    }] : []),
  ],
});
