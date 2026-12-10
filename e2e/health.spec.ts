/**
 * /api/health smoke: must return 200 with a JSON body. This is the
 * webServer readiness gate Playwright polls before any other spec runs,
 * so this spec is also the canary that fails first when the under-test
 * server is mis-booted.
 */
import { expect, test } from "@playwright/test";

test("GET /api/health returns 200 with JSON body", async ({ request }) => {
  const res = await request.get("/api/health");
  expect(res.ok()).toBeTruthy();
  const body = await res.json();
  expect(body).toBeTruthy();
  expect(typeof body).toBe("object");
});
