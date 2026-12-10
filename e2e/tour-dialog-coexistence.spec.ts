/**
 * Tour card vs. Radix dialogs — pins the centralized onInteractOutside
 * exemption in client/src/components/ui/dialog.tsx.
 *
 * The interactive tour's card is portaled to document.body, so Radix
 * treats clicks on it as "outside" every open Dialog. Without the shared
 * guard (guardTourInteractOutside), clicking any tour button silently
 * closed whatever dialog was open mid-tour. jsdom doesn't exercise
 * Radix's document-level pointer tracking, so only a real browser
 * reproduces this — hence an e2e spec, not a unit test.
 *
 * Uses the Keyboard Shortcuts dialog (shell-local state; no DB/job
 * seeding needed) as a representative Dialog built on ui/dialog.tsx.
 */
import { expect, test } from "@playwright/test";
import { ADMIN_PASSWORD, ADMIN_USERNAME } from "./fixtures/auth";

const TOUR_DONE_KEY = "vizshift-onboarding-completed";

test("clicking the tour card keeps an open dialog open; a real outside click still dismisses", async ({ page }) => {
  // Best-effort login: on AUTH_DISABLED dev boxes /api/auth/login 401s but
  // the shell is reachable anonymously; with real auth the login must work.
  const res = await page.request.post("/api/auth/login", {
    data: { username: ADMIN_USERNAME, password: ADMIN_PASSWORD },
    headers: { "X-Requested-With": "XMLHttpRequest" },
  });
  await page.goto("/");
  if (!res.ok()) {
    // If we still landed on the login page, we genuinely can't proceed.
    test.skip(
      page.url().includes("/login"),
      "admin login failed and app requires auth",
    );
  }

  // Don't let the tour auto-start mid-setup; we start it deliberately.
  await page.evaluate((key) => localStorage.setItem(key, "true"), TOUR_DONE_KEY);

  // Start the tour from the ⋯ menu.
  await page.getByTestId("button-more-menu").click();
  await page.getByTestId("menu-start-tour").click();
  await expect(page.getByTestId("tour-tooltip")).toBeVisible();

  // Open a dialog while the tour is up. The "?" shortcut opens the
  // Keyboard Shortcuts dialog without racing the dropdown menu against
  // tour re-renders/focus moves.
  await page.keyboard.press("?");
  const dialog = page.getByRole("dialog", { name: /keyboard shortcuts/i });
  await expect(dialog).toBeVisible();

  // Clicking inside the tour card (its body, then a tour button) must NOT
  // dismiss the dialog — this was the silent-close bug.
  await page.getByTestId("tour-tooltip").click();
  await expect(dialog).toBeVisible();

  const next = page.getByTestId("tour-next");
  if (await next.count()) {
    await next.click();
  } else {
    // Action-gated first step: Back/Skip aren't rendered yet, but the
    // card's close button is — any tour-card click used to kill the dialog.
    await page.getByTestId("tour-close").click();
  }
  await expect(dialog).toBeVisible();

  // A genuine outside click (top-left corner, far from card and dialog)
  // must still dismiss the dialog as usual.
  await page.mouse.click(5, 5);
  await expect(dialog).toBeHidden();
});

/**
 * Same exemption for the other Radix dismissable wrappers (task #339 only
 * covered ui/dialog.tsx). Sheet is the representative here because the
 * mobile sidebar is a shell-local SheetContent reachable without any DB
 * seeding; alert-dialog/popover/drawer compose the identical shared guard.
 */
test("clicking the tour card keeps an open sheet (mobile sidebar) open; a real outside click still dismisses", async ({ page }) => {
  const res = await page.request.post("/api/auth/login", {
    data: { username: ADMIN_USERNAME, password: ADMIN_PASSWORD },
    headers: { "X-Requested-With": "XMLHttpRequest" },
  });
  await page.goto("/");
  if (!res.ok()) {
    test.skip(
      page.url().includes("/login"),
      "admin login failed and app requires auth",
    );
  }

  await page.evaluate((key) => localStorage.setItem(key, "true"), TOUR_DONE_KEY);

  // Start the tour at desktop size (the ⋯ menu is always in the header),
  // then shrink to a mobile viewport so the sidebar renders as a Sheet.
  await page.getByTestId("button-more-menu").click();
  await page.getByTestId("menu-start-tour").click();
  const tourCard = page.getByTestId("tour-tooltip");
  await expect(tourCard).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByTestId("button-sidebar-toggle").click();
  const sheet = page.locator('[data-sidebar="sidebar"][data-mobile="true"]');
  await expect(sheet).toBeVisible();

  // Clicking inside the tour card must NOT dismiss the sheet. force: true
  // because the sheet overlay sits above the page; the pointer event still
  // originates from the tour card, which is what the guard keys on.
  await tourCard.click({ force: true });
  await expect(sheet).toBeVisible();

  // A genuine outside click must still dismiss the sheet. Pick a point
  // inside neither the sheet (left side, ~18rem wide) nor the tour card.
  const cardBox = await tourCard.boundingBox();
  const sheetBox = await sheet.boundingBox();
  const candidates: Array<[number, number]> = [
    [385, 5],
    [385, 839],
    [385, 422],
  ];
  const inside = (b: { x: number; y: number; width: number; height: number } | null, x: number, y: number) =>
    !!b && x >= b.x && x <= b.x + b.width && y >= b.y && y <= b.y + b.height;
  const [ox, oy] = candidates.find(
    ([x, y]) => !inside(cardBox, x, y) && !inside(sheetBox, x, y),
  )!;
  await page.mouse.click(ox, oy);
  await expect(sheet).toBeHidden();
});
