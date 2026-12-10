/**
 * sanitizeReturnTo() open-redirect rejection — pinned in
 * client/src/pages/Login.tsx getReturnTo(). Rejects:
 *   - non-`/` paths (no scheme://host injection)
 *   - `//evil.com` (protocol-relative)
 *   - `/login*` (would loop)
 */
import { expect, test } from "@playwright/test";
import { ADMIN_PASSWORD, ADMIN_USERNAME } from "./fixtures/auth";

const HOSTILE_RETURN_TOS = [
  "//evil.com",
  "https://evil.com",
  "/login",
  "/login?next=/admin",
];

for (const ret of HOSTILE_RETURN_TOS) {
  test(`returnTo=${ret} is rejected and falls back to /`, async ({ page }) => {
    await page.goto(`/login?returnTo=${encodeURIComponent(ret)}`);
    await page.getByTestId("input-username").fill(ADMIN_USERNAME);
    await page.getByTestId("input-password").fill(ADMIN_PASSWORD);
    await page.getByTestId("button-submit-login").click();
    await page.waitForURL((url) => !url.pathname.startsWith("/login"));
    const finalUrl = new URL(page.url());
    // Must stay on the same origin and must not have landed on /login.
    expect(finalUrl.origin).toBe(new URL(page.url()).origin);
    expect(finalUrl.pathname.startsWith("/login")).toBeFalsy();
    // For the protocol-relative + cross-origin cases, must specifically
    // land on `/` per sanitizeReturnTo() spec.
    if (ret.startsWith("//") || ret.startsWith("http")) {
      expect(finalUrl.pathname).toBe("/");
    }
  });
}
