/**
 * Local-Passport login: happy path, sad path, lockout via authLimiter.
 * authLimiter: 20 failed logins / 15 min / IP (server/middleware/rateLimit.ts).
 */
import { expect, test } from "@playwright/test";
import { ADMIN_PASSWORD, ADMIN_USERNAME } from "./fixtures/auth";

test.describe("local-passport login", () => {
  test("renders the login page with the local form", async ({ page }) => {
    await page.goto("/login");
    await expect(page.getByTestId("page-login")).toBeVisible();
    await expect(page.getByTestId("text-login-title")).toHaveText("VizShift");
    await expect(page.getByTestId("form-local-login")).toBeVisible();
    await expect(page.getByTestId("input-username")).toBeVisible();
    await expect(page.getByTestId("input-password")).toBeVisible();
    await expect(page.getByTestId("button-submit-login")).toBeVisible();
  });

  test("successful login redirects away from /login", async ({ page }) => {
    await page.goto("/login");
    await page.getByTestId("input-username").fill(ADMIN_USERNAME);
    await page.getByTestId("input-password").fill(ADMIN_PASSWORD);
    await page.getByTestId("button-submit-login").click();
    await page.waitForURL((url) => !url.pathname.startsWith("/login"));
    expect(new URL(page.url()).pathname).not.toBe("/login");
  });

  test("invalid credentials surface an inline error", async ({ page }) => {
    await page.goto("/login");
    await page.getByTestId("input-username").fill("definitely-not-a-real-user");
    await page.getByTestId("input-password").fill("wrong-password");
    await page.getByTestId("button-submit-login").click();
    await expect(page.getByTestId("alert-login-error")).toBeVisible();
    expect(new URL(page.url()).pathname).toBe("/login");
  });
});

test.describe("authLimiter lockout", () => {
  test("returns 429 after sustained failed-login burst", async ({ request }) => {
    // Hit the API directly — page-driven would be slow and flaky.
    // 25 attempts deliberately overshoots the 20-failure window so the
    // limiter is guaranteed to engage even if a fresh window is in effect.
    // The server trusts exactly one proxy hop, so this TEST-NET-2 address
    // gives the destructive burst its own bucket without weakening the
    // limiter or poisoning parallel login/visual tests.
    let saw429 = false;
    for (let i = 0; i < 25; i++) {
      const res = await request.post("/api/auth/login", {
        data: { username: `lockout-probe-${i}`, password: "wrong" },
        headers: {
          "X-Requested-With": "XMLHttpRequest",
          "X-Forwarded-For": "198.51.100.77",
        },
        failOnStatusCode: false,
      });
      if (res.status() === 429) {
        saw429 = true;
        break;
      }
    }
    expect(saw429, "authLimiter (20/15min) never triggered after 25 failed logins").toBeTruthy();
  });
});
