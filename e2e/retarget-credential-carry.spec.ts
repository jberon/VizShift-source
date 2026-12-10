/**
 * Retarget dialog × probe-credential continuity (Task #371, pins Task #361).
 *
 * The same-kind "Carry the stored probe sign-in over" checkbox can't be
 * reached in jsdom unit tests — offering it requires driving the Radix
 * kind Select to a same-kind target, which jsdom can't do (see
 * .agents/memory). Unit tests cover the pure plan helper
 * (computeCredentialPlan) and mocked apply flows; this spec clicks the
 * real checkbox in a rendered dialog and verifies the three end states:
 *
 *  1. same-kind move, checkbox on (default)  → credential re-keyed to the
 *     new fingerprint (visible on the Probe credentials tab)
 *  2. same-kind move, checkbox unticked      → no carry; page-level
 *     Add-credentials dialog auto-opens pre-filled with the new fingerprint
 *  3. cross-kind move (sql_server → fabric)  → warning replaces the
 *     checkbox; after apply the Add-credentials dialog opens pre-filled in
 *     Entra service-principal mode
 *
 * The auto-open path also guards a focus/pointer-events race: the
 * page-level dialog mounts in the same React commit the RetargetDialog
 * unmounts, so each test interacts with the newly opened dialog and the
 * page behind it rather than just asserting visibility.
 *
 * Seeding is API-level (registry entry + stored probe credential) against
 * whatever DB the app under test runs; rows are deleted in afterEach.
 */
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { ADMIN_PASSWORD, ADMIN_USERNAME } from "./fixtures/auth";

const XHR = { "X-Requested-With": "XMLHttpRequest" } as const;

interface Seeded {
  entryId: string;
  pattern: string;
  /** sql_server:<oldHost>:1433 — has a stored probe credential. */
  oldFp: string;
  oldHost: string;
  /** Same-kind target host (no stored credential). */
  newHost: string;
  newFpSql: string;
  /** Cross-kind (Fabric) target endpoint. */
  fabricHost: string;
  newFpFabric: string;
}

/** Rows to clean up after each test, tracked per worker (tests run one at a time per worker). */
let debris: { entryIds: string[]; fingerprints: string[] } | null = null;

test.afterEach(async ({ page }) => {
  if (!debris) return;
  for (const fp of debris.fingerprints) {
    await page.request
      .delete(`/api/admin/qvd-registry/probe-credentials/${encodeURIComponent(fp)}`, {
        headers: XHR,
      })
      .catch(() => {});
  }
  for (const id of debris.entryIds) {
    await page.request
      .delete(`/api/admin/qvd-registry/${id}`, { headers: XHR })
      .catch(() => {});
  }
  debris = null;
});

/**
 * Best-effort admin login (on AUTH_DISABLED dev boxes /api/auth/login
 * 401s but the app grants an anonymous admin), then seed one
 * credentialed sql_server registry entry and open the registry page.
 * Skips when the instance genuinely requires auth we don't have.
 */
