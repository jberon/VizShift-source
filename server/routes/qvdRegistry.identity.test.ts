/**
 * Task #417 — composite QVD identity at the route boundary.
 *
 * The registry unique index is (pattern, dir-pin, hash-pin). These tests
 * pin the route-level behavior around it:
 *   - create: same pattern + same pins → friendly 409 IDENTITY_CONFLICT;
 *     same pattern + DIFFERENT pins → allowed (that's the feature).
 *   - update: the RESULTING identity (undefined = keep, null = clear) is
 *     checked against every other row, excluding the row being edited.
 *   - accept: the suggestion's mined dir rides into the registry payload
 *     by default; overrides can replace or clear it.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import express, { type Request, type Response, type NextFunction } from "express";
import request from "supertest";

process.env.SESSION_SECRET = process.env.SESSION_SECRET ?? "x".repeat(32);

const mocks = vi.hoisted(() => ({
  listQvdRegistry: vi.fn(),
  createQvdRegistryEntry: vi.fn(),
  getQvdRegistryEntry: vi.fn(),
  updateQvdRegistryEntry: vi.fn(),
  deleteQvdRegistryEntry: vi.fn(),
  dismissPendingRebindSuggestionsForRegistry: vi.fn(),
  getQvdRegistrySuggestion: vi.fn(),
  acceptQvdRegistrySuggestion: vi.fn(),
  getRebindSuggestion: vi.fn(),
  markRebindSuggestion: vi.fn(),
  appendAuditLog: vi.fn(),
  user: null as null | { id: string; username: string; role: "admin" | "analyst" | "viewer" },
}));

vi.mock("../storage", () => ({
  storage: {
    listQvdRegistry: mocks.listQvdRegistry,
    createQvdRegistryEntry: mocks.createQvdRegistryEntry,
    getQvdRegistryEntry: mocks.getQvdRegistryEntry,
    updateQvdRegistryEntry: mocks.updateQvdRegistryEntry,
    dismissPendingRebindSuggestionsForRegistry: mocks.dismissPendingRebindSuggestionsForRegistry,
    getQvdRegistrySuggestion: mocks.getQvdRegistrySuggestion,
    acceptQvdRegistrySuggestion: mocks.acceptQvdRegistrySuggestion,
    markQvdRegistrySuggestion: vi.fn(),
    listQvdRegistrySuggestions: vi.fn().mockResolvedValue([]),
    getRebindSuggestion: mocks.getRebindSuggestion,
    markRebindSuggestion: mocks.markRebindSuggestion,
    recordRegistryProbeResults: vi.fn(),
    appendRegistryProbeHistory: vi.fn(),
    listRegistryProbeHistory: vi.fn(),
    bulkUpsertQvdRegistry: vi.fn(),
    deleteQvdRegistryEntry: mocks.deleteQvdRegistryEntry,
    getAppSetting: vi.fn().mockResolvedValue(undefined),
    setAppSetting: vi.fn(),
    deleteAppSetting: vi.fn(),
    listQvdProbeCredentials: vi.fn().mockResolvedValue([]),
    getQvdProbeCredential: vi.fn().mockResolvedValue(undefined),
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

/** A registry row as listQvdRegistry returns it. */
function row(over: Record<string, unknown> = {}) {
  return {
    id: "r-1",
    filenamePattern: "Sales.qvd",
    upstreamKind: "sql_server" as const,
    upstreamConfig: { server: "wh", database: "EDW", table: "fact_sales" },
    sourceDirPath: null as string | null,
    contentSha256: null as string | null,
    notes: null,
    createdBy: null,
    createdAt: new Date("2026-01-01"),
    updatedAt: new Date("2026-01-01"),
    lastStatus: null,
    lastMessage: null,
    lastCheckedAt: null,
    lastDurationMs: null,
    ...over,
  };
}

const VALID_BODY = {
  filenamePattern: "Sales.qvd",
  upstreamKind: "sql_server",
  upstreamConfig: { server: "wh", database: "EDW", table: "fact_sales" },
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.user = ADMIN;
  mocks.listQvdRegistry.mockResolvedValue([]);
  mocks.dismissPendingRebindSuggestionsForRegistry.mockResolvedValue(0);
  mocks.deleteQvdRegistryEntry.mockResolvedValue(true);
});

