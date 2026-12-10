/**
 * Tests for the retarget surface: `POST /:id/preview-retarget` (real
 * before/after M through the production emitter) and
 * `POST /bulk-retarget` (dry-run → confirm server-level move), plus the
 * PUT audit `retarget` detail and the probe-credential continuity
 * surface (Task #361): impact objects on write responses and the
 * `POST /probe-credentials/carry-over` endpoint. Only storage/audit/auth
 * are mocked — the emitter and secret crypto run for real so previews
 * are never hand-built approximations and carried-over credentials are
 * proven decryptable.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import express, { type Request, type Response, type NextFunction } from "express";
import request from "supertest";

process.env.SESSION_SECRET = process.env.SESSION_SECRET ?? "x".repeat(32);

const mocks = vi.hoisted(() => ({
  listQvdRegistry: vi.fn(),
  getQvdRegistryEntry: vi.fn(),
  updateQvdRegistryEntry: vi.fn(),
  dismissPendingRebindSuggestionsForRegistry: vi.fn(),
  appendAuditLog: vi.fn(),
  getAppSetting: vi.fn(),
  setAppSetting: vi.fn(),
  createAppSettingIfAbsent: vi.fn(),
  deleteAppSetting: vi.fn(),
  // Task #369: the carry-over route now runs the real credentialed
  // sign-in check right after the copy — swap the driver module so
  // tests never open a real TDS/PG/MySQL connection.
  dbProbe: vi.fn(),
  user: null as null | { id: string; username: string; role: "admin" | "analyst" | "viewer" },
}));

vi.mock("../storage", () => ({
  storage: {
    listQvdRegistry: mocks.listQvdRegistry,
    getQvdRegistryEntry: mocks.getQvdRegistryEntry,
    updateQvdRegistryEntry: mocks.updateQvdRegistryEntry,
    dismissPendingRebindSuggestionsForRegistry: mocks.dismissPendingRebindSuggestionsForRegistry,
    createQvdRegistryEntry: vi.fn(),
    deleteQvdRegistryEntry: vi.fn(),
    listRegistryProbeHistory: vi.fn(),
    getRegistryHealthTrend: vi.fn(),
    bulkUpsertQvdRegistry: vi.fn(),
    getAppSetting: mocks.getAppSetting,
    setAppSetting: mocks.setAppSetting,
    createAppSettingIfAbsent: mocks.createAppSettingIfAbsent,
    deleteAppSetting: mocks.deleteAppSetting,
    recordRegistryProbeResults: vi.fn(),
    appendRegistryProbeHistory: vi.fn(),
    listQvdRegistrySuggestions: vi.fn(),
    getQvdRegistrySuggestion: vi.fn(),
    acceptQvdRegistrySuggestion: vi.fn(),
    markQvdRegistrySuggestion: vi.fn(),
    runAuditedMutation: vi.fn(async function (
      this: Record<string, unknown>,
      mutate: (s: any) => Promise<unknown>,
      buildAudits: (result: any) => any[],
    ) {
      const result = await mutate(this);
      for (const audit of buildAudits(result)) await mocks.appendAuditLog(audit);
      return result;
    }),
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
    if (!mocks.user) return res.status(401).json({ error: "Authentication required" });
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

// The first dynamic import of ./qvdRegistry transforms the ENTIRE server
// graph in-worker (the real errorHandler imports ../index, which statically
// pulls every route module). Under a loaded shard that first import can
// exceed the 5s per-test timeout — the first two tests then die waiting on
// the same pending import while the remaining 39 pass. Pay the cost once,
// outside any test's clock.
beforeAll(async () => {
  await import("./qvdRegistry");
}, 60_000);

async function makeApp() {
  const { registerQvdRegistryRoutes } = await import("./qvdRegistry");
  const app = express();
  app.use(express.json());
  registerQvdRegistryRoutes(app);
  return app;
}

const sqlEntry = {
  id: "e1",
  filenamePattern: "encounter_*.qvd",
  upstreamKind: "sql_server",
  upstreamConfig: {
    server: "edw-prod.corp.example.org",
    database: "ClaimsDW",
    schema: "dbo",
    table: "EncounterFacts",
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.user = { id: "u1", username: "admin", role: "admin" };
  mocks.appendAuditLog.mockReset().mockResolvedValue(undefined);
  mocks.dismissPendingRebindSuggestionsForRegistry.mockResolvedValue(0);
  // Reset (not just clear) so a per-test mockImplementation cannot leak
  // into the next test — clearAllMocks keeps implementations.
  // Task #417: the PUT route consults listQvdRegistry for the composite
  // identity check, so a leaked list from the bulk-retarget tests would
  // make an unrelated PUT 409 as a phantom IDENTITY_CONFLICT.
  mocks.listQvdRegistry.mockReset().mockResolvedValue([]);
  mocks.getAppSetting.mockReset().mockResolvedValue(undefined);
  mocks.setAppSetting.mockReset().mockResolvedValue(undefined);
  mocks.createAppSettingIfAbsent.mockReset().mockResolvedValue(true);
  mocks.deleteAppSetting.mockReset().mockResolvedValue(undefined);
  // Default: the post-carry-over sign-in check succeeds. Individual
  // tests override to exercise failed/unverifiable outcomes.
  mocks.dbProbe
    .mockReset()
    .mockResolvedValue({ supported: true, ok: true, detail: "SELECT 1 succeeded" });
});

describe("POST /api/admin/qvd-registry/:id/preview-retarget", () => {
  it("emits REAL before/after M with shared parameters for a sql_server → fabric move", async () => {
    mocks.getQvdRegistryEntry.mockResolvedValue(sqlEntry);
    const app = await makeApp();
    const res = await request(app)
      .post("/api/admin/qvd-registry/e1/preview-retarget")
      .send({
        upstreamKind: "fabric_warehouse",
        upstreamConfig: {
          server: "abc.datawarehouse.fabric.microsoft.com",
          database: "GoldWH",
          schema: "dbo",
          table: "EncounterFacts",
        },
      });
    expect(res.status).toBe(200);
    expect(res.body.sampleFile).toBe("encounter_sample.qvd");
    expect(res.body.before.upstreamKind).toBe("sql_server");
    expect(res.body.before.m).toContain('#"P_edw_prod_corp_example_org_Server"');
    expect(res.body.after.upstreamKind).toBe("fabric_warehouse");
    expect(res.body.after.m).toContain(
      'Sql.Database(#"P_abc_datawarehouse_fabric_microsoft_com_Server", #"P_abc_datawarehouse_fabric_microsoft_com_GoldWH_Database")',
    );
    expect(res.body.after.m).toContain("Microsoft Entra ID");
    expect(res.body.after.parameters).toHaveLength(2);
    expect(res.body.after.fidelity).toBe("real");
    expect(res.body.after.requiresManualReview).toBe(false);
    expect(res.body.after.diagnostics).toEqual([]);
    expect(res.body.after.reason).toBe("qvd_registry_fabric_warehouse");
  });

  it("400s on a config that fails per-kind validation (no fabricated preview)", async () => {
    mocks.getQvdRegistryEntry.mockResolvedValue(sqlEntry);
    const app = await makeApp();
    const res = await request(app)
      .post("/api/admin/qvd-registry/e1/preview-retarget")
      .send({
        upstreamKind: "fabric_warehouse",
        upstreamConfig: { server: "abc.fabric.microsoft.com" },
      });
    expect(res.status).toBe(400);
    expect(res.body.error).toContain("requires 'database'");
  });

  it("404s on unknown entry; 403 for non-admin", async () => {
    mocks.getQvdRegistryEntry.mockResolvedValue(null);
    const app = await makeApp();
    const notFound = await request(app)
      .post("/api/admin/qvd-registry/missing/preview-retarget")
      .send({
        upstreamKind: "sql_server",
        upstreamConfig: { server: "s", database: "d", table: "t" },
      });
    expect(notFound.status).toBe(404);

    mocks.user = { id: "u2", username: "analyst", role: "analyst" };
    const forbidden = await request(app)
      .post("/api/admin/qvd-registry/e1/preview-retarget")
      .send({
        upstreamKind: "sql_server",
        upstreamConfig: { server: "s", database: "d", table: "t" },
      });
    expect(forbidden.status).toBe(403);
  });

  it("returns a fixed classified 422 when preview emission throws", async () => {
    const hostile =
      "password=hunter2 api=XRF-unsafe -----BEGIN PRIVATE KEY----- host.internal";
    const badConfig = new Proxy(sqlEntry.upstreamConfig, {
      get() {
        throw new Error(hostile);
      },
    });
    mocks.getQvdRegistryEntry.mockResolvedValue({
      ...sqlEntry,
      upstreamConfig: badConfig,
    });
    const app = await makeApp();
    const res = await request(app)
      .post("/api/admin/qvd-registry/e1/preview-retarget")
      .send({
        upstreamKind: "sql_server",
        upstreamConfig: { server: "safe", database: "safe", table: "safe" },
      });
    expect(res.status).toBe(422);
    expect(res.body).toEqual({
      error: "Could not generate the retarget preview for this configuration.",
      code: "RETARGET_PREVIEW_FAILED",
    });
    expect(JSON.stringify(res.body)).not.toContain("hunter2");
    expect(JSON.stringify(res.body)).not.toContain("XRF-unsafe");
    expect(JSON.stringify(res.body)).not.toContain("PRIVATE KEY");
    expect(JSON.stringify(res.body)).not.toContain("host.internal");
  });
});

describe("POST /api/admin/qvd-registry/bulk-retarget", () => {
  const entries = [
    { ...sqlEntry, id: "e1", upstreamConfig: { ...sqlEntry.upstreamConfig, database: "DW1" } },
    { ...sqlEntry, id: "e2", upstreamConfig: { ...sqlEntry.upstreamConfig, database: "DW2" } },
    {
      id: "e3",
      filenamePattern: "other.qvd",
      upstreamKind: "sql_server",
      upstreamConfig: { server: "other-host", database: "X", table: "t" },
    },
  ];

  it("dry-run lists matched changes without writing", async () => {
    mocks.listQvdRegistry.mockResolvedValue(entries);
    const app = await makeApp();
    const res = await request(app).post("/api/admin/qvd-registry/bulk-retarget").send({
      fromKind: "sql_server",
      fromServer: "EDW-PROD.corp.example.org",
      target: {
        upstreamKind: "fabric_warehouse",
        server: "abc.datawarehouse.fabric.microsoft.com",
      },
    });
    expect(res.status).toBe(200);
    expect(res.body.dryRun).toBe(true);
    expect(res.body.matched).toBe(2);
    expect(res.body.distinctDatabases.sort()).toEqual(["DW1", "DW2"]);
    expect(res.body.changes[0].after.server).toBe("abc.datawarehouse.fabric.microsoft.com");
    expect(res.body.changes[0].after.database).toBe("DW1");
    expect(mocks.updateQvdRegistryEntry).not.toHaveBeenCalled();
  });

  it("confirm applies kind+config with databaseMap and audits once as bulk_retarget", async () => {
    mocks.listQvdRegistry.mockResolvedValue(entries);
    mocks.updateQvdRegistryEntry.mockImplementation(async (id: string) => ({ id }));
    const app = await makeApp();
    const res = await request(app).post("/api/admin/qvd-registry/bulk-retarget").send({
      fromKind: "sql_server",
      fromServer: "edw-prod.corp.example.org",
      target: {
        upstreamKind: "fabric_warehouse",
        server: "abc.datawarehouse.fabric.microsoft.com",
        databaseMap: { DW1: "GoldWH", DW2: "SilverWH" },
      },
      confirm: true,
    });
    expect(res.status).toBe(200);
    expect(res.body.updated).toBe(2);
    expect(mocks.updateQvdRegistryEntry).toHaveBeenCalledTimes(2);
    const firstCall = mocks.updateQvdRegistryEntry.mock.calls[0];
    expect(firstCall[1].upstreamKind).toBe("fabric_warehouse");
    expect(firstCall[1].upstreamConfig.database).toBe("GoldWH");
    expect(firstCall[1].upstreamConfig.table).toBe("EncounterFacts");
    expect(mocks.appendAuditLog).toHaveBeenCalledTimes(3);
    const audit = mocks.appendAuditLog.mock.calls
      .map(([entry]) => entry)
      .find((entry) => entry.details.scope !== "entry");
    expect(audit.action).toBe("qvd_registry_changed");
    expect(audit.details.op).toBe("bulk_retarget");
    expect(audit.details.count).toBe(2);
    // Audit must reconstruct what actually happened: applied (post-write)
    // ids, the match size, and the database mapping used.
    expect(audit.details.matched).toBe(2);
    expect(audit.details.ids).toHaveLength(2);
    expect(audit.details.databaseMap).toEqual({ DW1: "GoldWH", DW2: "SilverWH" });
  });

  it("reports summary-audit failure truthfully after successful entry commits", async () => {
    mocks.listQvdRegistry.mockResolvedValue(entries);
    mocks.updateQvdRegistryEntry.mockImplementation(async (id: string) => ({ id }));
    mocks.dismissPendingRebindSuggestionsForRegistry
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(2);
    mocks.appendAuditLog
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("audit sink secret=do-not-return"));
    const app = await makeApp();

    const res = await request(app).post("/api/admin/qvd-registry/bulk-retarget").send({
      fromKind: "sql_server",
      fromServer: "edw-prod.corp.example.org",
      target: {
        upstreamKind: "fabric_warehouse",
        server: "abc.datawarehouse.fabric.microsoft.com",
      },
      confirm: true,
    });

    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      error: "bulk retarget applied 2 of 2 entries, and those entries remain committed, but the final summary audit could not be recorded.",
      code: "BULK_RETARGET_SUMMARY_AUDIT_FAILED",
      updated: 2,
      planned: 2,
      appliedIds: ["e1", "e2"],
      rebindAutoDismissed: 3,
      probeCredential: {
        previousFingerprint: OLD_SQL_FP,
        newFingerprint: FABRIC_FP,
        previousHadCredential: false,
        newHasCredential: false,
        credentialLost: false,
        carryEligible: false,
      },
    });
    expect(mocks.updateQvdRegistryEntry).toHaveBeenCalledTimes(2);
    expect(mocks.appendAuditLog).toHaveBeenCalledTimes(3);
    expect(JSON.stringify(res.body)).not.toContain("do-not-return");
    const entryAudits = mocks.appendAuditLog.mock.calls
      .slice(0, 2)
      .map(([audit]) => audit.details);
    expect(entryAudits).toEqual([
      expect.objectContaining({ scope: "entry", entry: { index: 0, id: "e1" } }),
      expect.objectContaining({ scope: "entry", entry: { index: 1, id: "e2" } }),
    ]);
  });

  it("surfaces a mid-apply failure with applied ids instead of a generic 500", async () => {
    mocks.listQvdRegistry.mockResolvedValue(entries);
    mocks.updateQvdRegistryEntry
      .mockResolvedValueOnce({ id: "e1" })
      .mockRejectedValueOnce(new Error("row lock timeout"));
    const app = await makeApp();
    const res = await request(app).post("/api/admin/qvd-registry/bulk-retarget").send({
      fromKind: "sql_server",
      fromServer: "edw-prod.corp.example.org",
      target: {
        upstreamKind: "fabric_warehouse",
        server: "abc.datawarehouse.fabric.microsoft.com",
      },
      confirm: true,
    });
    expect(res.status).toBe(500);
    expect(res.body.code).toBe("BULK_RETARGET_PARTIAL");
    expect(res.body.applied).toBe(1);
    expect(res.body.planned).toBe(2);
    expect(res.body.appliedIds).toEqual(["e1"]);
    expect(res.body.error).toContain("1 of 2");
    expect(res.body.error).toContain("re-run the bulk preview");
    expect(res.body.error).not.toContain("row lock timeout");
    // The audit row still records the half-applied move.
    const audit = mocks.appendAuditLog.mock.calls
      .map(([entry]) => entry)
      .find((entry) => entry.details.partial);
    expect(audit.details.partial).toBe(true);
    expect(audit.details.ids).toEqual(["e1"]);
    expect(audit.details.failureReason).toBe("entry_update_failed");
    expect(audit.details.dbUnreachable).toBe(false);
    expect(JSON.stringify(audit.details)).not.toContain("row lock timeout");
  });

  it("maps a mid-apply DB outage to an honest 503 partial (no raw driver text)", async () => {
    mocks.listQvdRegistry.mockResolvedValue(entries);
    mocks.updateQvdRegistryEntry
      .mockResolvedValueOnce({ id: "e1" })
      .mockRejectedValueOnce(new Error("Failed to connect to db-host:1433 - socket hang up"));
    const app = await makeApp();
    const res = await request(app).post("/api/admin/qvd-registry/bulk-retarget").send({
      fromKind: "sql_server",
      fromServer: "edw-prod.corp.example.org",
      target: {
        upstreamKind: "fabric_warehouse",
        server: "abc.datawarehouse.fabric.microsoft.com",
      },
      confirm: true,
    });
    expect(res.status).toBe(503);
    expect(res.body.code).toBe("BULK_RETARGET_PARTIAL");
    expect(res.body.applied).toBe(1);
    expect(res.body.error).toContain("unreachable");
    expect(res.body.error).not.toContain("db-host:1433");
    const audit = mocks.appendAuditLog.mock.calls
      .map(([entry]) => entry)
      .find((entry) => entry.details.partial);
    expect(audit.details).toMatchObject({
      failureReason: "entry_update_failed",
      dbUnreachable: true,
    });
    expect(JSON.stringify(audit.details)).not.toContain("db-host:1433");
  });

  it("rejects a hostile target server at the request boundary", async () => {
    mocks.listQvdRegistry.mockResolvedValue(entries);
    const app = await makeApp();
    const res = await request(app)
      .post("/api/admin/qvd-registry/bulk-retarget")
      .send({
        fromKind: "sql_server",
        fromServer: "edw-prod.corp.example.org",
        target: { upstreamKind: "fabric_warehouse", server: "evil`\n## injected" },
        confirm: true,
      });
    expect(res.status).toBe(400);
    expect(mocks.updateQvdRegistryEntry).not.toHaveBeenCalled();
  });

  it("refuses to apply when a legacy config would stay hostile after the merge", async () => {
    // A row persisted BEFORE the character constraints existed: the bulk
    // path must not carry its control-char database forward unvalidated.
    mocks.listQvdRegistry.mockResolvedValue([
      {
        ...sqlEntry,
        id: "L1",
        upstreamConfig: { ...sqlEntry.upstreamConfig, database: "bad\u0000db" },
      },
    ]);
    const app = await makeApp();
    const res = await request(app)
      .post("/api/admin/qvd-registry/bulk-retarget")
      .send({
        fromKind: "sql_server",
        fromServer: "edw-prod.corp.example.org",
        target: { upstreamKind: "fabric_warehouse", server: "ok.fabric.example" },
        confirm: true,
      });
    expect(res.status).toBe(400);
    expect(res.body.error).toContain("would become invalid");
    expect(mocks.updateQvdRegistryEntry).not.toHaveBeenCalled();
  });

  it("refuses confirm with 409 when the match set differs from the reviewed plan", async () => {
    mocks.listQvdRegistry.mockResolvedValue(entries);
    const app = await makeApp();
    const res = await request(app).post("/api/admin/qvd-registry/bulk-retarget").send({
      fromKind: "sql_server",
      fromServer: "edw-prod.corp.example.org",
      target: {
        upstreamKind: "fabric_warehouse",
        server: "abc.datawarehouse.fabric.microsoft.com",
      },
      confirm: true,
      // The admin reviewed a ONE-entry plan; the registry now matches two —
      // the server must refuse instead of silently widening the move.
      expectedIds: [entries[0]?.id ?? "e1"],
    });
    expect(res.status).toBe(409);
    expect(res.body.error).toContain("re-run the bulk preview");
    expect(mocks.updateQvdRegistryEntry).not.toHaveBeenCalled();
    expect(mocks.appendAuditLog).not.toHaveBeenCalled();
  });

  it("rejects non-SQL-endpoint kinds and empty matches", async () => {
    mocks.listQvdRegistry.mockResolvedValue(entries);
    const app = await makeApp();
    const bad = await request(app).post("/api/admin/qvd-registry/bulk-retarget").send({
      fromKind: "csv",
      fromServer: "x",
      target: { upstreamKind: "fabric_warehouse", server: "y" },
    });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toContain("SQL-endpoint kinds only");

    const none = await request(app).post("/api/admin/qvd-registry/bulk-retarget").send({
      fromKind: "postgres",
      fromServer: "nope",
      target: { upstreamKind: "sql_server", server: "y" },
    });
    expect(none.status).toBe(404);
  });
});

describe("PUT /api/admin/qvd-registry/:id — retarget audit detail", () => {
  it("stamps details.retarget when the kind flips", async () => {
    mocks.getQvdRegistryEntry.mockResolvedValue(sqlEntry);
    mocks.updateQvdRegistryEntry.mockResolvedValue({
      ...sqlEntry,
      upstreamKind: "fabric_warehouse",
    });
    const app = await makeApp();
    const res = await request(app).put("/api/admin/qvd-registry/e1").send({
      upstreamKind: "fabric_warehouse",
      upstreamConfig: {
        server: "abc.datawarehouse.fabric.microsoft.com",
        database: "GoldWH",
        table: "EncounterFacts",
      },
    });
    expect(res.status).toBe(200);
    const audit = mocks.appendAuditLog.mock.calls
      .map(([entry]) => entry)
      .find((entry) => entry.details.scope !== "entry");
    expect(audit.details.retarget).toEqual({ from: "sql_server", to: "fabric_warehouse" });
  });
});

describe("redactSecretsFromText — credential Test response never echoes a secret", () => {
  it("removes the submitted secret verbatim from a driver error string", async () => {
    const { redactSecretsFromText } = await import("./qvdRegistry");
    const secret = "S3cr3t-Client-Value-9x";
    const driverMsg = `Login failed. AADSTS700016. inner: pwd was ${secret} (rejected)`;
    const out = redactSecretsFromText(driverMsg, secret);
    expect(out).not.toContain(secret);
    expect(out).toContain("***");
    // The useful diagnostic (the AADSTS code) survives so admins can still debug.
    expect(out).toContain("AADSTS700016");
  });

  it("scrubs connection-string password forms even when the secret isn't passed", async () => {
    const { redactSecretsFromText } = await import("./qvdRegistry");
    const out = redactSecretsFromText("Error: Server=h;Password=hunter2;Database=d");
    expect(out).not.toContain("hunter2");
    expect(out).toContain("Password=***");
    expect(out).toContain("Database=d");
  });

  it("bounds a pathological driver dump", async () => {
    const { redactSecretsFromText } = await import("./qvdRegistry");
    const out = redactSecretsFromText("x".repeat(5000));
    expect(out.length).toBeLessThan(1100);
    expect(out).toContain("truncated");
  });

  it("redacts even a short secret — safety beats readability", async () => {
    const { redactSecretsFromText } = await import("./qvdRegistry");
    const out = redactSecretsFromText("login rejected for pw xy", "xy");
    expect(out).not.toContain("xy");
    expect(out).toContain("***");
  });

  it("redacts every provided secret — certificate mode passes the PEM too (Task #418)", async () => {
    const { redactSecretsFromText } = await import("./qvdRegistry");
    const out = redactSecretsFromText(
      "a=alpha-secret-value b=beta-secret-value",
      "alpha-secret-value",
      "beta-secret-value",
    );
    expect(out).not.toContain("alpha-secret-value");
    expect(out).not.toContain("beta-secret-value");
  });

  it("scrubs PEM blocks structurally even when no secret is passed (Task #418)", async () => {
    const { redactSecretsFromText } = await import("./qvdRegistry");
    const out = redactSecretsFromText(
      "boom: -----BEGIN PRIVATE KEY-----\nKEYMATERIAL\n-----END PRIVATE KEY----- rest",
    );
    expect(out).not.toContain("KEYMATERIAL");
    expect(out).toContain("(pem redacted)");
    expect(out).toContain("rest");
    // Unterminated block: truncate — a partial key must never trail out.
    const out2 = redactSecretsFromText("late fail -----BEGIN CERTIFICATE-----\nMIIBtail");
    expect(out2).not.toContain("MIIBtail");
    expect(out2).toContain("(pem redacted)");
  });

  it("redacts the URL-encoded form of the submitted secret", async () => {
    const { redactSecretsFromText } = await import("./qvdRegistry");
    const out = redactSecretsFromText(
      "connect failed: uri contained p%40ss%20w0rd (auth error)",
      "p@ss w0rd",
    );
    expect(out).not.toContain("p%40ss%20w0rd");
    expect(out).toContain("***");
  });

  it("redacts lowercase/mixed-case percent-escape variants of the secret", async () => {
    const { redactSecretsFromText } = await import("./qvdRegistry");
    // encodeURIComponent emits uppercase escapes (a%2Fb%3Ac); a driver may
    // echo lowercase ones — both must vanish.
    const out = redactSecretsFromText("uri contained a%2fb%3ac (rejected)", "a/b:c");
    expect(out).not.toContain("a%2fb%3ac");
    expect(out).toContain("***");
  });

  it("scrubs URI userinfo passwords even when no secret was submitted", async () => {
    const { redactSecretsFromText } = await import("./qvdRegistry");
    const out = redactSecretsFromText("dial mssql://sa:hunter2@db.internal:1433 refused");
    expect(out).not.toContain("hunter2");
    expect(out).toContain("mssql://sa:***@db.internal:1433");
  });

  it("scrubs quoted connection-string passwords (spaces inside quotes)", async () => {
    const { redactSecretsFromText } = await import("./qvdRegistry");
    const out = redactSecretsFromText('Server=h;Password="hun ter2";Database=d');
    expect(out).not.toContain("hun ter2");
    expect(out).toContain("Password=***");
    expect(out).toContain("Database=d");
  });
});

// ─── Task #361: probe-credential continuity ───────────────────────────

const OLD_SQL_FP = "sql_server:edw-prod.corp.example.org:1433";
const NEW_SQL_FP = "sql_server:edw-new.corp.example.org:1433";
const FABRIC_FP = "fabric_warehouse:abc.datawarehouse.fabric.microsoft.com:1433";

describe("PUT /api/admin/qvd-registry/:id — probeCredential impact", () => {
  it("reports credentialLost (not carry-eligible) when a cross-kind move strands a stored sign-in", async () => {
    const { settingsKeyFor } = await import("../services/qvdProbeCredentials");
    mocks.getQvdRegistryEntry.mockResolvedValue(sqlEntry);
    mocks.updateQvdRegistryEntry.mockResolvedValue({
      ...sqlEntry,
      upstreamKind: "fabric_warehouse",
      upstreamConfig: {
        server: "abc.datawarehouse.fabric.microsoft.com",
        database: "GoldWH",
        table: "EncounterFacts",
      },
    });
    mocks.getAppSetting.mockImplementation(async (key: string) =>
      key === settingsKeyFor(OLD_SQL_FP) ? { value: "encrypted-blob" } : undefined,
    );
    const app = await makeApp();
    const res = await request(app).put("/api/admin/qvd-registry/e1").send({
      upstreamKind: "fabric_warehouse",
      upstreamConfig: {
        server: "abc.datawarehouse.fabric.microsoft.com",
        database: "GoldWH",
        table: "EncounterFacts",
      },
    });
    expect(res.status).toBe(200);
    expect(res.body.probeCredential).toEqual({
      previousFingerprint: OLD_SQL_FP,
      newFingerprint: FABRIC_FP,
      previousHadCredential: true,
      newHasCredential: false,
      credentialLost: true,
      carryEligible: false,
    });
    // Forensics: the audit row records the downgrade too.
    const audit = mocks.appendAuditLog.mock.calls
      .map(([entry]) => entry)
      .find((entry) => entry.details.scope !== "entry");
    expect(audit.details.probeCredentialLost).toBe(true);
  });

  it("reports carryEligible for a same-kind host move off a credentialed endpoint", async () => {
    const { settingsKeyFor } = await import("../services/qvdProbeCredentials");
    mocks.getQvdRegistryEntry.mockResolvedValue(sqlEntry);
    mocks.updateQvdRegistryEntry.mockResolvedValue({
      ...sqlEntry,
      upstreamConfig: { ...sqlEntry.upstreamConfig, server: "edw-new.corp.example.org" },
    });
    mocks.getAppSetting.mockImplementation(async (key: string) =>
      key === settingsKeyFor(OLD_SQL_FP) ? { value: "encrypted-blob" } : undefined,
    );
    const app = await makeApp();
    const res = await request(app).put("/api/admin/qvd-registry/e1").send({
      upstreamConfig: { ...sqlEntry.upstreamConfig, server: "edw-new.corp.example.org" },
    });
    expect(res.status).toBe(200);
    expect(res.body.probeCredential).toMatchObject({
      previousFingerprint: OLD_SQL_FP,
      newFingerprint: NEW_SQL_FP,
      credentialLost: true,
      carryEligible: true,
    });
  });

  it("omits probeCredential when the fingerprint does not change", async () => {
    mocks.getQvdRegistryEntry.mockResolvedValue(sqlEntry);
    mocks.updateQvdRegistryEntry.mockResolvedValue({ ...sqlEntry, notes: "touched" });
    const app = await makeApp();
    const res = await request(app)
      .put("/api/admin/qvd-registry/e1")
      .send({ notes: "touched" });
    expect(res.status).toBe(200);
    expect(res.body.probeCredential).toBeUndefined();
  });
});

describe("POST /api/admin/qvd-registry/bulk-retarget — probeCredential impact", () => {
  const entries = [
    { ...sqlEntry, id: "e1", upstreamConfig: { ...sqlEntry.upstreamConfig, database: "DW1" } },
    { ...sqlEntry, id: "e2", upstreamConfig: { ...sqlEntry.upstreamConfig, database: "DW2" } },
  ];

  it("includes the shared impact in BOTH dry-run and confirm responses (same-kind → carryEligible)", async () => {
    const { settingsKeyFor } = await import("../services/qvdProbeCredentials");
    mocks.listQvdRegistry.mockResolvedValue(entries);
    mocks.updateQvdRegistryEntry.mockImplementation(async (id: string) => ({ id }));
    mocks.getAppSetting.mockImplementation(async (key: string) =>
      key === settingsKeyFor(OLD_SQL_FP) ? { value: "encrypted-blob" } : undefined,
    );
    const app = await makeApp();
    const body = {
      fromKind: "sql_server",
      fromServer: "EDW-PROD.corp.example.org", // case-insensitive on purpose
      target: { upstreamKind: "sql_server", server: "edw-new.corp.example.org" },
    };
    const expectedImpact = {
      previousFingerprint: OLD_SQL_FP,
      newFingerprint: NEW_SQL_FP,
      previousHadCredential: true,
      newHasCredential: false,
      credentialLost: true,
      carryEligible: true,
    };

    const dry = await request(app).post("/api/admin/qvd-registry/bulk-retarget").send(body);
    expect(dry.status).toBe(200);
    expect(dry.body.dryRun).toBe(true);
    expect(dry.body.probeCredential).toEqual(expectedImpact);

    const confirm = await request(app)
      .post("/api/admin/qvd-registry/bulk-retarget")
      .send({ ...body, confirm: true });
    expect(confirm.status).toBe(200);
    expect(confirm.body.updated).toBe(2);
    expect(confirm.body.probeCredential).toEqual(expectedImpact);
    const audit = mocks.appendAuditLog.mock.calls
      .map(([entry]) => entry)
      .find((entry) => entry.details.scope !== "entry");
    expect(audit.details.op).toBe("bulk_retarget");
    expect(audit.details.probeCredentialLost).toBe(true);
  });

  it("omits probeCredential when no credential is stored anywhere", async () => {
    mocks.listQvdRegistry.mockResolvedValue(entries);
    const app = await makeApp();
    const dry = await request(app).post("/api/admin/qvd-registry/bulk-retarget").send({
      fromKind: "sql_server",
      fromServer: "edw-prod.corp.example.org",
      target: {
        upstreamKind: "fabric_warehouse",
        server: "abc.datawarehouse.fabric.microsoft.com",
      },
    });
    expect(dry.status).toBe(200);
    // Impact object still present (fingerprint moved) but with quiet flags.
    expect(dry.body.probeCredential).toMatchObject({
      previousHadCredential: false,
      credentialLost: false,
      carryEligible: false,
    });
  });
});

describe("POST /api/admin/qvd-registry/probe-credentials/carry-over", () => {
  it("copies the stored credential to the new fingerprint, decryptable, audited, secret never echoed", async () => {
    const { settingsKeyFor } = await import("../services/qvdProbeCredentials");
    const { encryptSecret, decryptSecret } = await import("../services/secretCrypto");
    const blob = encryptSecret(
      JSON.stringify({ user: "svc_probe", password: "s3cretValue!", database: "ClaimsDW" }),
    );
    mocks.getAppSetting.mockImplementation(async (key: string) =>
      key === settingsKeyFor(OLD_SQL_FP) ? { value: blob } : undefined,
    );
    const app = await makeApp();
    const res = await request(app)
      .post("/api/admin/qvd-registry/probe-credentials/carry-over")
      .send({ fromFingerprint: OLD_SQL_FP, toFingerprint: NEW_SQL_FP });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      ok: true,
      fingerprint: NEW_SQL_FP,
      // Task #369: the sign-in is verified immediately (default mock: probe ok).
      verification: {
        status: "verified",
        message: "Sign-in verified.",
        durationMs: expect.any(Number),
      },
    });
    expect(JSON.stringify(res.body)).not.toContain("s3cretValue");

    expect(mocks.createAppSettingIfAbsent).toHaveBeenCalledTimes(1);
    const [key, value, updatedBy] =
      mocks.createAppSettingIfAbsent.mock.calls[0];
    expect(key).toBe(settingsKeyFor(NEW_SQL_FP));
    expect(JSON.parse(decryptSecret(value))).toEqual({
      user: "svc_probe",
      password: "s3cretValue!",
      database: "ClaimsDW",
    });
    expect(updatedBy).toBe("admin");

    const audit = mocks.appendAuditLog.mock.calls[0][0];
    expect(audit.action).toBe("qvd_registry_changed");
    expect(audit.details.op).toBe("probe_credentials_carried_over");
    expect(audit.details.from).toBe(OLD_SQL_FP);
    expect(audit.details.to).toBe(NEW_SQL_FP);
    expect(JSON.stringify(audit.details)).not.toContain("s3cretValue");
  });

  // ─── Task #369: automatic sign-in verification after the copy ──────

  it("runs the SAME sign-in check as /test against the NEW endpoint with the copied credential", async () => {
    const { settingsKeyFor } = await import("../services/qvdProbeCredentials");
    const { encryptSecret } = await import("../services/secretCrypto");
    const blob = encryptSecret(
      JSON.stringify({ user: "svc_probe", password: "s3cretValue!", database: "ClaimsDW" }),
    );
    mocks.getAppSetting.mockImplementation(async (key: string) =>
      key === settingsKeyFor(OLD_SQL_FP) ? { value: blob } : undefined,
    );
    const app = await makeApp();
    const res = await request(app)
      .post("/api/admin/qvd-registry/probe-credentials/carry-over")
      .send({ fromFingerprint: OLD_SQL_FP, toFingerprint: NEW_SQL_FP });
    expect(res.status).toBe(200);
    expect(res.body.verification.status).toBe("verified");

    // The probe ran against the NEW host with the STORED (decrypted)
    // login and the same table-free SELECT 1 the /test route uses.
    expect(mocks.dbProbe).toHaveBeenCalledTimes(1);
    const input = mocks.dbProbe.mock.calls[0][0];
    expect(input.kind).toBe("sql_server");
    expect(input.host).toBe("edw-new.corp.example.org");
    expect(input.port).toBe(1433);
    expect(input.cfg.query).toBe("SELECT 1");
    expect(input.credentials).toEqual({
      user: "svc_probe",
      password: "s3cretValue!",
      database: "ClaimsDW",
    });

    // Second audit entry: the verification, tagged as carry-over-triggered,
    // same op vocabulary as a manual Test. Never the password.
    const tested = mocks.appendAuditLog.mock.calls
      .map((c) => c[0])
      .find((a) => a.details?.op === "probe_credentials_tested");
    expect(tested).toBeTruthy();
    expect(tested.details.trigger).toBe("carry_over");
    expect(tested.details.fingerprint).toBe(NEW_SQL_FP);
    expect(tested.details.ok).toBe(true);
    expect(JSON.stringify(tested.details)).not.toContain("s3cretValue");
  });

  it("reports a FAILED verification without deleting the copied credential", async () => {
    const { settingsKeyFor } = await import("../services/qvdProbeCredentials");
    const { encryptSecret } = await import("../services/secretCrypto");
    const blob = encryptSecret(JSON.stringify({ user: "svc_probe", password: "s3cretValue!" }));
    mocks.getAppSetting.mockImplementation(async (key: string) =>
      key === settingsKeyFor(OLD_SQL_FP) ? { value: blob } : undefined,
    );
    mocks.dbProbe.mockResolvedValue({
      supported: true,
      ok: false,
      error: "Login failed for user 'svc_probe'",
    });
    const app = await makeApp();
    const res = await request(app)
      .post("/api/admin/qvd-registry/probe-credentials/carry-over")
      .send({ fromFingerprint: OLD_SQL_FP, toFingerprint: NEW_SQL_FP });
    // The COPY succeeded — the response stays 200/ok with the failure
    // carried in `verification`, and the stored blob is never rolled
    // back behind the admin's back.
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.verification.status).toBe("failed");
    expect(res.body.verification.errorCode).toBe("PROBE_FAILED");
    expect(res.body.verification.message).toBe(
      "The sign-in or verification query failed.",
    );
    expect(mocks.createAppSettingIfAbsent).toHaveBeenCalledTimes(1);
    expect(mocks.deleteAppSetting).not.toHaveBeenCalled();

    const tested = mocks.appendAuditLog.mock.calls
      .map((c) => c[0])
      .find((a) => a.details?.op === "probe_credentials_tested");
    expect(tested.details.ok).toBe(false);
    expect(tested.details.errorCode).toBe("PROBE_FAILED");
  });

  it("redacts the copied secret from a driver error message in the verification", async () => {
    const { settingsKeyFor } = await import("../services/qvdProbeCredentials");
    const { encryptSecret } = await import("../services/secretCrypto");
    const blob = encryptSecret(JSON.stringify({ user: "svc_probe", password: "s3cretValue!" }));
    mocks.getAppSetting.mockImplementation(async (key: string) =>
      key === settingsKeyFor(OLD_SQL_FP) ? { value: blob } : undefined,
    );
    mocks.dbProbe.mockRejectedValue(
      new Error("connect failed using password 's3cretValue!' for svc_probe"),
    );
    const app = await makeApp();
    const res = await request(app)
      .post("/api/admin/qvd-registry/probe-credentials/carry-over")
      .send({ fromFingerprint: OLD_SQL_FP, toFingerprint: NEW_SQL_FP });
    expect(res.status).toBe(200);
    expect(res.body.verification.status).toBe("failed");
    expect(res.body.verification.errorCode).toBe("PROBE_THREW");
    expect(JSON.stringify(res.body)).not.toContain("s3cretValue");
    expect(res.body.verification.message).toBe(
      "The probe could not be completed.",
    );
  });

  it("reports 'unverified' (not 'failed') when the probe driver is unavailable in this build", async () => {
    const { settingsKeyFor } = await import("../services/qvdProbeCredentials");
    const { encryptSecret } = await import("../services/secretCrypto");
    const blob = encryptSecret(JSON.stringify({ user: "svc_probe", password: "s3cretValue!" }));
    mocks.getAppSetting.mockImplementation(async (key: string) =>
      key === settingsKeyFor(OLD_SQL_FP) ? { value: blob } : undefined,
    );
    mocks.dbProbe.mockResolvedValue({ supported: false });
    const app = await makeApp();
    const res = await request(app)
      .post("/api/admin/qvd-registry/probe-credentials/carry-over")
      .send({ fromFingerprint: OLD_SQL_FP, toFingerprint: NEW_SQL_FP });
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.verification.status).toBe("unverified");
    expect(res.body.verification.errorCode).toBe("DRIVER_UNAVAILABLE");
    expect(mocks.createAppSettingIfAbsent).toHaveBeenCalledTimes(1);
  });

  it("still returns 200 with the copy intact when the verification audit write blows up", async () => {
    const { settingsKeyFor } = await import("../services/qvdProbeCredentials");
    const { encryptSecret } = await import("../services/secretCrypto");
    const blob = encryptSecret(JSON.stringify({ user: "svc_probe", password: "s3cretValue!" }));
    mocks.getAppSetting.mockImplementation(async (key: string) =>
      key === settingsKeyFor(OLD_SQL_FP) ? { value: blob } : undefined,
    );
    // First audit (the copy) succeeds; second (the verification) throws.
    mocks.appendAuditLog
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("audit chain unavailable"));
    const app = await makeApp();
    const res = await request(app)
      .post("/api/admin/qvd-registry/probe-credentials/carry-over")
      .send({ fromFingerprint: OLD_SQL_FP, toFingerprint: NEW_SQL_FP });
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.fingerprint).toBe(NEW_SQL_FP);
    expect(res.body.verification.status).toBe("unverified");
    expect(res.body.verification.errorCode).toBe("VERIFICATION_ERROR");
    expect(mocks.createAppSettingIfAbsent).toHaveBeenCalledTimes(1);
  });

  it("returns TARGET_EXISTS with zero audits when the authoritative insert loses a race", async () => {
    const { settingsKeyFor } = await import("../services/qvdProbeCredentials");
    const { encryptSecret } = await import("../services/secretCrypto");
    const blob = encryptSecret(
      JSON.stringify({ user: "svc_probe", password: "race-secret" }),
    );
    mocks.getAppSetting.mockImplementation(async (key: string) =>
      key === settingsKeyFor(OLD_SQL_FP) ? { value: blob } : undefined,
    );
    mocks.createAppSettingIfAbsent.mockResolvedValueOnce(false);

    const app = await makeApp();
    const res = await request(app)
      .post("/api/admin/qvd-registry/probe-credentials/carry-over")
      .send({ fromFingerprint: OLD_SQL_FP, toFingerprint: NEW_SQL_FP });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe("TARGET_EXISTS");
    expect(mocks.createAppSettingIfAbsent).toHaveBeenCalledTimes(1);
    expect(mocks.appendAuditLog).not.toHaveBeenCalled();
    expect(mocks.dbProbe).not.toHaveBeenCalled();
    expect(JSON.stringify(res.body)).not.toContain("race-secret");
  });

  it("never probes when the carry-over itself is refused (target exists)", async () => {
    mocks.getAppSetting.mockResolvedValue({ value: "anything" }); // both keys exist
    const app = await makeApp();
    const res = await request(app)
      .post("/api/admin/qvd-registry/probe-credentials/carry-over")
      .send({ fromFingerprint: OLD_SQL_FP, toFingerprint: NEW_SQL_FP });
    expect(res.status).toBe(409);
    expect(mocks.dbProbe).not.toHaveBeenCalled();
  });

  it("refuses cross-kind copies with 400 (sign-in models differ)", async () => {
    const app = await makeApp();
    const res = await request(app)
      .post("/api/admin/qvd-registry/probe-credentials/carry-over")
      .send({ fromFingerprint: OLD_SQL_FP, toFingerprint: FABRIC_FP });
    expect(res.status).toBe(400);
    expect(res.body.error).toContain("sign-in models differ");
    expect(mocks.setAppSetting).not.toHaveBeenCalled();
  });

  it("400s when from and to are the same endpoint (case-insensitive)", async () => {
    const app = await makeApp();
    const res = await request(app)
      .post("/api/admin/qvd-registry/probe-credentials/carry-over")
      .send({
        fromFingerprint: OLD_SQL_FP,
        toFingerprint: "sql_server:EDW-PROD.corp.example.org:1433",
      });
    expect(res.status).toBe(400);
    expect(res.body.error).toContain("same endpoint");
  });

  it("409s when the target already has a credential (no silent overwrite)", async () => {
    const app = await makeApp();
    mocks.getAppSetting.mockResolvedValue({ value: "anything" }); // both keys exist
    const res = await request(app)
      .post("/api/admin/qvd-registry/probe-credentials/carry-over")
      .send({ fromFingerprint: OLD_SQL_FP, toFingerprint: NEW_SQL_FP });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("TARGET_EXISTS");
    expect(mocks.setAppSetting).not.toHaveBeenCalled();
  });

  it("404s when the source has no stored credential", async () => {
    const app = await makeApp();
    const res = await request(app)
      .post("/api/admin/qvd-registry/probe-credentials/carry-over")
      .send({ fromFingerprint: OLD_SQL_FP, toFingerprint: NEW_SQL_FP });
    expect(res.status).toBe(404);
    expect(mocks.setAppSetting).not.toHaveBeenCalled();
  });

  it("409s UNDECRYPTABLE when the source blob cannot be decrypted", async () => {
    const { settingsKeyFor } = await import("../services/qvdProbeCredentials");
    mocks.getAppSetting.mockImplementation(async (key: string) =>
      key === settingsKeyFor(OLD_SQL_FP) ? { value: "not-a-valid-encrypted-blob" } : undefined,
    );
    const app = await makeApp();
    const res = await request(app)
      .post("/api/admin/qvd-registry/probe-credentials/carry-over")
      .send({ fromFingerprint: OLD_SQL_FP, toFingerprint: NEW_SQL_FP });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("UNDECRYPTABLE");
    expect(mocks.setAppSetting).not.toHaveBeenCalled();
  });

  it("409s MISSING_TENANT_ID for a fabric→fabric copy of a legacy credential without tenantId", async () => {
    const { settingsKeyFor } = await import("../services/qvdProbeCredentials");
    const { encryptSecret } = await import("../services/secretCrypto");
    const fromFabric = "fabric_warehouse:old.datawarehouse.fabric.microsoft.com:1433";
    const blob = encryptSecret(JSON.stringify({ user: "client-id", password: "client-secret" }));
    mocks.getAppSetting.mockImplementation(async (key: string) =>
      key === settingsKeyFor(fromFabric) ? { value: blob } : undefined,
    );
    const app = await makeApp();
    const res = await request(app)
      .post("/api/admin/qvd-registry/probe-credentials/carry-over")
      .send({ fromFingerprint: fromFabric, toFingerprint: FABRIC_FP });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("MISSING_TENANT_ID");
    expect(mocks.setAppSetting).not.toHaveBeenCalled();
  });

  it("403s for non-admin; 400s for malformed fingerprints", async () => {
    const app = await makeApp();
    mocks.user = { id: "u2", username: "analyst", role: "analyst" };
    const forbidden = await request(app)
      .post("/api/admin/qvd-registry/probe-credentials/carry-over")
      .send({ fromFingerprint: OLD_SQL_FP, toFingerprint: NEW_SQL_FP });
    expect(forbidden.status).toBe(403);

    mocks.user = { id: "u1", username: "admin", role: "admin" };
    const malformed = await request(app)
      .post("/api/admin/qvd-registry/probe-credentials/carry-over")
      .send({ fromFingerprint: "not a fingerprint", toFingerprint: NEW_SQL_FP });
    expect(malformed.status).toBe(400);
  });
});