async function seedAndOpen(page: Page): Promise<Seeded> {
  const login = await page.request.post("/api/auth/login", {
    data: { username: ADMIN_USERNAME, password: ADMIN_PASSWORD },
    headers: XHR,
  });

  const uniq = randomUUID().slice(0, 8);
  const oldHost = `e2e-old-${uniq}.corp.example.org`;
  const newHost = `e2e-new-${uniq}.corp.example.org`;
  const fabricHost = `e2e-${uniq}.datawarehouse.fabric.microsoft.com`;
  const seeded: Seeded = {
    entryId: "",
    pattern: `e2e_carry_${uniq}.qvd`,
    oldHost,
    oldFp: `sql_server:${oldHost}:1433`,
    newHost,
    newFpSql: `sql_server:${newHost}:1433`,
    fabricHost,
    newFpFabric: `fabric_warehouse:${fabricHost}:1433`,
  };

  const created = await page.request.post("/api/admin/qvd-registry", {
    data: {
      filenamePattern: seeded.pattern,
      upstreamKind: "sql_server",
      upstreamConfig: { server: oldHost, database: "SalesDB", schema: "dbo", table: "Sales" },
      notes: "e2e retarget-credential-carry (auto-cleaned)",
    },
    headers: XHR,
  });
  if (created.status() === 401 || created.status() === 403) {
    test.skip(!login.ok(), "admin login failed and app requires auth");
  }
  expect(created.status(), await created.text()).toBe(201);
  const { entry } = (await created.json()) as { entry: { id: string } };
  seeded.entryId = entry.id;
  debris = {
    entryIds: [entry.id],
    fingerprints: [seeded.oldFp, seeded.newFpSql, seeded.newFpFabric],
  };

  const cred = await page.request.put("/api/admin/qvd-registry/probe-credentials", {
    data: { fingerprint: seeded.oldFp, user: "probe_reader", password: `e2e-${uniq}-not-a-real-pw` },
    headers: XHR,
  });
  expect(cred.ok(), await cred.text()).toBeTruthy();

  // Fresh browser profiles look like first-run users, so the onboarding
  // tour auto-starts and its overlay card intercepts clicks on the
  // dialogs under test. Mark it completed BEFORE the app boots.
  await page.addInitScript(() => {
    try {
      localStorage.setItem("vizshift-onboarding-completed", "true");
    } catch {
      /* storage unavailable — tour may auto-start; specs will fail loudly */
    }
  });

  await page.goto("/admin/qvd-registry");
  await expect(page.getByTestId(`button-retarget-${seeded.entryId}`)).toBeVisible();
  return seeded;
}

/** Open the Retarget dialog for the seeded entry and pick a same-kind target. */
async function openSameKindRetarget(page: Page, s: Seeded): Promise<void> {
  await page.getByTestId(`button-retarget-${s.entryId}`).click();
  await expect(page.getByTestId("dialog-retarget")).toBeVisible();
  // Default target for a sql_server entry is Fabric — drive the Radix
  // Select to the same-kind target (the exact interaction jsdom can't do).
  await page.getByTestId("select-retarget-kind").click();
  await page.getByRole("option", { name: "SQL Server (on-prem)" }).click();
  await page.getByTestId("input-retarget-server").fill(s.newHost);
}

test("same-kind retarget: checkbox defaults on and Apply re-keys the stored sign-in", async ({ page }) => {
  const s = await seedAndOpen(page);
  await openSameKindRetarget(page, s);

  const box = page.getByTestId("box-credential-continuity");
  await expect(box).toBeVisible();
  const checkbox = page.getByTestId("checkbox-carry-credential");
  await expect(checkbox).toBeVisible();
  await expect(checkbox).toBeChecked(); // default-checked
  // The offer names both endpoints so the admin knows what moves where.
  await expect(box).toContainText(s.oldFp);
  await expect(box).toContainText(s.newFpSql);

  await page.getByTestId("button-retarget-apply").click();
  await expect(page.getByText(/sign-in carried over/i).first()).toBeVisible();
  await expect(page.getByTestId("dialog-retarget")).toBeHidden();
  // Carry path must NOT open the Add-credentials prompt.
  await expect(page.getByTestId("input-probe-fingerprint")).toHaveCount(0);

  // The credential row appears under the NEW fingerprint on the Probe
  // credentials tab (query invalidation + refetch, not a page reload).
  await page.getByTestId("tab-probe-creds").click();
  await expect(page.getByTestId(`row-probe-cred-${s.newFpSql}`)).toBeVisible();

  // Server agrees (the UI row isn't a client-side illusion).
  const creds = (await (
    await page.request.get("/api/admin/qvd-registry/probe-credentials")
  ).json()) as { credentials: Array<{ fingerprint: string }> };
  expect(creds.credentials.some((c) => c.fingerprint === s.newFpSql)).toBeTruthy();
});

