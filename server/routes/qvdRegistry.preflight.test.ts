/**
 * Task #414 — route tests for POST /api/admin/qvd-registry/:id/preflight.
 *
 * Auth wiring, CSRF, 404, audit payload, and the report contract over a
 * REAL runner (only the driver probe is a test double): DNS/TCP stages run
 * against 127.0.0.1 loopback targets so the ladder is deterministic and
 * fully offline. Mirrors the harness of qvdRegistry.probeCredentials.test.ts.
 */
import { describe, it, expect, vi, beforeEach, afterAll } from "vitest";
import express, { type Request, type Response, type NextFunction } from "express";
import request from "supertest";
import net from "node:net";

process.env.SESSION_SECRET = process.env.SESSION_SECRET ?? "x".repeat(32);

const mocks = vi.hoisted(() => ({
  // storage
  getQvdRegistryEntry: vi.fn(),
  getAppSetting: vi.fn(),
  listQvdRegistry: vi.fn(),
  listAppSettingsWithPrefix: vi.fn(),
  // audit
  appendAuditLog: vi.fn(),
  // injectable driver probe (route imports defaultDbProbe)
  dbProbe: vi.fn(),
  // current user (mutated per-test)
  user: null as null | { id: string; username: string; role: "admin" | "analyst" | "viewer" },
}));

vi.mock("../storage", () => ({
  storage: {
    getQvdRegistryEntry: mocks.getQvdRegistryEntry,
    getAppSetting: mocks.getAppSetting,
    listQvdRegistry: mocks.listQvdRegistry,
    listAppSettingsWithPrefix: mocks.listAppSettingsWithPrefix,
    // unused-but-imported by registerQvdRegistryRoutes
    setAppSetting: vi.fn(),
    deleteAppSetting: vi.fn(),
    recordRegistryProbeResults: vi.fn(),
    bulkUpsertQvdRegistry: vi.fn(),
    createQvdRegistryEntry: vi.fn(),
    updateQvdRegistryEntry: vi.fn(),
    deleteQvdRegistryEntry: vi.fn(),
    listQvdRegistrySuggestions: vi.fn(),
    getQvdRegistrySuggestion: vi.fn(),
    acceptQvdRegistrySuggestion: vi.fn(),
    markQvdRegistrySuggestion: vi.fn(),
  },
}));

vi.mock("../audit/chain", () => ({
  appendAuditLog: mocks.appendAuditLog,
}));

vi.mock("../services/qvdRegistryDbProbe", () => ({
  defaultDbProbe: (input: unknown) => mocks.dbProbe(input),
}));

vi.mock("../middleware/auth", () => ({
  requireAuth: (req: Request, res: Response, next: NextFunction) => {
    if (!mocks.user) {
      return res.status(401).json({ error: "Authentication required" });
    }
    (req as any).user = mocks.user;
    (req as any).isAuthenticated = () => true;
    next();
  },
  requireMinRole:
    (minRole: "admin" | "analyst" | "viewer") =>
    (req: Request, res: Response, next: NextFunction) => {
      const order = { viewer: 1, analyst: 2, admin: 3 } as const;
      const u = (req as any).user as { role: keyof typeof order } | undefined;
      if (!u) return res.status(401).json({ error: "Authentication required" });
      if (order[u.role] < order[minRole]) {
        return res.status(403).json({ error: "Insufficient permissions" });
      }
      next();
    },
  requireRole:
    (..._roles: string[]) =>
    (_req: Request, _res: Response, next: NextFunction) =>
      next(),
}));

import { registerQvdRegistryRoutes } from "./qvdRegistry";
import { csrfProtection } from "../middleware/csrf";
import { encryptSecret } from "../services/secretCrypto";
import { settingsKeyFor } from "../services/qvdProbeCredentials";

function buildApp() {
  const app = express();
  app.use(express.json({ limit: "2mb" }));
  app.use(csrfProtection);
  registerQvdRegistryRoutes(app);
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    res.status(500).json({ error: err.message });
  });
  return app;
}

const ADMIN = { id: "u-admin", username: "alice", role: "admin" as const };
const ANALYST = { id: "u-analyst", username: "bob", role: "analyst" as const };

/** Loopback listener so the TCP stage passes deterministically. */
let listener: net.Server | null = null;
async function openLoopbackPort(): Promise<number> {
  listener = net.createServer(() => {});
  await new Promise<void>((resolve) => listener!.listen(0, "127.0.0.1", resolve));
  return (listener!.address() as net.AddressInfo).port;
}

afterAll(async () => {
  if (listener) await new Promise((r) => listener!.close(r));
});

