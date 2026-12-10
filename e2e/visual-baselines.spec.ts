/**
 * Visual-regression baselines for three high-traffic authenticated pages.
 * These run by default in Chromium; playwright.config.ts excludes the file
 * from Firefox so that project does not register misleading skipped tests.
 *
 * Baselines intentionally describe a freshly migrated, empty SQLite estate
 * served by the isolated visual project. Refresh them only in the reviewed
 * workflow documented in docs/testing.md.
 */
import { expect, test, type Page } from "@playwright/test";
import {
  ADMIN_PASSWORD,
  ADMIN_USERNAME,
  gateUnlock,
  loginViaApi,
} from "./fixtures/auth";
import { VISUAL_E2E_GATE_PASSWORD } from "./fixtures/visual-env";

const FIXED_TIME = new Date("2025-01-15T12:00:00.000Z");
const TOUR_DONE_KEY = "vizshift-onboarding-completed";
const LOCAL_FIRST_RUN_DISMISS_KEY = "vizshift.localFirstRunBanner.dismissed";
const READINESS_DISMISS_KEY = "vizshift.readinessBanner.dismissedAt";

type VisualPage = {
  label: string;
  path: string;
  waitUntilReady: (page: Page) => Promise<void>;
};

const PAGES: VisualPage[] = [
  {
    label: "migration-command-center",
    path: "/command-center",
    waitUntilReady: async (page) => {
      await expect(page.getByTestId("page-title")).toHaveText("Migration Command Center");
      await expect(page.getByTestId("hero-next-action-loading")).toHaveCount(0);
      await expect(page.getByTestId("empty-validation-suite")).toBeVisible();
      await expect(page.getByTestId("empty-activity-feed")).toContainText(
        "No recent activity yet",
      );
      await expect(page.getByTestId("card-stats-error")).toHaveCount(0);
      await expect(page.getByTestId("hero-next-action-error")).toHaveCount(0);
    },
  },
  {
    label: "data-validation",
    path: "/validation",
    waitUntilReady: async (page) => {
      await expect(page.getByTestId("text-page-title")).toHaveText("Data Validation");
      await expect(page.getByTestId("text-must-rewrite-empty")).toBeVisible();
      await expect(page.getByTestId("text-no-rules")).toBeVisible();
      await expect(page.getByTestId("text-no-results")).toBeVisible();
    },
  },
  {
    label: "reports",
    path: "/reports",
    waitUntilReady: async (page) => {
      await expect(page).toHaveURL(/\/insights\?view=reports$/);
      await expect(page.getByTestId("page-insights")).toBeVisible();
      await expect(page.getByTestId("tab-insights-reports")).toHaveAttribute(
        "aria-selected",
        "true",
      );
      await expect(page.getByRole("heading", { name: "Conversion Reports" })).toBeVisible();
      await expect(page.getByTestId("input-search-reports")).toBeVisible();
      await expect(page.getByText("No completed conversions yet")).toBeVisible();
      await expect(page.getByTestId("loading-insights")).toHaveCount(0);
      await expect(page.getByTestId("error-reports")).toHaveCount(0);
    },
  },
];

test.describe("visual baselines (high-traffic authenticated pages)", () => {
  test.beforeEach(async ({ page }) => {
    await gateUnlock(page.request, VISUAL_E2E_GATE_PASSWORD);
    const currentUser = await page.request.get("/api/auth/me");
    const alreadyAdmin = currentUser.ok()
      && ((await currentUser.json()) as { role?: string }).role === "admin";
    if (!alreadyAdmin) {
      await loginViaApi(page.request, ADMIN_USERNAME, ADMIN_PASSWORD);
    }
    await page.clock.setFixedTime(FIXED_TIME);
    await page.addInitScript(({
      tourDoneKey,
      localFirstRunDismissKey,
      readinessDismissKey,
      fixedTime,
    }) => {
      localStorage.setItem(tourDoneKey, "true");
      // This banner exists only when the snapshot candidates are rendered
      // against an isolated local SQLite database. CI uses MSSQL, so remove
      // that provider-specific chrome at its own persisted boundary.
      localStorage.setItem(localFirstRunDismissKey, "1");
      // Readiness is tested independently and its blocker count legitimately
      // varies by storage/provider configuration. Keep these page baselines
      // focused on the pages by using the banner's normal 24-hour dismissal.
      localStorage.setItem(readinessDismissKey, String(fixedTime));
      const style = document.createElement("style");
      style.textContent = `
        *, *::before, *::after {
          transition: none !important;
          animation: none !important;
          caret-color: transparent !important;
        }
        /* Authentication itself is exercised elsewhere. The local isolated
           renderer shows a "sign-in off" chip, while CI shows the e2e admin;
           remove that identity-specific chrome from page-layout baselines. */
        [data-testid="status-auth-bypassed"],
        [data-testid="chip-current-user"],
        [data-testid="button-logout"] {
          display: none !important;
        }
      `;
      const attach = () => document.documentElement.appendChild(style);
      if (document.documentElement) attach();
      else document.addEventListener("DOMContentLoaded", attach, { once: true });
    }, {
      tourDoneKey: TOUR_DONE_KEY,
      localFirstRunDismissKey: LOCAL_FIRST_RUN_DISMISS_KEY,
      readinessDismissKey: READINESS_DISMISS_KEY,
      fixedTime: FIXED_TIME.getTime(),
    });
  });

  for (const { label, path, waitUntilReady } of PAGES) {
    test(`${label} matches baseline`, async ({ page }) => {
      await page.goto(path);
      await waitUntilReady(page);
      await page.evaluate(async () => {
        await document.fonts.ready;
        for (const family of ['"Inter Variable"', '"JetBrains Mono Variable"']) {
          if (!document.fonts.check(`16px ${family}`)) {
            throw new Error(`Required bundled webfont failed to load: ${family}`);
          }
        }
      });
      await expect(page.getByTestId("tour-overlay")).toHaveCount(0);
      await expect(page).not.toHaveURL(/\/login(?:$|\?)/);

      await expect(page).toHaveScreenshot(`${label}.png`, {
        fullPage: true,
        animations: "disabled",
        maxDiffPixelRatio: 0.002,
      });
    });
  }
});