test("same-kind retarget with the checkbox unticked prompts for new credentials instead", async ({ page }) => {
  const s = await seedAndOpen(page);
  await openSameKindRetarget(page, s);

  const checkbox = page.getByTestId("checkbox-carry-credential");
  await expect(checkbox).toBeChecked();
  await checkbox.click();
  await expect(checkbox).not.toBeChecked();

  // A cancelled session must not leak the unticked state into the next
  // one — reopening the dialog restores the default-on checkbox.
  await page.getByTestId("button-retarget-cancel").click();
  await expect(page.getByTestId("dialog-retarget")).toBeHidden();
  await openSameKindRetarget(page, s);
  await expect(checkbox).toBeChecked();
  await checkbox.click();
  await expect(checkbox).not.toBeChecked();

  await page.getByTestId("button-retarget-apply").click();

  // RetargetDialog closes and the page-level Add-credentials dialog
  // auto-opens pre-filled with the NEW endpoint's fingerprint.
  await expect(page.getByTestId("dialog-retarget")).toBeHidden();
  const fpInput = page.getByTestId("input-probe-fingerprint");
  await expect(fpInput).toBeVisible();
  await expect(fpInput).toHaveValue(s.newFpSql);

  // The auto-opened dialog must be genuinely interactive — this is where
  // a close-then-open focus/pointer-events race would surface.
  const userInput = page.getByTestId("input-probe-user");
  await userInput.click();
  await userInput.fill("probe_reader");
  await expect(userInput).toHaveValue("probe_reader");

  // Nothing was carried.
  const creds = (await (
    await page.request.get("/api/admin/qvd-registry/probe-credentials")
  ).json()) as { credentials: Array<{ fingerprint: string }> };
  expect(creds.credentials.some((c) => c.fingerprint === s.newFpSql)).toBeFalsy();

  // Dismiss without saving; the page behind must still respond to clicks.
  await page.keyboard.press("Escape");
  await expect(fpInput).toBeHidden();
  await page.getByTestId("tab-probe-creds").click();
  await expect(page.getByTestId(`row-probe-cred-${s.oldFp}`)).toBeVisible();
});

test("cross-kind retarget warns the sign-in can't carry and opens Add credentials pre-filled", async ({ page }) => {
  const s = await seedAndOpen(page);
  await page.getByTestId(`button-retarget-${s.entryId}`).click();
  await expect(page.getByTestId("dialog-retarget")).toBeVisible();

  // Default target kind for a sql_server entry is already Fabric — just
  // type the workspace endpoint.
  await page.getByTestId("input-retarget-server").fill(s.fabricHost);

  const warning = page.getByTestId("text-credential-warning");
  await expect(warning).toBeVisible();
  await expect(warning).toContainText(/can't carry over/);
  await expect(warning).toContainText(s.oldFp);
  // No carry offer across platforms.
  await expect(page.getByTestId("checkbox-carry-credential")).toHaveCount(0);

  await page.getByTestId("button-retarget-apply").click();

  // Add-credentials opens pre-filled for the NEW (Fabric) endpoint, in
  // Entra service-principal mode.
  await expect(page.getByTestId("dialog-retarget")).toBeHidden();
  const fpInput = page.getByTestId("input-probe-fingerprint");
  await expect(fpInput).toBeVisible();
  await expect(fpInput).toHaveValue(s.newFpFabric);
  await expect(page.getByTestId("input-probe-tenant-id")).toBeVisible();
  // The toast names the stranded fingerprint so the admin knows why.
  await expect(page.getByText(/does not cover the new endpoint/i).first()).toBeVisible();

  // Interactivity guard for the auto-open path (same race as above).
  const userInput = page.getByTestId("input-probe-user");
  await userInput.click();
  await userInput.fill("11111111-2222-3333-4444-555555555555");
  await expect(userInput).toHaveValue("11111111-2222-3333-4444-555555555555");
  await page.keyboard.press("Escape");
  await expect(fpInput).toBeHidden();
});
