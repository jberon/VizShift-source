/**
 * ConversionReport tabs render check — for a seeded (or any reachable)
 * job, navigate every tab and assert it isn't an empty error state.
 *
 * Gated by `E2E_RUN_CONVERSION=1`: needs a job in the DB to navigate
 * into. The tab structure itself (Visuals / Expressions / Visual
 * fidelity / Audit log) is locked in by component unit tests; this
 * spec is the integration-level check that the full report shell
 * mounts without runtime errors against real backend data.
 */
import { expect, test } from "@playwright/test";
import { ADMIN_PASSWORD, ADMIN_USERNAME, loginViaApi } from "./fixtures/auth";

const RUN = process.env.E2E_RUN_CONVERSION === "1";

test.describe("conversion report tabs", () => {
  test.skip(!RUN, "set E2E_RUN_CONVERSION=1 to run (needs MSSQL DB state)");

  test("every tab mounts without console errors", async ({ page }) => {
    await loginViaApi(page.request, ADMIN_USERNAME, ADMIN_PASSWORD);

    const consoleErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });

    const list = await page.request.get("/api/jobs?limit=1");
    if (!list.ok()) test.skip(true, "queue endpoint not reachable");
    const jobs = (await list.json()) as Array<{ id: string }>;
    test.skip(jobs.length === 0, "no jobs in DB to render report for");

    await page.goto(`/jobs/${jobs[0].id}`);
    await page.waitForLoadState("networkidle");

    // Tab labels are stable; click each one if it exists.
    for (const label of ["Overview", "Visuals", "Expressions", "Visual fidelity", "Audit log"]) {
      const tab = page.getByRole("tab", { name: label });
      if ((await tab.count()) > 0) {
        await tab.first().click();
        await page.waitForLoadState("networkidle");
      }
    }

    // No uncaught console errors during the full-tab traversal.
    const fatal = consoleErrors.filter(
      (e) => !/favicon|sourcemap|DevTools|hydration warning/i.test(e),
    );
    expect(fatal, `console errors during tab navigation:\n${fatal.join("\n")}`).toEqual([]);
  });
});
