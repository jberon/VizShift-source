/**
 * Task #531 — sign out every open tab the moment one tab's session ends,
 * proven in a REAL browser.
 *
 * Two Playwright pages in ONE browser context are true sibling tabs: same
 * origin, same localStorage, genuine `storage` event propagation — exactly
 * what jsdom cannot deliver (the receiving-side state machine lives in
 * client/src/components/CrossTabLogoutListener.test.tsx; the publishing
 * rules in LogoutButton.test.tsx / SessionTimeoutWarning.test.tsx).
 *
 * Vacuity guard: the context-level auth mocks inject a LONG idle policy
 * (30 min), so no tab's own idle machinery can plausibly fire within the
 * test window — if a sibling tab reaches /login within seconds, the
 * session-ended broadcast did it, nothing else. The idle-expiry test gives
 * ONLY tab A a seconds-scale policy via a page-level route override
 * (page routes take precedence over context routes), keeping tab B's own
 * timer provably inert.
 *
 * Mock conventions follow e2e/session-timeout-crosstab.spec.ts: real
 * best-effort login first (strict-auth CI), me mock flips to 401 after the
 * first logout POST (so /login can't bounce an "authenticated" user back
 * in), authBypassed:false so the real LogoutButton renders even on the
 * AUTH_DISABLED dev box.
 */
import { test, expect, type BrowserContext, type Page } from "@playwright/test";
import { ADMIN_PASSWORD, ADMIN_USERNAME } from "./fixtures/auth";

const SHELL_PATH = "/documentation";

/** Long enough that no tab's own idle timer can fire during a test. */
const LONG_IDLE_MS = 30 * 60_000;
/** Tab A's short policy for the idle-expiry test: warn at 5s, expire at 20s. */
const SHORT_IDLE_MS = 20_000;

type AuthCalls = { heartbeat: number; logout: number };

function meBody(idleMs: number, loginAt: number): string {
  return JSON.stringify({
    id: "e2e-logout-crosstab",
    username: "e2e-logout-crosstab",
    role: "admin",
    authBypassed: false,
    sessionPolicy: { idleMs, absoluteMs: 12 * 60 * 60_000 },
    lastSeenAt: loginAt, // frozen → permanently stale → resync never rescues
    loginAt,
  });
}

const GONE_401 = {
  status: 401,
  contentType: "application/json",
  body: JSON.stringify({ message: "Authentication required" }),
};

/** Context-level mocks for the auth trio; me flips to 401 after any logout. */
async function installAuthMocks(context: BrowserContext, idleMs: number): Promise<AuthCalls> {
  const calls: AuthCalls = { heartbeat: 0, logout: 0 };
  const loginAt = Date.now();
  // The /login page checks first-run state and would bounce to /setup on a
  // dev box whose local DB has no users — pin it so the no-loop phase can
  // assert the login page HOLDS STILL after a broadcast.
  await context.route("**/api/auth/bootstrap-status", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ needsBootstrap: false }),
    }),
  );
  await context.route("**/api/auth/me", (route) => {
    if (calls.logout > 0) return route.fulfill(GONE_401);
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: meBody(idleMs, loginAt),
    });
  });
  await context.route("**/api/auth/heartbeat", (route) => {
    calls.heartbeat += 1;
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ok: true }),
    });
  });
  await context.route("**/api/auth/logout", (route) => {
    calls.logout += 1;
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ message: "Logged out successfully" }),
    });
  });
  return calls;
}

/** Give ONE page a different idle policy (page routes beat context routes). */
async function overrideMePolicy(page: Page, calls: AuthCalls, idleMs: number): Promise<void> {
  const loginAt = Date.now();
  await page.route("**/api/auth/me", (route) => {
    if (calls.logout > 0) return route.fulfill(GONE_401);
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: meBody(idleMs, loginAt),
    });
  });
}

async function bestEffortLogin(context: BrowserContext): Promise<void> {
  try {
    await context.request.post("/api/auth/login", {
      data: { username: ADMIN_USERNAME, password: ADMIN_PASSWORD },
      headers: { "X-Requested-With": "XMLHttpRequest" },
    });
  } catch {
    // Network-level failure only — auth endpoints the components touch are
    // mocked; the specs' own assertions surface real problems.
  }
}

