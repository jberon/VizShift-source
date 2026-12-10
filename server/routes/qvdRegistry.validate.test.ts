/**
 * End-to-end tests for `POST /api/admin/qvd-registry/validate`.
 *
 * Task #32 introduced the route; Task #37 routed it through the shared
 * `runRegistryDriftCheck` so the manual button writes the same audit
 * rows + persisted last_* fields as the nightly scheduler. These tests
 * exercise the full route → drift detector → probe + storage + audit
 * stack at the module boundary (only `probeRegistry` and the storage
 * methods are mocked).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import express, { type Request, type Response, type NextFunction } from "express";
import request from "supertest";

process.env.SESSION_SECRET = process.env.SESSION_SECRET ?? "x".repeat(32);

const mocks = vi.hoisted(() => ({
  listQvdRegistry: vi.fn(),
  recordRegistryProbeResults: vi.fn(),
  appendRegistryProbeHistory: vi.fn(),
  appendAuditLog: vi.fn(),
  getQvdRegistryEntry: vi.fn(),
  findJobsAffectedByRegistryEntry: vi.fn(),
  countRecentConversionRequeues: vi.fn(),
  requeueJobsForRegistryEntry: vi.fn(),
  listJobsWithUnconfirmedQvdInventory: vi.fn(),
  probeRegistry: vi.fn(),
  user: null as null | { id: string; username: string; role: "admin" | "analyst" | "viewer" },
}));

vi.mock("../storage", () => ({
  storage: {
    listQvdRegistry: mocks.listQvdRegistry,
    recordRegistryProbeResults: mocks.recordRegistryProbeResults,
    appendRegistryProbeHistory: mocks.appendRegistryProbeHistory,
    listRegistryProbeHistory: vi.fn(),
    bulkUpsertQvdRegistry: vi.fn(),
    getAppSetting: vi.fn().mockResolvedValue(undefined),
    setAppSetting: vi.fn(),
    deleteAppSetting: vi.fn(),
    createQvdRegistryEntry: vi.fn(),
    updateQvdRegistryEntry: vi.fn(),
    deleteQvdRegistryEntry: vi.fn(),
    getQvdRegistryEntry: mocks.getQvdRegistryEntry,
    findJobsAffectedByRegistryEntry: mocks.findJobsAffectedByRegistryEntry,
    countRecentConversionRequeues: mocks.countRecentConversionRequeues,
    requeueJobsForRegistryEntry: mocks.requeueJobsForRegistryEntry,
    listJobsWithUnconfirmedQvdInventory: mocks.listJobsWithUnconfirmedQvdInventory,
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

vi.mock("../services/qvdRegistryProbe", async () => {
  const actual = await vi.importActual<typeof import("../services/qvdRegistryProbe")>(
    "../services/qvdRegistryProbe",
  );
  return {
    ...actual,
    probeRegistry: mocks.probeRegistry,
  };
});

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

import { registerQvdRegistryRoutes } from "./qvdRegistry";
import { csrfProtection } from "../middleware/csrf";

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
const VIEWER = { id: "u-viewer", username: "carol", role: "viewer" as const };

const ENTRIES = [
  {
    id: "r-1",
    filenamePattern: "Sales_*.qvd",
    upstreamKind: "sql_server" as const,
    upstreamConfig: { server: "wh.example.com", database: "EDW", table: "fact_sales" },
    notes: null,
    createdBy: null,
    createdAt: new Date("2026-01-01"),
    updatedAt: new Date("2026-01-01"),
    lastStatus: "ok" as const,
    lastMessage: null,
    lastCheckedAt: null,
    lastDurationMs: null,
  },
  {
    id: "r-2",
    filenamePattern: "Lookups_*.qvd",
    upstreamKind: "parquet" as const,
    upstreamConfig: { filePath: "/mnt/share/lookups.parquet" },
    notes: null,
    createdBy: null,
    createdAt: new Date("2026-01-01"),
    updatedAt: new Date("2026-01-01"),
    lastStatus: "ok" as const,
    lastMessage: null,
    lastCheckedAt: null,
    lastDurationMs: null,
  },
  {
    id: "r-3",
    filenamePattern: "Legacy_*.qvd",
    upstreamKind: "odbc" as const,
    upstreamConfig: { dsn: "LegacyDSN" },
    notes: null,
    createdBy: null,
    createdAt: new Date("2026-01-01"),
    updatedAt: new Date("2026-01-01"),
    lastStatus: null,
    lastMessage: null,
    lastCheckedAt: null,
    lastDurationMs: null,
  },
  {
    id: "r-4",
    filenamePattern: "Hr_*.qvd",
    upstreamKind: "postgres" as const,
    upstreamConfig: { server: "pg.example.com", database: "hr", table: "people" },
    notes: null,
    createdBy: null,
    createdAt: new Date("2026-01-01"),
    updatedAt: new Date("2026-01-01"),
    lastStatus: "ok" as const,
    lastMessage: null,
    lastCheckedAt: null,
    lastDurationMs: null,
  },
  {
    id: "r-5",
    filenamePattern: "Missing_*.qvd",
    upstreamKind: "csv" as const,
    upstreamConfig: { filePath: "/mnt/share/missing.csv" },
    notes: null,
    createdBy: null,
    createdAt: new Date("2026-01-01"),
    updatedAt: new Date("2026-01-01"),
    lastStatus: "ok" as const,
    lastMessage: null,
    lastCheckedAt: null,
    lastDurationMs: null,
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  mocks.user = ADMIN;
  mocks.listQvdRegistry.mockResolvedValue(ENTRIES);
  mocks.recordRegistryProbeResults.mockResolvedValue(undefined);
  mocks.appendRegistryProbeHistory.mockResolvedValue(undefined);
  mocks.appendAuditLog.mockResolvedValue("audit-id");
  mocks.getQvdRegistryEntry.mockResolvedValue(ENTRIES[0]);
  mocks.findJobsAffectedByRegistryEntry.mockResolvedValue([]);
  mocks.countRecentConversionRequeues.mockResolvedValue(0);
  mocks.requeueJobsForRegistryEntry.mockResolvedValue({ requeued: [], skipped: [] });
  mocks.listJobsWithUnconfirmedQvdInventory.mockResolvedValue([]);
  mocks.probeRegistry.mockResolvedValue([
    { id: "r-1", status: "ok", message: "wh.example.com:1433 reachable", durationMs: 12 },
    { id: "r-2", status: "ok", message: "file exists", durationMs: 3 },
    { id: "r-3", status: "not_supported", message: "ODBC not supported in this build — verify manually", durationMs: 0 },
    { id: "r-4", status: "unreachable", message: "pg.example.com:5432 ECONNREFUSED", durationMs: 42 },
    { id: "r-5", status: "table_missing", message: "ENOENT", durationMs: 1 },
  ]);
});

describe("POST /api/admin/qvd-registry/:id/requeue-affected", () => {
  it("writes all per-job rows and the summary through one audited transaction", async () => {
    mocks.findJobsAffectedByRegistryEntry.mockResolvedValue([
      { jobId: "j-1", jobName: "one", status: "completed" },
      { jobId: "j-2", jobName: "two", status: "failed" },
    ]);
    mocks.requeueJobsForRegistryEntry.mockResolvedValue({
      requeued: [{ id: "j-1" }, { id: "j-2" }],
      skipped: [],
    });

    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/r-1/requeue-affected")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ priority: "high" });

    expect(res.status).toBe(200);
    const storageMod = await import("../storage");
    expect((storageMod.storage as any).runAuditedMutation).toHaveBeenCalledTimes(1);
    expect(mocks.requeueJobsForRegistryEntry).toHaveBeenCalledWith({
      jobIds: ["j-1", "j-2"],
      priority: "high",
    });
    expect(mocks.appendAuditLog.mock.calls.map(([audit]) => audit.action)).toEqual([
      "conversion_requeued",
      "conversion_requeued",
      "conversion_requeue_evaluated",
    ]);
  });

  it("keeps the existing summary-only audit for a zero-requeue evaluation", async () => {
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/r-1/requeue-affected")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({});

    expect(res.status).toBe(200);
    expect(res.body.requeuedCount).toBe(0);
    expect(mocks.appendAuditLog).toHaveBeenCalledTimes(1);
    expect(mocks.appendAuditLog.mock.calls[0][0]).toMatchObject({
      action: "conversion_requeue_evaluated",
      details: { requested: 0, requeued: 0 },
    });
  });
});

describe("POST /api/admin/qvd-registry/validate", () => {
  it("401 when unauthenticated", async () => {
    mocks.user = null;
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/validate")
      .set("X-Requested-With", "XMLHttpRequest");
    expect(res.status).toBe(401);
    expect(mocks.probeRegistry).not.toHaveBeenCalled();
    expect(mocks.appendAuditLog).not.toHaveBeenCalled();
    expect(mocks.recordRegistryProbeResults).not.toHaveBeenCalled();
  });

  it("403 when authenticated as analyst (admin-only)", async () => {
    mocks.user = ANALYST;
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/validate")
      .set("X-Requested-With", "XMLHttpRequest");
    expect(res.status).toBe(403);
    expect(mocks.probeRegistry).not.toHaveBeenCalled();
    expect(mocks.appendAuditLog).not.toHaveBeenCalled();
  });

  it("403 when authenticated as viewer (admin-only)", async () => {
    mocks.user = VIEWER;
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/validate")
      .set("X-Requested-With", "XMLHttpRequest");
    expect(res.status).toBe(403);
    expect(mocks.probeRegistry).not.toHaveBeenCalled();
    expect(mocks.appendAuditLog).not.toHaveBeenCalled();
  });

  it("403 when X-Requested-With is missing (CSRF guard)", async () => {
    const res = await request(buildApp()).post("/api/admin/qvd-registry/validate");
    expect(res.status).toBe(403);
    expect(res.body.error).toMatch(/csrf/i);
    expect(mocks.probeRegistry).not.toHaveBeenCalled();
    expect(mocks.appendAuditLog).not.toHaveBeenCalled();
  });

  it("200 admin happy path: aggregated summary + enriched per-row results + newlyBroken", async () => {
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/validate")
      .set("X-Requested-With", "XMLHttpRequest");

    expect(res.status).toBe(200);
    expect(res.body).toEqual(
      expect.objectContaining({
        checkedAt: expect.any(String),
        summary: { ok: 2, unreachable: 1, table_missing: 1, not_supported: 1, error: 0 },
        // Task #413: split counts ride alongside the raw status summary.
        // The probe mock claims no verification, so both ok rows land in
        // reachableOnly — never fabricated up into signedIn.
        verificationSummary: { signedIn: 0, reachableOnly: 2, failed: 2, notSupported: 1 },
        results: expect.any(Array),
        newlyBroken: expect.any(Array),
      }),
    );
    expect(new Date(res.body.checkedAt).toISOString()).toBe(res.body.checkedAt);

    expect(res.body.results).toHaveLength(5);
    expect(res.body.results[0]).toEqual({
      id: "r-1",
      filenamePattern: "Sales_*.qvd",
      // Task #417 — dir pin rides along so drift surfaces can tell
      // same-named mappings apart (null for unpinned rows).
      sourceDirPath: null,
      upstreamKind: "sql_server",
      status: "ok",
      message: "wh.example.com:1433 reachable",
      durationMs: 12,
      checkedAt: res.body.checkedAt,
      // Task #413: server-computed five-word display — an ok probe with
      // no verification claim renders "Reachable only", not a green.
      display: expect.objectContaining({
        key: "reachable_only",
        label: "Reachable only",
        severity: "caution",
      }),
    });
    for (const row of res.body.results) {
      expect(row.checkedAt).toBe(res.body.checkedAt);
    }

    // newlyBroken: r-4 (was ok → unreachable) and r-5 (was ok → table_missing).
    // r-3 (not_supported) is excluded by design.
    expect(res.body.newlyBroken).toHaveLength(2);
    const brokenIds = res.body.newlyBroken.map((r: any) => r.id).sort();
    expect(brokenIds).toEqual(["r-4", "r-5"]);

    expect(mocks.listQvdRegistry).toHaveBeenCalledTimes(1);
    expect(mocks.probeRegistry).toHaveBeenCalledTimes(1);
    expect(mocks.probeRegistry).toHaveBeenCalledWith(ENTRIES, expect.objectContaining({
      dbProbe: expect.any(Function),
      getCredentials: expect.any(Function),
    }));
    // Persisted snapshot — one call with one entry per row.
    expect(mocks.recordRegistryProbeResults).toHaveBeenCalledTimes(1);
    expect(mocks.recordRegistryProbeResults.mock.calls[0][0]).toHaveLength(5);
    const storageMod = await import("../storage");
    expect((storageMod.storage as any).runAuditedMutation).toHaveBeenCalledTimes(1);
  });

  it("writes a qvd_registry_validated audit row tagged manual + a drift audit when newly broken", async () => {
    await request(buildApp())
      .post("/api/admin/qvd-registry/validate")
      .set("X-Requested-With", "XMLHttpRequest");

    const validateCall = mocks.appendAuditLog.mock.calls.find(
      (c) => c[0].action === "qvd_registry_validated",
    );
    expect(validateCall).toBeTruthy();
    expect(validateCall![0]).toEqual(
      expect.objectContaining({
        action: "qvd_registry_validated",
        userId: "u-admin",
        username: "alice",
        jobId: null,
        details: {
          count: 5,
          summary: { ok: 2, unreachable: 1, table_missing: 1, not_supported: 1, error: 0 },
          trigger: "manual",
        },
      }),
    );

    const driftCall = mocks.appendAuditLog.mock.calls.find(
      (c) => c[0].action === "qvd_registry_drift_detected",
    );
    expect(driftCall).toBeTruthy();
    expect(driftCall![0].details).toMatchObject({
      trigger: "manual",
      count: 2,
      truncated: false,
    });
    expect(driftCall![0].details.rows).toHaveLength(2);
    expect(JSON.stringify(driftCall![0].details.rows)).not.toContain("ECONNREFUSED");
    expect(JSON.stringify(driftCall![0].details.rows)).not.toContain("ENOENT");
  });

  it("does NOT emit drift audit when nothing is newly broken", async () => {
    mocks.probeRegistry.mockResolvedValue(
      ENTRIES.map((e) => ({ id: e.id, status: "ok" as const, message: "ok", durationMs: 1 })),
    );
    await request(buildApp())
      .post("/api/admin/qvd-registry/validate")
      .set("X-Requested-With", "XMLHttpRequest");

    const driftCall = mocks.appendAuditLog.mock.calls.find(
      (c) => c[0].action === "qvd_registry_drift_detected",
    );
    expect(driftCall).toBeFalsy();
    const validateCall = mocks.appendAuditLog.mock.calls.find(
      (c) => c[0].action === "qvd_registry_validated",
    );
    expect(validateCall).toBeTruthy();
  });

  it("empty registry: probes nothing, returns zeroed summary, still audits", async () => {
    mocks.listQvdRegistry.mockResolvedValue([]);
    mocks.probeRegistry.mockResolvedValue([]);
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/validate")
      .set("X-Requested-With", "XMLHttpRequest");

    expect(res.status).toBe(200);
    expect(res.body.results).toEqual([]);
    expect(res.body.newlyBroken).toEqual([]);
    expect(res.body.summary).toEqual({
      ok: 0,
      unreachable: 0,
      table_missing: 0,
      not_supported: 0,
      error: 0,
    });
    // Empty registry short-circuits before probing, but still enters the
    // combined seam so its mandatory validate audit uses production's
    // single transaction boundary.
    expect(mocks.probeRegistry).not.toHaveBeenCalled();
    expect(mocks.recordRegistryProbeResults).toHaveBeenCalledWith([]);
    expect(mocks.appendAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "qvd_registry_validated",
        details: { count: 0, summary: expect.objectContaining({ ok: 0 }), trigger: "manual" },
      }),
    );
  });
});
