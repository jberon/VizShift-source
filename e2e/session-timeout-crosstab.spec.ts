/**
 * Task #298 — cross-tab-safe idle logout, proven in a REAL browser.
 *
 * Two Playwright pages in ONE browser context are true sibling tabs: same
 * origin, same localStorage, genuine `storage` event propagation — exactly
 * what jsdom cannot deliver (and why this spec exists; the fine-grained
 * state machine lives in client/src/components/SessionTimeoutWarning.test.tsx).
 *
 * The three auth endpoints are route-mocked at CONTEXT level so the spec:
 *  - injects a seconds-scale idle policy deterministically (real default is
 *    30 minutes) without touching server env or restarting anything;
 *  - runs identically on the AUTH_DISABLED dev box and in CI (a real login
 *    is still attempted best-effort so the rest of the app's API calls pass
 *    a strict server — request-context calls bypass route mocks);
 *  - keeps the mocked server `lastSeenAt` permanently STALE, so the
 *    component's pre-logout server resync can never rescue the session. If
 *    a tab stays signed in, cross-tab coordination did it — the prevention
 *    test cannot pass vacuously (and the all-idle control below proves the
 *    same mocks DO log out without cross-tab activity).
 *
 * Server-side policy itself is unchanged by #298 and has its own suite
 * (server/middleware/sessionPolicy.test.ts). The absolute cap is server-
 * enforced and out of scope here by design.
 */
import { test, expect, type BrowserContext, type Page } from "@playwright/test";
import { ADMIN_PASSWORD, ADMIN_USERNAME } from "./fixtures/auth";

const SHELL_PATH = "/documentation";

// Component math: warnMs = min(120s, max(15s, idleMs/5)).
const IDLE_MS = 30_000; // warn at 15s idle, sign-out at 30s
const DISMISS_IDLE_MS = 40_000; // warn at 25s — roomy window to open a 2nd tab
const CONTROL_IDLE_MS = 20_000; // warn at 5s — fast all-idle control

type AuthCalls = { heartbeat: number; logout: number };

/**
 * Mock /api/auth/me (policy source + pre-logout resync), heartbeat, and
 * logout for every page of the context. After the first logout POST the me
 * mock flips to 401 — the session is gone, matching the real server and
 * keeping the /login page from bouncing an "authenticated" user back in.
 */
async function installAuthMocks(context: BrowserContext, idleMs: number): Promise<AuthCalls> {
  const calls: AuthCalls = { heartbeat: 0, logout: 0 };
  const loginAt = Date.now();
  await context.route("**/api/auth/me", (route) => {
    if (calls.logout > 0) {
      return route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ message: "Authentication required" }),
      });
    }
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: "e2e-crosstab",
        username: "e2e-crosstab",
        role: "admin",
        authBypassed: false,
        sessionPolicy: { idleMs, absoluteMs: 12 * 60 * 60_000 },
        lastSeenAt: loginAt, // frozen → permanently stale → never rescues
        loginAt,
      }),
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

/**
 * CI runs a strict server where unauthenticated non-auth API calls 401 and
 * the client interceptor would bounce to /login mid-test — so grab a real
 * session cookie. On the AUTH_DISABLED dev box the login endpoint rejects
 * credentials but anonymous already IS an admin: ignore the failure.
 */
async function bestEffortLogin(context: BrowserContext): Promise<void> {
  try {
    await context.request.post("/api/auth/login", {
      data: { username: ADMIN_USERNAME, password: ADMIN_PASSWORD },
      headers: { "X-Requested-With": "XMLHttpRequest" },
    });
  } catch {
    // Network-level failure only — the specs' own assertions will surface
    // real problems; auth endpoints the component touches are mocked anyway.
  }
}

async function openShellTab(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  await page.goto(SHELL_PATH);
  // Footer renders in the authenticated app shell on every page.
  await expect(page.getByTestId("footer-credit")).toBeVisible({ timeout: 30_000 });
  return page;
}

function pathname(page: Page): string {
  return new URL(page.url()).pathname;
}