function entryFor(kind: string, server: string) {
  return {
    id: "reg-1",
    filenamePattern: "Claims_*.qvd",
    upstreamKind: kind,
    upstreamConfig: { server, database: "WH_Claims", schema: "dbo", table: "CLAIMS" },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.user = ADMIN;
  mocks.getAppSetting.mockResolvedValue(undefined);
  mocks.listQvdRegistry.mockResolvedValue([]);
  mocks.listAppSettingsWithPrefix.mockResolvedValue([]);
  mocks.appendAuditLog.mockResolvedValue("audit-id");
  mocks.dbProbe.mockReset();
});

describe("POST /api/admin/qvd-registry/:id/preflight — gate + 404", () => {
  it("401 when unauthenticated", async () => {
    mocks.user = null;
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/reg-1/preflight")
      .set("X-Requested-With", "XMLHttpRequest");
    expect(res.status).toBe(401);
  });

  it("403 when authenticated but not admin", async () => {
    mocks.user = ANALYST;
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/reg-1/preflight")
      .set("X-Requested-With", "XMLHttpRequest");
    expect(res.status).toBe(403);
  });

  it("403 without the CSRF header", async () => {
    const res = await request(buildApp()).post(
      "/api/admin/qvd-registry/reg-1/preflight",
    );
    expect(res.status).toBe(403);
  });

  it("404 for an unknown entry", async () => {
    mocks.getQvdRegistryEntry.mockResolvedValue(undefined);
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/nope/preflight")
      .set("X-Requested-With", "XMLHttpRequest");
    expect(res.status).toBe(404);
    expect(mocks.appendAuditLog).not.toHaveBeenCalled();
  });
});

describe("POST /api/admin/qvd-registry/:id/preflight — report contract", () => {
  it("TCP-refused ladder: fails at TCP, later stages not reached, audited", async () => {
    // Port 1 on loopback: nothing listens there — instant ECONNREFUSED.
    mocks.getQvdRegistryEntry.mockResolvedValue(entryFor("sql_server", "127.0.0.1,1"));
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/reg-1/preflight")
      .set("X-Requested-With", "XMLHttpRequest");
    expect(res.status).toBe(200);
    const { report, entry } = res.body;
    expect(entry).toEqual({ id: "reg-1", filenamePattern: "Claims_*.qvd" });
    expect(report.stages.map((s: { stage: string }) => s.stage)).toEqual([
      "dns",
      "tcp",
      "tls",
      "auth",
      "query",
    ]);
    expect(report.stages[0].status).toBe("pass"); // IP literal
    expect(report.stages[1].status).toBe("fail");
    expect(report.stages[1].code).toBe("ECONNREFUSED");
    expect(report.stages[2].status).toBe("skipped");
    expect(report.overall.label).toBe("Failed");
    expect(report.environment.appHost).toBeTruthy();
    expect(report.environment.runBy).toBe("alice");
    // The driver must never have been touched.
    expect(mocks.dbProbe).not.toHaveBeenCalled();

    expect(mocks.appendAuditLog).toHaveBeenCalledTimes(1);
    const audit = mocks.appendAuditLog.mock.calls[0][0];
    expect(audit.action).toBe("qvd_registry_changed");
    expect(audit.details.op).toBe("preflight_run");
    expect(audit.details.id).toBe("reg-1");
    expect(audit.details.stages).toContain("tcp=fail");
    expect(audit.username).toBe("alice");
  });

  it("reachable + no stored credential → sign-in stages skipped, Reachable only", async () => {
    const port = await openLoopbackPort();
    mocks.getQvdRegistryEntry.mockResolvedValue(
      entryFor("sql_server", `127.0.0.1,${port}`),
    );
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/reg-1/preflight")
      .set("X-Requested-With", "XMLHttpRequest");
    expect(res.status).toBe(200);
    const { report } = res.body;
    expect(report.stages[1].status).toBe("pass");
    expect(report.stages[2].status).toBe("skipped");
    expect(report.stages[3].fix?.setting).toContain("Probe credentials tab");
    expect(report.overall.label).toBe("Reachable only");
    expect(report.credential.stored).toBe(false);
    expect(mocks.dbProbe).not.toHaveBeenCalled();
  });

  it("stored Fabric credential runs the driver once; green ladder ends Signed in", async () => {
    const port = await openLoopbackPort();
    const server = `127.0.0.1,${port}`;
    mocks.getQvdRegistryEntry.mockResolvedValue(entryFor("fabric_warehouse", server));
    // Real credential path: encrypted blob under the entry's fingerprint.
    const fp = `fabric_warehouse:127.0.0.1:${port}`;
    mocks.getAppSetting.mockImplementation(async (key: string) =>
      key === settingsKeyFor(fp)
        ? {
            key,
            value: encryptSecret(
              JSON.stringify({ user: "client-id", password: "s3cret", tenantId: "tenant-id" }),
            ),
          }
        : undefined,
    );
    mocks.dbProbe.mockResolvedValue({
      supported: true,
      ok: true,
      detail: "SELECT TOP 0 succeeded",
    });

    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/reg-1/preflight")
      .set("X-Requested-With", "XMLHttpRequest");
    expect(res.status).toBe(200);
    const { report } = res.body;
    expect(report.stages.every((s: { status: string }) => s.status === "pass")).toBe(true);
    expect(report.overall.label).toBe("Signed in");
    expect(report.credential.stored).toBe(true);

    expect(mocks.dbProbe).toHaveBeenCalledTimes(1);
    const input = mocks.dbProbe.mock.calls[0][0];
    expect(input.kind).toBe("fabric_warehouse");
    expect(input.credentials.tenantId).toBe("tenant-id");

    const audit = mocks.appendAuditLog.mock.calls[0][0];
    expect(audit.details.overall).toBe("signed_in");
    expect(audit.details.stages).toBe("dns=pass tcp=pass tls=pass auth=pass query=pass");
  });

  it("driver failure text NEVER reaches the response — bare codes only", async () => {
    const port = await openLoopbackPort();
    const RAW = "user 'CORP\\svc_probe_secretname'";
    mocks.getQvdRegistryEntry.mockResolvedValue(
      entryFor("fabric_warehouse", `127.0.0.1,${port}`),
    );
    const fp = `fabric_warehouse:127.0.0.1:${port}`;
    mocks.getAppSetting.mockImplementation(async (key: string) =>
      key === settingsKeyFor(fp)
        ? {
            key,
            value: encryptSecret(
              JSON.stringify({ user: "client-id", password: "s3cret", tenantId: "tenant-id" }),
            ),
          }
        : undefined,
    );
    mocks.dbProbe.mockResolvedValue({
      supported: true,
      ok: false,
      error: `ELOGIN: Login failed for ${RAW}`,
    });

    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/reg-1/preflight")
      .set("X-Requested-With", "XMLHttpRequest");
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toContain(RAW);
    expect(res.body.report.stages[3].status).toBe("fail");
    expect(res.body.report.stages[3].fix.setting).toContain(
      "Service principals can use Fabric APIs",
    );
    // Audit payload is built from classified fields only.
    expect(JSON.stringify(mocks.appendAuditLog.mock.calls[0][0])).not.toContain(RAW);
  });
});

