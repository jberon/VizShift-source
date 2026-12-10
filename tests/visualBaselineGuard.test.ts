import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const spec = readFileSync(join(root, "e2e/visual-baselines.spec.ts"), "utf8");
const config = readFileSync(join(root, "playwright.config.ts"), "utf8");
const clientEntry = readFileSync(join(root, "client/src/main.tsx"), "utf8");
const clientCss = readFileSync(join(root, "client/src/index.css"), "utf8");
const visualEnv = readFileSync(join(root, "e2e/fixtures/visual-env.ts"), "utf8");

describe("visual baseline suite wiring", () => {
  it("cannot be disabled or self-skipped by an environment gate", () => {
    expect(spec).not.toContain("E2E_VISUAL");
    expect(spec).not.toMatch(/\btest\.skip\s*\(/);
  });

  it("routes visual baselines exclusively to the isolated visual project", () => {
    const chromium = config.slice(
      config.indexOf('name: "chromium"'),
      config.indexOf('name: "firefox"'),
    );
    const firefox = config.slice(
      config.indexOf('name: "firefox"'),
      config.indexOf('name: "visual-chromium"'),
    );
    const visual = config.slice(config.indexOf('name: "visual-chromium"'));

    expect(chromium).toContain('"**/visual-baselines.spec.ts"');
    expect(firefox).toContain('"**/visual-baselines.spec.ts"');
    expect(chromium).toContain('"**/fabric-movement.spec.ts"');
    expect(firefox).toContain('"**/fabric-movement.spec.ts"');
    expect(visual).toContain('testMatch: "**/visual-baselines.spec.ts"');
    expect(visual).toContain("baseURL: VISUAL_BASE_URL");
    expect(visual).toContain("-snapshots/{arg}-chromium-{platform}{ext}");
  });

  it("boots visual tests on a fresh isolated SQLite estate", () => {
    expect(config).toContain('mkdtempSync(join(tmpdir(), "vizshift-playwright-visual-"))');
    expect(config).toContain("if (BASE_URL === VISUAL_BASE_URL)");
    expect(config).toContain("E2E_BASE_URL and E2E_VISUAL_BASE_URL must be different");
    expect(config).toContain('DB_PROVIDER: "sqlite"');
    expect(config).toContain("VIZSHIFT_DATA_DIR: VISUAL_DATA_DIR!");
    expect(config).toContain('SQLITE_DB_PATH: join(VISUAL_DATA_DIR!, "visual-e2e.db")');
    expect(config).toContain('AUTH_DISABLED: "true"');
    expect(config).toContain('MSSQL_CONNECTION_STRING: ""');
    expect(config).toContain('DATABASE_URL: ""');
    expect(config).toContain('SECRETS_PROVIDER: "env"');
    expect(config).toContain('AI_INTEGRATIONS_OPENAI_API_KEY: ""');
    expect(config).toContain('DEFAULT_OBJECT_STORAGE_BUCKET_ID: ""');
    expect(config).toContain("SHARED_GATE_PASSWORD: VISUAL_E2E_GATE_PASSWORD");
    expect(spec).toContain("gateUnlock(page.request, VISUAL_E2E_GATE_PASSWORD)");
    expect(visualEnv).toContain('VISUAL_E2E_GATE_PASSWORD = "vizshift"');
    expect(config).toContain('reuseExistingServer: false');
  });

  it("loads and hard-checks both bundled screenshot fonts", () => {
    expect(clientEntry).toContain('import "@fontsource-variable/inter"');
    expect(clientEntry).toContain('import "@fontsource-variable/jetbrains-mono"');
    expect(clientCss).toContain("'Inter Variable'");
    expect(clientCss).toContain("'JetBrains Mono Variable'");
    expect(spec).toContain("await document.fonts.ready");
    expect(spec).toContain("document.fonts.check(`16px ${family}`)");
    expect(spec).toContain('\'"Inter Variable"\'');
    expect(spec).toContain('\'"JetBrains Mono Variable"\'');
  });
});