describe("DELETE /api/admin/qvd-registry/:id — affected-row race evidence", () => {
  it("audits and succeeds only when the DELETE affected a row", async () => {
    mocks.getQvdRegistryEntry.mockResolvedValue(row());
    mocks.deleteQvdRegistryEntry.mockResolvedValue(true);
    const res = await request(buildApp())
      .delete("/api/admin/qvd-registry/r-1")
      .set("X-Requested-With", "XMLHttpRequest");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    expect(mocks.appendAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        details: expect.objectContaining({ op: "delete", id: "r-1" }),
      }),
    );
  });

  it("returns 404 and emits no audit when a concurrent delete wins", async () => {
    mocks.getQvdRegistryEntry.mockResolvedValue(row());
    mocks.deleteQvdRegistryEntry.mockResolvedValue(false);
    const res = await request(buildApp())
      .delete("/api/admin/qvd-registry/r-1")
      .set("X-Requested-With", "XMLHttpRequest");
    expect(res.status).toBe(404);
    expect(mocks.deleteQvdRegistryEntry).toHaveBeenCalledWith("r-1");
    expect(mocks.appendAuditLog).not.toHaveBeenCalled();
  });

  it("returns 404 without executing DELETE or audit for a missing row", async () => {
    mocks.getQvdRegistryEntry.mockResolvedValue(undefined);
    const res = await request(buildApp())
      .delete("/api/admin/qvd-registry/missing")
      .set("X-Requested-With", "XMLHttpRequest");
    expect(res.status).toBe(404);
    expect(mocks.deleteQvdRegistryEntry).not.toHaveBeenCalled();
    expect(mocks.appendAuditLog).not.toHaveBeenCalled();
  });
});

describe("POST /api/admin/qvd-registry — identity conflicts", () => {
  it("409 IDENTITY_CONFLICT when pattern + pins match an existing row (case/spelling-insensitively)", async () => {
    mocks.listQvdRegistry.mockResolvedValue([
      row({ sourceDirPath: "Finance\\Out\\" }),
    ]);
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ ...VALID_BODY, filenamePattern: "SALES.QVD", sourceDirPath: "finance/out" });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("IDENTITY_CONFLICT");
    expect(mocks.createQvdRegistryEntry).not.toHaveBeenCalled();
  });

  it("same pattern with a DIFFERENT dir pin is allowed — two origins coexist", async () => {
    mocks.listQvdRegistry.mockResolvedValue([row({ sourceDirPath: "finance/out" })]);
    mocks.createQvdRegistryEntry.mockResolvedValue(
      row({ id: "r-new", sourceDirPath: "marketing/out" }),
    );
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ ...VALID_BODY, sourceDirPath: "marketing/out" });
    expect(res.status).toBe(201);
    expect(mocks.createQvdRegistryEntry).toHaveBeenCalledWith(
      expect.objectContaining({ sourceDirPath: "marketing/out" }),
    );
    // Audit trail must carry the pin — identity review depends on it.
    const audit = mocks.appendAuditLog.mock.calls[0][0];
    expect(audit.details).toMatchObject({ op: "create", dirPin: "marketing/out" });
  });

  it("dirless create against a dirless row is still a conflict (legacy behavior preserved)", async () => {
    mocks.listQvdRegistry.mockResolvedValue([row()]);
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry")
      .set("X-Requested-With", "XMLHttpRequest")
      .send(VALID_BODY);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("IDENTITY_CONFLICT");
  });

  it("rejects a dir pin containing wildcards", async () => {
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ ...VALID_BODY, sourceDirPath: "finance/*/out" });
    expect(res.status).toBe(400);
    expect(mocks.createQvdRegistryEntry).not.toHaveBeenCalled();
  });

  it("rejects a malformed fingerprint pin", async () => {
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ ...VALID_BODY, contentSha256: "not-a-sha" });
    expect(res.status).toBe(400);
    expect(mocks.createQvdRegistryEntry).not.toHaveBeenCalled();
  });

  it("rejects a filename pattern containing line controls (M comment injection)", async () => {
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ ...VALID_BODY, filenamePattern: "Sales\r\nEvil = 1,.qvd" });
    expect(res.status).toBe(400);
    expect(mocks.createQvdRegistryEntry).not.toHaveBeenCalled();
  });

  it("rejects a dir pin containing line controls (M comment injection)", async () => {
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ ...VALID_BODY, sourceDirPath: "finance\nEvil = 1," });
    expect(res.status).toBe(400);
    expect(mocks.createQvdRegistryEntry).not.toHaveBeenCalled();
  });
});

