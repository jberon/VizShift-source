/**
 * End-to-end tests for the probe-credentials admin endpoints (Task #38)
 * on the QVD source registry, covering auth wiring, CSRF enforcement,
 * encrypted-blob storage, secret-never-on-the-wire on GET, audit-log
 * payloads, and a validate-route case proving that a stored credential
 * is routed through the injected dbProbe and surfaces `table_missing`.
 *
 * The routes are mounted on a real Express app (with `csrfProtection`
 * + body-parser) and exercised over supertest, so middleware
 * composition is part of the test rather than mocked away.
 *
 * Mirrors the structure of `qvdRegistry.bulk.test.ts` (Task #28).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import express, { type Request, type Response, type NextFunction } from "express";
import request from "supertest";

process.env.SESSION_SECRET = process.env.SESSION_SECRET ?? "x".repeat(32);

const mocks = vi.hoisted(() => ({
  // storage
  listQvdRegistry: vi.fn(),
  getAppSetting: vi.fn(),
  setAppSetting: vi.fn(),
  deleteAppSetting: vi.fn(),
  listAppSettingsWithPrefix: vi.fn(),
  recordRegistryProbeResults: vi.fn(),
  runAuditedMutation: vi.fn(),
  // audit
  appendAuditLog: vi.fn(),
  // injectable DB probe — the route imports `defaultDbProbe` from
  // ../services/qvdRegistryDbProbe; we swap that whole module so the
  // validate route exercises a deterministic test double rather than
  // opening a real TDS connection.
  dbProbe: vi.fn(),
  // current user (mutated per-test)
  user: null as null | { id: string; username: string; role: "admin" | "analyst" | "viewer" },
}));

vi.mock("../storage", () => ({
  storage: {
    listQvdRegistry: mocks.listQvdRegistry,
    getAppSetting: mocks.getAppSetting,
    setAppSetting: mocks.setAppSetting,
    deleteAppSetting: mocks.deleteAppSetting,
    listAppSettingsWithPrefix: mocks.listAppSettingsWithPrefix,
    recordRegistryProbeResults: mocks.recordRegistryProbeResults,
    runAuditedMutation: mocks.runAuditedMutation,
    // unused-but-imported by registerQvdRegistryRoutes
    bulkUpsertQvdRegistry: vi.fn(),
    createQvdRegistryEntry: vi.fn(),
    updateQvdRegistryEntry: vi.fn(),
    deleteQvdRegistryEntry: vi.fn(),
    getQvdRegistryEntry: vi.fn(),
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

// Replace the real auth middleware with a stub that reads `mocks.user`
// so each test can flip between unauthenticated / non-admin / admin.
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
import { encryptSecret, decryptSecret } from "../services/secretCrypto";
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
const FP = "sql_server:wh.example.com:1433";
const SECRET_PASSWORD = "sk-pa55w0rd-supersecret-XYZ";
// Task #433: a REAL self-signed test certificate (PUBLIC material only —
// its private key was never checked in). Far-future notAfter so the
// suite never ages into failure: 2126-07-28T12:21:09.000Z.
const REAL_TEST_CERT =
  "-----BEGIN CERTIFICATE-----\nMIIBjDCCATGgAwIBAgIUNEUpc9qiihLKeNH/5rFQiWrQBmEwCgYIKoZIzj0EAwIw\nGjEYMBYGA1UEAwwPdml6c2hpZnQtdGVzdC1hMCAXDTI2MDgyMTEyMjEwOVoYDzIx\nMjYwNzI4MTIyMTA5WjAaMRgwFgYDVQQDDA92aXpzaGlmdC10ZXN0LWEwWTATBgcq\nhkjOPQIBBggqhkjOPQMBBwNCAARd1M/Ugd/cgaumUacYEFHRH5jCn4nTWpBfsq9X\nXt9pDqjLGHA9mGCSl8j4NMUMrqjDRt2K6Wmlu7V6V1rfKUhMo1MwUTAdBgNVHQ4E\nFgQU5qR9gXOxoEJZOjOJvbbtsaYDSJ8wHwYDVR0jBBgwFoAU5qR9gXOxoEJZOjOJ\nvbbtsaYDSJ8wDwYDVR0TAQH/BAUwAwEB/zAKBggqhkjOPQQDAgNJADBGAiEAscVD\n6EzR8wq7Q4Ndj6aRtQlo0pySliMEudEUFQa2FeYCIQDDHSocXu8H/ywdEepo58MQ\nJudWQOdL8ZmzQfC671gEmQ==\n-----END CERTIFICATE-----";
const REAL_TEST_CERT_NOT_AFTER = "2126-07-28T12:21:09.000Z";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.user = ADMIN;
  mocks.listQvdRegistry.mockResolvedValue([]);
  mocks.getAppSetting.mockResolvedValue(undefined);
  mocks.setAppSetting.mockResolvedValue(undefined);
  mocks.deleteAppSetting.mockResolvedValue(true);
  mocks.listAppSettingsWithPrefix.mockResolvedValue([]);
  mocks.appendAuditLog.mockResolvedValue("audit-id");
  mocks.recordRegistryProbeResults.mockResolvedValue(undefined);
  mocks.runAuditedMutation.mockImplementation(
    async (
      mutate: (transactionalStorage: any) => Promise<unknown>,
      buildAudits: (result: any) => any[],
    ) => {
      const transactionalStorage = {
        listQvdRegistry: mocks.listQvdRegistry,
        getAppSetting: mocks.getAppSetting,
        setAppSetting: mocks.setAppSetting,
        deleteAppSetting: mocks.deleteAppSetting,
        listAppSettingsWithPrefix: mocks.listAppSettingsWithPrefix,
        recordRegistryProbeResults: mocks.recordRegistryProbeResults,
      };
      const result = await mutate(transactionalStorage);
      for (const audit of buildAudits(result)) {
        await mocks.appendAuditLog(audit);
      }
      return result;
    },
  );
  mocks.dbProbe.mockReset();
});

// ─── GET /probe-credentials ──────────────────────────────────────────
describe("GET /api/admin/qvd-registry/probe-credentials", () => {
  it("401 when unauthenticated", async () => {
    mocks.user = null;
    const res = await request(buildApp()).get(
      "/api/admin/qvd-registry/probe-credentials",
    );
    expect(res.status).toBe(401);
  });

  it("403 when authenticated but not admin", async () => {
    mocks.user = ANALYST;
    const res = await request(buildApp()).get(
      "/api/admin/qvd-registry/probe-credentials",
    );
    expect(res.status).toBe(403);
  });

  it("returns empty list when no credentials are stored", async () => {
    const res = await request(buildApp()).get(
      "/api/admin/qvd-registry/probe-credentials",
    );
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ credentials: [] });
  });

  it("NEVER echoes the password — only summary fields + coversRegistryEntries", async () => {
    mocks.listAppSettingsWithPrefix.mockResolvedValue([
      {
        key: settingsKeyFor(FP),
        value: encryptSecret(
          JSON.stringify({
            user: "probe_reader",
            password: SECRET_PASSWORD,
            database: "EDW",
            trustServerCertificate: true,
          }),
        ),
        updatedAt: new Date("2026-05-08T10:00:00Z"),
        updatedBy: "alice",
      },
    ]);
    mocks.listQvdRegistry.mockResolvedValue([
      {
        id: "r1",
        filenamePattern: "Sales_*.qvd",
        upstreamKind: "sql_server",
        upstreamConfig: {
          server: "wh.example.com",
          database: "EDW",
          schema: "dbo",
          table: "fact_sales",
        },
        notes: null,
        createdBy: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        id: "r2",
        filenamePattern: "Refunds_*.qvd",
        upstreamKind: "sql_server",
        upstreamConfig: {
          server: "wh.example.com",
          database: "EDW",
          schema: "dbo",
          table: "fact_refunds",
        },
        notes: null,
        createdBy: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ]);
    const res = await request(buildApp()).get(
      "/api/admin/qvd-registry/probe-credentials",
    );
    expect(res.status).toBe(200);
    expect(res.body.credentials).toHaveLength(1);
    const c = res.body.credentials[0];
    expect(c.fingerprint).toBe(FP);
    expect(c.kind).toBe("sql_server");
    expect(c.host).toBe("wh.example.com");
    expect(c.port).toBe(1433);
    expect(c.user).toBe("probe_reader");
    expect(c.hasDatabase).toBe(true);
    expect(c.trustServerCertificate).toBe(true);
    expect(c.coversRegistryEntries).toBe(2);
    expect(c.updatedBy).toBe("alice");
    // Hard guarantee: no secret material on the wire.
    const wire = JSON.stringify(res.body);
    expect(wire).not.toContain(SECRET_PASSWORD);
    expect(wire).not.toContain("password");
    // Never probed → explicit "Not tested", not a missing field (Task #413).
    expect(c.lastProbe).toMatchObject({
      checkedAt: null,
      display: expect.objectContaining({ key: "not_tested", label: "Not tested" }),
    });
  });

  it("Task #433: fabric certificate rows surface certificateNotAfter — never the PEM", async () => {
    const fabricFp = "fabric_warehouse:ws.datawarehouse.fabric.microsoft.com:1433";
    mocks.listAppSettingsWithPrefix.mockResolvedValue([
      {
        key: settingsKeyFor(fabricFp),
        value: encryptSecret(
          JSON.stringify({
            user: "client-id-guid",
            password: "",
            tenantId: "tenant-guid",
            authMode: "certificate",
            certificatePem: REAL_TEST_CERT,
            certificateNotAfter: REAL_TEST_CERT_NOT_AFTER,
          }),
        ),
        updatedAt: new Date("2026-08-01T10:00:00Z"),
        updatedBy: "alice",
      },
    ]);
    const res = await request(buildApp()).get(
      "/api/admin/qvd-registry/probe-credentials",
    );
    expect(res.status).toBe(200);
    const c = res.body.credentials[0];
    expect(c.hasCertificate).toBe(true);
    expect(c.certificateNotAfter).toBe(REAL_TEST_CERT_NOT_AFTER);
    // Never-echo-PEM invariant stays intact with the new field present.
    const wire = JSON.stringify(res.body);
    expect(wire).not.toContain("BEGIN CERTIFICATE");
    expect(wire).not.toContain("MIIBjDCC");
    expect(wire).not.toContain("certificatePem");
  });

  it("treats hostile persisted fields as undecryptable without coercion or leakage", async () => {
    const hostileSecret = "must-never-reach-the-response";
    mocks.listAppSettingsWithPrefix.mockResolvedValue([
      {
        key: settingsKeyFor(FP),
        value: encryptSecret(
          JSON.stringify({
            user: "attacker",
            password: hostileSecret,
            trustServerCertificate: "false",
            raw: hostileSecret,
          }),
        ),
        updatedAt: new Date("2026-08-01T10:00:00Z"),
        updatedBy: "alice",
      },
    ]);

    const res = await request(buildApp()).get(
      "/api/admin/qvd-registry/probe-credentials",
    );

    expect(res.status).toBe(200);
    expect(res.body.credentials[0]).toMatchObject({
      user: "<undecryptable>",
      trustServerCertificate: false,
      allowPlaintext: false,
      hasDatabase: false,
      hasTenantId: false,
      hasCertificate: false,
    });
    const wire = JSON.stringify(res.body);
    expect(wire).not.toContain(hostileSecret);
    expect(wire).not.toContain("raw");
    expect(wire).not.toContain("password");
  });

  it("Task #413: lastProbe reflects the NEWEST probed covered row in the five-word vocabulary", async () => {
    mocks.listAppSettingsWithPrefix.mockResolvedValue([
      {
        key: settingsKeyFor(FP),
        value: encryptSecret(JSON.stringify({ user: "probe_reader", password: SECRET_PASSWORD })),
        updatedAt: new Date("2026-05-08T10:00:00Z"),
        updatedBy: "alice",
      },
    ]);
    const base = {
      upstreamKind: "sql_server" as const,
      notes: null,
      createdBy: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    mocks.listQvdRegistry.mockResolvedValue([
      {
        ...base,
        id: "r1",
        filenamePattern: "Sales_*.qvd",
        upstreamConfig: { server: "wh.example.com", database: "EDW", schema: "dbo", table: "fact_sales" },
        lastStatus: "ok",
        lastVerification: "signed_in",
        lastCheckedAt: new Date("2026-08-01T00:00:00Z"),
      },
      {
        ...base,
        id: "r2",
        filenamePattern: "Refunds_*.qvd",
        upstreamConfig: { server: "wh.example.com", database: "EDW", schema: "dbo", table: "fact_refunds" },
        lastStatus: "unreachable",
        lastVerification: "none",
        lastCheckedAt: new Date("2026-08-15T00:00:00Z"),
      },
      {
        // Different upstream — must not leak into this credential's lastProbe.
        ...base,
        id: "r3",
        filenamePattern: "Other_*.qvd",
        upstreamConfig: { server: "other.example.com", database: "EDW", schema: "dbo", table: "t" },
        lastStatus: "ok",
        lastVerification: "signed_in",
        lastCheckedAt: new Date("2026-08-20T00:00:00Z"),
      },
    ]);
    const res = await request(buildApp()).get(
      "/api/admin/qvd-registry/probe-credentials",
    );
    expect(res.status).toBe(200);
    const c = res.body.credentials[0];
    expect(c.coversRegistryEntries).toBe(2);
    // Newest covered probe (r2, unreachable) wins — NOT the older signed-in
    // r1, and NOT the newer r3 on a different server.
    expect(c.lastProbe.checkedAt).toBe("2026-08-15T00:00:00.000Z");
    expect(c.lastProbe.display).toMatchObject({ key: "failed", label: "Failed", severity: "negative" });
  });

  it("Task #413: a covered row with lastStatus but NO lastCheckedAt still surfaces its outcome (undated, never upgraded)", async () => {
    mocks.listAppSettingsWithPrefix.mockResolvedValue([
      {
        key: settingsKeyFor(FP),
        value: encryptSecret(JSON.stringify({ user: "probe_reader", password: SECRET_PASSWORD })),
        updatedAt: new Date("2026-05-08T10:00:00Z"),
        updatedBy: "alice",
      },
    ]);
    mocks.listQvdRegistry.mockResolvedValue([
      {
        id: "r1",
        filenamePattern: "Sales_*.qvd",
        upstreamKind: "sql_server",
        upstreamConfig: { server: "wh.example.com", database: "EDW", schema: "dbo", table: "fact_sales" },
        notes: null,
        createdBy: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        lastStatus: "unreachable",
        lastVerification: null, // legacy row: status persisted before timestamps/verification existed
        lastCheckedAt: null,
      },
    ]);
    const res = await request(buildApp()).get(
      "/api/admin/qvd-registry/probe-credentials",
    );
    expect(res.status).toBe(200);
    const c = res.body.credentials[0];
    // The prior Failed outcome must not be hidden behind "Not tested"...
    expect(c.lastProbe.display).toMatchObject({ key: "failed", label: "Failed" });
    // ...but with no timestamp we say so honestly.
    expect(c.lastProbe.checkedAt).toBeNull();
  });
});

// ─── PUT /probe-credentials ──────────────────────────────────────────
describe("PUT /api/admin/qvd-registry/probe-credentials", () => {
  const VALID_BODY = {
    fingerprint: FP,
    user: "probe_reader",
    password: SECRET_PASSWORD,
    database: "EDW",
  };

  it("401 when unauthenticated", async () => {
    mocks.user = null;
    const res = await request(buildApp())
      .put("/api/admin/qvd-registry/probe-credentials")
      .set("X-Requested-With", "XMLHttpRequest")
      .send(VALID_BODY);
    expect(res.status).toBe(401);
    expect(mocks.setAppSetting).not.toHaveBeenCalled();
  });

  it("403 when authenticated but not admin", async () => {
    mocks.user = ANALYST;
    const res = await request(buildApp())
      .put("/api/admin/qvd-registry/probe-credentials")
      .set("X-Requested-With", "XMLHttpRequest")
      .send(VALID_BODY);
    expect(res.status).toBe(403);
    expect(mocks.setAppSetting).not.toHaveBeenCalled();
    expect(mocks.appendAuditLog).not.toHaveBeenCalled();
  });

  it("403 without X-Requested-With (CSRF guard)", async () => {
    const res = await request(buildApp())
      .put("/api/admin/qvd-registry/probe-credentials")
      .send(VALID_BODY);
    expect(res.status).toBe(403);
    expect(mocks.setAppSetting).not.toHaveBeenCalled();
  });

  it("400 on invalid fingerprint", async () => {
    const res = await request(buildApp())
      .put("/api/admin/qvd-registry/probe-credentials")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ ...VALID_BODY, fingerprint: "not-a-fingerprint" });
    expect(res.status).toBe(400);
    expect(mocks.setAppSetting).not.toHaveBeenCalled();
  });

  it("400 on missing password", async () => {
    const res = await request(buildApp())
      .put("/api/admin/qvd-registry/probe-credentials")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ fingerprint: FP, user: "probe_reader" });
    expect(res.status).toBe(400);
    expect(mocks.setAppSetting).not.toHaveBeenCalled();
  });

  it("writes encrypted blob via storage.setAppSetting and audits 'probe_credentials_updated'", async () => {
    const res = await request(buildApp())
      .put("/api/admin/qvd-registry/probe-credentials")
      .set("X-Requested-With", "XMLHttpRequest")
      .send(VALID_BODY);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    expect(mocks.setAppSetting).toHaveBeenCalledTimes(1);
    const [key, valueOnDisk, updatedBy] = mocks.setAppSetting.mock.calls[0];
    // Storage key uses canonical fingerprint prefix.
    expect(key).toBe(settingsKeyFor(FP));
    // Value is a real encrypted envelope, NOT plaintext.
    expect(valueOnDisk).not.toContain(SECRET_PASSWORD);
    expect(valueOnDisk).not.toContain("probe_reader");
    // Round-trips through secretCrypto with the original payload.
    const decrypted = JSON.parse(decryptSecret(valueOnDisk));
    expect(decrypted).toEqual({
      user: "probe_reader",
      password: SECRET_PASSWORD,
      database: "EDW",
    });
    expect(updatedBy).toBe("alice");
    expect(mocks.appendAuditLog).toHaveBeenCalledTimes(1);
    expect(mocks.appendAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "qvd_registry_changed",
        userId: "u-admin",
        username: "alice",
        details: expect.objectContaining({
          op: "probe_credentials_updated",
          fingerprint: FP,
          user: "probe_reader",
          hasDatabase: true,
        }),
      }),
    );
    // Audit details must NEVER contain the secret.
    const auditPayload = JSON.stringify(mocks.appendAuditLog.mock.calls[0][0]);
    expect(auditPayload).not.toContain(SECRET_PASSWORD);
  });

  it("canonicalizes mixed-case fingerprint host before storage", async () => {
    await request(buildApp())
      .put("/api/admin/qvd-registry/probe-credentials")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ ...VALID_BODY, fingerprint: "sql_server:WH.EXAMPLE.COM:1433" });
    expect(mocks.setAppSetting).toHaveBeenCalledTimes(1);
    const [key] = mocks.setAppSetting.mock.calls[0];
    expect(key).toBe(settingsKeyFor(FP));
  });

  it("400 on fabric_warehouse fingerprint without tenantId (Entra SP needs the triplet)", async () => {
    const res = await request(buildApp())
      .put("/api/admin/qvd-registry/probe-credentials")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        fingerprint: "fabric_warehouse:ws.datawarehouse.fabric.microsoft.com:1433",
        user: "client-id-guid",
        password: SECRET_PASSWORD,
      });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toMatch(/tenantId/);
    expect(mocks.setAppSetting).not.toHaveBeenCalled();
  });

  it("stores tenantId inside the encrypted blob and audits hasTenantId for fabric_warehouse", async () => {
    const res = await request(buildApp())
      .put("/api/admin/qvd-registry/probe-credentials")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        fingerprint: "fabric_warehouse:ws.datawarehouse.fabric.microsoft.com:1433",
        user: "client-id-guid",
        password: SECRET_PASSWORD,
        tenantId: "11111111-2222-3333-4444-555555555555",
      });
    expect(res.status).toBe(200);
    expect(mocks.setAppSetting).toHaveBeenCalledTimes(1);
    const [key, valueOnDisk] = mocks.setAppSetting.mock.calls[0];
    expect(key).toBe(
      settingsKeyFor("fabric_warehouse:ws.datawarehouse.fabric.microsoft.com:1433"),
    );
    expect(valueOnDisk).not.toContain(SECRET_PASSWORD);
    const decrypted = JSON.parse(decryptSecret(valueOnDisk));
    expect(decrypted).toEqual({
      user: "client-id-guid",
      password: SECRET_PASSWORD,
      tenantId: "11111111-2222-3333-4444-555555555555",
      // Task #418: fabric rows now persist their sign-in mode explicitly
      // (legacy rows without one still normalize to client_secret).
      authMode: "client_secret",
    });
    expect(mocks.appendAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        details: expect.objectContaining({
          op: "probe_credentials_updated",
          hasTenantId: true,
        }),
      }),
    );
  });

  // ─── Task #418: fabric certificate / default_azure modes ───────────
  const FABRIC_FP = "fabric_warehouse:ws.datawarehouse.fabric.microsoft.com:1433";
  // Task #433: PUT now parses the certificate for its expiry, so the
  // bundle must contain a REAL (public, self-signed, far-future) test
  // certificate. The key block stays clearly fake — no private key is
  // checked in. notAfter = 2126-07-28T12:21:09.000Z.
  const PEM = `${REAL_TEST_CERT}\n-----BEGIN PRIVATE KEY-----\nKEY\n-----END PRIVATE KEY-----`;

  it("stores certificate-mode credentials (no password) with the PEM in the encrypted blob", async () => {
    const res = await request(buildApp())
      .put("/api/admin/qvd-registry/probe-credentials")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        fingerprint: FABRIC_FP,
        user: "client-id-guid",
        tenantId: "tenant-guid",
        authMode: "certificate",
        certificatePem: PEM,
      });
    expect(res.status).toBe(200);
    expect(mocks.setAppSetting).toHaveBeenCalledTimes(1);
    const [, valueOnDisk] = mocks.setAppSetting.mock.calls[0];
    expect(valueOnDisk).not.toContain("BEGIN CERTIFICATE");
    const decrypted = JSON.parse(decryptSecret(valueOnDisk));
    expect(decrypted).toEqual({
      user: "client-id-guid",
      password: "",
      tenantId: "tenant-guid",
      authMode: "certificate",
      certificatePem: PEM,
      // Task #433: expiry extracted at save time, stored as metadata.
      certificateNotAfter: REAL_TEST_CERT_NOT_AFTER,
    });
    expect(mocks.appendAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        details: expect.objectContaining({
          op: "probe_credentials_updated",
          authMode: "certificate",
          hasCertificate: true,
          // The date is audit-relevant; the PEM never is.
          certificateNotAfter: REAL_TEST_CERT_NOT_AFTER,
        }),
      }),
    );
    // The PEM itself must never appear in audit details or the response.
    expect(JSON.stringify(mocks.appendAuditLog.mock.calls[0][0])).not.toContain(
      "BEGIN CERTIFICATE",
    );
    expect(JSON.stringify(res.body)).not.toContain("BEGIN CERTIFICATE");
  });

  it("Task #433: 400 with an actionable message when the certificate can't be parsed — nothing stored", async () => {
    const res = await request(buildApp())
      .put("/api/admin/qvd-registry/probe-credentials")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        fingerprint: FABRIC_FP,
        user: "client-id-guid",
        tenantId: "tenant-guid",
        authMode: "certificate",
        // Passes the zod shape check (has a BEGIN block) but is not a
        // valid X.509 certificate — the classic bad paste.
        certificatePem:
          "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n-----BEGIN PRIVATE KEY-----\nKEY\n-----END PRIVATE KEY-----",
      });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("UNPARSEABLE_CERTIFICATE");
    // Actionable: says what's wrong and what to paste instead.
    expect(res.body.error).toMatch(/could not be parsed/i);
    expect(res.body.error).toMatch(/not a valid X\.509/i);
    expect(res.body.error).toMatch(/export/i);
    // Bad bundles fail at save — never persisted to fail at 2am instead.
    expect(mocks.setAppSetting).not.toHaveBeenCalled();
    expect(mocks.appendAuditLog).not.toHaveBeenCalled();
    // And the rejected material is never echoed back.
    expect(JSON.stringify(res.body)).not.toContain("MIIB");
    expect(JSON.stringify(res.body)).not.toContain("BEGIN");
  });

  it("Task #433: key-only bundle is rejected as missing its certificate block", async () => {
    const res = await request(buildApp())
      .put("/api/admin/qvd-registry/probe-credentials")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        fingerprint: FABRIC_FP,
        user: "client-id-guid",
        tenantId: "tenant-guid",
        authMode: "certificate",
        certificatePem: "-----BEGIN PRIVATE KEY-----\nKEY\n-----END PRIVATE KEY-----",
      });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("UNPARSEABLE_CERTIFICATE");
    expect(res.body.error).toMatch(/no certificate block/i);
    expect(mocks.setAppSetting).not.toHaveBeenCalled();
  });

  it("400 when certificate mode lacks certificatePem", async () => {
    const res = await request(buildApp())
      .put("/api/admin/qvd-registry/probe-credentials")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        fingerprint: FABRIC_FP,
        user: "client-id-guid",
        tenantId: "tenant-guid",
        authMode: "certificate",
      });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toMatch(/certificatePem/);
    expect(mocks.setAppSetting).not.toHaveBeenCalled();
  });

  it("400 when certificate mode carries a stray password", async () => {
    const res = await request(buildApp())
      .put("/api/admin/qvd-registry/probe-credentials")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        fingerprint: FABRIC_FP,
        user: "client-id-guid",
        tenantId: "tenant-guid",
        authMode: "certificate",
        certificatePem: PEM,
        password: "stale-secret",
      });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toMatch(/stores no client secret/);
    expect(mocks.setAppSetting).not.toHaveBeenCalled();
  });

  it("certificate mode still requires tenantId", async () => {
    const res = await request(buildApp())
      .put("/api/admin/qvd-registry/probe-credentials")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        fingerprint: FABRIC_FP,
        user: "client-id-guid",
        authMode: "certificate",
        certificatePem: PEM,
      });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toMatch(/tenantId/);
    expect(mocks.setAppSetting).not.toHaveBeenCalled();
  });

  it("default_azure stores with no user/password/tenantId at all", async () => {
    const res = await request(buildApp())
      .put("/api/admin/qvd-registry/probe-credentials")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ fingerprint: FABRIC_FP, authMode: "default_azure" });
    expect(res.status).toBe(200);
    expect(mocks.setAppSetting).toHaveBeenCalledTimes(1);
    const [, valueOnDisk] = mocks.setAppSetting.mock.calls[0];
    const decrypted = JSON.parse(decryptSecret(valueOnDisk));
    expect(decrypted).toEqual({ user: "", password: "", authMode: "default_azure" });
    expect(mocks.appendAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        details: expect.objectContaining({ authMode: "default_azure" }),
      }),
    );
  });

  it("400 when authMode is sent for a non-fabric fingerprint", async () => {
    const res = await request(buildApp())
      .put("/api/admin/qvd-registry/probe-credentials")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ ...VALID_BODY, authMode: "certificate" });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toMatch(/authMode applies only to fabric_warehouse/);
    expect(mocks.setAppSetting).not.toHaveBeenCalled();
  });
});

// ─── POST /probe-credentials/test (Task #45) ─────────────────────────
describe("POST /api/admin/qvd-registry/probe-credentials/test", () => {
  const VALID_BODY = {
    fingerprint: FP,
    user: "probe_reader",
    password: SECRET_PASSWORD,
    database: "EDW",
  };

  it("401 when unauthenticated", async () => {
    mocks.user = null;
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/probe-credentials/test")
      .set("X-Requested-With", "XMLHttpRequest")
      .send(VALID_BODY);
    expect(res.status).toBe(401);
    expect(mocks.dbProbe).not.toHaveBeenCalled();
  });

  it("403 when authenticated but not admin", async () => {
    mocks.user = ANALYST;
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/probe-credentials/test")
      .set("X-Requested-With", "XMLHttpRequest")
      .send(VALID_BODY);
    expect(res.status).toBe(403);
    expect(mocks.dbProbe).not.toHaveBeenCalled();
    expect(mocks.appendAuditLog).not.toHaveBeenCalled();
  });

  it("403 without X-Requested-With (CSRF guard)", async () => {
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/probe-credentials/test")
      .send(VALID_BODY);
    expect(res.status).toBe(403);
    expect(mocks.dbProbe).not.toHaveBeenCalled();
  });

  it("400 on invalid fingerprint", async () => {
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/probe-credentials/test")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ ...VALID_BODY, fingerprint: "not-a-fingerprint" });
    expect(res.status).toBe(400);
    expect(mocks.dbProbe).not.toHaveBeenCalled();
  });

  it("a driver error echoing PEM material is replaced by a fixed service message", async () => {
    const SUBMITTED_PEM =
      "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n-----BEGIN PRIVATE KEY-----\nKEY\n-----END PRIVATE KEY-----";
    // The echoed material is DIFFERENT from the submitted PEM — proves the
    // structural scrub, not just exact-match redaction of the request body.
    mocks.dbProbe.mockResolvedValue({
      supported: true,
      ok: false,
      tableMissing: false,
      error: `driver choked on ${SUBMITTED_PEM} and also -----BEGIN PRIVATE KEY-----\nOTHERKEY\n-----END PRIVATE KEY----- while parsing`,
    });
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/probe-credentials/test")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        fingerprint: "fabric_warehouse:ws.datawarehouse.fabric.microsoft.com:1433",
        user: "client-id-guid",
        tenantId: "tenant-guid",
        authMode: "certificate",
        certificatePem: SUBMITTED_PEM,
      });
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(false);
    expect(res.body.message).not.toContain("MIIB");
    expect(res.body.message).not.toContain("OTHERKEY");
    expect(res.body.message).not.toContain("BEGIN");
    expect(res.body.message).toBe("The sign-in or verification query failed.");
  });

  it("returns ok:true and routes credentials through dbProbe — never persists", async () => {
    mocks.dbProbe.mockResolvedValue({
      supported: true,
      ok: true,
      detail: "SELECT TOP 0 succeeded",
    });
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/probe-credentials/test")
      .set("X-Requested-With", "XMLHttpRequest")
      .send(VALID_BODY);
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.message).toBe("Sign-in verified.");
    expect(typeof res.body.durationMs).toBe("number");
    // Task #413: a passing test is a verified sign-in — the response
    // carries the shared five-word display, the only green.
    expect(res.body.display).toMatchObject({
      key: "signed_in",
      label: "Signed in",
      severity: "positive",
    });
    // dbProbe was actually invoked with the supplied creds + parsed
    // host/port from the fingerprint.
    expect(mocks.dbProbe).toHaveBeenCalledTimes(1);
    const dbInput = mocks.dbProbe.mock.calls[0][0];
    expect(dbInput).toMatchObject({
      kind: "sql_server",
      host: "wh.example.com",
      port: 1433,
      credentials: {
        user: "probe_reader",
        password: SECRET_PASSWORD,
        database: "EDW",
      },
    });
    // CRITICAL: never persists.
    expect(mocks.setAppSetting).not.toHaveBeenCalled();
  });

  it("returns ok:false with a fixed message on connect / login failure", async () => {
    mocks.dbProbe.mockResolvedValue({
      supported: true,
      ok: false,
      error: "ELOGIN: Login failed for user 'probe_reader'.",
    });
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/probe-credentials/test")
      .set("X-Requested-With", "XMLHttpRequest")
      .send(VALID_BODY);
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(false);
    expect(res.body.message).toBe("The sign-in or verification query failed.");
    expect(res.body.message).not.toContain("probe_reader");
    // Task #413: honest classifier-backed outcome, never a hand-rolled label.
    expect(res.body.display).toMatchObject({
      key: "failed",
      label: "Failed",
      severity: "negative",
    });
    expect(mocks.setAppSetting).not.toHaveBeenCalled();
  });

  it("never discloses synthetic bearer, API-key, PEM, or unrelated tokens from probe outputs", async () => {
    const cases: Array<{
      token: string;
      result?: unknown;
      thrown?: Error;
      expectedMessage: string;
    }> = [
      {
        token: "Bearer eyJhbGciOiJIUzI1NiJ9.synthetic.signature",
        result: {
          supported: true,
          ok: true,
          detail: "Bearer eyJhbGciOiJIUzI1NiJ9.synthetic.signature",
        },
        expectedMessage: "Sign-in verified.",
      },
      {
        token: "api-key-super-sensitive-123",
        result: {
          supported: true,
          ok: false,
          error: "api-key-super-sensitive-123",
        },
        expectedMessage: "The sign-in or verification query failed.",
      },
      {
        token: "-----BEGIN PRIVATE KEY-----",
        result: {
          supported: true,
          ok: false,
          tableMissing: true,
          error: "-----BEGIN PRIVATE KEY-----",
        },
        expectedMessage: "The configured target was not found.",
      },
      {
        token: "totally-unrelated-secret-token-987",
        thrown: new Error("totally-unrelated-secret-token-987"),
        expectedMessage: "The probe could not be completed.",
      },
    ];

    for (const testCase of cases) {
      mocks.dbProbe.mockReset();
      if (testCase.thrown) {
        mocks.dbProbe.mockRejectedValueOnce(testCase.thrown);
      } else {
        mocks.dbProbe.mockResolvedValueOnce(testCase.result);
      }
      const res = await request(buildApp())
        .post("/api/admin/qvd-registry/probe-credentials/test")
        .set("X-Requested-With", "XMLHttpRequest")
        .send(VALID_BODY);
      expect(res.status).toBe(200);
      expect(res.body.message).toBe(testCase.expectedMessage);
      expect(JSON.stringify(res.body)).not.toContain(testCase.token);
    }
  });

  it("returns ok:false with NOT_SUPPORTED for non-DB kinds (e.g. odbc)", async () => {
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/probe-credentials/test")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ ...VALID_BODY, fingerprint: "odbc:somehost:1234" });
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(false);
    expect(res.body.message).toMatch(/odbc/);
    // Task #413: an unverifiable kind is "Not supported", not an upstream
    // failure — the test never ran against the upstream.
    expect(res.body.display).toMatchObject({
      key: "not_supported",
      label: "Not supported",
      severity: "neutral",
    });
    expect(mocks.dbProbe).not.toHaveBeenCalled();
    expect(mocks.appendAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        details: expect.objectContaining({
          op: "probe_credentials_tested",
          ok: false,
          errorCode: "NOT_SUPPORTED",
        }),
      }),
    );
  });

  it("returns ok:false with DRIVER_UNAVAILABLE when dbProbe reports supported:false", async () => {
    // The route only consults dbProbe for sql_server/postgres/mysql,
    // but the driver itself can still report supported:false (e.g. a
    // future kind added to the route's probeable set before its
    // driver lands). Surface DRIVER_UNAVAILABLE rather than a
    // misleading green/red.
    mocks.dbProbe.mockResolvedValue({ supported: false });
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/probe-credentials/test")
      .set("X-Requested-With", "XMLHttpRequest")
      .send(VALID_BODY);
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(false);
    expect(mocks.appendAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        details: expect.objectContaining({
          op: "probe_credentials_tested",
          ok: false,
          errorCode: "DRIVER_UNAVAILABLE",
        }),
      }),
    );
  });

  // ─── Task #63: Oracle-specific test endpoint behavior ──────────────
  it("Task #63: 400 on Oracle host fingerprint without serviceName", async () => {
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/probe-credentials/test")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        ...VALID_BODY,
        fingerprint: "oracle:edw.corp:1521",
        // serviceName intentionally omitted
      });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/serviceName/);
    expect(mocks.dbProbe).not.toHaveBeenCalled();
  });

  it("Task #63: Oracle host + serviceName forwards serviceName to dbProbe", async () => {
    mocks.dbProbe.mockResolvedValue({
      supported: true,
      ok: true,
      detail: "SELECT 1 FROM DUAL succeeded",
    });
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/probe-credentials/test")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        ...VALID_BODY,
        fingerprint: "oracle:edw.corp:1521",
        serviceName: "ORCLPDB1",
      });
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(mocks.dbProbe).toHaveBeenCalledTimes(1);
    const dbInput = mocks.dbProbe.mock.calls[0][0];
    expect(dbInput).toMatchObject({
      kind: "oracle",
      host: "edw.corp",
      port: 1521,
      cfg: expect.objectContaining({
        query: "SELECT 1 FROM DUAL",
        serviceName: "ORCLPDB1",
      }),
    });
    // Critical: never overloaded `database` as serviceName.
    expect(dbInput.cfg.tnsName).toBeUndefined();
  });

  it("Task #63: Oracle TNS fingerprint accepted; tnsName forwarded; serviceName not required", async () => {
    mocks.dbProbe.mockResolvedValue({
      supported: true,
      ok: true,
      detail: "SELECT 1 FROM DUAL succeeded",
    });
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/probe-credentials/test")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        ...VALID_BODY,
        fingerprint: "oracle:tns:edw_prod:0",
        // No serviceName — TNS alias supplies it.
      });
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(mocks.dbProbe).toHaveBeenCalledTimes(1);
    const dbInput = mocks.dbProbe.mock.calls[0][0];
    expect(dbInput).toMatchObject({
      kind: "oracle",
      host: "tns:edw_prod",
      port: 1521,
      cfg: expect.objectContaining({
        query: "SELECT 1 FROM DUAL",
        tnsName: "edw_prod",
      }),
    });
    expect(dbInput.cfg.serviceName).toBeUndefined();
  });

  it("audits 'probe_credentials_tested' WITHOUT the password", async () => {
    mocks.dbProbe.mockResolvedValue({ supported: true, ok: true, detail: "ok" });
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/probe-credentials/test")
      .set("X-Requested-With", "XMLHttpRequest")
      .send(VALID_BODY);
    expect(res.status).toBe(200);
    expect(mocks.appendAuditLog).toHaveBeenCalledTimes(1);
    const auditCall = mocks.appendAuditLog.mock.calls[0][0];
    expect(auditCall).toMatchObject({
      action: "qvd_registry_changed",
      userId: "u-admin",
      username: "alice",
      details: expect.objectContaining({
        op: "probe_credentials_tested",
        fingerprint: FP,
        kind: "sql_server",
        host: "wh.example.com",
        port: 1433,
        user: "probe_reader",
        hasDatabase: true,
        ok: true,
      }),
    });
    const auditWire = JSON.stringify(auditCall);
    expect(auditWire).not.toContain(SECRET_PASSWORD);
    // Hard guarantee: response body never echoes the secret either.
    expect(JSON.stringify(res.body)).not.toContain(SECRET_PASSWORD);
  });

  it("forwards trustServerCertificate flag to the dbProbe credentials", async () => {
    mocks.dbProbe.mockResolvedValue({ supported: true, ok: true });
    await request(buildApp())
      .post("/api/admin/qvd-registry/probe-credentials/test")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ ...VALID_BODY, trustServerCertificate: true });
    const dbInput = mocks.dbProbe.mock.calls[0][0];
    expect(dbInput.credentials.trustServerCertificate).toBe(true);
  });

  it("400 on fabric_warehouse test without tenantId — driver never invoked", async () => {
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/probe-credentials/test")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        fingerprint: "fabric_warehouse:ws.datawarehouse.fabric.microsoft.com:1433",
        user: "client-id-guid",
        password: SECRET_PASSWORD,
      });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toMatch(/tenantId/);
    expect(mocks.dbProbe).not.toHaveBeenCalled();
  });

  it("forwards tenantId to the dbProbe credentials for fabric_warehouse", async () => {
    mocks.dbProbe.mockResolvedValue({
      supported: true,
      ok: true,
      detail: "SELECT TOP 0 succeeded (Entra service principal)",
    });
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/probe-credentials/test")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        fingerprint: "fabric_warehouse:ws.datawarehouse.fabric.microsoft.com:1433",
        user: "client-id-guid",
        password: SECRET_PASSWORD,
        tenantId: "tenant-guid",
      });
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    const dbInput = mocks.dbProbe.mock.calls[0][0];
    expect(dbInput.kind).toBe("fabric_warehouse");
    expect(dbInput.credentials.tenantId).toBe("tenant-guid");
    expect(dbInput.credentials.user).toBe("client-id-guid");
  });

  // ─── Task #418: fabric certificate / default_azure test modes ──────
  const FABRIC_FP = "fabric_warehouse:ws.datawarehouse.fabric.microsoft.com:1433";
  const PEM =
    "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n-----BEGIN PRIVATE KEY-----\nKEY\n-----END PRIVATE KEY-----";

  it("forwards authMode + certificatePem to the dbProbe for certificate mode; PEM never echoed", async () => {
    mocks.dbProbe.mockResolvedValue({
      supported: true,
      ok: true,
      detail: "SELECT TOP 0 succeeded (Entra service principal, certificate)",
    });
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/probe-credentials/test")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        fingerprint: FABRIC_FP,
        user: "client-id-guid",
        tenantId: "tenant-guid",
        authMode: "certificate",
        certificatePem: PEM,
      });
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    const dbInput = mocks.dbProbe.mock.calls[0][0];
    expect(dbInput.credentials.authMode).toBe("certificate");
    expect(dbInput.credentials.certificatePem).toBe(PEM);
    expect(JSON.stringify(res.body)).not.toContain("BEGIN CERTIFICATE");
    // Audit records the mode + certificate presence, never the PEM.
    expect(mocks.appendAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        details: expect.objectContaining({
          op: "probe_credentials_tested",
          authMode: "certificate",
          hasCertificate: true,
        }),
      }),
    );
    expect(JSON.stringify(mocks.appendAuditLog.mock.calls[0][0])).not.toContain(
      "BEGIN CERTIFICATE",
    );
  });

  it("default_azure test needs no tenantId and reaches the driver", async () => {
    mocks.dbProbe.mockResolvedValue({ supported: true, ok: true });
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/probe-credentials/test")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ fingerprint: FABRIC_FP, authMode: "default_azure" });
    expect(res.status).toBe(200);
    const dbInput = mocks.dbProbe.mock.calls[0][0];
    expect(dbInput.credentials.authMode).toBe("default_azure");
    expect(dbInput.credentials.user).toBe("");
  });

  it("400 on certificate-mode test without PEM — driver never invoked", async () => {
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/probe-credentials/test")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        fingerprint: FABRIC_FP,
        user: "client-id-guid",
        tenantId: "tenant-guid",
        authMode: "certificate",
      });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toMatch(/certificatePem/);
    expect(mocks.dbProbe).not.toHaveBeenCalled();
  });
});

// ─── DELETE /probe-credentials/:fingerprint ──────────────────────────
describe("DELETE /api/admin/qvd-registry/probe-credentials/:fingerprint", () => {
  it("401 when unauthenticated", async () => {
    mocks.user = null;
    const res = await request(buildApp())
      .delete(`/api/admin/qvd-registry/probe-credentials/${FP}`)
      .set("X-Requested-With", "XMLHttpRequest");
    expect(res.status).toBe(401);
  });

  it("403 when authenticated but not admin", async () => {
    mocks.user = ANALYST;
    const res = await request(buildApp())
      .delete(`/api/admin/qvd-registry/probe-credentials/${FP}`)
      .set("X-Requested-With", "XMLHttpRequest");
    expect(res.status).toBe(403);
    expect(mocks.deleteAppSetting).not.toHaveBeenCalled();
  });

  it("403 without X-Requested-With (CSRF guard)", async () => {
    const res = await request(buildApp()).delete(
      `/api/admin/qvd-registry/probe-credentials/${FP}`,
    );
    expect(res.status).toBe(403);
    expect(mocks.deleteAppSetting).not.toHaveBeenCalled();
  });

  it("400 on invalid fingerprint", async () => {
    const res = await request(buildApp())
      .delete("/api/admin/qvd-registry/probe-credentials/not-a-fingerprint")
      .set("X-Requested-With", "XMLHttpRequest");
    expect(res.status).toBe(400);
    expect(mocks.deleteAppSetting).not.toHaveBeenCalled();
  });

  it("clears stored credentials and audits 'probe_credentials_cleared'", async () => {
    const res = await request(buildApp())
      .delete(`/api/admin/qvd-registry/probe-credentials/${FP}`)
      .set("X-Requested-With", "XMLHttpRequest");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    expect(mocks.deleteAppSetting).toHaveBeenCalledWith(settingsKeyFor(FP));
    expect(mocks.appendAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "qvd_registry_changed",
        userId: "u-admin",
        details: expect.objectContaining({
          op: "probe_credentials_cleared",
          fingerprint: FP,
        }),
      }),
    );
  });

  it("preserves the success response but emits no audit for a missing credential", async () => {
    mocks.deleteAppSetting.mockResolvedValue(false);
    const res = await request(buildApp())
      .delete(`/api/admin/qvd-registry/probe-credentials/${FP}`)
      .set("X-Requested-With", "XMLHttpRequest");

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    expect(mocks.deleteAppSetting).toHaveBeenCalledWith(settingsKeyFor(FP));
    expect(mocks.appendAuditLog).not.toHaveBeenCalled();
  });
});

// ─── POST /validate picks up stored credentials → dbProbe ────────────
describe("POST /api/admin/qvd-registry/validate (with stored probe credentials)", () => {
  const ENTRY = {
    id: "r1",
    filenamePattern: "Sales_*.qvd",
    upstreamKind: "sql_server" as const,
    upstreamConfig: {
      server: "wh.example.com",
      database: "EDW",
      schema: "dbo",
      table: "fact_sales_renamed",
    },
    notes: null,
    createdBy: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  function storeCred() {
    mocks.getAppSetting.mockImplementation(async (key: string) => {
      if (key === settingsKeyFor(FP)) {
        return {
          key,
          value: encryptSecret(
            JSON.stringify({
              user: "probe_reader",
              password: SECRET_PASSWORD,
              database: "EDW",
            }),
          ),
          updatedAt: new Date(),
          updatedBy: "alice",
        };
      }
      return undefined;
    });
  }

  it("routes a stored credential through dbProbe and surfaces table_missing", async () => {
    mocks.listQvdRegistry.mockResolvedValue([ENTRY]);
    storeCred();
    mocks.dbProbe.mockResolvedValue({
      supported: true,
      tableMissing: true,
      error: "Invalid object name 'EDW.dbo.fact_sales_renamed'",
    });

    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/validate")
      .set("X-Requested-With", "XMLHttpRequest");
    expect(res.status).toBe(200);
    expect(res.body.summary).toEqual({
      ok: 0,
      unreachable: 0,
      table_missing: 1,
      not_supported: 0,
      error: 0,
    });
    expect(res.body.results).toHaveLength(1);
    expect(res.body.results[0]).toMatchObject({
      id: "r1",
      filenamePattern: "Sales_*.qvd",
      upstreamKind: "sql_server",
      status: "table_missing",
    });
    expect(res.body.results[0].message).toMatch(/fact_sales_renamed|not found/i);

    // dbProbe was actually called with the stored credentials.
    expect(mocks.dbProbe).toHaveBeenCalledTimes(1);
    const dbInput = mocks.dbProbe.mock.calls[0][0];
    expect(dbInput).toMatchObject({
      kind: "sql_server",
      host: "wh.example.com",
      port: 1433,
      credentials: {
        user: "probe_reader",
        password: SECRET_PASSWORD,
        database: "EDW",
      },
    });

    // Audit row written for the validate run.
    expect(mocks.appendAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "qvd_registry_validated",
        userId: "u-admin",
        details: expect.objectContaining({
          count: 1,
          summary: expect.objectContaining({ table_missing: 1 }),
        }),
      }),
    );
    // Secret never leaks into the audit payload or the HTTP response.
    const auditWire = JSON.stringify(mocks.appendAuditLog.mock.calls[0][0]);
    expect(auditWire).not.toContain(SECRET_PASSWORD);
    expect(JSON.stringify(res.body)).not.toContain(SECRET_PASSWORD);
  });

  it("does NOT call dbProbe when no credential is stored for the entry", async () => {
    // Use a non-DB kind (csv) so the orchestrator routes through the
    // filesystem probe — no creds, no dbProbe, and no real TCP socket
    // (which would risk CI flake). Pointing at a guaranteed-missing
    // path yields a deterministic `table_missing` outcome.
    mocks.listQvdRegistry.mockResolvedValue([
      {
        id: "rc",
        filenamePattern: "Refunds_*.qvd",
        upstreamKind: "csv" as const,
        upstreamConfig: {
          filePath: "/nonexistent/vizshift-test-missing-file.csv",
        },
        notes: null,
        createdBy: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ]);
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/validate")
      .set("X-Requested-With", "XMLHttpRequest");
    expect(res.status).toBe(200);
    expect(mocks.dbProbe).not.toHaveBeenCalled();
    expect(mocks.getAppSetting).not.toHaveBeenCalledWith(
      expect.stringMatching(/^qvdProbeCredentials\./),
    );
  });
});

// ─── Route-ordering regression guard ────────────────────────────────
// The DELETE handler for credentials is registered as
// `/probe-credentials/:fingerprint`, which sits next to the broader
// `/api/admin/qvd-registry/:id` DELETE handler. Both PUT to
// `/probe-credentials` (literal) and DELETE to
// `/probe-credentials/<fp>` must hit their dedicated handlers — not
// fall through to the `:id` handler (which would try to update or
// delete an entry whose id is the literal string "probe-credentials"
// or the fingerprint).
describe("Route ordering vs /:id handlers", () => {
  it("PUT /probe-credentials does NOT fall through to the `:id` handler", async () => {
    await request(buildApp())
      .put("/api/admin/qvd-registry/probe-credentials")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({}); // empty body → probeCredSetSchema 400, never reaches :id
    const storageMod = await import("../storage");
    expect((storageMod.storage as any).updateQvdRegistryEntry).not.toHaveBeenCalled();
  });

  it("DELETE /probe-credentials/<fp> does NOT fall through to the `:id` handler", async () => {
    await request(buildApp())
      .delete(`/api/admin/qvd-registry/probe-credentials/${FP}`)
      .set("X-Requested-With", "XMLHttpRequest");
    const storageMod = await import("../storage");
    expect((storageMod.storage as any).deleteQvdRegistryEntry).not.toHaveBeenCalled();
    expect(mocks.deleteAppSetting).toHaveBeenCalledWith(settingsKeyFor(FP));
  });
});