async function openShellTab(context: BrowserContext, page?: Page): Promise<Page> {
  const tab = page ?? (await context.newPage());
  await tab.goto(SHELL_PATH);
  await expect(tab.getByTestId("footer-credit")).toBeVisible({ timeout: 30_000 });
  return tab;
}

function pathname(page: Page): string {
  return new URL(page.url()).pathname;
}

test.describe("cross-tab sign-out (Task #531)", () => {
  test.beforeEach(async ({ context }) => {
    // Suppress the first-run tour on every page of the context (its portaled
    // card would sit over the header and intercept the logout click).
    await context.addInitScript(() => {
      try {
        localStorage.setItem("vizshift-onboarding-completed", "true");
      } catch {
        /* storage unavailable — tour may auto-start; specs will fail loudly */
      }
    });
    await bestEffortLogin(context);
  });

  test("manual logout in one tab redirects the sibling tab within seconds — and the login page ignores the signal", async ({
    context,
  }) => {
    test.setTimeout(120_000);
    const calls = await installAuthMocks(context, LONG_IDLE_MS);
    const tabA = await openShellTab(context);
    const tabB = await openShellTab(context);

    // B's identity chip proves /api/auth/me resolved with a real session in
    // B — i.e. the session-ended listener is armed — before A signs out.
    await expect(tabB.getByTestId("chip-current-user")).toBeVisible({ timeout: 15_000 });

    await tabA.getByTestId("button-logout").click();
    await tabA.waitForURL(/\/login/, { timeout: 15_000 });

    // The walk-away guarantee: B hard-redirects to /login within a couple
    // of seconds of A's sign-out, without any input or API poll of its own.
    await tabB.waitForURL(/\/login/, { timeout: 5_000 });
    // B went through the listener path (sanitized returnTo preserved).
    expect(tabB.url()).toContain(`returnTo=${encodeURIComponent(SHELL_PATH)}`);
    // Exactly ONE logout POST: A's. B redirected off the broadcast — it
    // neither posted its own logout nor idled out (30-min policy).
    expect(calls.logout, "sibling tab must not need its own logout POST").toBe(1);

    // No loops: a fresh broadcast while both tabs sit on /login must do
    // nothing. The marker survives iff B performs no navigation/reload.
    await tabB.evaluate(() => {
      (window as unknown as { __noNav?: boolean }).__noNav = true;
    });
    await tabA.evaluate(() => {
      localStorage.setItem("vizshift-session-ended", String(Date.now()));
    });
    await tabB.waitForTimeout(2_000);
    expect(pathname(tabB)).toBe("/login");
    expect(
      await tabB.evaluate(() => (window as unknown as { __noNav?: boolean }).__noNav),
      "login page must ignore session-ended broadcasts (no reload loop)",
    ).toBe(true);
  });

  test("one tab's idle-expiry sign-out redirects a sibling tab whose own deadline is far away", async ({
    context,
  }) => {
    test.setTimeout(150_000);
    const calls = await installAuthMocks(context, LONG_IDLE_MS);

    // Tab A alone runs a 20s idle policy; tab B keeps the 30-min context
    // policy, so B's redirect can only come from A's broadcast.
    const tabA = await context.newPage();
    await overrideMePolicy(tabA, calls, SHORT_IDLE_MS);
    await openShellTab(context, tabA);
    const tabB = await openShellTab(context);
    await expect(tabB.getByTestId("chip-current-user")).toBeVisible({ timeout: 15_000 });

    // A idles out on its own: warning at ~5s idle, sign-out at ~20s. No
    // input anywhere from here on (activity would extend A's deadline).
    await expect(tabA.getByTestId("dialog-session-timeout")).toBeVisible({
      timeout: SHORT_IDLE_MS,
    });
    await tabA.waitForURL(/\/login/, { timeout: SHORT_IDLE_MS * 2 });
    expect(calls.logout).toBeGreaterThan(0);

    // B follows within a couple of seconds — its own deadline is ~30 min
    // out, so only the idle-expiry broadcast can explain the redirect.
    await tabB.waitForURL(/\/login/, { timeout: 5_000 });
    expect(tabB.url()).toContain(`returnTo=${encodeURIComponent(SHELL_PATH)}`);
  });
});