describe("PUT /api/admin/qvd-registry/:id — resulting-identity conflicts", () => {
  it("409 when clearing a dir pin collides with an existing dirless row", async () => {
    const editing = row({ id: "r-2", sourceDirPath: "finance/out" });
    mocks.getQvdRegistryEntry.mockResolvedValue(editing);
    mocks.listQvdRegistry.mockResolvedValue([row({ id: "r-1" }), editing]);
    const res = await request(buildApp())
      .put("/api/admin/qvd-registry/r-2")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ sourceDirPath: null });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("IDENTITY_CONFLICT");
    expect(mocks.updateQvdRegistryEntry).not.toHaveBeenCalled();
  });

  it("keeping its own identity does NOT self-conflict (row excluded from the check)", async () => {
    const editing = row({ id: "r-2", sourceDirPath: "finance/out" });
    mocks.getQvdRegistryEntry.mockResolvedValue(editing);
    mocks.listQvdRegistry.mockResolvedValue([editing]);
    mocks.updateQvdRegistryEntry.mockResolvedValue({ ...editing, notes: "edited" });
    const res = await request(buildApp())
      .put("/api/admin/qvd-registry/r-2")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ notes: "edited" });
    expect(res.status).toBe(200);
    expect(mocks.updateQvdRegistryEntry).toHaveBeenCalled();
  });
});

describe("PUT /api/admin/qvd-registry/:id — merged-state config validation (Task #468 review fix)", () => {
  it("400 on a kind-only flip whose retained config is invalid for the new kind", async () => {
    // sql_server row; patch flips kind to rest but keeps the SQL config —
    // the row that WOULD result has no url and must never be persisted
    // (the emitter would bind tables to an empty endpoint).
    mocks.getQvdRegistryEntry.mockResolvedValue(row());
    const res = await request(buildApp())
      .put("/api/admin/qvd-registry/r-1")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ upstreamKind: "rest" });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/rest requires 'url'/);
    expect(mocks.updateQvdRegistryEntry).not.toHaveBeenCalled();
  });

  it("400 on a config-only patch that is invalid for the row's existing kind", async () => {
    const restRow = row({
      upstreamKind: "rest",
      upstreamConfig: { url: "https://api.example.org/v1/sales" },
    });
    mocks.getQvdRegistryEntry.mockResolvedValue(restRow);
    const res = await request(buildApp())
      .put("/api/admin/qvd-registry/r-1")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ upstreamConfig: { url: "https://svc:hunter2@api.example.org/v1" } });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/never stored/);
    expect(mocks.updateQvdRegistryEntry).not.toHaveBeenCalled();
  });

  it("kind flip WITH a matching valid config still succeeds", async () => {
    const editing = row();
    mocks.getQvdRegistryEntry.mockResolvedValue(editing);
    mocks.listQvdRegistry.mockResolvedValue([editing]);
    mocks.updateQvdRegistryEntry.mockResolvedValue({
      ...editing,
      upstreamKind: "rest",
      upstreamConfig: { url: "https://api.example.org/v1/sales" },
    });
    const res = await request(buildApp())
      .put("/api/admin/qvd-registry/r-1")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        upstreamKind: "rest",
        upstreamConfig: { url: "https://api.example.org/v1/sales" },
      });
    expect(res.status).toBe(200);
    expect(mocks.updateQvdRegistryEntry).toHaveBeenCalled();
  });

  it("notes-only patches skip config validation (legacy rows stay annotatable)", async () => {
    // A row whose stored config predates a tightened rule must still accept
    // unrelated edits — only patches touching kind/config re-validate.
    const legacy = row({
      upstreamKind: "rest",
      upstreamConfig: { url: "https://api.example.org/v1?api_key=grandfathered" },
    });
    mocks.getQvdRegistryEntry.mockResolvedValue(legacy);
    mocks.listQvdRegistry.mockResolvedValue([legacy]);
    mocks.updateQvdRegistryEntry.mockResolvedValue({ ...legacy, notes: "annotated" });
    const res = await request(buildApp())
      .put("/api/admin/qvd-registry/r-1")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ notes: "annotated" });
    expect(res.status).toBe(200);
    expect(mocks.updateQvdRegistryEntry).toHaveBeenCalled();
  });
});

