/**
 * Browser e2e for the Fabric data-movement admin flow (Task #488).
 *
 * Boots its OWN app server child on a spare port with:
 *  - a fresh sqlite scratch DB + VIZSHIFT_DATA_DIR (no shared state),
 *  - AUTH_DISABLED=true (single-user dev mode; RBAC floors are pinned by
 *    the route unit + journey integration suites),
 *  - FABRIC_API_TEST_BASE → an in-process stub Fabric server, so the
 *    REAL fabricApi client talks over real sockets end to end.
 *
 * Three drills, all through the actual browser UI:
 *  1. Happy path — configure, check access, create, run, refresh to
 *     Run Completed; export bundle stays available.
 *  2. M-1 wrong role — create fails 403 and the toast carries the
 *     Viewer→Contributor fix, verbatim Fabric error included.
 *  3. M-5 lost outcome — create's answer dies mid-flight; the mapping
 *     stays reserved, an immediate retry does NOT duplicate the create
 *     (the stub counts exactly one POST), and the UI says why.
 */
import { expect, test } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import {
  DROP_WS,
  HAPPY_WS,
  VIEWER_WS,
  startFabricStub,
  type FabricStub,
} from "./fixtures/fabric-stub";

const XHR = { "X-Requested-With": "XMLHttpRequest" };

async function freePort(): Promise<number> {
  return await new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const port = (srv.address() as net.AddressInfo).port;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
    srv.on("error", reject);
  });
}

