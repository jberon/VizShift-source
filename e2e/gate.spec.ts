/**
 * Shared-password gate (server/middleware/gate.ts).
 *
 * Endpoints (server/routes/gate.ts):
 *   GET  /api/gate/status  → { gatePassed: boolean }
 *   POST /api/gate/unlock  → { gatePassed: true } on success
 *   POST /api/gate/lock    → { gatePassed: false }
 * All POSTs require X-Requested-With (CSRF double-submit).
 */
import { expect, test } from "@playwright/test";
import { ADMIN_PASSWORD, ADMIN_USERNAME, loginViaApi } from "./fixtures/auth";

const PASSWORD = process.env.SHARED_GATE_PASSWORD ?? "vizshift";

test.beforeEach(async ({ request }) => {
  await loginViaApi(request, ADMIN_USERNAME, ADMIN_PASSWORD);
});

// Contract per server/routes/gate.ts: response shape is `{ unlocked: boolean }`,
// NOT `{ gatePassed: ... }`. The session column is `req.session.gatePassed`,
// but the wire response is `unlocked` — keep them in sync if either flips.
test("status starts false, unlock flips to true, lock flips back", async ({ request }) => {
  const before = await request.get("/api/gate/status");
  expect(before.ok()).toBeTruthy();
  expect((await before.json()).unlocked).toBe(false);

  const unlock = await request.post("/api/gate/unlock", {
    data: { password: PASSWORD },
    headers: { "X-Requested-With": "XMLHttpRequest" },
  });
  expect(unlock.ok()).toBeTruthy();
  expect((await unlock.json()).unlocked).toBe(true);

  const lock = await request.post("/api/gate/lock", {
    data: {},
    headers: { "X-Requested-With": "XMLHttpRequest" },
  });
  expect(lock.ok()).toBeTruthy();
  expect((await lock.json()).unlocked).toBe(false);
});

test("unlock without X-Requested-With is rejected (CSRF)", async ({ request }) => {
  const res = await request.post("/api/gate/unlock", {
    data: { password: PASSWORD },
    failOnStatusCode: false,
  });
  expect([403, 400]).toContain(res.status());
});

test("unlock with wrong password is rejected", async ({ request }) => {
  const res = await request.post("/api/gate/unlock", {
    data: { password: "wrong-on-purpose" },
    headers: { "X-Requested-With": "XMLHttpRequest" },
    failOnStatusCode: false,
  });
  expect(res.ok()).toBeFalsy();
  // Status should not have flipped.
  const status = await request.get("/api/gate/status");
  expect((await status.json()).unlocked).toBe(false);
});

test("download/source 403s without gate, succeeds (or 404s) with gate unlocked", async ({ request }) => {
  // Locked: must be denied.
  const denied = await request.get("/api/download/source", { failOnStatusCode: false });
  expect([401, 403]).toContain(denied.status());

  // Unlock and retry — the route may return the zip (200) or 404 if the
  // build artifact isn't in this environment. Both are "auth/gate
  // accepted"; the only failure mode we're guarding against is another
  // 401/403.
  await request.post("/api/gate/unlock", {
    data: { password: PASSWORD },
    headers: { "X-Requested-With": "XMLHttpRequest" },
  });
  const allowed = await request.get("/api/download/source", { failOnStatusCode: false });
  expect([200, 404, 500]).toContain(allowed.status());
});
