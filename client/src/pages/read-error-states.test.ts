import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Task #568 operational-read inventory. Keep this intentionally scoped to the
 * four audited pages: every failed read must have a visible alert and an
 * operator-triggered refetch, rather than being presented as successful empty
 * data. Source assertions keep that contract close to these focused pages
 * without coupling tests to their large forms and dialogs.
 */
const auditedPages = [
  ["Integrations.tsx", "error-integrations", "button-retry-integrations"],
  ["Reports.tsx", "error-reports", "button-retry-reports"],
  ["DataSources.tsx", "error-data-sources", "button-retry-data-sources"],
] as const;

describe("operational page read error states", () => {
  it.each(auditedPages)("%s exposes a failed-read alert and refetch action", (file, alertId, retryId) => {
    const source = readFileSync(resolve("client/src/pages", file), "utf8");
    expect(source).toContain(`data-testid="${alertId}"`);
    expect(source).toContain(`data-testid="${retryId}"`);
    expect(source).toMatch(/isError/);
    expect(source).toMatch(/refetch/);
  });

  it("RegressionTesting audits each independent operational read", () => {
    const source = readFileSync(resolve("client/src/pages/RegressionTesting.tsx"), "utf8");
    for (const read of ["tests", "jobs", "schedules", "runs"]) {
      expect(source).toContain(`key: "${read}"`);
      expect(source).toContain("button-retry-regression-${item.key}");
    }
    expect(source).toContain("item.retry()");
  });
});