test.describe("fabric movement (stubbed Fabric, real server + browser)", () => {
  test.describe.configure({ mode: "serial" });

  let stub: FabricStub;
  let child: ChildProcess | null = null;
  let dataDir = "";
  let baseUrl = "";
  const childLogs: string[] = [];

  test.beforeAll(async () => {
    test.setTimeout(180_000);
    stub = await startFabricStub();
    dataDir = mkdtempSync(path.join(os.tmpdir(), "vizshift-e2e-fabric-"));
    const appPort = await freePort();
    baseUrl = `http://127.0.0.1:${appPort}`;

    child = spawn("npx", ["tsx", "server/index.ts"], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        NODE_ENV: "development",
        PORT: String(appPort),
        FABRIC_API_TEST_BASE: stub.url,
        VIZSHIFT_DATA_DIR: dataDir,
        DB_PROVIDER: "sqlite",
        SQLITE_DB_PATH: path.join(dataDir, "e2e-fabric.sqlite"),
        AUTH_DISABLED: "true",
        SESSION_SECRET: process.env.SESSION_SECRET || "e2e-fabric-session-secret-32chars!!",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout?.on("data", (d: Buffer) => childLogs.push(d.toString()));
    child.stderr?.on("data", (d: Buffer) => childLogs.push(d.toString()));

    const deadline = Date.now() + 150_000;
    // eslint-disable-next-line no-constant-condition
    while (true) {
      if (child.exitCode !== null) {
        throw new Error(
          `app child exited (${child.exitCode}) before serving:\n${childLogs.slice(-40).join("")}`,
        );
      }
      try {
        const r = await fetch(`${baseUrl}/api/health`);
        if (r.ok) break;
      } catch {
        /* not up yet */
      }
      if (Date.now() > deadline) {
        throw new Error(`app child never became healthy:\n${childLogs.slice(-40).join("")}`);
      }
      await new Promise((r) => setTimeout(r, 1_000));
    }
  });

  test.afterAll(async () => {
    if (child && child.exitCode === null) {
      child.kill("SIGTERM");
      await new Promise<void>((resolve) => {
        const t = setTimeout(() => {
          child?.kill("SIGKILL");
          resolve();
        }, 5_000);
        child?.once("exit", () => {
          clearTimeout(t);
          resolve();
        });
      });
    }
    await stub?.close();
    if (dataDir) rmSync(dataDir, { recursive: true, force: true });
  });

  /** Configure live mode + seed a registry mapping; returns the mapping id. */
  async function setupScenario(
    request: import("@playwright/test").APIRequestContext,
    workspaceId: string,
    pattern: string,
  ): Promise<string> {
    const cfg = await request.put(`${baseUrl}/api/admin/fabric-movement/config`, {
      data: { workspaceId, enabled: true },
      headers: XHR,
    });
    expect(cfg.ok(), await cfg.text()).toBeTruthy();
    const cred = await request.put(`${baseUrl}/api/admin/fabric-movement/credential`, {
      data: {
        authMode: "client_secret",
        tenantId: "e2e-tenant",
        clientId: "e2e-client",
        clientSecret: "e2e-not-a-real-secret",
      },
      headers: XHR,
    });
    expect(cred.ok(), await cred.text()).toBeTruthy();
    const reg = await request.post(`${baseUrl}/api/admin/qvd-registry`, {
      data: {
        filenamePattern: pattern,
        upstreamKind: "sql_server",
        upstreamConfig: {
          server: "edw-prod.corp.example.org",
          database: "ClaimsDW",
          schema: "dbo",
          table: "FactE2E",
        },
      },
      headers: XHR,
    });
    expect(reg.status(), await reg.text()).toBe(201);
    return ((await reg.json()) as { entry: { id: string } }).entry.id;
  }

  test.beforeEach(async ({ page }) => {
    // Fresh profiles look like first-run users; the onboarding tour's
    // overlay would intercept clicks. Mark it completed before app boot.
    await page.addInitScript(() => {
      try {
        localStorage.setItem("vizshift-onboarding-completed", "true");
      } catch {
        /* storage unavailable — specs will fail loudly */
      }
    });
  });

  test("happy path: configure → check access → create → run → Completed, export always available", async ({
    page,
  }) => {
    const mappingId = await setupScenario(page.request, HAPPY_WS, "e2e_happy.qvd");

    await page.goto(`${baseUrl}/admin/data-movement`);
    await expect(page.getByTestId(`row-mapping-${mappingId}`)).toBeVisible();

    // Pre-create access check comes back green with the honest scope note
    // (the badge asserts the verdict; the note text pins its bounded claim).
    await page.getByTestId("button-check-access").click();
    await expect(page.getByTestId("badge-access-ok")).toBeVisible();
    await expect(page.getByTestId("text-access-ok")).toContainText(
      "cannot prove the Contributor role",
    );

    // Create — the row flips to created-but-unverified ("Binding unknown":
    // no definition read-back has happened yet, so nothing more is claimed).
    await page.getByTestId(`button-create-${mappingId}`).click();
    await expect(page.getByText("Copy job created in Fabric").first()).toBeVisible();
    const row = page.getByTestId(`row-mapping-${mappingId}`);
    await expect(row.getByText("Binding unknown")).toBeVisible();

    // Run — accepted, then a manual refresh lands Microsoft's Completed
    // verdict AND the definition read-back ("still empty" tri-state).
    await page.getByTestId(`button-run-${mappingId}`).click();
    await expect(page.getByText("Run accepted by Fabric").first()).toBeVisible();
    await page.getByTestId(`button-refresh-${mappingId}`).click();
    await expect(row.getByText("Run Completed")).toBeVisible();
    await expect(row.getByText("Not bound yet — definition still empty")).toBeVisible();

    // Exactly one item reached Fabric.
    expect(stub.createCalls.get(HAPPY_WS) ?? 0).toBe(1);
    expect(
      Array.from(stub.items.values()).filter((i) => i.workspaceId === HAPPY_WS),
    ).toHaveLength(1);

    // The definition export (the no-live-mode floor) still serves.
    const exportRes = await page.request.get(`${baseUrl}/api/admin/fabric-movement/export`);
    expect(exportRes.ok()).toBeTruthy();
    expect(await exportRes.text()).toContain(mappingId);
  });

  test("M-1 wrong role: create fails with the verbatim 403 plus the Viewer→Contributor fix", async ({
    page,
  }) => {
    const mappingId = await setupScenario(page.request, VIEWER_WS, "e2e_viewer.qvd");

    await page.goto(`${baseUrl}/admin/data-movement`);
    await page.getByTestId(`button-create-${mappingId}`).click();

    // Destructive toast: verbatim Fabric error + the actionable hint.
    await expect(page.getByText("Fabric did not create the item").first()).toBeVisible();
    await expect(page.getByText(/InsufficientPrivileges/).first()).toBeVisible();
    await expect(page.getByText(/Contributor or higher/).first()).toBeVisible();

    // Nothing was recorded — the row still offers Create.
    await expect(
      page.getByTestId(`row-mapping-${mappingId}`).getByText("Not created"),
    ).toBeVisible();
  });

  test("M-5 lost outcome: mapping stays reserved and an immediate retry never duplicates the create", async ({
    page,
  }) => {
    const mappingId = await setupScenario(page.request, DROP_WS, "e2e_drop.qvd");

    await page.goto(`${baseUrl}/admin/data-movement`);
    await page.getByTestId(`button-create-${mappingId}`).click();

    // The answer died mid-flight: the UI says the outcome is unknown and
    // that the mapping stays reserved for adoption on a later retry.
    await expect(page.getByText("Fabric did not create the item").first()).toBeVisible();
    await expect(page.getByText(/outcome is unknown/).first()).toBeVisible();
    await expect(page.getByText(/stays reserved/).first()).toBeVisible();

    // Immediate retry: refused by the reservation — no second Fabric POST.
    await page.getByTestId(`button-create-${mappingId}`).click();
    await expect(page.getByText(/already being created for this mapping/).first()).toBeVisible();

    expect(stub.createCalls.get(DROP_WS) ?? 0).toBe(1);
    expect(
      Array.from(stub.items.values()).filter((i) => i.workspaceId === DROP_WS),
    ).toHaveLength(1);
  });
});
