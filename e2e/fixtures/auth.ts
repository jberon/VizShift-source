/**
 * Shared Playwright fixtures + helpers for the e2e suite.
 *
 * The login helpers use the JSON `/api/auth/login` endpoint directly
 * via Playwright's `request` context so test setup doesn't depend on
 * the Login page rendering — that page is exercised by `auth.spec.ts`
 * specifically.
 */
import { expect, test as base, type Page, type APIRequestContext } from "@playwright/test";

export const ADMIN_USERNAME = process.env.E2E_ADMIN_USERNAME ?? "admin";
export const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? "admin1234";

export async function loginViaApi(
  request: APIRequestContext,
  username: string,
  password: string,
): Promise<void> {
  const res = await request.post("/api/auth/login", {
    data: { username, password },
    headers: { "X-Requested-With": "XMLHttpRequest" },
  });
  expect(res.ok(), `login failed: ${res.status()}`).toBeTruthy();
}

export async function loginAsAdmin(page: Page): Promise<void> {
  await loginViaApi(page.request, ADMIN_USERNAME, ADMIN_PASSWORD);
  await page.goto("/");
}

export async function gateUnlock(
  request: APIRequestContext,
  password = process.env.SHARED_GATE_PASSWORD ?? "vizshift",
): Promise<void> {
  const res = await request.post("/api/gate/unlock", {
    data: { password },
    headers: { "X-Requested-With": "XMLHttpRequest" },
  });
  expect(res.ok()).toBeTruthy();
}

/** Skip a spec when the platform isn't configured for it. */
export const test = base.extend({});
