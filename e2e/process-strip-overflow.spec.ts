/**
 * Process-strip containment regression (#549).
 *
 * Four horizontal step/pipeline strips used to render as fixed no-wrap
 * rows whose min-content width could exceed their Card, painting the
 * trailing steps past the rounded border (user-reported on /upload).
 * They now shrink/wrap/stack responsively; this spec pins that down by
 * measuring real layout in a browser at the shell widths the app is
 * actually used at — jsdom cannot catch overflow.
 *
 * The check: a strip's scrollWidth must not exceed its clientWidth.
 * Overflowing flex children are exactly what inflates scrollWidth, so
 * a regression re-introducing the spill fails loudly at every width.
 */
import { expect, test, type Page } from "@playwright/test";
import { ADMIN_PASSWORD, ADMIN_USERNAME, gateUnlock, loginViaApi } from "./fixtures/auth";

// 360 is the containment floor the fix promises; the rest are the common
// tablet/laptop shell widths where the original spill was reported.
const VIEWPORT_WIDTHS = [360, 768, 1024, 1280, 1440, 1600] as const;

interface StripSite {
  route: string;
  testId: string;
  /** data-testid of a tab that must be opened before the strip mounts. */
  openTab?: string;
}

const STRIPS: StripSite[] = [
  { route: "/upload", testId: "conversion-process-steps" },
  { route: "/xmla-alm", testId: "pipeline-stages-diagram", openTab: "tab-devops" },
  { route: "/deployment-pipelines", testId: "diagram-pipeline-flow" },
  { route: "/change-management", testId: "approval-chain-visualization", openTab: "tab-approvals" },
];

/**
 * Sessions differ per environment: real login under enforced auth,
 * no-op on AUTH_DISABLED dev boxes, gate unlock where the shared gate
 * is active. Each step is best-effort — the pages under test must
 * render their static strips either way, and a genuinely blocked page
 * fails the visibility assertion loudly below.
 */
async function bestEffortSession(page: Page): Promise<void> {
  try {
    await loginViaApi(page.request, ADMIN_USERNAME, ADMIN_PASSWORD);
  } catch {
    /* auth disabled or already authenticated */
  }
  try {
    await gateUnlock(page.request);
  } catch {
    /* gate not active in this environment */
  }
}

test.describe("process strips stay inside their cards (#549)", () => {
  test.beforeEach(async ({ context, page }) => {
    // The first-run tour's portaled overlay intercepts clicks (e.g. on
    // tab triggers) — mark onboarding done before any page script runs.
    // /deployment-pipelines and /change-management are experimental-gated
    // (off-by-default `qs.experimentalTools` preference shows an enable-in-
    // Settings empty state instead of the page), so opt in up front.
    await context.addInitScript(() => {
      try {
        localStorage.setItem("vizshift-onboarding-completed", "true");
        localStorage.setItem("qs.experimentalTools", "true");
      } catch {
        /* storage unavailable — tour may auto-start; spec will fail loudly */
      }
    });
    await bestEffortSession(page);

    // /change-management's body is demo-gated (DemoModeEmptyState when no
    // sample data is loaded). This spec tests layout containment, not demo
    // gating — force the probe deterministic so the strip mounts in every
    // environment instead of only on boxes with sample data loaded.
    await page.route("**/api/portal-status", (route) =>
      route.fulfill({ json: { portalOnly: false, demoData: true } }),
    );
  });

  for (const width of VIEWPORT_WIDTHS) {
    test(`no strip overflows its container at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });

      for (const strip of STRIPS) {
        await page.goto(strip.route);

        // Lazy route chunks can take >5s on a cold vite dev transform
        // when parallel workers stampede the same big page — allow the
        // first mount the same budget as navigation.
        if (strip.openTab) {
          const tab = page.getByTestId(strip.openTab);
          await expect(tab, `${strip.route}: tab ${strip.openTab}`).toBeVisible({ timeout: 15_000 });
          await tab.click();
        }

        const el = page.getByTestId(strip.testId);
        await expect(el, `${strip.route}: ${strip.testId} must render`).toBeVisible({ timeout: 15_000 });

        const spill = await el.evaluate(
          (node) => node.scrollWidth - node.clientWidth,
        );
        expect(
          spill,
          `${strip.route} ${strip.testId} spills ${spill}px past its container at ${width}px wide`,
        ).toBeLessThanOrEqual(1);
      }
    });
  }
});