describe("POST /api/admin/qvd-registry/suggestions/:id/accept — pin threading", () => {
  const suggestion = {
    id: "s-1",
    filenamePattern: "Sales.qvd",
    upstreamKind: "sql_server" as const,
    upstreamConfig: { server: "wh", database: "EDW", table: "fact_sales" },
    sourceDirPath: "lib://store/out",
    sourceJobId: "job-9",
    sourceLine: 12,
    confidence: "high" as const,
    signature: "a".repeat(64),
    status: "pending" as const,
    reviewedBy: null,
    reviewedAt: null,
    createdAt: new Date("2026-08-01"),
  };

  beforeEach(() => {
    mocks.getQvdRegistrySuggestion.mockResolvedValue(suggestion);
    mocks.acceptQvdRegistrySuggestion.mockResolvedValue({
      suggestion: { ...suggestion, status: "accepted" },
      entryId: "r-new",
    });
  });

  it("defaults the dir pin from the suggestion's mined directory", async () => {
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/suggestions/s-1/accept")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({});
    expect(res.status).toBe(201);
    const args = mocks.acceptQvdRegistrySuggestion.mock.calls[0][0];
    expect(args.payload.sourceDirPath).toBe("lib://store/out");
    expect(args.payload.contentSha256 ?? null).toBeNull();
  });

  it("an explicit null override CLEARS the mined dir pin", async () => {
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/suggestions/s-1/accept")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ sourceDirPath: null });
    expect(res.status).toBe(201);
    const args = mocks.acceptQvdRegistrySuggestion.mock.calls[0][0];
    expect(args.payload.sourceDirPath ?? null).toBeNull();
  });

  it("an override replaces the mined dir pin and can add a fingerprint pin", async () => {
    const sha = "b".repeat(64);
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/suggestions/s-1/accept")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ sourceDirPath: "finance/out", contentSha256: sha.toUpperCase() });
    expect(res.status).toBe(201);
    const args = mocks.acceptQvdRegistrySuggestion.mock.calls[0][0];
    expect(args.payload.sourceDirPath).toBe("finance/out");
    expect(args.payload.contentSha256).toBe(sha);
  });

  it.each([
    ["an array", []],
    ["an oversized field", { notes: "x".repeat(2001) }],
    ["an invalid nested field", { upstreamConfig: { headerNames: ["ok", 42] } }],
    ["an unknown field", { bogus: true }],
  ])("rejects %s before suggestion promotion", async (_label, body) => {
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/suggestions/s-1/accept")
      .set("X-Requested-With", "XMLHttpRequest")
      .set("Content-Type", "application/json")
      .send(body);
    expect(res.status).toBe(400);
    expect(mocks.getQvdRegistrySuggestion).not.toHaveBeenCalled();
    expect(mocks.acceptQvdRegistrySuggestion).not.toHaveBeenCalled();
  });
});

describe("POST /api/admin/qvd-registry/rebind-suggestions/:id/accept — provider candidate validation", () => {
  const pendingRebind = {
    id: "rb-1",
    registryId: "r-1",
    candidateTable: "safe_table",
    candidateSchema: "dbo",
    score: 0.99,
    confidence: "high",
    status: "pending",
  };

  it.each([
    ["a table containing a newline", { candidateTable: "safe\nEvil = 1," }],
    ["a schema containing a control character", { candidateSchema: "dbo\u0000evil" }],
    ["an oversized table", { candidateTable: "x".repeat(257) }],
    ["a wrong-type table", { candidateTable: ["malicious"] }],
    ["a wrong-type schema", { candidateSchema: { malicious: true } }],
  ])("rejects %s before mutation or audit", async (_label, candidate) => {
    mocks.getRebindSuggestion.mockResolvedValue({ ...pendingRebind, ...candidate });
    mocks.getQvdRegistryEntry.mockResolvedValue(row());

    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/rebind-suggestions/rb-1/accept")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({});

    expect(res.status).toBe(400);
    expect(mocks.markRebindSuggestion).not.toHaveBeenCalled();
    expect(mocks.updateQvdRegistryEntry).not.toHaveBeenCalled();
    expect(mocks.appendAuditLog).not.toHaveBeenCalled();
  });
});
