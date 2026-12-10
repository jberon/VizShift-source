/**
 * Admin force-actions on the conversion queue + audit-log row landing.
 * Gated by `E2E_RUN_CONVERSION=1` because it requires real DB state.
 */
import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { ADMIN_PASSWORD, ADMIN_USERNAME, loginViaApi } from "./fixtures/auth";

const RUN = process.env.E2E_RUN_CONVERSION === "1";

test.describe("admin force-actions", () => {
  test.skip(!RUN, "set E2E_RUN_CONVERSION=1 to run (needs MSSQL DB state)");

  test("force-fail on a stuck job emits an audit row", async ({ request }) => {
    await loginViaApi(request, ADMIN_USERNAME, ADMIN_PASSWORD);

    // Create a job in `processing` state by uploading and immediately
    // claiming via the admin force-claim endpoint, OR — simpler — just
    // pick the first non-terminal job from the queue. If none exists,
    // we skip rather than synthesize state through DB writes.
    const list = await request.get("/api/jobs?status=processing");
    if (!list.ok()) test.skip(true, "queue endpoint not reachable");
    const jobs = (await list.json()) as Array<{ id: string; status: string }>;
    const target = jobs.find((j) => j.status === "processing");
    test.skip(!target, "no processing job available to force-fail");

    const reason = `e2e-force-fail-${randomUUID().slice(0, 8)}`;
    const res = await request.post(`/api/admin/jobs/${target!.id}/force-fail`, {
      data: { reason },
      headers: { "X-Requested-With": "XMLHttpRequest" },
      failOnStatusCode: false,
    });
    expect([200, 204]).toContain(res.status());

    const audit = await request.get("/api/audit/recent?limit=20");
    expect(audit.ok()).toBeTruthy();
    const rows = (await audit.json()) as Array<{ action: string; details?: unknown }>;
    const matched = rows.some(
      (r) =>
        r.action.includes("force_fail") &&
        JSON.stringify(r.details ?? {}).includes(reason),
    );
    expect(matched, `no force_fail audit row with reason ${reason}`).toBeTruthy();
  });
});