test.describe("cross-tab idle logout (Task #298)", () => {
  test.beforeEach(async ({ context }) => {
    // Suppress the first-run tour on every page of the context (it would
    // sit over the UI and its portaled card intercepts clicks).
    await context.addInitScript(() => {
      try {
        localStorage.setItem("vizshift-onboarding-completed", "true");
      } catch {
        /* storage unavailable — tour may auto-start; specs will fail loudly */
      }
    });
    await bestEffortLogin(context);
  });

  test("activity in one tab keeps an idle sibling tab signed in past its deadline", async ({
    context,
  }) => {
    test.setTimeout(180_000);
    const calls = await installAuthMocks(context, IDLE_MS);
    const tabA = await openShellTab(context);
    const tabB = await openShellTab(context);

    // Tab A gets NO input while the user stays busy in tab B for 1.5× the
    // idle window. Pre-#298, tab A reached its per-tab deadline at ~IDLE_MS
    // and destroyed the shared session mid-typing.
    const busyUntil = Date.now() + Math.round(IDLE_MS * 1.5);
    let i = 0;
    while (Date.now() < busyUntil) {
      await tabB.mouse.move(120 + (i % 5) * 17, 220 + (i % 7) * 11);
      i += 1;
      await tabB.waitForTimeout(2_000);
      // Non-waiting spot checks: A never warns, never leaves the page.
      expect(pathname(tabA)).not.toBe("/login");
      expect(
        await tabA.getByTestId("dialog-session-timeout").isVisible().catch(() => false),
        "tab A showed the timeout warning despite live activity in tab B",
      ).toBe(false);
    }

    expect(
      calls.logout,
      "an idle tab must not destroy a session that is active in a sibling tab",
    ).toBe(0);
    expect(pathname(tabA)).not.toBe("/login");
    await expect(tabA.getByTestId("dialog-session-timeout")).toBeHidden();
  });

  test("control: when EVERY tab is idle, the warning shows and both tabs sign out", async ({
    context,
  }) => {
    test.setTimeout(150_000);
    const calls = await installAuthMocks(context, CONTROL_IDLE_MS);
    const tabA = await openShellTab(context);
    const tabB = await openShellTab(context);

    // No input anywhere → countdown appears, runs out, and the session ends
    // in BOTH tabs. Same mocks as the prevention test above — only the
    // activity differs — so that test cannot be passing vacuously.
    await expect(tabA.getByTestId("dialog-session-timeout")).toBeVisible({
      timeout: CONTROL_IDLE_MS,
    });
    await tabA.waitForURL(/\/login/, { timeout: CONTROL_IDLE_MS * 2 });
    await tabB.waitForURL(/\/login/, { timeout: CONTROL_IDLE_MS * 2 });
    expect(calls.logout).toBeGreaterThan(0);
  });

  test("an open warning dialog dismisses itself when the user acts in another tab", async ({
    context,
  }) => {
    test.setTimeout(150_000);
    const calls = await installAuthMocks(context, DISMISS_IDLE_MS);
    const tabA = await openShellTab(context);

    // Tab A idles into its warning window (warn at 25s for the 40s policy).
    await expect(tabA.getByTestId("dialog-session-timeout")).toBeVisible({
      timeout: DISMISS_IDLE_MS,
    });

    // The user "comes back" in a NEW tab. Its own dialog is closed, so its
    // activity is recorded legitimately — and must dismiss A's countdown
    // without anyone touching tab A.
    const tabB = await openShellTab(context);
    await tabB.mouse.move(140, 260);
    await tabB.mouse.move(220, 300);

    await expect(tabA.getByTestId("dialog-session-timeout")).toBeHidden({ timeout: 10_000 });
    expect(pathname(tabA)).not.toBe("/login");
    expect(calls.logout).toBe(0);
  });

  test("'Stay signed in' clicked in one tab dismisses the countdown in the other", async ({
    context,
  }) => {
    test.setTimeout(150_000);
    const calls = await installAuthMocks(context, IDLE_MS);
    const tabA = await openShellTab(context);
    const tabB = await openShellTab(context);

    // Both tabs idle into the warning together.
    await expect(tabA.getByTestId("dialog-session-timeout")).toBeVisible({
      timeout: IDLE_MS + 10_000,
    });
    await expect(tabB.getByTestId("dialog-session-timeout")).toBeVisible({ timeout: 15_000 });

    // Explicit consent in B extends the ONE shared session…
    await tabB.getByTestId("button-stay-signed-in").click();
    await expect(tabB.getByTestId("dialog-session-timeout")).toBeHidden({ timeout: 5_000 });
    // …and A's countdown dismisses itself within a tick or two, no clicks.
    await expect(tabA.getByTestId("dialog-session-timeout")).toBeHidden({ timeout: 10_000 });

    expect(calls.heartbeat).toBeGreaterThan(0);
    expect(calls.logout).toBe(0);
    expect(pathname(tabA)).not.toBe("/login");
  });
});