describe("POST /api/admin/qvd-registry/:id/preflight — concurrency cap", () => {
  it("429 when 3 runs are in flight; capacity frees once they finish", async () => {
    const port = await openLoopbackPort();
    mocks.getQvdRegistryEntry.mockResolvedValue(
      entryFor("fabric_warehouse", `127.0.0.1,${port}`),
    );
    const fp = `fabric_warehouse:127.0.0.1:${port}`;
    mocks.getAppSetting.mockImplementation(async (key: string) =>
      key === settingsKeyFor(fp)
        ? {
            key,
            value: encryptSecret(
              JSON.stringify({ user: "client-id", password: "s3cret", tenantId: "tenant-id" }),
            ),
          }
        : undefined,
    );
    // Hold every driver attempt open until released.
    const releases: Array<(v: unknown) => void> = [];
    mocks.dbProbe.mockImplementation(
      () => new Promise((resolve) => releases.push(resolve)),
    );

    const app = buildApp();
    const url = "/api/admin/qvd-registry/reg-1/preflight";
    const held = [0, 1, 2].map(() =>
      request(app)
        .post(url)
        .set("X-Requested-With", "XMLHttpRequest")
        .then((r) => r),
    );
    // Let all three pass DNS/TCP and reach the held driver stage.
    await vi.waitFor(
      () => {
        expect(releases.length).toBe(3);
      },
      { timeout: 5000 },
    );

    const busy = await request(app)
      .post(url)
      .set("X-Requested-With", "XMLHttpRequest");
    expect(busy.status).toBe(429);
    expect(busy.body.error).toContain("preflight");

    releases.forEach((r) => r({ supported: true, ok: true }));
    const done = await Promise.all(held);
    done.forEach((r) => expect(r.status).toBe(200));

    // Capacity is freed — a new run is admitted again.
    mocks.dbProbe.mockResolvedValue({ supported: true, ok: true });
    const after = await request(app)
      .post(url)
      .set("X-Requested-With", "XMLHttpRequest");
    expect(after.status).toBe(200);
  });
});
