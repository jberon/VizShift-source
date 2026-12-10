import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const ci = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8");
const visualSpec = readFileSync(join(root, "e2e/visual-baselines.spec.ts"), "utf8");
const playwrightConfig = readFileSync(join(root, "playwright.config.ts"), "utf8");
const authSpec = readFileSync(join(root, "e2e/auth.spec.ts"), "utf8");

describe("critical CI gate wiring", () => {
  it("routes both SQL Server waits through the bounded readiness helper", () => {
    expect(ci.match(/bash scripts\/wait-for-mssql\.sh/g)).toHaveLength(2);
    expect(ci.match(/MSSQL_CONTAINER_ID: \$\{\{ job\.services\.mssql\.id \}\}/g))
      .toHaveLength(2);
    expect(ci).not.toMatch(/for\s+\w+\s+in\s+\{1\.\.\d+\}[\s\S]{0,500}sqlcmd/);

    for (const bootstrapName of [
      "bootstrap mssql test database",
      "bootstrap mssql e2e database",
    ]) {
      const bootstrapAt = ci.indexOf(bootstrapName);
      const helperAt = ci.lastIndexOf("bash scripts/wait-for-mssql.sh", bootstrapAt);
      expect(helperAt).toBeGreaterThanOrEqual(0);
      expect(helperAt).toBeLessThan(bootstrapAt);
    }
  });

  it("retains SQL Server diagnostics when either readiness barrier fails", () => {
    expect(ci).toContain("mssql-readiness-quality");
    expect(ci).toContain("mssql-readiness-e2e");
    expect(ci.match(/if-no-files-found: error/g)?.length).toBeGreaterThanOrEqual(3);
  });

  it("keeps isolated visual comparison active in standard browser CI", () => {
    expect(ci).toMatch(/- name: playwright test\s+run: npx playwright test/);
    expect(ci).not.toContain("E2E_VISUAL");
    expect(ci).not.toContain("--update-snapshots");
    expect(visualSpec).not.toMatch(/\btest\.skip\s*\(/);

    const chromium = playwrightConfig.slice(
      playwrightConfig.indexOf('name: "chromium"'),
      playwrightConfig.indexOf('name: "firefox"'),
    );
    const firefox = playwrightConfig.slice(
      playwrightConfig.indexOf('name: "firefox"'),
      playwrightConfig.indexOf('name: "visual-chromium"'),
    );
    const visual = playwrightConfig.slice(
      playwrightConfig.indexOf('name: "visual-chromium"'),
    );
    expect(chromium).toContain('"**/visual-baselines.spec.ts"');
    expect(firefox).toContain('"**/visual-baselines.spec.ts"');
    expect(visual).toContain('testMatch: "**/visual-baselines.spec.ts"');
    expect(visual).toContain("baseURL: VISUAL_BASE_URL");
    expect(ci).not.toContain("E2E_VISUAL_BASE_URL");
    expect(ci).toContain("VISUAL_CHROMIUM_VERSION: '140.0.7339.16'");
    expect(ci).toContain(
      "VISUAL_CHROMIUM_SHA256: 'ced1841af7400a153e23cef3e39a7f9247034a0f1ce845b36b22904920db63e2'",
    );
    expect(ci).toContain("chrome-for-testing-public/$VISUAL_CHROMIUM_VERSION");
    expect(ci).toContain(
      "path: ~/.cache/vizshift-chrome/chrome-linux64-${{ env.VISUAL_CHROMIUM_VERSION }}.zip",
    );
    expect(ci).not.toContain("path: ~/.cache/vizshift-chrome/${{ env.VISUAL_CHROMIUM_VERSION }}");
    expect(ci.match(/echo "\$VISUAL_CHROMIUM_SHA256  \$archive" \| sha256sum --check/g))
      .toHaveLength(3);
    expect(ci).toContain('chrome_root="$RUNNER_TEMP/vizshift-chrome-$VISUAL_CHROMIUM_VERSION"');
    expect(ci.indexOf("verify and extract pinned visual chromium"))
      .toBeLessThan(ci.indexOf("- name: playwright test"));
    expect(ci).toContain('echo "E2E_CHROMIUM_PATH=$chrome_path" >> "$GITHUB_ENV"');
  });

  it("isolates only the destructive lockout burst in its own IP bucket", () => {
    expect(authSpec.match(/X-Forwarded-For/g)).toHaveLength(1);
    const lockout = authSpec.slice(authSpec.indexOf('test.describe("authLimiter lockout"'));
    expect(lockout).toContain('"X-Forwarded-For": "198.51.100.77"');
    expect(lockout).toContain("lockout-probe-");
  });

  it("commits all expected baselines and uploads visual diff evidence", () => {
    for (const name of [
      "migration-command-center-chromium-linux.png",
      "data-validation-chromium-linux.png",
      "reports-chromium-linux.png",
    ]) {
      expect(
        existsSync(join(root, "e2e/visual-baselines.spec.ts-snapshots", name)),
        `${name} must be committed`,
      ).toBe(true);
    }
    expect(ci).toContain("test-results/");
    expect(ci).toContain("e2e/visual-baselines.spec.ts-snapshots/");
    expect(ci).toContain("playwright-report/");
  });
});