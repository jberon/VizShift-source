/**
 * Task #469 — route tests for /api/admin/fabric-movement.
 * Storage / audit / auth / Fabric API are mocked; the movement store's
 * config + credential paths run REAL against an in-memory app_settings
 * map (secretCrypto replaced by a reversible fake). Per-mapping movement
 * STATE is faked over `mocks.items` with the same claim/CAS contracts the
 * real fabric_movement_items table enforces — the genuine DB semantics
 * (PK claim, lease takeover, versioned CAS) are proven against real
 * databases in ../services/fabricMovementStore.integration.test.ts and
 * its MSSQL twin.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import express, { type Request, type Response, type NextFunction } from "express";
import request from "supertest";

process.env.SESSION_SECRET = process.env.SESSION_SECRET ?? "x".repeat(32);

const mocks = vi.hoisted(() => ({
  appSettings: new Map<string, string>(),
  items: new Map<string, { state: Record<string, unknown> | null; version: number }>(),
  listQvdRegistry: vi.fn(),
  getQvdRegistryEntry: vi.fn(),
  getConversionJobs: vi.fn(),
  listQvdInventoryReviewFacts: vi.fn(),
  createAuditLog: vi.fn(),
  appendAuditLog: vi.fn(),
  getAuditLogs: vi.fn(),
  /** Task #493 — movement_phi_acks stand-in keyed by mappingId. */
  phiAcks: new Map<string, Record<string, unknown>>(),
  user: null as null | { id: string; username: string; role: "admin" | "analyst" | "viewer" },
  /** When true the store fake reports CAS retry exhaustion ("conflict"). */
  casConflict: false,
  fabric: {
    acquireFabricApiToken: vi.fn(),
    createCopyJobItem: vi.fn(),
    listCopyJobItems: vi.fn(),
    listWorkspaceItems: vi.fn(),
    runCopyJobOnDemand: vi.fn(),
    getJobInstance: vi.fn(),
    getCopyJobSourceBinding: vi.fn(),
    getLakehouseSqlEndpoint: vi.fn(),
  },
  /** Task #491 — countFabricTableRows stand-in (fabricSqlCount module). */
  countRows: vi.fn(),
  /** Task #506 — describeFabricTableColumns stand-in (same module). */
  landedColumns: vi.fn(),
}));

vi.mock("../storage", () => ({
  storage: {
    listQvdRegistry: mocks.listQvdRegistry,
    getQvdRegistryEntry: mocks.getQvdRegistryEntry,
    getConversionJobs: mocks.getConversionJobs,
    listQvdInventoryReviewFacts: mocks.listQvdInventoryReviewFacts,
    createAuditLog: mocks.createAuditLog,
    getAuditLogs: mocks.getAuditLogs,
    getAppSetting: vi.fn(async (key: string) => {
      const value = mocks.appSettings.get(key);
      return value === undefined
        ? undefined
        : { key, value, updatedAt: new Date(), updatedBy: null };
    }),
    setAppSetting: vi.fn(async (key: string, value: string) => {
      mocks.appSettings.set(key, value);
    }),
    deleteAppSetting: vi.fn(async (key: string) => {
      mocks.appSettings.delete(key);
    }),
  },
}));

vi.mock("../audit/chain", () => ({
  appendAuditLog: mocks.appendAuditLog,
}));

// Reversible fake crypto: keeps the store's undecryptable-row branch testable.
vi.mock("../services/secretCrypto", () => ({
  encryptSecret: (plaintext: string) => `enc:${plaintext}`,
  decryptSecret: (payload: string) => {
    if (!payload.startsWith("enc:")) throw new Error("cannot decrypt");
    return payload.slice(4);
  },
}));

vi.mock("../services/fabricApi", async (importOriginal) => {
  const original = await importOriginal<typeof import("../services/fabricApi")>();
  return {
    ...original,
    acquireFabricApiToken: mocks.fabric.acquireFabricApiToken,
    createCopyJobItem: mocks.fabric.createCopyJobItem,
    listCopyJobItems: mocks.fabric.listCopyJobItems,
    listWorkspaceItems: mocks.fabric.listWorkspaceItems,
    runCopyJobOnDemand: mocks.fabric.runCopyJobOnDemand,
    getJobInstance: mocks.fabric.getJobInstance,
    getCopyJobSourceBinding: mocks.fabric.getCopyJobSourceBinding,
    getLakehouseSqlEndpoint: mocks.fabric.getLakehouseSqlEndpoint,
  };
});

// Task #491 — the TDS row-count primitive is unit-tested on its own
// (fabricSqlCount.test.ts); here it is scripted per test. splitSuggestedTable
// stays REAL so the route's schema/table derivation is genuinely exercised.
vi.mock("../services/fabricSqlCount", async (importOriginal) => {
  const original = await importOriginal<typeof import("../services/fabricSqlCount")>();
  return {
    ...original,
    countFabricTableRows: mocks.countRows,
    describeFabricTableColumns: mocks.landedColumns,
  };
});

// State functions are faked with the SAME contracts the table-backed
// store enforces (PK claim admits one creator; versioned CAS computes
// against fresh state). Real DB semantics live in the integration suites.
vi.mock("../services/fabricMovementStore", async (importOriginal) => {
  const original = await importOriginal<typeof import("../services/fabricMovementStore")>();
  return {
    ...original,
    getMovementState: async () => {
      const out: Record<string, unknown> = {};
      for (const [k, row] of mocks.items) if (row.state) out[k] = row.state;
      return out;
    },
    getMovementItem: async (mappingId: string) => {
      const row = mocks.items.get(mappingId);
      return row ? { state: row.state, pendingClaim: row.state === null } : null;
    },
    claimMovementItem: async (mappingId: string) => {
      const row = mocks.items.get(mappingId);
      if (row) {
        return row.state
          ? {
              claimed: false,
              reason: "exists",
              itemId: (row.state as { itemId?: string }).itemId ?? "(unrecorded)",
            }
          : { claimed: false, reason: "in_progress" };
      }
      mocks.items.set(mappingId, { state: null, version: 0 });
      return { claimed: true, claimVersion: 0 };
    },
    completeMovementClaim: async (
      mappingId: string,
      claimVersion: number,
      state: Record<string, unknown>,
    ) => {
      const row = mocks.items.get(mappingId);
      if (!row || row.state !== null || row.version !== claimVersion) {
        throw new original.MovementStateConflictError("claim taken over");
      }
      mocks.items.set(mappingId, { state, version: claimVersion + 1 });
    },
    releaseMovementClaim: async (mappingId: string, claimVersion: number) => {
      const row = mocks.items.get(mappingId);
      if (row && row.state === null && row.version === claimVersion) {
        mocks.items.delete(mappingId);
      }
    },
    casPatchMovementState: async (
      mappingId: string,
      compute: (cur: Record<string, unknown>) => Record<string, unknown> | null,
    ) => {
      const row = mocks.items.get(mappingId);
      if (!row || row.state === null) return { ok: false, reason: "not_found" };
      if (mocks.casConflict) return { ok: false, reason: "conflict" };
      const prev = row.state;
      const patch = compute(prev);
      if (patch === null) return { ok: true, written: false, state: prev, prev };
      const next = { ...prev, ...patch };
      mocks.items.set(mappingId, { state: next, version: row.version + 1 });
      return { ok: true, written: true, state: next, prev };
    },
    // Task #493 — PHI ack rows, keyed by mappingId (PK semantics).
    getMovementPhiAck: async (mappingId: string) => mocks.phiAcks.get(mappingId) ?? null,
    listMovementPhiAcks: async () => {
      const out = new Map<string, Record<string, unknown>>();
      for (const [k, v] of mocks.phiAcks) out.set(k, v);
      return out;
    },
    upsertMovementPhiAck: async (args: {
      mappingId: string;
      signature: string;
      acknowledgedBy: string | null;
      acknowledgedByUserId: string | null;
      triggers: unknown[];
      note: string | null;
    }) => {
      const record = { ...args, acknowledgedAt: new Date().toISOString() };
      mocks.phiAcks.set(args.mappingId, record);
      return record;
    },
    deleteMovementPhiAck: async (mappingId: string) => {
      mocks.phiAcks.delete(mappingId);
    },
  };
});

vi.mock("../middleware/auth", () => ({
  getEffectiveUser: (req: Request) => (req as any).user ?? null,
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
      if (order[u.role] < order[minRole]) return res.status(403).json({ error: "Forbidden" });
      next();
    },
  requireRole:
    (..._roles: string[]) =>
    (_req: Request, _res: Response, next: NextFunction) =>
      next(),
}));

import { registerFabricMovementRoutes } from "./fabricMovement";
import { csrfProtection } from "../middleware/csrf";
import {
  MOVEMENT_CONFIG_KEY,
  MOVEMENT_CREDENTIAL_KEY,
  CLAIM_LEASE_MS,
} from "../services/fabricMovementStore";
import {
  invalidateLandingFactsCache,
  landingFactsForEntries,
  SYSTEM_SCOPE,
} from "../services/fabricMovementRuntime";
import { LANDING_FACTS_VERSION_KEY } from "../storage/landingFactsVersion";
import {
  movementDisplayName,
  MOVEMENT_UNVERIFIABLE_REASON_LABELS,
  MOVEMENT_PHI_LIMITS_NOTE,
  MOVEMENT_THROTTLED_RESULT_SENTENCE,
} from "@shared/fabricMovement";
import { resetPolicyForTest } from "../services/phiPolicyStore";
import {
  invalidateMovementPhiCache,
  MOVEMENT_PHI_ERROR_TEXT,
} from "../services/movementPhiGate";
import {
  TOKEN_TIMEOUT_MS,
  VERIFY_COUNT_TIMEOUT_MS,
  BULK_TIME_BUDGET_MS,
  MIN_BULK_CALL_TIMEOUT_MS,
} from "./fabricMovement";
import { clearFabricTokenCache } from "../services/fabricTokenCache";
import {
  DEFAULT_FABRIC_TIMEOUT_MS,
  DEFAULT_LRO_BUDGET_MS,
  DEFAULT_LIST_BUDGET_MS,
} from "../services/fabricApi";

function buildApp() {
  const app = express();
  app.use(express.json({ limit: "2mb" }));
  app.use(csrfProtection);
  registerFabricMovementRoutes(app);
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    res.status(500).json({ error: err.message });
  });
  return app;
}

const ADMIN = { id: "u-1", username: "root", role: "admin" as const };
const ANALYST = { id: "u-2", username: "alice", role: "analyst" as const };

const WS = "11111111-2222-3333-4444-555555555555";

function sqlEntry(overrides: Record<string, unknown> = {}) {
  return {
    id: "reg-1",
    filenamePattern: "sales_*.qvd",
    upstreamKind: "sql_server",
    upstreamConfig: { server: "corp-sql01.example.org", database: "EDW", schema: "dbo", table: "fact_sales" },
    sourceDirPath: null,
    contentSha256: null,
    notes: null,
    lastStatus: null,
    lastMessage: null,
    lastCheckedAt: null,
    lastVerification: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function seedConfig(enabled = true) {
  mocks.appSettings.set(
    MOVEMENT_CONFIG_KEY,
    JSON.stringify({ workspaceId: WS, lakehouseId: null, enabled }),
  );
}

function seedCredential() {
  mocks.appSettings.set(
    MOVEMENT_CREDENTIAL_KEY,
    `enc:${JSON.stringify({ authMode: "client_secret", tenantId: "t", clientId: "c", clientSecret: "s3cr3t-value" })}`,
  );
}

function seedItemState(state: Record<string, unknown>) {
  mocks.items.set("reg-1", { state, version: 1 });
}

const put = (app: express.Express, url: string) =>
  request(app).put(url).set("X-Requested-With", "XMLHttpRequest");
const post = (app: express.Express, url: string) =>
  request(app).post(url).set("X-Requested-With", "XMLHttpRequest");
const del = (app: express.Express, url: string) =>
  request(app).delete(url).set("X-Requested-With", "XMLHttpRequest");

beforeEach(() => {
  vi.clearAllMocks();
  // Task #492 — the status route reuses Entra tokens via an in-process
  // cache; a token cached by one test would mask the next test's token
  // mock, so every test starts cold.
  clearFabricTokenCache();
  // Task #493 — the movement policy and PHI snapshot both cache in-module;
  // a verdict cached by one test must never leak into the next.
  resetPolicyForTest();
  invalidateMovementPhiCache();
  // Task #504 — the landing-facts memo is process-global and validated by
  // the app_settings version token. Tests swap getConversionJobs fixtures
  // without bumping any token, so every test must start with a cold memo.
  invalidateLandingFactsCache();
  mocks.appSettings.clear();
  mocks.items.clear();
  mocks.phiAcks.clear();
  mocks.getAuditLogs.mockResolvedValue([]);
  mocks.user = ADMIN;
  mocks.casConflict = false;
  mocks.listQvdRegistry.mockResolvedValue([sqlEntry()]);
  mocks.getQvdRegistryEntry.mockResolvedValue(sqlEntry());
  mocks.getConversionJobs.mockResolvedValue([]);
  mocks.listQvdInventoryReviewFacts.mockResolvedValue([]);
  mocks.createAuditLog.mockResolvedValue(undefined);
  mocks.appendAuditLog.mockResolvedValue("audit-id");
  mocks.fabric.acquireFabricApiToken.mockResolvedValue({ token: "tok" });
  // Adopt-by-name lookup runs before every create; default = nothing to adopt.
  mocks.fabric.listCopyJobItems.mockResolvedValue({ ok: true, items: [] });
  // Access-check probe default: workspace reachable.
  mocks.fabric.listWorkspaceItems.mockResolvedValue({ ok: true });
  // Task #491 verification defaults: endpoint resolvable, count matches the fixture header.
  mocks.fabric.getLakehouseSqlEndpoint.mockResolvedValue({
    ok: true,
    endpoint: {
      host: "lh-ep.datawarehouse.fabric.microsoft.com",
      database: "PilotLakehouse",
      provisioningStatus: "Success",
    },
  });
  mocks.countRows.mockResolvedValue({ ok: true, rows: 123456 });
  // Task #506 default: landed columns match the fixture's dataTypeMapping
  // (ClaimID → Int64 → bigint family).
  mocks.landedColumns.mockResolvedValue({
    ok: true,
    columns: [{ name: "ClaimID", sqlType: "bigint" }],
  });
});

describe("GET /api/admin/fabric-movement", () => {
  it("401 unauthenticated, 403 analyst", async () => {
    const app = buildApp();
    mocks.user = null;
    expect((await request(app).get("/api/admin/fabric-movement")).status).toBe(401);
    mocks.user = ANALYST;
    expect((await request(app).get("/api/admin/fabric-movement")).status).toBe(403);
  });

  it("returns config, credential summary (no secret material), and per-mapping verdicts", async () => {
    seedConfig();
    seedCredential();
    seedItemState({ itemId: "item-1", displayName: "n", workspaceId: WS, createdAt: "t", sourceBinding: "unbound" });
    const app = buildApp();
    const res = await request(app).get("/api/admin/fabric-movement");
    expect(res.status).toBe(200);
    expect(res.body.liveModeReady).toBe(true);
    expect(res.body.credential.hasClientSecret).toBe(true);
    expect(JSON.stringify(res.body)).not.toContain("s3cr3t-value");
    expect(res.body.mappings).toHaveLength(1);
    expect(res.body.mappings[0].support.status).toBe("supported");
    expect(res.body.mappings[0].state.itemId).toBe("item-1");
  });

  it("flags an undecryptable credential row instead of hiding it", async () => {
    mocks.appSettings.set(MOVEMENT_CREDENTIAL_KEY, "garbage-envelope");
    const app = buildApp();
    const res = await request(app).get("/api/admin/fabric-movement");
    expect(res.status).toBe(200);
    expect(res.body.credential.undecryptable).toBe(true);
  });

  it("Task #500 — landing freshness is assessed server-side from persisted facts and sent per mapping", async () => {
    seedConfig();
    seedCredential();
    // landingJob(): converted copy stamped "2026-07-01 04:12:00" (QVD
    // header UTC-no-suffix form) with 123456 header rows, matching reg-1.
    mocks.getConversionJobs.mockResolvedValue([landingJob()]);
    const base = {
      itemId: "item-1",
      displayName: "n",
      workspaceId: WS,
      createdAt: "t",
      sourceBinding: "unknown",
      lastRun: { jobInstanceId: "ji-1", status: "Completed", startedAt: "t" },
    };
    const app = buildApp();

    // Arrival verified BEFORE the copy timestamp → the source moved on.
    seedItemState({
      ...base,
      verification: {
        verdict: "verified",
        basis: "row_count_parity",
        jobInstanceId: "ji-1",
        checkedAt: "2026-06-30T00:00:00.000Z",
        expectedRows: 123456,
        countedRows: 123456,
      },
    });
    let res = await request(app).get("/api/admin/fabric-movement");
    expect(res.status).toBe(200);
    expect(res.body.mappings[0].freshness).toMatchObject({
      verdict: "stale",
      staleBasis: "source_newer",
      sourceCopyTimestamp: "2026-07-01 04:12:00",
      lastVerifiedAt: "2026-06-30T00:00:00.000Z",
    });
    expect(res.body.mappings[0].freshness.note).toContain("2026-07-01 04:12:00");

    // Verified AFTER the copy, counts equal, no cadence imported → honest
    // unknown with the last-verified age — never a fabricated verdict.
    seedItemState({
      ...base,
      verification: {
        verdict: "verified",
        basis: "row_count_parity",
        jobInstanceId: "ji-1",
        checkedAt: "2026-07-02T00:00:00.000Z",
        expectedRows: 123456,
        countedRows: 123456,
      },
    });
    res = await request(app).get("/api/admin/fabric-movement");
    expect(res.body.mappings[0].freshness).toMatchObject({
      verdict: "unknown",
      unknownReason: "no_cadence",
    });

    // Completed but never verified → unknown/never_verified.
    seedItemState({ ...base });
    res = await request(app).get("/api/admin/fabric-movement");
    expect(res.body.mappings[0].freshness).toMatchObject({
      verdict: "unknown",
      unknownReason: "never_verified",
    });

    // No run recorded → nothing to assess; null, not a guess.
    seedItemState({
      itemId: "item-1",
      displayName: "n",
      workspaceId: WS,
      createdAt: "t",
      sourceBinding: "unknown",
    });
    res = await request(app).get("/api/admin/fabric-movement");
    expect(res.body.mappings[0].freshness).toBeNull();
  });

  it("Task #500 — a failed landing-facts read degrades to freshness null, never an assessment", async () => {
    seedConfig();
    seedCredential();
    // Same completed+verified state that yields STALE when the facts are
    // readable (see the scenario above) — but the jobs read fails here.
    seedItemState({
      itemId: "item-1",
      displayName: "n",
      workspaceId: WS,
      createdAt: "t",
      sourceBinding: "unknown",
      lastRun: { jobInstanceId: "ji-1", status: "Completed", startedAt: "t" },
      verification: {
        verdict: "verified",
        basis: "row_count_parity",
        jobInstanceId: "ji-1",
        checkedAt: "2026-06-30T00:00:00.000Z",
        expectedRows: 123456,
        countedRows: 123456,
      },
    });
    mocks.getConversionJobs.mockRejectedValue(new Error("jobs table unavailable"));
    const res = await request(buildApp()).get("/api/admin/fabric-movement");
    expect(res.status).toBe(200);
    // NOT "stale" (the facts were unreadable, so staleness is unknowable)
    // and NOT "unknown/no_cadence" (whose note claims "No newer source
    // copy is recorded" — a fabricated negative during an IO failure).
    // Simply not assessed.
    for (const m of res.body.mappings) expect(m.freshness).toBeNull();
    // The rest of the page still serves.
    expect(res.body.config).toBeTruthy();
    expect(res.body.mappings[0].state).toBeTruthy();
  });
});

describe("GET /api/admin/fabric-movement/export", () => {
  it("analyst can download; response is an audited attachment with honest totals", async () => {
    mocks.user = ANALYST;
    mocks.listQvdRegistry.mockResolvedValue([sqlEntry(), sqlEntry({ id: "reg-2", filenamePattern: "x_*.qvd", upstreamKind: "unknown_kind" })]);
    const app = buildApp();
    const res = await request(app).get("/api/admin/fabric-movement/export");
    expect(res.status).toBe(200);
    expect(res.headers["content-disposition"]).toContain("fabric_movement_definitions.json");
    const bundle = JSON.parse(res.text);
    expect(bundle.totals).toEqual({ mappings: 2, supported: 1, notApplicable: 0, unsupported: 1 });
    expect(bundle.definitions[0].landing.note).toContain("No landing evidence");
    expect(mocks.createAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "file_downloaded",
        details: expect.objectContaining({ op: "movement_definitions_json" }),
      }),
    );
  });
});

describe("PUT /api/admin/fabric-movement/config", () => {
  it("rejects a non-GUID workspace id", async () => {
    const app = buildApp();
    const res = await put(app, "/api/admin/fabric-movement/config").send({ workspaceId: "not-a-guid", enabled: true });
    expect(res.status).toBe(400);
  });

  it("saves and audits movement_config_updated", async () => {
    const app = buildApp();
    const res = await put(app, "/api/admin/fabric-movement/config").send({ workspaceId: WS, enabled: true });
    expect(res.status).toBe(200);
    expect(JSON.parse(mocks.appSettings.get(MOVEMENT_CONFIG_KEY)!)).toEqual({
      workspaceId: WS,
      lakehouseId: null,
      enabled: true,
    });
    expect(mocks.appendAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "qvd_registry_changed",
        details: expect.objectContaining({ op: "movement_config_updated", workspaceId: WS }),
      }),
    );
  });

  it("403 for analyst", async () => {
    mocks.user = ANALYST;
    const app = buildApp();
    const res = await put(app, "/api/admin/fabric-movement/config").send({ workspaceId: WS, enabled: true });
    expect(res.status).toBe(403);
  });
});

describe("PUT/DELETE /api/admin/fabric-movement/credential", () => {
  it("rejects incomplete client_secret payloads", async () => {
    const app = buildApp();
    const res = await put(app, "/api/admin/fabric-movement/credential").send({ authMode: "client_secret", tenantId: "t" });
    expect(res.status).toBe(400);
  });

  it("stores encrypted, echoes a summary only, audits metadata only", async () => {
    const app = buildApp();
    const res = await put(app, "/api/admin/fabric-movement/credential").send({
      authMode: "client_secret",
      tenantId: "tenant-1",
      clientId: "client-1",
      clientSecret: "super-secret-value",
    });
    expect(res.status).toBe(200);
    expect(res.body.credential.hasClientSecret).toBe(true);
    expect(JSON.stringify(res.body)).not.toContain("super-secret-value");
    expect(mocks.appSettings.get(MOVEMENT_CREDENTIAL_KEY)!.startsWith("enc:")).toBe(true);
    const auditDetails = mocks.appendAuditLog.mock.calls[0][0].details;
    expect(auditDetails.op).toBe("movement_credential_stored");
    expect(JSON.stringify(auditDetails)).not.toContain("super-secret-value");
  });

  it("delete removes the row and audits", async () => {
    seedCredential();
    const app = buildApp();
    const res = await del(app, "/api/admin/fabric-movement/credential");
    expect(res.status).toBe(200);
    expect(mocks.appSettings.has(MOVEMENT_CREDENTIAL_KEY)).toBe(false);
    expect(mocks.appendAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ details: { op: "movement_credential_deleted" } }),
    );
  });
});

// Task #484 — pre-create workspace-access check. The properties under
// test: read-only (no create attempted), honest about what a pass proves
// (Viewer suffices to list, so the note must disclose the Contributor
// limit), classified failures carry the specific fix, and every check —
// pass or fail — lands on the audit chain as movement_access_checked.
describe("POST /api/admin/fabric-movement/check-access", () => {
  const CHECK = "/api/admin/fabric-movement/check-access";

  it("409 when no workspace is configured — nothing to check against", async () => {
    seedCredential();
    const app = buildApp();
    const res = await post(app, CHECK);
    expect(res.status).toBe(409);
    expect(res.body.error).toContain("workspace");
    expect(mocks.fabric.listWorkspaceItems).not.toHaveBeenCalled();
  });

  it("409 when no credential is stored", async () => {
    seedConfig();
    const app = buildApp();
    const res = await post(app, CHECK);
    expect(res.status).toBe(409);
    expect(res.body.error).toContain("credential");
    expect(mocks.fabric.listWorkspaceItems).not.toHaveBeenCalled();
  });

  it("403 for analysts — admin surface", async () => {
    mocks.user = ANALYST;
    const app = buildApp();
    expect((await post(app, CHECK)).status).toBe(403);
  });

  it("green path: lists items with the stored SP, note discloses the Viewer/Contributor limit, audited", async () => {
    seedConfig();
    seedCredential();
    const app = buildApp();
    const res = await post(app, CHECK);
    expect(res.status).toBe(200);
    expect(res.body.result.status).toBe("ok");
    expect(res.body.result.workspaceId).toBe(WS);
    // The green verdict must say what listing CANNOT prove — a Viewer-only
    // grant passes this check and still fails Create (runbook M-1).
    expect(res.body.result.note).toContain("Viewer");
    expect(res.body.result.note).toContain("Contributor");
    expect(mocks.fabric.listWorkspaceItems).toHaveBeenCalledWith(
      expect.objectContaining({ token: "tok", workspaceId: WS }),
    );
    // Non-destructive: no create, no state row.
    expect(mocks.fabric.createCopyJobItem).not.toHaveBeenCalled();
    expect(mocks.items.size).toBe(0);
    expect(mocks.appendAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "qvd_registry_changed",
        details: expect.objectContaining({
          op: "movement_access_checked",
          outcome: "ok",
          workspaceId: WS,
        }),
      }),
    );
  });

  it("runs with live mode DISABLED — the check is what an admin does BEFORE enabling", async () => {
    seedConfig(false);
    seedCredential();
    const app = buildApp();
    const res = await post(app, CHECK);
    expect(res.status).toBe(200);
    expect(res.body.result.status).toBe("ok");
  });

  it("Fabric 401 → tenant_setting classification naming the exact switch (runbook M-4)", async () => {
    seedConfig();
    seedCredential();
    mocks.fabric.listWorkspaceItems.mockResolvedValue({
      ok: false,
      status: 401,
      error: "Fabric API 401 — PowerBINotAuthorizedException: caller not authorized",
    });
    const app = buildApp();
    const res = await post(app, CHECK);
    expect(res.status).toBe(200); // the CHECK executed; the verdict rides in result
    expect(res.body.result.status).toBe("failed");
    expect(res.body.result.classification).toBe("tenant_setting");
    expect(res.body.result.guidance).toContain("Service principals can use Fabric APIs");
    // Verbatim Fabric error survives alongside the diagnosis.
    expect(res.body.result.detail).toContain("PowerBINotAuthorizedException");
    expect(mocks.appendAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        details: expect.objectContaining({
          op: "movement_access_checked",
          outcome: "failed",
          classification: "tenant_setting",
        }),
      }),
    );
  });

  it("Fabric 403 → permissions classification prescribing Contributor (no-role case)", async () => {
    seedConfig();
    seedCredential();
    mocks.fabric.listWorkspaceItems.mockResolvedValue({
      ok: false,
      status: 403,
      error: "Fabric API 403 — UnauthorizedAccess: denied",
    });
    const app = buildApp();
    const res = await post(app, CHECK);
    expect(res.body.result.classification).toBe("permissions");
    expect(res.body.result.guidance).toContain("Contributor");
    expect(res.body.result.guidance).toContain("Viewer");
  });

  it("Fabric 404 → permissions classification covering wrong-GUID-or-hidden honestly", async () => {
    seedConfig();
    seedCredential();
    mocks.fabric.listWorkspaceItems.mockResolvedValue({
      ok: false,
      status: 404,
      error: "Fabric API 404 — WorkspaceNotFound: gone",
    });
    const app = buildApp();
    const res = await post(app, CHECK);
    expect(res.body.result.classification).toBe("permissions");
    expect(res.body.result.guidance).toContain("workspace ID");
  });

  it("Entra token failure → auth classification; Fabric is never called", async () => {
    seedConfig();
    seedCredential();
    mocks.fabric.acquireFabricApiToken.mockResolvedValue({
      error: "entra_token_failed: AADSTS7000215 invalid client secret",
    });
    const app = buildApp();
    const res = await post(app, CHECK);
    expect(res.body.result.status).toBe("failed");
    expect(res.body.result.classification).toBe("auth");
    expect(res.body.result.detail).toContain("AADSTS7000215");
    expect(mocks.fabric.listWorkspaceItems).not.toHaveBeenCalled();
  });

  it("transport loss → unreachable classification (network, not permissions)", async () => {
    seedConfig();
    seedCredential();
    mocks.fabric.listWorkspaceItems.mockResolvedValue({
      ok: false,
      error: "fabric_unreachable: getaddrinfo ENOTFOUND api.fabric.microsoft.com",
    });
    const app = buildApp();
    const res = await post(app, CHECK);
    expect(res.body.result.classification).toBe("unreachable");
    expect(res.body.result.guidance).toContain("api.fabric.microsoft.com");
  });

  it("a failed audit append degrades to a loud warning, not a 5xx", async () => {
    seedConfig();
    seedCredential();
    mocks.appendAuditLog.mockRejectedValue(new Error("audit chain unavailable"));
    const app = buildApp();
    const res = await post(app, CHECK);
    expect(res.status).toBe(200);
    expect(res.body.result.status).toBe("ok");
    expect(res.body.auditWarning).toContain("audit");
  });
});

describe("POST /api/admin/fabric-movement/items", () => {
  it("409 when live mode is not configured (export-only floor stays available)", async () => {
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items").send({ mappingId: "reg-1" });
    expect(res.status).toBe(409);
    expect(res.body.error).toContain("not configured");
  });

  it("409 for unsupported kinds", async () => {
    seedConfig();
    seedCredential();
    mocks.getQvdRegistryEntry.mockResolvedValue(sqlEntry({ upstreamKind: "unknown_kind" }));
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items").send({ mappingId: "reg-1" });
    expect(res.status).toBe(409);
  });

  it("409 when an item already exists", async () => {
    seedConfig();
    seedCredential();
    seedItemState({ itemId: "item-existing", displayName: "n", workspaceId: WS, createdAt: "t", sourceBinding: "unknown" });
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items").send({ mappingId: "reg-1" });
    expect(res.status).toBe(409);
    expect(res.body.error).toContain("item-existing");
  });

  it("concurrent create requests produce exactly one Fabric item (durable claim)", async () => {
    seedConfig();
    seedCredential();
    // Hold the Fabric create open until BOTH requests are in flight, so
    // without the claim-before-create guard both would pass the "already
    // exists" check and create duplicate items. The claim (a PK INSERT in
    // the real store) admits exactly one creator BEFORE any Fabric call.
    let release!: (v: { ok: true; itemId: string }) => void;
    const gate = new Promise<{ ok: true; itemId: string }>((r) => (release = r));
    mocks.fabric.createCopyJobItem.mockImplementation(() => gate);
    const app = buildApp();
    const p1 = post(app, "/api/admin/fabric-movement/items")
      .send({ mappingId: "reg-1" })
      .then((r) => r);
    const p2 = post(app, "/api/admin/fabric-movement/items")
      .send({ mappingId: "reg-1" })
      .then((r) => r);
    await new Promise((r) => setTimeout(r, 25));
    release({ ok: true, itemId: "item-once" });
    const [r1, r2] = await Promise.all([p1, p2]);
    expect([r1.status, r2.status].sort()).toEqual([201, 409]);
    expect(mocks.fabric.createCopyJobItem).toHaveBeenCalledTimes(1);
    const rec = mocks.items.get("reg-1")!.state as { itemId: string };
    expect(rec.itemId).toBe("item-once");
  });

  it("creates with the minimal documented content, stores state, audits", async () => {
    seedConfig();
    seedCredential();
    mocks.fabric.createCopyJobItem.mockResolvedValue({ ok: true, itemId: "item-9" });
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items").send({ mappingId: "reg-1" });
    expect(res.status).toBe(201);
    expect(res.body.state.itemId).toBe("item-9");
    // "unknown" until a getDefinition read-back succeeds — the tri-state
    // is a verification result, never an assertion made at create time.
    expect(res.body.state.sourceBinding).toBe("unknown");
    const callArgs = mocks.fabric.createCopyJobItem.mock.calls[0][0];
    expect(callArgs.contentJson).toEqual({ properties: { jobMode: "Batch" }, activities: [] });
    expect(callArgs.workspaceId).toBe(WS);
    const rec = mocks.items.get("reg-1")!.state as { itemId: string };
    expect(rec.itemId).toBe("item-9");
    expect(mocks.appendAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        details: expect.objectContaining({ op: "movement_item_created", itemId: "item-9" }),
      }),
    );
  });

  it("Entra/Fabric failures surface as 502 with the real error", async () => {
    seedConfig();
    seedCredential();
    mocks.fabric.acquireFabricApiToken.mockResolvedValue({ error: "entra_token_failed: AADSTS700016" });
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items").send({ mappingId: "reg-1" });
    expect(res.status).toBe(502);
    expect(res.body.error).toContain("AADSTS700016");
  });

  it("a definitive Fabric rejection releases the claim (mapping can be retried at once)", async () => {
    seedConfig();
    seedCredential();
    mocks.fabric.createCopyJobItem.mockResolvedValue({
      ok: false,
      error: "Fabric API 403 — InsufficientPrivileges: nope",
    });
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items").send({ mappingId: "reg-1" });
    expect(res.status).toBe(502);
    expect(res.body.error).toContain("InsufficientPrivileges");
    // Claim released — no placeholder row survives a definitive failure.
    expect(mocks.items.has("reg-1")).toBe(false);
  });

  it("an outcome-unknown create failure KEEPS the claim — no immediate duplicate-inviting retry", async () => {
    seedConfig();
    seedCredential();
    mocks.fabric.createCopyJobItem.mockResolvedValue({
      ok: false,
      error: "fabric_unreachable: socket hang up",
      indeterminate: true,
    });
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items").send({ mappingId: "reg-1" });
    expect(res.status).toBe(502);
    expect(res.body.error).toContain("outcome is unknown");
    expect(res.body.error).toContain("reserved");
    // The placeholder claim survives: Fabric may have created the item, so
    // the mapping stays reserved until the lease expires, and the retry
    // path recovers via adopt-by-name instead of creating a duplicate.
    const row = mocks.items.get("reg-1");
    expect(row).toBeDefined();
    expect(row!.state).toBeNull();
    // A second create while the claim is held is refused, not duplicated.
    const again = await post(app, "/api/admin/fabric-movement/items").send({ mappingId: "reg-1" });
    expect(again.status).toBe(409);
    expect(mocks.fabric.createCopyJobItem).toHaveBeenCalledTimes(1);
  });

  it("adopts an existing item with this mapping's deterministic name instead of creating a duplicate", async () => {
    seedConfig();
    seedCredential();
    const name = movementDisplayName("sales_*.qvd", "reg-1");
    mocks.fabric.listCopyJobItems.mockResolvedValue({
      ok: true,
      items: [
        { id: "item-other", displayName: "VizShift movement — sales_*.qvd [vs-reg-9999]" },
        { id: "item-orphan", displayName: name },
      ],
    });
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items").send({ mappingId: "reg-1" });
    expect(res.status).toBe(201);
    expect(res.body.state.itemId).toBe("item-orphan");
    expect(res.body.state.adopted).toBe(true);
    expect(res.body.note).toContain("adopted");
    // No second Fabric item is created for a recovered orphan.
    expect(mocks.fabric.createCopyJobItem).not.toHaveBeenCalled();
    expect(mocks.appendAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        details: expect.objectContaining({
          op: "movement_item_created",
          itemId: "item-orphan",
          adopted: true,
        }),
      }),
    );
  });

  it("a failed adopt-lookup releases the claim and surfaces the error (no side effect was attempted)", async () => {
    seedConfig();
    seedCredential();
    mocks.fabric.listCopyJobItems.mockResolvedValue({
      ok: false,
      error: "Fabric API 500 — InternalError: boom",
    });
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items").send({ mappingId: "reg-1" });
    expect(res.status).toBe(502);
    expect(res.body.error).toContain("InternalError");
    expect(mocks.items.has("reg-1")).toBe(false);
    expect(mocks.fabric.createCopyJobItem).not.toHaveBeenCalled();
  });

  // Task #484 — the create path itself explains access failures instead of
  // leaving a bare Fabric status line for the admin to decode.
  it("create-403 after a successful adopt-lookup appends the Viewer→Contributor hint (runbook M-1)", async () => {
    seedConfig();
    seedCredential();
    mocks.fabric.createCopyJobItem.mockResolvedValue({
      ok: false,
      error: "Fabric API 403 — InsufficientPrivileges: Access denied",
      status: 403,
    });
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items").send({ mappingId: "reg-1" });
    expect(res.status).toBe(502);
    // Verbatim Fabric error survives…
    expect(res.body.error).toContain("InsufficientPrivileges");
    // …with the read-worked-write-refused diagnosis and the specific fix.
    expect(res.body.error).toContain("READ");
    expect(res.body.error).toContain("Contributor");
    // Definitive rejection → claim released, retryable immediately.
    expect(mocks.items.has("reg-1")).toBe(false);
  });

  it("an adopt-lookup rejected 401 carries the tenant-setting guidance appended to the verbatim error", async () => {
    seedConfig();
    seedCredential();
    mocks.fabric.listCopyJobItems.mockResolvedValue({
      ok: false,
      status: 401,
      error: "Fabric API 401 — no error body returned",
    });
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items").send({ mappingId: "reg-1" });
    expect(res.status).toBe(502);
    expect(res.body.error).toContain("Fabric API 401");
    expect(res.body.error).toContain("Service principals can use Fabric APIs");
    expect(mocks.items.has("reg-1")).toBe(false);
    expect(mocks.fabric.createCopyJobItem).not.toHaveBeenCalled();
  });

  it("INVARIANT: the claim lease outlives the create path's summed client-side time bounds", () => {
    // Lease takeover assumes the original claimant can no longer be
    // mid-create. Every call on the create path is individually bounded,
    // so if their worst-case sum stays under the lease, a takeover can
    // never overlap a still-live create request (the reviewed
    // double-create interleaving). If a Fabric timeout grows, grow
    // CLAIM_LEASE_MS with it — this test is the tripwire.
    const worstCaseCreatePathMs =
      TOKEN_TIMEOUT_MS + // Entra token
      DEFAULT_LIST_BUDGET_MS + // adopt-by-name lookup — WHOLE-lookup budget, every page included
      DEFAULT_FABRIC_TIMEOUT_MS + // create POST
      DEFAULT_LRO_BUDGET_MS + // LRO polling budget
      DEFAULT_FABRIC_TIMEOUT_MS; // operation result fetch
    // ≥1.5x margin absorbs scheduling delays between the bounded calls.
    expect(CLAIM_LEASE_MS).toBeGreaterThanOrEqual(worstCaseCreatePathMs * 1.5);
  });

  it("a failed audit append degrades to a loud warning — never a 5xx that hides the created item", async () => {
    seedConfig();
    seedCredential();
    mocks.fabric.createCopyJobItem.mockResolvedValue({ ok: true, itemId: "item-9" });
    mocks.appendAuditLog.mockRejectedValue(new Error("audit chain unavailable"));
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items").send({ mappingId: "reg-1" });
    expect(res.status).toBe(201);
    expect(res.body.state.itemId).toBe("item-9");
    expect(res.body.auditWarning).toContain("audit");
    // State is still persisted — the audit gap is disclosed, not silent.
    const rec = mocks.items.get("reg-1")!.state as { itemId: string };
    expect(rec.itemId).toBe("item-9");
  });
});

describe("POST /api/admin/fabric-movement/items/:mappingId/run", () => {
  it("409 without an item", async () => {
    seedConfig();
    seedCredential();
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items/reg-1/run");
    expect(res.status).toBe(409);
  });

  it("stores the job instance id and audits movement_run_started", async () => {
    seedConfig();
    seedCredential();
    seedItemState({ itemId: "item-1", displayName: "n", workspaceId: WS, createdAt: "t", sourceBinding: "bound" });
    mocks.fabric.runCopyJobOnDemand.mockResolvedValue({ ok: true, jobInstanceId: "ji-7", location: "loc" });
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items/reg-1/run");
    expect(res.status).toBe(202);
    expect(res.body.jobInstanceId).toBe("ji-7");
    expect(res.body.note).toContain("nothing counts as moved");
    const rec = mocks.items.get("reg-1")!.state as { lastRun: { jobInstanceId: string } };
    expect(rec.lastRun.jobInstanceId).toBe("ji-7");
    expect(mocks.appendAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        details: expect.objectContaining({ op: "movement_run_started", jobInstanceId: "ji-7" }),
      }),
    );
  });

  it("Fabric rejection surfaces as 502 verbatim", async () => {
    seedConfig();
    seedCredential();
    seedItemState({ itemId: "item-1", displayName: "n", workspaceId: WS, createdAt: "t", sourceBinding: "bound" });
    mocks.fabric.runCopyJobOnDemand.mockResolvedValue({ ok: false, error: "Fabric API 403 — InsufficientPrivileges: nope" });
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items/reg-1/run");
    expect(res.status).toBe(502);
    expect(res.body.error).toContain("InsufficientPrivileges");
  });
});

describe("POST /api/admin/fabric-movement/items/:mappingId/status", () => {
  const baseItem = {
    itemId: "item-1",
    displayName: "n",
    workspaceId: WS,
    createdAt: "t",
    sourceBinding: "unbound",
    lastRun: { jobInstanceId: "ji-7", status: "InProgress", startedAt: "2026-08-22T01:00:00Z" },
  };

  it("audits movement_run_status_changed exactly once on a transition", async () => {
    seedCredential();
    seedItemState(baseItem);
    mocks.fabric.getCopyJobSourceBinding.mockResolvedValue({ ok: true, binding: "unknown", basis: "definition_modified" });
    mocks.fabric.getJobInstance.mockResolvedValue({
      ok: true,
      instance: { status: "Completed", rawStatus: "Completed", endTimeUtc: "2026-08-22T01:09:00Z" },
    });
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items/reg-1/status");
    expect(res.status).toBe(200);
    expect(res.body.state.lastRun.status).toBe("Completed");
    // The read-back proved only that the definition changed — never "bound".
    expect(res.body.state.sourceBinding).toBe("unknown");
    expect(res.body.state.bindingBasis).toBe("definition_modified");
    const statusAudits = mocks.appendAuditLog.mock.calls.filter(
      (c) => c[0].details.op === "movement_run_status_changed",
    );
    expect(statusAudits).toHaveLength(1);
    expect(statusAudits[0][0].details.from).toBe("InProgress");
    expect(statusAudits[0][0].details.to).toBe("Completed");
  });

  it("concurrent polls audit one transition, not two (fresh-state CAS)", async () => {
    seedCredential();
    seedItemState(baseItem);
    mocks.fabric.getCopyJobSourceBinding.mockResolvedValue({ ok: true, binding: "unknown", basis: "definition_modified" });
    mocks.fabric.getJobInstance.mockResolvedValue({
      ok: true,
      instance: { status: "Completed", rawStatus: "Completed" },
    });
    const app = buildApp();
    const p1 = post(app, "/api/admin/fabric-movement/items/reg-1/status").then((r) => r);
    const p2 = post(app, "/api/admin/fabric-movement/items/reg-1/status").then((r) => r);
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    // The CAS compute of whichever poll writes second runs against the
    // already-persisted Completed status and finds no transition left to
    // claim — so only one movement_run_status_changed lands.
    expect(
      mocks.appendAuditLog.mock.calls.filter((c) => c[0].details.op === "movement_run_status_changed"),
    ).toHaveLength(1);
  });

  it("a no-change poll does not audit", async () => {
    seedCredential();
    seedItemState(baseItem);
    mocks.fabric.getCopyJobSourceBinding.mockResolvedValue({ ok: true, binding: "unbound", basis: "definition_minimal" });
    mocks.fabric.getJobInstance.mockResolvedValue({
      ok: true,
      instance: { status: "InProgress", rawStatus: "InProgress" },
    });
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items/reg-1/status");
    expect(res.status).toBe(200);
    expect(
      mocks.appendAuditLog.mock.calls.filter((c) => c[0].details.op === "movement_run_status_changed"),
    ).toHaveLength(0);
  });

  it("a failed binding read is surfaced but never downgrades stored state", async () => {
    seedCredential();
    seedItemState({ ...baseItem, sourceBinding: "bound", lastRun: undefined });
    mocks.fabric.getCopyJobSourceBinding.mockResolvedValue({ ok: false, error: "Fabric API 500 — boom" });
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items/reg-1/status");
    expect(res.status).toBe(200);
    expect(res.body.bindingCheckError).toContain("boom");
    expect(res.body.state.sourceBinding).toBe("bound");
  });

  it("run-poll failure is a 502 with Microsoft's error intact", async () => {
    seedCredential();
    seedItemState(baseItem);
    mocks.fabric.getCopyJobSourceBinding.mockResolvedValue({ ok: true, binding: "unknown", basis: "definition_modified" });
    mocks.fabric.getJobInstance.mockResolvedValue({ ok: false, error: "Fabric API 404 — JobInstanceNotFound: gone" });
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items/reg-1/status");
    expect(res.status).toBe(502);
    expect(res.body.error).toContain("JobInstanceNotFound");
  });

  it("Task #492 — statusOnly skips the definition read; polls reuse the Entra token", async () => {
    seedCredential();
    seedItemState(baseItem);
    mocks.fabric.getJobInstance.mockResolvedValue({
      ok: true,
      instance: { status: "InProgress", rawStatus: "InProgress" },
    });
    const app = buildApp();
    const r1 = await post(app, "/api/admin/fabric-movement/items/reg-1/status").send({ statusOnly: true });
    const r2 = await post(app, "/api/admin/fabric-movement/items/reg-1/status").send({ statusOnly: true });
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    // No binding read on either poll — that is the whole point of the flag.
    expect(mocks.fabric.getCopyJobSourceBinding).not.toHaveBeenCalled();
    // Two polls, ONE token mint (the second reused the cache).
    expect(mocks.fabric.acquireFabricApiToken).toHaveBeenCalledTimes(1);
    // Binding fields untouched by a statusOnly poll.
    expect(r2.body.state.sourceBinding).toBe("unbound");

    // A full (manual) refresh still does the definition read.
    mocks.fabric.getCopyJobSourceBinding.mockResolvedValue({
      ok: true,
      binding: "unbound",
      basis: "definition_minimal",
    });
    const r3 = await post(app, "/api/admin/fabric-movement/items/reg-1/status");
    expect(r3.status).toBe(200);
    expect(mocks.fabric.getCopyJobSourceBinding).toHaveBeenCalledTimes(1);
  });
});

// Task #488 gap fill — the concurrency-edge responses the earlier suites
// never pinned: every "lost a race" path must stay HONEST (name what
// Fabric-side fact exists) and use the exact operator wording the admin
// UI surfaces.
describe("concurrency-edge honesty (create/run/status)", () => {
  const baseItem = {
    itemId: "item-1",
    displayName: "n",
    workspaceId: WS,
    createdAt: "t",
    sourceBinding: "unbound",
    lastRun: { jobInstanceId: "ji-A", status: "InProgress", startedAt: "2026-08-22T01:00:00Z" },
  };

  it("run against a mid-create placeholder says 'still being created', not 'create it first'", async () => {
    seedConfig();
    seedCredential();
    mocks.items.set("reg-1", { state: null, version: 0 }); // claim placeholder
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items/reg-1/run");
    expect(res.status).toBe(409);
    expect(res.body.error).toContain("still being created — refresh in a moment");
  });

  it("status against a mid-create placeholder gets the same wording", async () => {
    seedCredential();
    mocks.items.set("reg-1", { state: null, version: 0 });
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items/reg-1/status");
    expect(res.status).toBe(409);
    expect(res.body.error).toContain("still being created — refresh in a moment");
  });

  it("Fabric-accepted run that loses the local stamp race: 202 + stateWarning, and movement_run_started is STILL audited", async () => {
    seedConfig();
    seedCredential();
    seedItemState({ ...baseItem, lastRun: undefined });
    mocks.fabric.runCopyJobOnDemand.mockImplementation(async () => {
      // Registry row deleted (mapping removed) between the guard read and
      // the stamp — the run is already a Fabric-side fact by then.
      mocks.items.delete("reg-1");
      return { ok: true, jobInstanceId: "ji-9", location: "https://api.fabric.microsoft.com/x" };
    });
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items/reg-1/run");
    expect(res.status).toBe(202);
    expect(res.body.jobInstanceId).toBe("ji-9");
    expect(res.body.stateWarning).toContain("lost a concurrent-update race");
    // The run happened in Fabric — the audit row records it regardless.
    const started = mocks.appendAuditLog.mock.calls.filter(
      (c) => c[0].details.op === "movement_run_started",
    );
    expect(started).toHaveLength(1);
    expect(started[0][0].details.jobInstanceId).toBe("ji-9");
  });

  it("a DIFFERENT in-flight run recorded meanwhile is never clobbered: 202 + 'audited only' warning, tracked run survives", async () => {
    seedConfig();
    seedCredential();
    seedItemState({ ...baseItem, lastRun: undefined });
    mocks.fabric.runCopyJobOnDemand.mockImplementation(async () => {
      // A bulk pass / second admin recorded ji-B while Fabric was still
      // accepting THIS request's run — overwriting it would orphan the
      // durable follow target the server-side follower relies on.
      seedItemState({
        ...baseItem,
        lastRun: { jobInstanceId: "ji-B", status: "InProgress", startedAt: "2026-08-22T02:00:00Z" },
      });
      return { ok: true, jobInstanceId: "ji-C", location: "https://api.fabric.microsoft.com/x" };
    });
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items/reg-1/run");
    expect(res.status).toBe(202);
    expect(res.body.jobInstanceId).toBe("ji-C");
    expect(res.body.stateWarning).toContain("audited only");
    // The tracked run is still ji-B — the follower keeps its target.
    const kept = mocks.items.get("reg-1")!.state as {
      lastRun?: { jobInstanceId?: string };
    };
    expect(kept.lastRun?.jobInstanceId).toBe("ji-B");
    // The accepted run is still a Fabric-side fact on the audit chain.
    const started = mocks.appendAuditLog.mock.calls.filter(
      (c) => c[0].details.op === "movement_run_started",
    );
    expect(started.some((c) => c[0].details.jobInstanceId === "ji-C")).toBe(true);
  });

  it("create whose claim is taken over mid-flight names the created item id and the duplicate check", async () => {
    seedConfig();
    seedCredential();
    mocks.fabric.createCopyJobItem.mockImplementation(async () => {
      // Lease takeover while this create was stalled: version moved on.
      mocks.items.set("reg-1", { state: null, version: 5 });
      return { ok: true, itemId: "item-orphan" };
    });
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items").send({ mappingId: "reg-1" });
    expect(res.status).toBe(502);
    expect(res.body.error).toContain("item-orphan");
    expect(res.body.error).toContain("could not be recorded");
    expect(res.body.error).toContain("duplicate items");
  });

  it("status whose row disappears mid-refresh: 409 'record disappeared — reload the page'", async () => {
    seedCredential();
    seedItemState(baseItem);
    mocks.fabric.getCopyJobSourceBinding.mockImplementation(async () => {
      mocks.items.delete("reg-1"); // mapping deleted while we were refreshing
      return { ok: true, binding: "unbound", basis: "definition_minimal" };
    });
    mocks.fabric.getJobInstance.mockResolvedValue({
      ok: true,
      instance: { status: "InProgress", rawStatus: "InProgress" },
    });
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items/reg-1/status");
    expect(res.status).toBe(409);
    expect(res.body.error).toContain("record disappeared while refreshing — reload the page");
  });

  it("status that exhausts CAS retries: 409 'state changed while refreshing — try again'", async () => {
    seedCredential();
    seedItemState(baseItem);
    mocks.casConflict = true;
    mocks.fabric.getCopyJobSourceBinding.mockResolvedValue({ ok: true, binding: "unbound", basis: "definition_minimal" });
    mocks.fabric.getJobInstance.mockResolvedValue({
      ok: true,
      instance: { status: "Completed", rawStatus: "Completed" },
    });
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items/reg-1/status");
    expect(res.status).toBe(409);
    expect(res.body.error).toContain("state changed while refreshing — try again");
  });

  it("a run started concurrently is never overwritten with the OLD instance's polled status", async () => {
    seedCredential();
    seedItemState(baseItem); // entry read sees ji-A InProgress
    mocks.fabric.getCopyJobSourceBinding.mockResolvedValue({ ok: true, binding: "unbound", basis: "definition_minimal" });
    mocks.fabric.getJobInstance.mockImplementation(async () => {
      // Concurrent admin clicked Run: the stored lastRun now tracks ji-B.
      const row = mocks.items.get("reg-1")!;
      mocks.items.set("reg-1", {
        state: {
          ...(row.state as Record<string, unknown>),
          lastRun: { jobInstanceId: "ji-B", status: "NotStarted", startedAt: "t2" },
        },
        version: row.version + 1,
      });
      // ji-A (the instance THIS request polled) reports Completed.
      return {
        ok: true,
        instance: { status: "Completed", rawStatus: "Completed", endTimeUtc: "e" },
      };
    });
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items/reg-1/status");
    expect(res.status).toBe(200);
    // ji-B's fresh run is untouched; ji-A's Completed was NOT mis-stamped
    // onto it (the CAS compute re-checks the instance id against fresh state).
    expect(res.body.state.lastRun.jobInstanceId).toBe("ji-B");
    expect(res.body.state.lastRun.status).toBe("NotStarted");
    expect(
      mocks.appendAuditLog.mock.calls.filter((c) => c[0].details.op === "movement_run_status_changed"),
    ).toHaveLength(0);
  });
});

// ─── Task #491 — arrival verification ────────────────────────────────────

/**
 * A completed standalone-QVD conversion whose landing spec matches reg-1
 * (sql_server / corp-sql01.example.org / EDW / dbo.fact_sales): suggested
 * table "dbo.fact_sales", header columns, recordCount 123456 — the same
 * fixture contract landingRequirements-pure.test.ts pins.
 */
function landingJob(over: { recordCount?: number | null } = {}) {
  const recordCount = over.recordCount === undefined ? 123456 : over.recordCount;
  return {
    id: "job-1",
    name: "Sales standalone QVD",
    status: "completed",
    conversionReport: {
      summary: {
        totalExpressions: 0,
        convertedCount: 0,
        warningsCount: 0,
        errorsCount: 0,
        recordsProcessed: 0,
      },
      mFidelity: {
        tables: [
          {
            tableName: "fact_sales",
            fidelity: "real",
            sourceKind: "qvd",
            provenance: "standalone_upload",
            qvdBasename: "sales_2026.qvd",
          },
        ],
        dataSources: [
          {
            name: "sales_2026.qvd",
            type: "file",
            kind: "qvd",
            upstreamKind: "sql_server",
            registryBound: true,
            server: "corp-sql01.example.org",
            database: "EDW",
            schema: "dbo",
            sourceTable: "fact_sales",
          },
        ],
        counts: { real: 1, placeholder: 0 },
      },
      dataTypeMapping: [
        { sourceField: "ClaimID", sourceType: "INTEGER", targetField: "ClaimID", targetType: "Int64" },
      ],
      qvdMetadata: {
        tableName: "fact_sales",
        creator: "QlikServer",
        creationTime: "2026-07-01 04:12:00",
        ...(recordCount === null ? {} : { recordCount }),
        fieldCount: 1,
      },
    },
  };
}

describe("POST /api/admin/fabric-movement/items/:mappingId/verify (Task #491)", () => {
  const RUN = {
    jobInstanceId: "ji-1",
    status: "Completed",
    startedAt: "2026-08-23T10:00:00.000Z",
    startTimeUtc: "2026-08-23T14:00:00Z",
    endTimeUtc: "2026-08-23T14:09:00Z",
  };

  // The config schema GUID-validates lakehouseId — a non-GUID would void
  // the whole stored config, not just the field.
  const LH = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

  function seedVerifiable(over: { lakehouseId?: string | null } = {}) {
    mocks.appSettings.set(
      MOVEMENT_CONFIG_KEY,
      JSON.stringify({
        workspaceId: WS,
        lakehouseId: over.lakehouseId === undefined ? LH : over.lakehouseId,
        enabled: true,
      }),
    );
    seedCredential();
    seedItemState({
      itemId: "item-1",
      displayName: "n",
      workspaceId: WS,
      createdAt: "t",
      sourceBinding: "unknown",
      lastRun: RUN,
    });
    mocks.getConversionJobs.mockResolvedValue([landingJob()]);
  }

  const verify = (app: ReturnType<typeof buildApp>) =>
    post(app, "/api/admin/fabric-movement/items/reg-1/verify");
  const storedVerification = () =>
    (mocks.items.get("reg-1")?.state as { verification?: Record<string, unknown> } | null)
      ?.verification;
  const verifyAudits = () =>
    mocks.appendAuditLog.mock.calls.filter(
      (c) => c[0].details.op === "movement_verification_recorded",
    );

  it("admin-only: analyst gets 403", async () => {
    seedVerifiable();
    mocks.user = ANALYST;
    const res = await verify(buildApp());
    expect(res.status).toBe(403);
  });

  it("409 without an item — nothing to verify against", async () => {
    seedConfig();
    seedCredential();
    const res = await verify(buildApp());
    expect(res.status).toBe(409);
    expect(res.body.error).toContain("create it first");
  });

  it("409 while the item is still being created (pending claim)", async () => {
    seedConfig();
    seedCredential();
    mocks.items.set("reg-1", { state: null, version: 0 });
    const res = await verify(buildApp());
    expect(res.status).toBe(409);
    expect(res.body.error).toContain("still being created");
  });

  it("409 when the last run is not Completed — only a landed run can be verified", async () => {
    seedVerifiable();
    seedItemState({
      itemId: "item-1",
      displayName: "n",
      workspaceId: WS,
      createdAt: "t",
      sourceBinding: "unknown",
      lastRun: { ...RUN, status: "InProgress" },
    });
    const res = await verify(buildApp());
    expect(res.status).toBe(409);
    expect(res.body.error).toContain("Only a Completed run can be verified");
    expect(res.body.error).toContain("InProgress");
  });

  it("409 when no run was ever recorded", async () => {
    seedVerifiable();
    seedItemState({
      itemId: "item-1",
      displayName: "n",
      workspaceId: WS,
      createdAt: "t",
      sourceBinding: "unknown",
    });
    const res = await verify(buildApp());
    expect(res.status).toBe(409);
    expect(res.body.error).toContain("no recorded run");
  });

  it("409 without workspace config; 409 without a credential", async () => {
    // Item + Completed run exist, but no config at all.
    seedItemState({
      itemId: "item-1",
      displayName: "n",
      workspaceId: WS,
      createdAt: "t",
      sourceBinding: "unknown",
      lastRun: RUN,
    });
    const noCfg = await verify(buildApp());
    expect(noCfg.status).toBe(409);
    expect(noCfg.body.error).toContain("No Fabric workspace");

    // Config present, credential missing.
    seedConfig();
    const noCred = await verify(buildApp());
    expect(noCred.status).toBe(409);
    expect(noCred.body.error).toContain("credential");
  });

  it("404 for a mapping the registry no longer knows", async () => {
    seedVerifiable();
    mocks.listQvdRegistry.mockResolvedValue([]);
    const res = await verify(buildApp());
    expect(res.status).toBe(404);
  });

  it("verified: real count equals the converted copy's header count; persisted, audited once, no reasonDetail anywhere", async () => {
    seedVerifiable();
    const res = await verify(buildApp());
    expect(res.status).toBe(200);
    expect(res.body.verification).toMatchObject({
      verdict: "verified",
      jobInstanceId: "ji-1",
      destinationTable: "dbo.fact_sales",
      destinationBasis: "landing_suggestion",
      countedRows: 123456,
      expectedRows: 123456,
      expectedBasis: "qvd_header",
      // Task #506 — the landed columns were compared and matched.
      columnCheck: {
        status: "match",
        expectedBasis: "qvd_header",
        landedBasis: "information_schema",
        expectedColumns: 1,
        comparedColumns: 1,
      },
    });
    expect(res.body.stateWarning).toBeUndefined();

    // The column list rode the SAME endpoint/credential/timeout as the count.
    expect(mocks.landedColumns).toHaveBeenCalledTimes(1);
    const colArgs = mocks.landedColumns.mock.calls[0][0];
    expect(colArgs.host).toBe("lh-ep.datawarehouse.fabric.microsoft.com");
    expect(colArgs.database).toBe("PilotLakehouse");
    expect(colArgs.schema).toBe("dbo");
    expect(colArgs.table).toBe("fact_sales");
    expect(colArgs.timeoutMs).toBe(VERIFY_COUNT_TIMEOUT_MS);

    // The count ran against the endpoint Microsoft returned, with the
    // stored credential and the route's own timeout.
    expect(mocks.countRows).toHaveBeenCalledTimes(1);
    const countArgs = mocks.countRows.mock.calls[0][0];
    expect(countArgs.host).toBe("lh-ep.datawarehouse.fabric.microsoft.com");
    expect(countArgs.database).toBe("PilotLakehouse");
    expect(countArgs.schema).toBe("dbo");
    expect(countArgs.table).toBe("fact_sales");
    expect(countArgs.timeoutMs).toBe(VERIFY_COUNT_TIMEOUT_MS);
    expect(countArgs.credential.clientSecret).toBe("s3cr3t-value");

    // Lakehouse endpoint resolved with the API-scope token path.
    expect(mocks.fabric.getLakehouseSqlEndpoint).toHaveBeenCalledWith(
      expect.objectContaining({ token: "tok", workspaceId: WS, lakehouseId: LH }),
    );

    // Persisted keyed to the run; audited exactly once, structured only.
    expect(storedVerification()).toMatchObject({ verdict: "verified", jobInstanceId: "ji-1" });
    const audits = verifyAudits();
    expect(audits).toHaveLength(1);
    expect(audits[0][0].action).toBe("qvd_registry_changed");
    expect(audits[0][0].details).toMatchObject({
      verdict: "verified",
      jobInstanceId: "ji-1",
      countedRows: 123456,
      expectedRows: 123456,
      columnsStatus: "match",
    });
    expect(audits[0][0].details.reasonDetail).toBeUndefined();
    expect(audits[0][0].details.countMultiple).toBeUndefined();
  });

  it("mismatch: both numbers persist — never rounded into a pass", async () => {
    seedVerifiable();
    mocks.countRows.mockResolvedValue({ ok: true, rows: 120000 });
    const res = await verify(buildApp());
    expect(res.status).toBe(200);
    expect(res.body.verification).toMatchObject({
      verdict: "mismatch",
      countedRows: 120000,
      expectedRows: 123456,
    });
    expect(verifyAudits()).toHaveLength(1);
    expect(verifyAudits()[0][0].details.verdict).toBe("mismatch");
    // 120000 is not an exact multiple of 123456 — no append hypothesis field.
    expect(verifyAudits()[0][0].details.countMultiple).toBeUndefined();
  });

  it("equal counts but landed type outside the accepted family → verdict mismatch with the evidence named (Task #506)", async () => {
    seedVerifiable();
    mocks.landedColumns.mockResolvedValue({
      ok: true,
      columns: [{ name: "ClaimID", sqlType: "varchar" }],
    });
    const res = await verify(buildApp());
    expect(res.status).toBe(200);
    expect(res.body.verification).toMatchObject({
      verdict: "mismatch", // counts matched — the columns flipped it
      countedRows: 123456,
      expectedRows: 123456,
      columnCheck: {
        status: "mismatch",
        typeMismatches: [
          {
            name: "ClaimID",
            expectedType: "Int64",
            acceptedSqlTypes: ["bigint", "int", "smallint", "tinyint"],
            landedType: "varchar",
          },
        ],
      },
    });
    expect(storedVerification()).toMatchObject({ verdict: "mismatch" });
    const audits = verifyAudits();
    expect(audits).toHaveLength(1);
    expect(audits[0][0].details).toMatchObject({ verdict: "mismatch", columnsStatus: "mismatch" });
  });

  it("a missing header column also flips equal counts to mismatch (Task #506)", async () => {
    seedVerifiable();
    mocks.landedColumns.mockResolvedValue({ ok: true, columns: [{ name: "Other", sqlType: "int" }] });
    const res = await verify(buildApp());
    expect(res.body.verification.verdict).toBe("mismatch");
    expect(res.body.verification.columnCheck).toMatchObject({
      status: "mismatch",
      missingColumns: ["ClaimID"],
      extraColumns: ["Other"],
    });
  });

  it("column read failure NEVER degrades the count's verdict — named not-checked reason, raw text admin-side only (Task #506)", async () => {
    seedVerifiable();
    mocks.landedColumns.mockResolvedValue({
      ok: false,
      kind: "transport",
      error: "column-list query timed out after 30000ms",
    });
    const res = await verify(buildApp());
    expect(res.status).toBe(200);
    // The count earned "verified" and keeps it.
    expect(res.body.verification.verdict).toBe("verified");
    expect(res.body.verification.columnCheck).toMatchObject({
      status: "not_checked",
      reason: "columns_query_failed",
      reasonDetail: "column-list query timed out after 30000ms", // admin surface
    });
    expect(storedVerification()).toMatchObject({ verdict: "verified" });
    // Audit carries the structured code, never the raw driver text.
    const audits = verifyAudits();
    expect(audits).toHaveLength(1);
    expect(audits[0][0].details).toMatchObject({
      verdict: "verified",
      columnsStatus: "not_checked",
      columnsReason: "columns_query_failed",
    });
    expect(JSON.stringify(audits[0][0].details)).not.toContain("timed out");
  });

  it("counted rows at an exact multiple of expected → mismatch with the structured multiple in the audit (Task #506)", async () => {
    seedVerifiable();
    mocks.countRows.mockResolvedValue({ ok: true, rows: 246912 }); // 2 × 123456
    const res = await verify(buildApp());
    expect(res.body.verification).toMatchObject({
      verdict: "mismatch",
      countedRows: 246912,
      expectedRows: 123456,
    });
    const audits = verifyAudits();
    expect(audits).toHaveLength(1);
    expect(audits[0][0].details).toMatchObject({ verdict: "mismatch", countMultiple: 2 });
    // The non-multiple mismatch above (120000) must NOT carry the field —
    // asserted there via the audit details' absence.
  });

  it("no lakehouse configured → unverifiable verdict persisted WITHOUT any live call", async () => {
    seedVerifiable({ lakehouseId: null });
    const res = await verify(buildApp());
    expect(res.status).toBe(200);
    expect(res.body.verification.verdict).toBe("unverifiable");
    expect(res.body.verification.reason).toBe("no_lakehouse_configured");
    expect(mocks.fabric.acquireFabricApiToken).not.toHaveBeenCalled();
    expect(mocks.countRows).not.toHaveBeenCalled();
    expect(storedVerification()).toMatchObject({ reason: "no_lakehouse_configured" });
    expect(verifyAudits()).toHaveLength(1);
  });

  it("no landing suggestion → no_destination_suggestion (nothing is guessed)", async () => {
    seedVerifiable();
    mocks.getConversionJobs.mockResolvedValue([]);
    const res = await verify(buildApp());
    expect(res.body.verification.reason).toBe("no_destination_suggestion");
    expect(mocks.countRows).not.toHaveBeenCalled();
  });

  it("header without a record count → no_expected_count", async () => {
    seedVerifiable();
    mocks.getConversionJobs.mockResolvedValue([landingJob({ recordCount: null })]);
    const res = await verify(buildApp());
    expect(res.body.verification.reason).toBe("no_expected_count");
    expect(mocks.countRows).not.toHaveBeenCalled();
  });

  it("Entra API-token failure → 502, and NO verdict is recorded", async () => {
    seedVerifiable();
    mocks.fabric.acquireFabricApiToken.mockResolvedValue({ error: "AADSTS7000222: expired" });
    const res = await verify(buildApp());
    expect(res.status).toBe(502);
    expect(res.body.error).toContain("AADSTS7000222");
    expect(storedVerification()).toBeUndefined();
    expect(verifyAudits()).toHaveLength(0);
  });

  it("unresolvable SQL endpoint → sql_endpoint_unavailable; raw detail stays off the audit record", async () => {
    seedVerifiable();
    mocks.fabric.getLakehouseSqlEndpoint.mockResolvedValue({
      ok: false,
      error: "lakehouse_sql_endpoint_unavailable: provisioning status is \"InProgress\"",
    });
    const res = await verify(buildApp());
    expect(res.body.verification.reason).toBe("sql_endpoint_unavailable");
    expect(res.body.verification.reasonDetail).toContain("InProgress");
    // Admin surface keeps the detail; the audit record never does.
    expect(storedVerification()?.reasonDetail).toContain("InProgress");
    const audits = verifyAudits();
    expect(audits).toHaveLength(1);
    expect(JSON.stringify(audits[0][0].details)).not.toContain("InProgress");
  });

  it.each([
    ["signin", "sql_signin_failed"],
    ["table_not_found", "table_not_found"],
    ["query", "query_failed"],
    ["transport", "query_failed"],
  ] as const)("count failure kind %s → reason %s with detail kept admin-side", async (kind, reason) => {
    seedVerifiable();
    mocks.countRows.mockResolvedValue({ ok: false, kind, error: `driver said: ${kind}` });
    const res = await verify(buildApp());
    expect(res.status).toBe(200);
    expect(res.body.verification.verdict).toBe("unverifiable");
    expect(res.body.verification.reason).toBe(reason);
    expect(res.body.verification.reasonDetail).toBe(`driver said: ${kind}`);
    expect(res.body.verification.destinationTable).toBe("dbo.fact_sales");
    const audits = verifyAudits();
    expect(audits).toHaveLength(1);
    expect(audits[0][0].details.reason).toBe(reason);
    expect(JSON.stringify(audits[0][0].details)).not.toContain("driver said");
  });

  it("a NEWER run racing in while verifying: verdict returned but NOT recorded, and no audit", async () => {
    seedVerifiable();
    mocks.countRows.mockImplementation(async () => {
      // Simulates a second replica starting + completing a new run while
      // the count was in flight.
      seedItemState({
        itemId: "item-1",
        displayName: "n",
        workspaceId: WS,
        createdAt: "t",
        sourceBinding: "unknown",
        lastRun: { jobInstanceId: "ji-2", status: "Completed", startedAt: "t2" },
      });
      return { ok: true, rows: 123456 };
    });
    const res = await verify(buildApp());
    expect(res.status).toBe(200);
    expect(res.body.stateWarning).toContain("A newer run replaced ji-1");
    expect(res.body.stateWarning).toContain("NOT recorded");
    expect(storedVerification()).toBeUndefined();
    expect(verifyAudits()).toHaveLength(0);
  });

  it("CAS exhaustion and row disappearance both surface as loud warnings, never silent success", async () => {
    seedVerifiable();
    mocks.casConflict = true;
    const conflict = await verify(buildApp());
    expect(conflict.status).toBe(200);
    expect(conflict.body.stateWarning).toContain("kept changing");
    expect(verifyAudits()).toHaveLength(0);

    mocks.casConflict = false;
    seedVerifiable();
    mocks.countRows.mockImplementation(async () => {
      mocks.items.delete("reg-1");
      return { ok: true, rows: 123456 };
    });
    const gone = await verify(buildApp());
    expect(gone.status).toBe(200);
    expect(gone.body.stateWarning).toContain("disappeared");
    expect(verifyAudits()).toHaveLength(0);
  });
});

describe("status route persists Microsoft's run timestamps (Task #491)", () => {
  it("startTimeUtc and rootActivityId ride into lastRun verbatim", async () => {
    seedCredential();
    seedItemState({
      itemId: "item-1",
      displayName: "n",
      workspaceId: WS,
      createdAt: "t",
      sourceBinding: "unbound",
      lastRun: { jobInstanceId: "ji-7", status: "InProgress", startedAt: "2026-08-22T01:00:00Z" },
    });
    mocks.fabric.getCopyJobSourceBinding.mockResolvedValue({
      ok: true,
      binding: "unknown",
      basis: "definition_modified",
    });
    mocks.fabric.getJobInstance.mockResolvedValue({
      ok: true,
      instance: {
        status: "Completed",
        rawStatus: "Completed",
        startTimeUtc: "2026-08-22T01:00:03Z",
        endTimeUtc: "2026-08-22T01:09:00Z",
        rootActivityId: "root-abc-123",
      },
    });
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items/reg-1/status");
    expect(res.status).toBe(200);
    expect(res.body.state.lastRun).toMatchObject({
      status: "Completed",
      startTimeUtc: "2026-08-22T01:00:03Z",
      endTimeUtc: "2026-08-22T01:09:00Z",
      rootActivityId: "root-abc-123",
    });
    const stored = mocks.items.get("reg-1")!.state as {
      lastRun: { startTimeUtc?: string; rootActivityId?: string };
    };
    expect(stored.lastRun.startTimeUtc).toBe("2026-08-22T01:00:03Z");
    expect(stored.lastRun.rootActivityId).toBe("root-abc-123");
  });
});

describe("export carries sanitized verification (Task #491)", () => {
  it("reasonLabel + note ride along; raw driver text never enters the bundle", async () => {
    seedConfig();
    seedItemState({
      itemId: "item-1",
      displayName: "n",
      workspaceId: WS,
      createdAt: "t",
      sourceBinding: "unknown",
      lastRun: {
        jobInstanceId: "ji-1",
        status: "Completed",
        startedAt: "t",
        startTimeUtc: "2026-08-23T14:00:00Z",
        endTimeUtc: "2026-08-23T14:09:00Z",
      },
      verification: {
        verdict: "unverifiable",
        jobInstanceId: "ji-1",
        checkedAt: "2026-08-23T15:00:00.000Z",
        reason: "table_not_found",
        reasonDetail: "RAW-DRIVER-TEXT-do-not-export",
        destinationTable: "dbo.fact_sales",
        destinationBasis: "landing_suggestion",
        expectedRows: 123456,
        expectedBasis: "qvd_header",
      },
    });
    const app = buildApp();
    const res = await request(app).get("/api/admin/fabric-movement/export");
    expect(res.status).toBe(200);
    const bundle = JSON.parse(res.text);
    const def = bundle.definitions.find((d: any) => d.mapping.id === "reg-1");
    expect(def.verification).toBeDefined();
    expect(def.verification.verdict).toBe("unverifiable");
    expect(def.verification.reasonLabel).toBe(
      MOVEMENT_UNVERIFIABLE_REASON_LABELS.table_not_found,
    );
    expect(typeof def.verification.note).toBe("string");
    expect(def.verification.reasonDetail).toBeUndefined();
    expect(res.text).not.toContain("RAW-DRIVER-TEXT-do-not-export");
  });
});

// ─── Task #492 — bulk endpoints: whole-estate create + run ───────────────

describe("POST /api/admin/fabric-movement/items/bulk-create", () => {
  const entryA = sqlEntry(); // reg-1, sales_*.qvd
  const entryB = sqlEntry({ id: "reg-2", filenamePattern: "inv_*.qvd" });
  const entryC = sqlEntry({ id: "reg-3", filenamePattern: "zz_*.qvd" });

  it("403 for non-admins", async () => {
    mocks.user = ANALYST;
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items/bulk-create");
    expect(res.status).toBe(403);
  });

  it("409 when live mode is not configured", async () => {
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items/bulk-create");
    expect(res.status).toBe(409);
    expect(res.body.error).toContain("not configured");
  });

  it("no candidates → empty result, no Fabric calls, no summary audit", async () => {
    seedConfig();
    seedCredential();
    mocks.listQvdRegistry.mockResolvedValue([sqlEntry({ upstreamKind: "unknown_kind" })]);
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items/bulk-create");
    expect(res.status).toBe(200);
    expect(res.body.results).toEqual([]);
    expect(res.body.totals.candidates).toBe(0);
    expect(mocks.fabric.acquireFabricApiToken).not.toHaveBeenCalled();
    expect(mocks.appendAuditLog).not.toHaveBeenCalled();
  });

  it("upfront token failure is a whole-action 502 — nothing attempted", async () => {
    seedConfig();
    seedCredential();
    mocks.fabric.acquireFabricApiToken.mockResolvedValue({ error: "AADSTS700016: app not found" });
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items/bulk-create");
    expect(res.status).toBe(502);
    expect(res.body.error).toContain("AADSTS700016");
    expect(mocks.items.size).toBe(0);
    expect(mocks.fabric.createCopyJobItem).not.toHaveBeenCalled();
  });

  it("upfront workspace-list failure is a whole-action 502 with the access diagnosis appended", async () => {
    seedConfig();
    seedCredential();
    mocks.fabric.listCopyJobItems.mockResolvedValue({
      ok: false,
      status: 403,
      error: "Fabric API 403 — Unauthorized",
    });
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items/bulk-create");
    expect(res.status).toBe(502);
    expect(res.body.error).toContain("Fabric API 403 — Unauthorized");
    // Classified guidance is appended after the verbatim error.
    expect(res.body.error.length).toBeGreaterThan("Fabric API 403 — Unauthorized".length);
    expect(mocks.items.size).toBe(0);
  });

  it("creates + adopts + refuses per item in deterministic order; audits each with bulk:true plus one summary", async () => {
    seedConfig();
    seedCredential();
    // entryB (inv_*) → create; entryA (sales_*) → adopt-by-name; entryC
    // (zz_*) mid-create claim → refused; unsupported row → not a candidate.
    mocks.listQvdRegistry.mockResolvedValue([
      entryC,
      entryA,
      entryB,
      sqlEntry({ id: "reg-9", filenamePattern: "aa_first.qvd", upstreamKind: "unknown_kind" }),
    ]);
    mocks.items.set("reg-3", { state: null, version: 0 }); // pending claim
    mocks.fabric.listCopyJobItems.mockResolvedValue({
      ok: true,
      items: [
        {
          id: "item-adopted",
          displayName: movementDisplayName(entryA.filenamePattern, entryA.id),
        },
      ],
    });
    mocks.fabric.createCopyJobItem.mockResolvedValue({ ok: true, itemId: "item-new" });
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items/bulk-create");
    expect(res.status).toBe(200);
    expect(res.body.results.map((r: { mappingId: string; outcome: string }) => [r.mappingId, r.outcome])).toEqual([
      ["reg-2", "created"],
      ["reg-1", "adopted"],
      ["reg-3", "refused"],
    ]);
    expect(res.body.totals).toEqual({
      candidates: 3,
      processed: 3,
      created: 1,
      adopted: 1,
      refused: 1,
      failed: 0,
      throttled: 0,
      remaining: 0,
    });
    // ONE workspace listing for the whole pass; ONE create (adoption needs none).
    expect(mocks.fabric.listCopyJobItems).toHaveBeenCalledTimes(1);
    // The pass deadline is threaded into the create call so an accepted-
    // but-slow LRO cannot hold the pass past its budget.
    const createCallArgs = mocks.fabric.createCopyJobItem.mock.calls[0][0] as {
      deadlineAt?: number;
    };
    expect(createCallArgs.deadlineAt).toBeGreaterThan(Date.now());
    expect(createCallArgs.deadlineAt).toBeLessThanOrEqual(Date.now() + 30_000);
    expect(mocks.fabric.createCopyJobItem).toHaveBeenCalledTimes(1);
    expect((mocks.items.get("reg-2")!.state as { itemId: string }).itemId).toBe("item-new");
    expect((mocks.items.get("reg-1")!.state as { adopted?: boolean }).adopted).toBe(true);
    const created = mocks.appendAuditLog.mock.calls.filter(
      (c) => c[0].details.op === "movement_item_created",
    );
    expect(created).toHaveLength(2);
    expect(created.every((c) => c[0].details.bulk === true)).toBe(true);
    const summary = mocks.appendAuditLog.mock.calls.filter(
      (c) => c[0].details.op === "movement_bulk_create_completed",
    );
    expect(summary).toHaveLength(1);
    expect(summary[0][0].details).toMatchObject({
      candidates: 3,
      processed: 3,
      created: 1,
      adopted: 1,
      refused: 1,
      failed: 0,
      remaining: 0,
    });
  });

  it("definitive 403 releases the claim and names the fix; indeterminate keeps the reservation", async () => {
    seedConfig();
    seedCredential();
    mocks.listQvdRegistry.mockResolvedValue([entryA, entryB]);
    mocks.fabric.createCopyJobItem
      // First processed is inv_*.qvd (reg-2): definitive 403.
      .mockResolvedValueOnce({
        ok: false,
        status: 403,
        error: "Fabric API 403 — ItemCreateForbidden",
        indeterminate: false,
      })
      // Second is sales_*.qvd (reg-1): outcome lost.
      .mockResolvedValueOnce({ ok: false, error: "socket hang up", indeterminate: true });
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items/bulk-create");
    expect(res.status).toBe(200);
    const rows = Object.fromEntries(
      res.body.results.map((r: { mappingId: string; outcome: string; reason?: string }) => [r.mappingId, r]),
    );
    expect(rows["reg-2"].outcome).toBe("failed");
    expect(rows["reg-2"].reason).toContain("Contributor");
    expect(mocks.items.has("reg-2")).toBe(false); // claim released
    expect(rows["reg-1"].outcome).toBe("failed");
    expect(rows["reg-1"].reason).toContain("stays reserved");
    expect(mocks.items.get("reg-1")!.state).toBeNull(); // reservation kept
    expect(res.body.totals.failed).toBe(2);
  });

  it("maxItems bounds the pass and reports the remainder for Continue", async () => {
    seedConfig();
    seedCredential();
    mocks.listQvdRegistry.mockResolvedValue([entryA, entryB, entryC]);
    mocks.fabric.createCopyJobItem.mockResolvedValue({ ok: true, itemId: "item-x" });
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items/bulk-create").send({ maxItems: 2 });
    expect(res.status).toBe(200);
    expect(res.body.totals.processed).toBe(2);
    expect(res.body.totals.remaining).toBe(1);
    const summary = mocks.appendAuditLog.mock.calls.filter(
      (c) => c[0].details.op === "movement_bulk_create_completed",
    );
    expect(summary[0][0].details.remaining).toBe(1);
  });

  it("Task #507 — a throttled create releases the claim, reports 'throttled', and stops the pass", async () => {
    seedConfig();
    seedCredential();
    mocks.listQvdRegistry.mockResolvedValue([entryA, entryB]);
    mocks.fabric.createCopyJobItem.mockResolvedValue({
      ok: false,
      status: 429,
      error: "Fabric API 429 — TooManyRequests: slow down",
      throttled: { retryAfterMs: 1 },
    });
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items/bulk-create");
    expect(res.status).toBe(200);
    // 1 attempt + 3 retries for the FIRST candidate only — the second is
    // never hammered while Microsoft is telling us to slow down.
    expect(mocks.fabric.createCopyJobItem).toHaveBeenCalledTimes(4);
    expect(res.body.results).toHaveLength(1);
    expect(res.body.results[0].outcome).toBe("throttled");
    expect(res.body.results[0].reason).toBe(MOVEMENT_THROTTLED_RESULT_SENTENCE);
    expect(res.body.totals).toMatchObject({
      candidates: 2,
      processed: 1,
      created: 0,
      failed: 0,
      throttled: 1,
      remaining: 1,
    });
    // A throttled create definitively created nothing — no reservation
    // may linger, or the mapping would refuse the next pass.
    expect(mocks.items.has(res.body.results[0].mappingId)).toBe(false);
    const summary = mocks.appendAuditLog.mock.calls.filter(
      (c) => c[0].details.op === "movement_bulk_create_completed",
    );
    expect(summary[0][0].details).toMatchObject({ throttled: 1, failed: 0, remaining: 1 });
  });

  it("Task #514 — a slow create near the deadline gets a capped timeout, is cut off as today's transport failure, and the pass answers within budget", async () => {
    seedConfig();
    seedCredential();
    // Processed order (by filenamePattern): inv_* (reg-2) then sales_* (reg-1).
    mocks.listQvdRegistry.mockResolvedValue([entryA, entryB]);
    const realNow = Date.now.bind(Date);
    let offset = 0;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => realNow() + offset);
    try {
      const timeouts: number[] = [];
      mocks.fabric.createCopyJobItem.mockImplementation(async (args: { timeoutMs?: number }) => {
        const timeoutMs = args.timeoutMs ?? DEFAULT_FABRIC_TIMEOUT_MS;
        timeouts.push(timeoutMs);
        if (timeouts.length === 1) {
          // Slow but successful: eats all of the pass budget except ~4s.
          offset += BULK_TIME_BUDGET_MS - 4_000;
          return { ok: true, itemId: "item-slow-ok" };
        }
        // Microsoft dawdles past every cap — the call ends when the capped
        // timeout aborts it, exactly like fabricFetch's AbortError path.
        offset += timeoutMs;
        return {
          ok: false,
          error: `fabric_unreachable: request to Fabric timed out after ${timeoutMs}ms`,
          indeterminate: true,
        };
      });
      const app = buildApp();
      const before = realNow();
      const res = await post(app, "/api/admin/fabric-movement/items/bulk-create");
      expect(res.status).toBe(200);
      // The pass answered without real waiting (only the simulated clock moved).
      expect(realNow() - before).toBeLessThan(5_000);
      expect(timeouts).toHaveLength(2);
      // First call: capped at the pass budget (below the 30s default);
      // second call: capped at the ~4s remaining, never below the floor.
      expect(timeouts[0]).toBeLessThanOrEqual(BULK_TIME_BUDGET_MS);
      expect(timeouts[0]).toBeGreaterThan(MIN_BULK_CALL_TIMEOUT_MS);
      expect(timeouts[1]).toBeLessThanOrEqual(4_000);
      expect(timeouts[1]).toBeGreaterThanOrEqual(MIN_BULK_CALL_TIMEOUT_MS);
      // The cut-off call is reported exactly like any transport failure on
      // a create: outcome-unknown, reservation kept — no new outcome kind.
      const rows = Object.fromEntries(
        res.body.results.map((r: { mappingId: string; outcome: string; reason?: string }) => [r.mappingId, r]),
      );
      expect(rows["reg-2"].outcome).toBe("created");
      expect(rows["reg-1"].outcome).toBe("failed");
      expect(rows["reg-1"].reason).toContain("timed out");
      expect(rows["reg-1"].reason).toContain("stays reserved");
      expect(mocks.items.get("reg-1")!.state).toBeNull(); // reservation kept
      expect(res.body.totals).toEqual({
        candidates: 2,
        processed: 2,
        created: 1,
        adopted: 0,
        refused: 0,
        failed: 1,
        throttled: 0,
        remaining: 0,
      });
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("Task #514 — items too close to the deadline for a real call are skipped into 'remaining', never fired with a ~0ms timeout", async () => {
    seedConfig();
    seedCredential();
    mocks.listQvdRegistry.mockResolvedValue([entryA, entryB, entryC]);
    const realNow = Date.now.bind(Date);
    let offset = 0;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => realNow() + offset);
    try {
      mocks.fabric.createCopyJobItem.mockImplementation(async () => {
        // The first create leaves less than the per-call floor in the pass.
        offset += BULK_TIME_BUDGET_MS - 1_000;
        return { ok: true, itemId: "item-slow" };
      });
      const app = buildApp();
      const res = await post(app, "/api/admin/fabric-movement/items/bulk-create");
      expect(res.status).toBe(200);
      expect(mocks.fabric.createCopyJobItem).toHaveBeenCalledTimes(1);
      expect(res.body.results).toHaveLength(1);
      expect(res.body.totals).toMatchObject({
        candidates: 3,
        processed: 1,
        created: 1,
        failed: 0,
        remaining: 2,
      });
      const summary = mocks.appendAuditLog.mock.calls.filter(
        (c) => c[0].details.op === "movement_bulk_create_completed",
      );
      expect(summary[0][0].details).toMatchObject({ processed: 1, remaining: 2 });
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("Task #514 — local work AFTER the loop-top check eats the pass: the create is never fired, the claim is released, and the item returns to 'remaining'", async () => {
    seedConfig();
    seedCredential();
    mocks.listQvdRegistry.mockResolvedValue([entryA]);
    const realNow = Date.now.bind(Date);
    let offset = 0;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => realNow() + offset);
    try {
      // The final PHI re-check re-reads the registry row AFTER the item was
      // claimed (loop-top already passed) — simulate that local work
      // consuming the rest of the pass, so the request boundary is reached
      // with less than the per-call floor.
      mocks.getQvdRegistryEntry.mockImplementation(async () => {
        offset += BULK_TIME_BUDGET_MS - 1_000;
        return sqlEntry();
      });
      const app = buildApp();
      const res = await post(app, "/api/admin/fabric-movement/items/bulk-create");
      expect(res.status).toBe(200);
      // We got PAST the loop-top check and the claim (the final re-check
      // ran) — yet the request boundary refused to fire the create.
      expect(mocks.getQvdRegistryEntry).toHaveBeenCalled();
      expect(mocks.fabric.createCopyJobItem).not.toHaveBeenCalled();
      expect(res.body.results).toEqual([]);
      expect(res.body.totals).toMatchObject({
        candidates: 1,
        processed: 0,
        created: 0,
        failed: 0,
        remaining: 1,
      });
      // The claim was released — the mapping stays eligible for Continue.
      expect(mocks.items.has("reg-1")).toBe(false);
      const summary = mocks.appendAuditLog.mock.calls.filter(
        (c) => c[0].details.op === "movement_bulk_create_completed",
      );
      expect(summary[0][0].details).toMatchObject({ processed: 0, remaining: 1 });
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("Task #514 — a token that consumes the whole pass: the listing is never fired and the pass ends with the existing preflight-style error", async () => {
    seedConfig();
    seedCredential();
    mocks.listQvdRegistry.mockResolvedValue([entryA, entryB]);
    const realNow = Date.now.bind(Date);
    let offset = 0;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => realNow() + offset);
    try {
      mocks.fabric.acquireFabricApiToken.mockImplementation(async () => {
        // The token arrives successfully — but only after eating the pass.
        offset += BULK_TIME_BUDGET_MS;
        return { token: "tok" };
      });
      const app = buildApp();
      const before = realNow();
      const res = await post(app, "/api/admin/fabric-movement/items/bulk-create");
      expect(realNow() - before).toBeLessThan(5_000);
      // Whole-action preflight error — same family as a failed listing:
      // nothing attempted, nothing claimed, no new outcome semantics.
      expect(res.status).toBe(502);
      expect(res.body.error).toContain("time budget was exhausted");
      expect(mocks.fabric.listCopyJobItems).not.toHaveBeenCalled();
      expect(mocks.fabric.createCopyJobItem).not.toHaveBeenCalled();
      expect(mocks.items.size).toBe(0);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("Task #514 — a slow preflight listing spends the pass budget: capped to the pass, and untouched items truthfully land in 'remaining'", async () => {
    seedConfig();
    seedCredential();
    mocks.listQvdRegistry.mockResolvedValue([entryA, entryB]);
    const realNow = Date.now.bind(Date);
    let offset = 0;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => realNow() + offset);
    try {
      const listingBudgets: number[] = [];
      mocks.fabric.listCopyJobItems.mockImplementation(async (args: { budgetMs?: number }) => {
        const budgetMs = args.budgetMs ?? DEFAULT_LIST_BUDGET_MS;
        listingBudgets.push(budgetMs);
        // Slow but successful: the listing consumes nearly its whole cap.
        offset += budgetMs - 500;
        return { ok: true, items: [] };
      });
      const app = buildApp();
      const before = realNow();
      const res = await post(app, "/api/admin/fabric-movement/items/bulk-create");
      expect(res.status).toBe(200);
      // The pass answered without real waiting (only the simulated clock moved).
      expect(realNow() - before).toBeLessThan(5_000);
      // Preflight requests carry the pass cap: the token request stays
      // inside its own timeout, and the listing was told to fit the pass
      // budget — not its default whole-listing budget.
      expect(mocks.fabric.acquireFabricApiToken.mock.calls[0][1]).toBeLessThanOrEqual(TOKEN_TIMEOUT_MS);
      expect(mocks.fabric.acquireFabricApiToken.mock.calls[0][1]).toBeGreaterThan(0);
      expect(listingBudgets).toHaveLength(1);
      expect(listingBudgets[0]).toBeLessThanOrEqual(BULK_TIME_BUDGET_MS);
      expect(listingBudgets[0]).toBeGreaterThan(MIN_BULK_CALL_TIMEOUT_MS);
      // No time left for a real per-item call: nothing was fired, and every
      // candidate is truthfully reported as remaining for Continue.
      expect(mocks.fabric.createCopyJobItem).not.toHaveBeenCalled();
      expect(res.body.results).toEqual([]);
      expect(res.body.totals).toMatchObject({ candidates: 2, processed: 0, remaining: 2 });
      const summary = mocks.appendAuditLog.mock.calls.filter(
        (c) => c[0].details.op === "movement_bulk_create_completed",
      );
      expect(summary[0][0].details).toMatchObject({ processed: 0, remaining: 2 });
    } finally {
      nowSpy.mockRestore();
    }
  });
});

describe("POST /api/admin/fabric-movement/items/bulk-run", () => {
  function runnableState(suffix: string, over: Record<string, unknown> = {}) {
    return {
      itemId: `item-${suffix}`,
      displayName: `Move ${suffix}`,
      workspaceId: WS,
      createdAt: "t",
      sourceBinding: "unknown",
      ...over,
    };
  }

  it("403 for non-admins", async () => {
    mocks.user = ANALYST;
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items/bulk-run");
    expect(res.status).toBe(403);
  });

  it("409 when live movement is disabled", async () => {
    seedConfig(false);
    seedCredential();
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items/bulk-run");
    expect(res.status).toBe(409);
  });

  it("upfront token failure is a whole-action 502 — nothing started", async () => {
    seedConfig();
    seedCredential();
    mocks.items.set("reg-1", { state: runnableState("a"), version: 1 });
    mocks.fabric.acquireFabricApiToken.mockResolvedValue({ error: "AADSTS boom" });
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items/bulk-run");
    expect(res.status).toBe(502);
    expect(mocks.fabric.runCopyJobOnDemand).not.toHaveBeenCalled();
  });

  it("starts idle items; refuses active runs and provably-unbound definitions; itemizes run failures", async () => {
    seedConfig();
    seedCredential();
    mocks.listQvdRegistry.mockResolvedValue([
      sqlEntry(),
      sqlEntry({ id: "reg-2", filenamePattern: "b_*.qvd" }),
      sqlEntry({ id: "reg-3", filenamePattern: "c_*.qvd" }),
      sqlEntry({ id: "reg-4", filenamePattern: "d_*.qvd" }),
    ]);
    // a: never run → start. b: active run → refused. c: provably unbound
    // → refused. d: terminal (Failed) → runnable, but Fabric rejects it.
    mocks.items.set("reg-1", { state: runnableState("a"), version: 1 });
    mocks.items.set("reg-2", {
      state: runnableState("b", {
        lastRun: { jobInstanceId: "ji-b", status: "InProgress", startedAt: "t" },
      }),
      version: 1,
    });
    mocks.items.set("reg-3", { state: runnableState("c", { sourceBinding: "unbound" }), version: 1 });
    mocks.items.set("reg-4", {
      state: runnableState("d", {
        lastRun: { jobInstanceId: "ji-d", status: "Failed", startedAt: "t" },
      }),
      version: 1,
    });
    mocks.fabric.runCopyJobOnDemand
      .mockResolvedValueOnce({ ok: true, jobInstanceId: "ji-new-a" })
      .mockResolvedValueOnce({ ok: false, error: "Fabric API 400 — CopyJobHasNoActivities" });
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items/bulk-run");
    expect(res.status).toBe(200);
    const rows = Object.fromEntries(
      res.body.results.map((r: { mappingId: string; outcome: string; reason?: string }) => [r.mappingId, r]),
    );
    expect(rows["reg-1"].outcome).toBe("started");
    expect(rows["reg-2"].outcome).toBe("refused");
    expect(rows["reg-2"].reason).toContain("already in progress");
    expect(rows["reg-3"].outcome).toBe("refused");
    expect(rows["reg-3"].reason).toContain("Bind the source");
    expect(rows["reg-4"].outcome).toBe("failed");
    expect(rows["reg-4"].reason).toContain("CopyJobHasNoActivities");
    expect(res.body.totals).toEqual({
      candidates: 4,
      processed: 4,
      started: 1,
      refused: 2,
      failed: 1,
      throttled: 0,
      remaining: 0,
    });
    // The accepted run was CAS-stamped as the new lastRun.
    const stamped = mocks.items.get("reg-1")!.state as {
      lastRun: { jobInstanceId: string; status: string };
    };
    expect(stamped.lastRun.jobInstanceId).toBe("ji-new-a");
    expect(stamped.lastRun.status).toBe("NotStarted");
    // Audits: one movement_run_started with bulk:true + one summary.
    const started = mocks.appendAuditLog.mock.calls.filter(
      (c) => c[0].details.op === "movement_run_started",
    );
    expect(started).toHaveLength(1);
    expect(started[0][0].details.bulk).toBe(true);
    expect(started[0][0].details.jobInstanceId).toBe("ji-new-a");
    const summary = mocks.appendAuditLog.mock.calls.filter(
      (c) => c[0].details.op === "movement_bulk_run_completed",
    );
    expect(summary).toHaveLength(1);
    expect(summary[0][0].details).toMatchObject({ started: 1, refused: 2, failed: 1 });
  });

  it("a lost stamp race stays honest: run started, recording disclosed as lost", async () => {
    seedConfig();
    seedCredential();
    mocks.listQvdRegistry.mockResolvedValue([sqlEntry()]);
    mocks.items.set("reg-1", { state: runnableState("a"), version: 1 });
    mocks.casConflict = true;
    mocks.fabric.runCopyJobOnDemand.mockResolvedValue({ ok: true, jobInstanceId: "ji-r" });
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items/bulk-run");
    expect(res.status).toBe(200);
    expect(res.body.results[0].outcome).toBe("started");
    expect(res.body.results[0].reason).toContain("refresh status to reconcile");
  });

  it("maxItems bounds the pass and reports the remainder", async () => {
    seedConfig();
    seedCredential();
    mocks.listQvdRegistry.mockResolvedValue([sqlEntry(), sqlEntry({ id: "reg-2", filenamePattern: "b_*.qvd" })]);
    mocks.items.set("reg-1", { state: runnableState("a"), version: 1 });
    mocks.items.set("reg-2", { state: runnableState("b"), version: 1 });
    mocks.fabric.runCopyJobOnDemand.mockResolvedValue({ ok: true, jobInstanceId: "ji-x" });
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items/bulk-run").send({ maxItems: 1 });
    expect(res.status).toBe(200);
    expect(res.body.totals.processed).toBe(1);
    expect(res.body.totals.remaining).toBe(1);
  });

  it("Task #507 — a throttled run request is retried within the pass and still starts", async () => {
    seedConfig();
    seedCredential();
    mocks.listQvdRegistry.mockResolvedValue([sqlEntry()]);
    mocks.items.set("reg-1", { state: runnableState("a"), version: 1 });
    mocks.fabric.runCopyJobOnDemand
      .mockResolvedValueOnce({
        ok: false,
        error: "Fabric API 429 — TooManyRequests: slow down",
        throttled: { retryAfterMs: 1 },
      })
      .mockResolvedValueOnce({ ok: true, jobInstanceId: "ji-retry" });
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items/bulk-run");
    expect(res.status).toBe(200);
    expect(mocks.fabric.runCopyJobOnDemand).toHaveBeenCalledTimes(2);
    expect(res.body.results[0]).toMatchObject({
      mappingId: "reg-1",
      outcome: "started",
      jobInstanceId: "ji-retry",
    });
    expect(res.body.totals).toMatchObject({ started: 1, throttled: 0, failed: 0, remaining: 0 });
  });

  it("Task #507 — retry exhaustion is 'throttled', never 'failed'; the pass stops instead of hammering", async () => {
    seedConfig();
    seedCredential();
    mocks.listQvdRegistry.mockResolvedValue([
      sqlEntry(),
      sqlEntry({ id: "reg-2", filenamePattern: "b_*.qvd" }),
    ]);
    mocks.items.set("reg-1", { state: runnableState("a"), version: 1 });
    mocks.items.set("reg-2", { state: runnableState("b"), version: 1 });
    mocks.fabric.runCopyJobOnDemand.mockResolvedValue({
      ok: false,
      error: "Fabric API 429 — TooManyRequests: slow down",
      throttled: { retryAfterMs: 1 },
    });
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items/bulk-run");
    expect(res.status).toBe(200);
    // 1 attempt + 3 retries for the FIRST item only; the second stays
    // untouched (remaining) instead of collecting more 429s.
    expect(mocks.fabric.runCopyJobOnDemand).toHaveBeenCalledTimes(4);
    expect(res.body.results).toHaveLength(1);
    expect(res.body.results[0].outcome).toBe("throttled");
    expect(res.body.results[0].reason).toBe(MOVEMENT_THROTTLED_RESULT_SENTENCE);
    expect(res.body.totals).toEqual({
      candidates: 2,
      processed: 1,
      started: 0,
      refused: 0,
      failed: 0,
      throttled: 1,
      remaining: 1,
    });
    // Nothing was started, so nothing may be stamped as a run.
    expect(
      (mocks.items.get("reg-1")!.state as { lastRun?: unknown }).lastRun,
    ).toBeUndefined();
    const summary = mocks.appendAuditLog.mock.calls.filter(
      (c) => c[0].details.op === "movement_bulk_run_completed",
    );
    expect(summary[0][0].details).toMatchObject({
      started: 0,
      failed: 0,
      throttled: 1,
      remaining: 1,
    });
  });

  it("Task #507 — a Retry-After beyond the pass budget goes straight to 'throttled' without sleeping", async () => {
    seedConfig();
    seedCredential();
    mocks.listQvdRegistry.mockResolvedValue([sqlEntry()]);
    mocks.items.set("reg-1", { state: runnableState("a"), version: 1 });
    mocks.fabric.runCopyJobOnDemand.mockResolvedValue({
      ok: false,
      error: "Fabric API 429 — TooManyRequests: slow down",
      throttled: { retryAfterMs: 3_600_000 },
    });
    const app = buildApp();
    const before = Date.now();
    const res = await post(app, "/api/admin/fabric-movement/items/bulk-run");
    expect(res.status).toBe(200);
    // The hour-long wait was never slept — it can't fit the pass budget.
    expect(Date.now() - before).toBeLessThan(5_000);
    expect(mocks.fabric.runCopyJobOnDemand).toHaveBeenCalledTimes(1);
    expect(res.body.results[0].outcome).toBe("throttled");
    expect(res.body.totals).toMatchObject({ throttled: 1, failed: 0 });
  });

  it("Task #514 — a slow run request near the deadline is cut off at the pass deadline; totals stay truthful and the pass answers within budget", async () => {
    seedConfig();
    seedCredential();
    mocks.listQvdRegistry.mockResolvedValue([
      sqlEntry(),
      sqlEntry({ id: "reg-2", filenamePattern: "b_*.qvd" }),
      sqlEntry({ id: "reg-3", filenamePattern: "c_*.qvd" }),
    ]);
    // Processed order (by displayName): Move a, Move b, Move c.
    mocks.items.set("reg-1", { state: runnableState("a"), version: 1 });
    mocks.items.set("reg-2", { state: runnableState("b"), version: 1 });
    mocks.items.set("reg-3", { state: runnableState("c"), version: 1 });
    const realNow = Date.now.bind(Date);
    let offset = 0;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => realNow() + offset);
    try {
      const timeouts: number[] = [];
      mocks.fabric.runCopyJobOnDemand.mockImplementation(async (args: { timeoutMs?: number }) => {
        const timeoutMs = args.timeoutMs ?? DEFAULT_FABRIC_TIMEOUT_MS;
        timeouts.push(timeoutMs);
        if (timeouts.length === 1) {
          // Slow but accepted: eats all of the pass budget except ~4s.
          offset += BULK_TIME_BUDGET_MS - 4_000;
          return { ok: true, jobInstanceId: "ji-slow-ok" };
        }
        // Microsoft dawdles past the cap — the capped timeout cuts the
        // call off, surfacing fabricFetch's AbortError transport failure.
        offset += timeoutMs;
        return {
          ok: false,
          error: `fabric_unreachable: request to Fabric timed out after ${timeoutMs}ms`,
        };
      });
      const app = buildApp();
      const before = realNow();
      const res = await post(app, "/api/admin/fabric-movement/items/bulk-run");
      expect(res.status).toBe(200);
      // The pass answered without real waiting (only the simulated clock moved).
      expect(realNow() - before).toBeLessThan(5_000);
      // Two calls only: the third item no longer fits the per-call floor
      // and is skipped into "remaining" instead of fired near-deadline.
      expect(timeouts).toHaveLength(2);
      expect(timeouts[0]).toBeLessThanOrEqual(BULK_TIME_BUDGET_MS);
      expect(timeouts[0]).toBeGreaterThan(MIN_BULK_CALL_TIMEOUT_MS);
      expect(timeouts[1]).toBeLessThanOrEqual(4_000);
      expect(timeouts[1]).toBeGreaterThanOrEqual(MIN_BULK_CALL_TIMEOUT_MS);
      const rows = Object.fromEntries(
        res.body.results.map((r: { mappingId: string; outcome: string; reason?: string }) => [r.mappingId, r]),
      );
      expect(rows["reg-1"].outcome).toBe("started");
      // The cut-off call is reported exactly as any transport failure on a
      // run request is today — a "failed" row carrying the verbatim error.
      expect(rows["reg-2"].outcome).toBe("failed");
      expect(rows["reg-2"].reason).toContain("timed out");
      expect(rows["reg-3"]).toBeUndefined();
      // Nothing was started for the cut-off item, so nothing was stamped.
      expect((mocks.items.get("reg-2")!.state as { lastRun?: unknown }).lastRun).toBeUndefined();
      expect(res.body.totals).toEqual({
        candidates: 3,
        processed: 2,
        started: 1,
        refused: 0,
        failed: 1,
        throttled: 0,
        remaining: 1,
      });
      const summary = mocks.appendAuditLog.mock.calls.filter(
        (c) => c[0].details.op === "movement_bulk_run_completed",
      );
      expect(summary[0][0].details).toMatchObject({ started: 1, failed: 1, remaining: 1 });
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("Task #514 — a zero Retry-After near the deadline: the retry fires only while a real request still fits the pass", async () => {
    seedConfig();
    seedCredential();
    mocks.listQvdRegistry.mockResolvedValue([
      sqlEntry(),
      sqlEntry({ id: "reg-2", filenamePattern: "b_*.qvd" }),
    ]);
    // Processed order (by displayName): Move a, then Move b.
    mocks.items.set("reg-1", { state: runnableState("a"), version: 1 });
    mocks.items.set("reg-2", { state: runnableState("b"), version: 1 });
    const realNow = Date.now.bind(Date);
    let offset = 0;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => realNow() + offset);
    try {
      const timeouts: number[] = [];
      mocks.fabric.runCopyJobOnDemand.mockImplementation(async (args: { timeoutMs?: number }) => {
        const timeoutMs = args.timeoutMs ?? DEFAULT_FABRIC_TIMEOUT_MS;
        timeouts.push(timeoutMs);
        if (timeouts.length === 1) {
          // Throttled with an instant Retry-After while ~4s remains: the
          // retry still fits a real request (>= the floor), so it fires.
          offset += BULK_TIME_BUDGET_MS - 4_000;
          return {
            ok: false,
            error: "Fabric API 429 — TooManyRequests",
            throttled: { retryAfterMs: 0 },
          };
        }
        if (timeouts.length === 2) return { ok: true, jobInstanceId: "ji-boundary" };
        // Second item, throttled with ~1.5s left: an instant retry would
        // fire with less than the floor — it must NOT fire at all.
        offset += 2_500;
        return {
          ok: false,
          error: "Fabric API 429 — TooManyRequests",
          throttled: { retryAfterMs: 0 },
        };
      });
      const app = buildApp();
      const before = realNow();
      const res = await post(app, "/api/admin/fabric-movement/items/bulk-run");
      expect(res.status).toBe(200);
      // The pass answered without real waiting (only the simulated clock moved).
      expect(realNow() - before).toBeLessThan(5_000);
      // Exactly three requests: attempt + retry for the first item, one
      // attempt for the second. Its zero-delay retry no longer fits the
      // floor, so the throttle is exhausted WITHOUT firing a fourth call.
      expect(timeouts).toHaveLength(3);
      // Both boundary-adjacent calls carry a capped timeout, never below
      // the floor and never the 30s default.
      expect(timeouts[1]).toBeLessThanOrEqual(4_000);
      expect(timeouts[1]).toBeGreaterThanOrEqual(MIN_BULK_CALL_TIMEOUT_MS);
      expect(timeouts[2]).toBeLessThanOrEqual(4_000);
      expect(timeouts[2]).toBeGreaterThanOrEqual(MIN_BULK_CALL_TIMEOUT_MS);
      const rows = Object.fromEntries(
        res.body.results.map((r: { mappingId: string; outcome: string }) => [r.mappingId, r]),
      );
      expect(rows["reg-1"].outcome).toBe("started");
      // The exhausted throttle keeps its existing meaning — no new
      // outcome semantics at the boundary.
      expect(rows["reg-2"].outcome).toBe("throttled");
      expect(res.body.totals).toEqual({
        candidates: 2,
        processed: 2,
        started: 1,
        refused: 0,
        failed: 0,
        throttled: 1,
        remaining: 0,
      });
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("Task #507 — throttling during a stale-scoped pass keeps staleOnly and the throttled count honest in the audit", async () => {
    seedConfig();
    seedCredential();
    mocks.listQvdRegistry.mockResolvedValue([sqlEntry()]);
    mocks.getConversionJobs.mockResolvedValue([landingJob()]);
    // Verified BEFORE the converted copy's timestamp → stale, so the
    // mapping is a staleOnly candidate (same fixture as Task #500).
    mocks.items.set("reg-1", {
      state: runnableState("a", {
        lastRun: { jobInstanceId: "ji-a", status: "Completed", startedAt: "t" },
        verification: {
          verdict: "verified",
          basis: "row_count_parity",
          jobInstanceId: "ji-a",
          checkedAt: "2026-06-30T00:00:00.000Z",
          expectedRows: 123456,
          countedRows: 123456,
        },
      }),
      version: 1,
    });
    mocks.fabric.runCopyJobOnDemand.mockResolvedValue({
      ok: false,
      error: "Fabric API 429 — TooManyRequests: slow down",
      throttled: { retryAfterMs: 1 },
    });
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items/bulk-run").send({ staleOnly: true });
    expect(res.status).toBe(200);
    expect(res.body.totals).toMatchObject({ candidates: 1, processed: 1, throttled: 1, started: 0 });
    expect(res.body.results[0].outcome).toBe("throttled");
    const summary = mocks.appendAuditLog.mock.calls.filter(
      (c) => c[0].details.op === "movement_bulk_run_completed",
    );
    expect(summary[0][0].details).toMatchObject({ staleOnly: true, throttled: 1 });
  });

  it("a mapping edited to an unsupported source after item creation is not a candidate", async () => {
    seedConfig();
    seedCredential();
    // reg-2's item was created while the mapping was SQL-backed; it has
    // since been edited to an unsupported kind. reg-3's registry row is
    // gone entirely. Only reg-1 is a candidate — matching what the client
    // counts, and matching bulk-create's supported-only rule.
    mocks.listQvdRegistry.mockResolvedValue([
      sqlEntry(),
      sqlEntry({ id: "reg-2", filenamePattern: "b_*.qvd", upstreamKind: "unknown_kind" }),
    ]);
    mocks.items.set("reg-1", { state: runnableState("a"), version: 1 });
    mocks.items.set("reg-2", { state: runnableState("b"), version: 1 });
    mocks.items.set("reg-3", { state: runnableState("c"), version: 1 });
    mocks.fabric.runCopyJobOnDemand.mockResolvedValue({ ok: true, jobInstanceId: "ji-a" });
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items/bulk-run");
    expect(res.status).toBe(200);
    expect(res.body.totals.candidates).toBe(1);
    expect(res.body.results).toHaveLength(1);
    expect(res.body.results[0]).toMatchObject({ mappingId: "reg-1", outcome: "started" });
    expect(mocks.fabric.runCopyJobOnDemand).toHaveBeenCalledTimes(1);
  });

  it("Task #500 — staleOnly narrows candidates to server-derived stale landings only", async () => {
    seedConfig();
    seedCredential();
    mocks.listQvdRegistry.mockResolvedValue([
      sqlEntry(), // matches landingJob() → copy "2026-07-01 04:12:00", 123456 rows
      // Distinct pattern AND upstream table — genuinely unmatched by the
      // landing evidence, so no source facts exist for it.
      sqlEntry({
        id: "reg-2",
        filenamePattern: "b_*.qvd",
        upstreamConfig: {
          server: "corp-sql01.example.org",
          database: "EDW",
          schema: "dbo",
          table: "dim_customer",
        },
      }),
      sqlEntry({ id: "reg-3", filenamePattern: "c_*.qvd" }), // never run
    ]);
    mocks.getConversionJobs.mockResolvedValue([landingJob()]);
    // reg-1: verified BEFORE the copy timestamp → stale.
    mocks.items.set("reg-1", {
      state: runnableState("a", {
        lastRun: { jobInstanceId: "ji-a", status: "Completed", startedAt: "t" },
        verification: {
          verdict: "verified",
          basis: "row_count_parity",
          jobInstanceId: "ji-a",
          checkedAt: "2026-06-30T00:00:00.000Z",
          expectedRows: 123456,
          countedRows: 123456,
        },
      }),
      version: 1,
    });
    // reg-2: verified, no newer-source evidence → unknown, NOT stale —
    // runnable in a plain bulk-run but excluded under staleOnly.
    mocks.items.set("reg-2", {
      state: runnableState("b", {
        lastRun: { jobInstanceId: "ji-b", status: "Completed", startedAt: "t" },
        verification: {
          verdict: "verified",
          basis: "row_count_parity",
          jobInstanceId: "ji-b",
          checkedAt: "2026-07-02T00:00:00.000Z",
          expectedRows: 5,
          countedRows: 5,
        },
      }),
      version: 1,
    });
    // reg-3: idle item, never run → no freshness assessment at all.
    mocks.items.set("reg-3", { state: runnableState("c"), version: 1 });
    mocks.fabric.runCopyJobOnDemand.mockResolvedValue({ ok: true, jobInstanceId: "ji-new" });
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items/bulk-run").send({
      staleOnly: true,
    });
    expect(res.status).toBe(200);
    expect(res.body.totals).toEqual({
      candidates: 1,
      processed: 1,
      started: 1,
      refused: 0,
      failed: 0,
      throttled: 0,
      remaining: 0,
    });
    expect(res.body.results).toHaveLength(1);
    expect(res.body.results[0]).toMatchObject({ mappingId: "reg-1", outcome: "started" });
    expect(mocks.fabric.runCopyJobOnDemand).toHaveBeenCalledTimes(1);
    // The action summary discloses the scope.
    const summary = mocks.appendAuditLog.mock.calls.filter(
      (c) => c[0].details.op === "movement_bulk_run_completed",
    );
    expect(summary).toHaveLength(1);
    expect(summary[0][0].details.staleOnly).toBe(true);
  });

  it("Task #500 — staleOnly with nothing stale starts nothing (never widens to the estate)", async () => {
    seedConfig();
    seedCredential();
    // Idle, runnable, but never verified → unknown, not stale.
    mocks.items.set("reg-1", {
      state: runnableState("a", {
        lastRun: { jobInstanceId: "ji-a", status: "Completed", startedAt: "t" },
      }),
      version: 1,
    });
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items/bulk-run").send({
      staleOnly: true,
    });
    expect(res.status).toBe(200);
    expect(res.body.totals.candidates).toBe(0);
    expect(res.body.results).toHaveLength(0);
    expect(mocks.fabric.runCopyJobOnDemand).not.toHaveBeenCalled();
  });

  it("Task #500 — non-boolean staleOnly is a 400, not a silent default", async () => {
    seedConfig();
    seedCredential();
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items/bulk-run").send({
      staleOnly: "yes",
    });
    expect(res.status).toBe(400);
  });
});

// ─── Task #504 — landing-facts cache ─────────────────────────────────────
//
// The landing-facts build (a full conversion-jobs rescan) is memoized and
// validated against the app_settings version token on every read. These
// tests pin the contract: snapshot reads serve the memo while the token
// is unchanged, any token change forces a rebuild, and ACTION paths
// (stale-scoped bulk-run) always rescan regardless of memo state.

describe("Task #504 — landing-facts cache", () => {
  /** Verified BEFORE landingJob()'s copy stamp (2026-07-01 04:12:00) →
   * verdict "stale" (same fixture family as the Task #500 tests). */
  function staleItemState() {
    return {
      itemId: "item-1",
      displayName: "n",
      workspaceId: WS,
      createdAt: "t",
      sourceBinding: "unknown",
      lastRun: { jobInstanceId: "ji-a", status: "Completed", startedAt: "t" },
      verification: {
        verdict: "verified",
        basis: "row_count_parity",
        jobInstanceId: "ji-a",
        checkedAt: "2026-06-30T00:00:00.000Z",
        expectedRows: 123456,
        countedRows: 123456,
      },
    };
  }

  it("snapshot GETs share one conversion-jobs scan while the version token is unchanged", async () => {
    seedConfig();
    seedCredential();
    mocks.getConversionJobs.mockResolvedValue([landingJob()]);
    mocks.items.set("reg-1", { state: staleItemState(), version: 1 });
    const app = buildApp();
    const first = await request(app).get("/api/admin/fabric-movement");
    expect(first.status).toBe(200);
    expect(first.body.mappings[0].freshness?.verdict).toBe("stale");
    const second = await request(app).get("/api/admin/fabric-movement");
    expect(second.status).toBe(200);
    // Same verdict, ONE scan: the second GET was served from the memo
    // (the PHI gate takes its own separately-cached landing read; without
    // the memo this pair of GETs cost at least two scans).
    expect(second.body.mappings[0].freshness?.verdict).toBe("stale");
    expect(mocks.getConversionJobs).toHaveBeenCalledTimes(1);
  });

  it("a version-token change forces a rebuild — verdicts never outlive the rows they summarize", async () => {
    seedConfig();
    seedCredential();
    mocks.getConversionJobs.mockResolvedValue([landingJob()]);
    mocks.items.set("reg-1", { state: staleItemState(), version: 1 });
    const app = buildApp();
    const first = await request(app).get("/api/admin/fabric-movement");
    expect(first.body.mappings[0].freshness?.verdict).toBe("stale");
    expect(mocks.getConversionJobs).toHaveBeenCalledTimes(1);

    // Simulate what every conversion_report write does in the same
    // transaction: bump the version token alongside the changed row. The
    // rebuilt facts now carry a copy stamped BEFORE the verification
    // (2026-06-29 < 2026-06-30), so "stale" must give way to the honest
    // unknown — a memo serve would keep reporting the old verdict.
    mocks.appSettings.set(LANDING_FACTS_VERSION_KEY, "token-2");
    const recopied = landingJob();
    recopied.conversionReport.qvdMetadata.creationTime = "2026-06-29 00:00:00";
    mocks.getConversionJobs.mockResolvedValue([recopied]);
    const second = await request(app).get("/api/admin/fabric-movement");
    expect(second.status).toBe(200);
    expect(mocks.getConversionJobs).toHaveBeenCalledTimes(2);
    expect(second.body.mappings[0].freshness).toMatchObject({
      verdict: "unknown",
      unknownReason: "no_cadence",
    });
  });

  it("stale-scoped bulk-run rescans at action time even when the snapshot memo is warm", async () => {
    seedConfig();
    seedCredential();
    mocks.getConversionJobs.mockResolvedValue([landingJob()]);
    mocks.items.set("reg-1", { state: staleItemState(), version: 1 });
    mocks.fabric.runCopyJobOnDemand.mockResolvedValue({ ok: true, jobInstanceId: "ji-new" });
    const app = buildApp();

    // Warm the memo through the snapshot.
    const snap = await request(app).get("/api/admin/fabric-movement");
    expect(snap.body.mappings[0].freshness?.verdict).toBe("stale");
    const scansAfterSnapshot = mocks.getConversionJobs.mock.calls.length;

    // Token UNCHANGED — a cached read would serve the memo. The action
    // path must rescan anyway (fresh facts at action time, never a
    // cached stale set).
    const res = await post(app, "/api/admin/fabric-movement/items/bulk-run").send({
      staleOnly: true,
    });
    expect(res.status).toBe(200);
    expect(res.body.totals.started).toBe(1);
    expect(mocks.getConversionJobs.mock.calls.length).toBeGreaterThan(scansAfterSnapshot);
  });

  it("concurrent misses for the same scope share ONE build (no stampede)", async () => {
    const resolvers: Array<(jobs: unknown[]) => void> = [];
    mocks.getConversionJobs.mockImplementation(
      () => new Promise((resolve) => resolvers.push(resolve as (jobs: unknown[]) => void)),
    );
    const entry = sqlEntry() as never;
    const p1 = landingFactsForEntries(SYSTEM_SCOPE, [entry]);
    const p2 = landingFactsForEntries(SYSTEM_SCOPE, [entry]);
    // Wait until the first build reaches the jobs scan.
    await vi.waitFor(() => expect(resolvers.length).toBeGreaterThan(0));
    resolvers.forEach((resolve) => resolve([landingJob()]));
    const [m1, m2] = await Promise.all([p1, p2]);
    expect(m1.get("reg-1")?.recordCount).toBe(123456);
    expect(m2.get("reg-1")?.recordCount).toBe(123456);
    expect(mocks.getConversionJobs).toHaveBeenCalledTimes(1);
  });

  it("fresh:true bypasses a warm memo outright", async () => {
    mocks.getConversionJobs.mockResolvedValue([landingJob()]);
    const entry = sqlEntry() as never;
    await landingFactsForEntries(SYSTEM_SCOPE, [entry]);
    expect(mocks.getConversionJobs).toHaveBeenCalledTimes(1);
    // Cached read: memo serve, no new scan.
    await landingFactsForEntries(SYSTEM_SCOPE, [entry]);
    expect(mocks.getConversionJobs).toHaveBeenCalledTimes(1);
    // Action read: rescan despite the warm memo and unchanged token.
    await landingFactsForEntries(SYSTEM_SCOPE, [entry], { fresh: true });
    expect(mocks.getConversionJobs).toHaveBeenCalledTimes(2);
  });

  it("scoped readers never share the admin memo entry", async () => {
    mocks.getConversionJobs.mockResolvedValue([landingJob()]);
    const entry = sqlEntry() as never;
    await landingFactsForEntries(SYSTEM_SCOPE, [entry]);
    // Analyst with a department allowlist: the SQL predicate differs, so
    // the memo entry must too — scoped facts are never served from the
    // unscoped build (and vice versa).
    await landingFactsForEntries(
      { role: "analyst", departmentAllowlist: ["Claims"], dataClassAllowlist: null },
      [entry],
    );
    expect(mocks.getConversionJobs).toHaveBeenCalledTimes(2);
    // Admin again: still one shared unscoped entry.
    await landingFactsForEntries(
      { role: "admin", departmentAllowlist: null, dataClassAllowlist: null },
      [entry],
    );
    expect(mocks.getConversionJobs).toHaveBeenCalledTimes(2);
  });

  it("a failed build is never memoized — the next read retries and succeeds", async () => {
    const entry = sqlEntry() as never;
    mocks.getConversionJobs.mockRejectedValueOnce(new Error("jobs table unavailable"));
    await expect(landingFactsForEntries(SYSTEM_SCOPE, [entry])).rejects.toThrow(
      "jobs table unavailable",
    );
    mocks.getConversionJobs.mockResolvedValue([landingJob()]);
    const map = await landingFactsForEntries(SYSTEM_SCOPE, [entry]);
    expect(map.get("reg-1")?.recordCount).toBe(123456);
  });

  it("a version-token read failure fails the read loudly — the memo is never served on error", async () => {
    mocks.getConversionJobs.mockResolvedValue([landingJob()]);
    const entry = sqlEntry() as never;
    // Warm the memo first.
    await landingFactsForEntries(SYSTEM_SCOPE, [entry]);
    const storageModule = await import("../storage");
    const getAppSetting = storageModule.storage.getAppSetting as ReturnType<typeof vi.fn>;
    getAppSetting.mockRejectedValueOnce(new Error("settings read failed"));
    // The warm memo must NOT paper over the failed validation read —
    // serving it would mean verdicts whose freshness can't be proven.
    await expect(landingFactsForEntries(SYSTEM_SCOPE, [entry])).rejects.toThrow(
      "settings read failed",
    );
  });
});

// ─── Task #493 — PHI-aware movement gate ────────────────────────────────

describe("Task #493 — PHI movement gate", () => {
  const phiEntry = () =>
    sqlEntry({
      id: "reg-phi",
      filenamePattern: "patient_records_*.qvd",
      upstreamConfig: {
        server: "corp-sql01.example.org",
        database: "EDW",
        schema: "dbo",
        table: "member_roster",
      },
    });

  function seedEstate() {
    const clearEntry = sqlEntry();
    const phi = phiEntry();
    mocks.listQvdRegistry.mockResolvedValue([clearEntry, phi]);
    mocks.getQvdRegistryEntry.mockImplementation(async (id: string) =>
      id === "reg-phi" ? phi : id === "reg-1" ? clearEntry : undefined,
    );
  }

  function seedMovementPolicy(p: { mode: string; ackMinRole: string }) {
    mocks.appSettings.set("phi.movement.policy", `enc:${JSON.stringify(p)}`);
  }

  function itemState(suffix: string) {
    return {
      itemId: `item-${suffix}`,
      displayName: `Move ${suffix}`,
      workspaceId: WS,
      createdAt: "t",
      sourceBinding: "unknown",
    };
  }

  async function phiOf(app: express.Express, id: string) {
    const res = await request(app).get("/api/admin/fabric-movement");
    expect(res.status).toBe(200);
    return res.body.mappings.find((m: { id: string }) => m.id === id)?.phi;
  }

  it("snapshot carries a server-evaluated verdict per mapping plus the policy", async () => {
    seedEstate();
    const app = buildApp();
    const res = await request(app).get("/api/admin/fabric-movement");
    expect(res.status).toBe(200);
    expect(res.body.phiMovementPolicy).toEqual({
      mode: "warn_and_acknowledge",
      ackMinRole: "admin",
    });
    const rows = Object.fromEntries(
      res.body.mappings.map((m: { id: string; phi: unknown }) => [m.id, m.phi]),
    ) as Record<string, any>;
    expect(rows["reg-1"].gate).toBe("allow");
    expect(rows["reg-1"].classification.status).toBe("clear");
    expect(rows["reg-phi"].gate).toBe("require_ack");
    expect(
      rows["reg-phi"].classification.triggers.some(
        (t: { class: string }) => t.class === "phi_indicative_field_name",
      ),
    ).toBe(true);
    expect(rows["reg-phi"].limitsNote).toBe(MOVEMENT_PHI_LIMITS_NOTE);
    // No landing copy exists → the field-name surface is honestly "not examined".
    const fieldSurface = rows["reg-phi"].classification.surfaces.find(
      (s: { surface: string }) => s.surface === "field_names",
    );
    expect(fieldSurface.examined).toBe(false);
    expect(fieldSurface.note).toBeTruthy();
  });

  it("create refuses a flagged mapping with 409 + verdict; Fabric never called", async () => {
    seedEstate();
    seedConfig();
    seedCredential();
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items").send({ mappingId: "reg-phi" });
    expect(res.status).toBe(409);
    expect(res.body.phi.gate).toBe("require_ack");
    expect(mocks.fabric.createCopyJobItem).not.toHaveBeenCalled();
  });

  it("run refuses a flagged mapping; a clear mapping is unaffected", async () => {
    seedEstate();
    seedConfig();
    seedCredential();
    mocks.items.set("reg-phi", { state: itemState("p"), version: 1 });
    mocks.items.set("reg-1", { state: itemState("a"), version: 1 });
    mocks.fabric.runCopyJobOnDemand.mockResolvedValue({ ok: true, jobInstanceId: "ji-1" });
    const app = buildApp();
    const refused = await post(app, "/api/admin/fabric-movement/items/reg-phi/run");
    expect(refused.status).toBe(409);
    expect(refused.body.phi.gate).toBe("require_ack");
    expect(mocks.fabric.runCopyJobOnDemand).not.toHaveBeenCalled();
    const ok = await post(app, "/api/admin/fabric-movement/items/reg-1/run");
    expect(ok.status).toBe(202);
  });

  it("acknowledge lifecycle: 404 unknown, 409 clear, 409 stale signature, 200 unlocks + audits", async () => {
    seedEstate();
    seedConfig();
    seedCredential();
    const app = buildApp();
    expect(
      (
        await post(app, "/api/admin/fabric-movement/phi/nope/acknowledge").send({
          signature: "a".repeat(64),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await post(app, "/api/admin/fabric-movement/phi/reg-1/acknowledge").send({
          signature: "a".repeat(64),
        })
      ).status,
    ).toBe(409);
    const stale = await post(app, "/api/admin/fabric-movement/phi/reg-phi/acknowledge").send({
      signature: "a".repeat(64),
    });
    expect(stale.status).toBe(409);
    expect(stale.body.phi.classification.signature).toBeTruthy();

    const sig = (await phiOf(app, "reg-phi")).classification.signature;
    const ok = await post(app, "/api/admin/fabric-movement/phi/reg-phi/acknowledge").send({
      signature: sig,
      note: "Reviewed with compliance.",
    });
    expect(ok.status).toBe(200);
    expect(ok.body.phi.gate).toBe("allow");
    expect(ok.body.phi.acknowledgment.current).toBe(true);
    expect(mocks.appendAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "qvd_registry_changed",
        details: expect.objectContaining({ op: "movement_phi_acknowledged" }),
      }),
    );

    // The gate now admits the create.
    mocks.fabric.createCopyJobItem.mockResolvedValue({ ok: true, itemId: "item-9" });
    const create = await post(app, "/api/admin/fabric-movement/items").send({
      mappingId: "reg-phi",
    });
    expect(create.status).toBe(201);
  });

  it("ackMinRole admin rejects analysts; a policy set to analyst admits them", async () => {
    seedEstate();
    const app = buildApp();
    const sig = (await phiOf(app, "reg-phi")).classification.signature;
    mocks.user = ANALYST;
    expect(
      (
        await post(app, "/api/admin/fabric-movement/phi/reg-phi/acknowledge").send({
          signature: sig,
        })
      ).status,
    ).toBe(403);
    seedMovementPolicy({ mode: "warn_and_acknowledge", ackMinRole: "analyst" });
    resetPolicyForTest();
    invalidateMovementPhiCache();
    const ok = await post(app, "/api/admin/fabric-movement/phi/reg-phi/acknowledge").send({
      signature: sig,
    });
    expect(ok.status).toBe(200);
    expect(ok.body.phi.acknowledgment.acknowledgedBy).toBe("alice");
  });

  it("block mode: gate blocks and an acknowledgment is refused outright", async () => {
    seedEstate();
    seedMovementPolicy({ mode: "block", ackMinRole: "admin" });
    const app = buildApp();
    const phi = await phiOf(app, "reg-phi");
    expect(phi.gate).toBe("block");
    const ack = await post(app, "/api/admin/fabric-movement/phi/reg-phi/acknowledge").send({
      signature: phi.classification.signature,
    });
    expect(ack.status).toBe(409);
  });

  it("bulk-create keeps flagged mappings as candidates and refuses them itemized", async () => {
    seedEstate();
    seedConfig();
    seedCredential();
    mocks.fabric.createCopyJobItem.mockResolvedValue({ ok: true, itemId: "item-1" });
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items/bulk-create");
    expect(res.status).toBe(200);
    expect(res.body.totals.candidates).toBe(2);
    const phiRow = res.body.results.find((r: { mappingId: string }) => r.mappingId === "reg-phi");
    expect(phiRow.outcome).toBe("refused");
    expect(phiRow.reason).toMatch(/PHI/i);
    const clearRow = res.body.results.find((r: { mappingId: string }) => r.mappingId === "reg-1");
    expect(clearRow.outcome).toBe("created");
  });

  it("bulk-run refuses flagged mappings itemized while clear ones start", async () => {
    seedEstate();
    seedConfig();
    seedCredential();
    mocks.items.set("reg-phi", { state: itemState("p"), version: 1 });
    mocks.items.set("reg-1", { state: itemState("a"), version: 1 });
    mocks.fabric.runCopyJobOnDemand.mockResolvedValue({ ok: true, jobInstanceId: "ji-1" });
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items/bulk-run");
    expect(res.status).toBe(200);
    expect(
      res.body.results.find((r: { mappingId: string }) => r.mappingId === "reg-phi").outcome,
    ).toBe("refused");
    expect(
      res.body.results.find((r: { mappingId: string }) => r.mappingId === "reg-1").outcome,
    ).toBe("started");
    expect(mocks.fabric.runCopyJobOnDemand).toHaveBeenCalledTimes(1);
  });

  it("a broken evaluation fails closed: error gate refuses movement AND acknowledgment", async () => {
    seedEstate();
    seedConfig();
    seedCredential();
    mocks.listQvdInventoryReviewFacts.mockRejectedValue(new Error("db down"));
    const app = buildApp();
    const phi = await phiOf(app, "reg-1");
    expect(phi.gate).toBe("error");
    const create = await post(app, "/api/admin/fabric-movement/items").send({
      mappingId: "reg-1",
    });
    expect(create.status).toBe(409);
    expect(mocks.fabric.createCopyJobItem).not.toHaveBeenCalled();
    const ack = await post(app, "/api/admin/fabric-movement/phi/reg-1/acknowledge").send({
      signature: "a".repeat(64),
    });
    expect(ack.status).toBe(409);
  });
});

describe("Task #493 — evidence pack endpoint", () => {
  function seedEstate() {
    const clearEntry = sqlEntry();
    const phi = sqlEntry({ id: "reg-phi", filenamePattern: "patient_records_*.qvd" });
    mocks.listQvdRegistry.mockResolvedValue([clearEntry, phi]);
    mocks.getQvdRegistryEntry.mockImplementation(async (id: string) =>
      id === "reg-phi" ? phi : id === "reg-1" ? clearEntry : undefined,
    );
  }

  it("admin-only; CSV names mappings, states zero movement, download is audited", async () => {
    seedEstate();
    const app = buildApp();
    mocks.user = ANALYST;
    expect(
      (await request(app).get("/api/admin/fabric-movement/evidence-pack?format=csv")).status,
    ).toBe(403);
    mocks.user = ADMIN;
    const res = await request(app).get("/api/admin/fabric-movement/evidence-pack?format=csv");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("text/csv");
    expect(res.headers["content-disposition"]).toContain("vizshift-movement-evidence-");
    expect(res.text).toContain("patient_records_*.qvd");
    expect(res.text).toContain("Nothing has moved via VizShift");
    expect(mocks.createAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "file_downloaded",
        details: expect.objectContaining({ op: "movement_evidence_pack" }),
      }),
    );
  });

  it("PDF format returns real PDF bytes", async () => {
    seedEstate();
    const app = buildApp();
    const res = await request(app).get("/api/admin/fabric-movement/evidence-pack?format=pdf");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("application/pdf");
    const buf = res.body as Buffer;
    expect(Buffer.isBuffer(buf)).toBe(true);
    expect(buf.subarray(0, 8).toString("latin1")).toContain("%PDF-1.4");
  });

  it("mappingId scoping: unknown id 404s; a known id narrows the pack", async () => {
    seedEstate();
    const app = buildApp();
    expect(
      (
        await request(app).get(
          "/api/admin/fabric-movement/evidence-pack?format=csv&mappingId=nope",
        )
      ).status,
    ).toBe(404);
    const res = await request(app).get(
      "/api/admin/fabric-movement/evidence-pack?format=csv&mappingId=reg-1",
    );
    expect(res.status).toBe(200);
    expect(res.text).toContain("sales_*.qvd");
    expect(res.text).not.toContain("patient_records_*.qvd");
  });

  it("Task #500 — a failed landing-facts read leaves pack freshness unassessed, never claimed", async () => {
    seedEstate();
    // Completed + verified state that WOULD classify stale if the landing
    // facts were readable (copy 2026-07-01 postdates verified 2026-06-30).
    seedItemState({
      itemId: "item-1",
      displayName: "n",
      workspaceId: WS,
      createdAt: "t",
      sourceBinding: "unknown",
      lastRun: { jobInstanceId: "ji-1", status: "Completed", startedAt: "t" },
      verification: {
        verdict: "verified",
        basis: "row_count_parity",
        jobInstanceId: "ji-1",
        checkedAt: "2026-06-30T00:00:00.000Z",
        expectedRows: 123456,
        countedRows: 123456,
      },
    });
    mocks.getConversionJobs.mockRejectedValue(new Error("jobs table unavailable"));
    const app = buildApp();
    const csv = await request(app).get("/api/admin/fabric-movement/evidence-pack?format=csv");
    expect(csv.status).toBe(200);
    // No stale claim, and no fabricated "No newer source copy is
    // recorded" — the freshness cells are simply empty.
    expect(csv.text).not.toContain("later than the verified arrival");
    expect(csv.text).not.toContain("No newer source copy is recorded");
    const pdf = await request(app).get("/api/admin/fabric-movement/evidence-pack?format=pdf");
    expect(pdf.status).toBe(200);
    expect((pdf.body as Buffer).toString("latin1")).not.toContain("stale-source evidence");
  });
});

// ─── Task #493 review hardening — freshness, TOCTOU, leak boundaries ────
//
// Three properties the architect review demanded proof of:
//  1. A policy edit on ANOTHER replica (no local cache invalidation) is
//     honored by decision paths immediately — they read storage, not cache.
//  2. A registry edit in the window between a route's early gate and the
//     Fabric side effect is caught by the final re-check.
//  3. Raw failure text (which can name hosts/users) never crosses into the
//     snapshot, refusal payloads, or either evidence pack format.

describe("Task #493 — gate hardening (review round)", () => {
  function seedEstate() {
    const clearEntry = sqlEntry();
    const phi = sqlEntry({ id: "reg-phi", filenamePattern: "patient_records_*.qvd" });
    mocks.listQvdRegistry.mockResolvedValue([clearEntry, phi]);
    mocks.getQvdRegistryEntry.mockImplementation(async (id: string) =>
      id === "reg-phi" ? phi : id === "reg-1" ? clearEntry : undefined,
    );
  }

  function hardeningItemState(suffix: string) {
    return {
      itemId: `item-${suffix}`,
      displayName: `Move ${suffix}`,
      workspaceId: WS,
      createdAt: "t",
      sourceBinding: "unknown",
    };
  }

  async function phiOf(app: express.Express, id: string) {
    const res = await request(app).get("/api/admin/fabric-movement");
    expect(res.status).toBe(200);
    return res.body.mappings.find((m: { id: string }) => m.id === id)?.phi;
  }

  it("a policy flipped to block on ANOTHER replica refuses even an acknowledged mapping", async () => {
    seedEstate();
    seedConfig();
    seedCredential();
    const app = buildApp();
    // Acknowledge under warn mode → allow, priming this replica's policy
    // and snapshot caches with the permissive state.
    const before = await phiOf(app, "reg-phi");
    expect(before.gate).toBe("require_ack");
    const ackRes = await post(app, "/api/admin/fabric-movement/phi/reg-phi/acknowledge").send({
      signature: before.classification.signature,
    });
    expect(ackRes.status).toBe(200);
    expect(ackRes.body.phi.gate).toBe("allow");
    expect((await phiOf(app, "reg-phi")).gate).toBe("allow");
    // Another replica saves block mode: the stored setting changes but
    // NOTHING invalidates this process's 60s policy cache.
    mocks.appSettings.set(
      "phi.movement.policy",
      `enc:${JSON.stringify({ mode: "block", ackMinRole: "admin" })}`,
    );
    // The decision path must read through the cache and refuse as block —
    // an existing acknowledgment never overrides block mode.
    const res = await post(app, "/api/admin/fabric-movement/items").send({ mappingId: "reg-phi" });
    expect(res.status).toBe(409);
    expect(res.body.phi.gate).toBe("block");
    expect(mocks.fabric.createCopyJobItem).not.toHaveBeenCalled();
  });

  it("a registry edit between the early gate and the Fabric call refuses the run", async () => {
    const clearEntry = sqlEntry();
    const edited = sqlEntry({ filenamePattern: "patient_records_*.qvd" });
    mocks.listQvdRegistry.mockResolvedValue([clearEntry]);
    let fetches = 0;
    // First fetch (route entry + early gate): the clear row. Every fetch
    // after that (the final pre-side-effect re-check): the row as edited
    // by a concurrent admin to a PHI-indicative pattern.
    mocks.getQvdRegistryEntry.mockImplementation(async () =>
      ++fetches === 1 ? clearEntry : edited,
    );
    seedConfig();
    seedCredential();
    mocks.items.set("reg-1", { state: hardeningItemState("a"), version: 1 });
    mocks.fabric.runCopyJobOnDemand.mockResolvedValue({ ok: true, jobInstanceId: "ji-x" });
    const app = buildApp();
    const res = await post(app, "/api/admin/fabric-movement/items/reg-1/run");
    expect(res.status).toBe(409);
    expect(res.body.phi.gate).toBe("require_ack");
    expect(mocks.fabric.runCopyJobOnDemand).not.toHaveBeenCalled();
  });

  it("raw failure text stays out of snapshot, refusals, and both evidence pack formats", async () => {
    const RAW = "RAW-DB-DETAIL Login failed for user 'sa' at corp-sql01";
    seedEstate();
    seedConfig();
    seedCredential();
    mocks.listQvdInventoryReviewFacts.mockRejectedValue(new Error(RAW));
    const app = buildApp();
    const snap = await request(app).get("/api/admin/fabric-movement");
    expect(snap.status).toBe(200);
    const snapText = JSON.stringify(snap.body);
    expect(snapText).not.toContain("RAW-DB-DETAIL");
    expect(snapText).not.toContain("Login failed");
    const phi = snap.body.mappings.find((m: { id: string }) => m.id === "reg-phi").phi;
    expect(phi.gate).toBe("error");
    expect(phi.classification.error).toBe(MOVEMENT_PHI_ERROR_TEXT);
    const create = await post(app, "/api/admin/fabric-movement/items").send({
      mappingId: "reg-phi",
    });
    expect(create.status).toBe(409);
    expect(JSON.stringify(create.body)).not.toContain("RAW-DB-DETAIL");
    const csv = await request(app).get("/api/admin/fabric-movement/evidence-pack?format=csv");
    expect(csv.status).toBe(200);
    expect(csv.text).not.toContain("RAW-DB-DETAIL");
    expect(csv.text).not.toContain("Login failed");
    const pdf = await request(app).get("/api/admin/fabric-movement/evidence-pack?format=pdf");
    expect(pdf.status).toBe(200);
    const pdfBytes =
      typeof pdf.text === "string" && pdf.text.length > 0
        ? pdf.text
        : Buffer.from(pdf.body as Buffer).toString("latin1");
    expect(pdfBytes).not.toContain("RAW-DB-DETAIL");
    expect(pdfBytes).not.toContain("Login failed");
  });

  it("an analyst acknowledgment is refused when ANOTHER replica tightened ackMinRole to admin", async () => {
    seedEstate();
    seedConfig();
    seedCredential();
    // This replica's policy: analysts may acknowledge. Prime the caches.
    mocks.appSettings.set(
      "phi.movement.policy",
      `enc:${JSON.stringify({ mode: "warn_and_acknowledge", ackMinRole: "analyst" })}`,
    );
    const app = buildApp();
    const before = await phiOf(app, "reg-phi");
    expect(before.gate).toBe("require_ack");
    // Another replica tightens acknowledgment to admin-only — nothing
    // invalidates this process's cached policy copy.
    mocks.appSettings.set(
      "phi.movement.policy",
      `enc:${JSON.stringify({ mode: "warn_and_acknowledge", ackMinRole: "admin" })}`,
    );
    mocks.user = ANALYST;
    const ack = await post(app, "/api/admin/fabric-movement/phi/reg-phi/acknowledge").send({
      signature: before.classification.signature,
    });
    expect(ack.status).toBe(403);
    // No acknowledgment was stored — movement stays locked for everyone.
    mocks.user = ADMIN;
    const create = await post(app, "/api/admin/fabric-movement/items").send({
      mappingId: "reg-phi",
    });
    expect(create.status).toBe(409);
    expect(create.body.phi.gate).toBe("require_ack");
    expect(mocks.fabric.createCopyJobItem).not.toHaveBeenCalled();
  });
});

describe("GET /api/admin/fabric-movement/throttle-observations (Task #513)", () => {
  // The endpoint surfaces the REAL evidence ring inside services/fabricApi
  // (the vi.mock spreads importOriginal, so getFabricThrottleObservations
  // here IS the real one). Seeding therefore goes through the actual
  // module's fetch chokepoint — exactly the path a live throttle takes.
  async function realFabricApi() {
    return vi.importActual<typeof import("../services/fabricApi")>("../services/fabricApi");
  }

  beforeEach(async () => {
    (await realFabricApi()).resetFabricThrottleObservations();
  });

  it("requires an authenticated admin", async () => {
    mocks.user = null;
    const app = buildApp();
    expect((await request(app).get("/api/admin/fabric-movement/throttle-observations")).status).toBe(401);
    mocks.user = ANALYST;
    expect((await request(app).get("/api/admin/fabric-movement/throttle-observations")).status).toBe(403);
  });

  it("empty state is honest: constants exposed, verdict says nothing observed yet", async () => {
    mocks.user = ADMIN;
    const res = await request(buildApp()).get("/api/admin/fabric-movement/throttle-observations");
    expect(res.status).toBe(200);
    expect(res.body.constants.throttleErrorCodes).toEqual([
      "RequestBlocked",
      "Throttled",
      "TooManyRequests",
    ]);
    expect(res.body.constants.maxRetries).toBe(3);
    expect(res.body.total).toBe(0);
    expect(res.body.observations).toEqual([]);
    expect(res.body.comparison.verdict).toContain("No throttle signals have been observed");
    expect(res.body.note).toContain("scripts/pilot-throttle-burst.ts");
  });

  it("returns observed throttles verbatim and a clean verdict when forms match the parser", async () => {
    const real = await realFabricApi();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const fetchImpl = (async () =>
        ({
          status: 429,
          headers: { get: (n: string) => (n.toLowerCase() === "retry-after" ? "7" : null) },
          text: async () => JSON.stringify({ errorCode: "TooManyRequests", message: "slow down" }),
        }) as unknown as Response) as unknown as typeof fetch;
      await real.listWorkspaceItems(
        { token: "tok", workspaceId: WS },
        { fetchImpl, sleep: async () => {} },
      );
    } finally {
      warn.mockRestore();
    }
    mocks.user = ADMIN;
    const res = await request(buildApp()).get("/api/admin/fabric-movement/throttle-observations");
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(1);
    expect(res.body.observations[0]).toMatchObject({
      method: "GET",
      status: 429,
      errorCode: "TooManyRequests",
      errorCodeInKnownList: true,
      retryAfterRaw: "7",
      retryAfterForm: "delta-seconds",
      retryAfterParsedMs: 7000,
    });
    expect(res.body.comparison.retryAfterFormsObserved).toEqual(["delta-seconds"]);
    expect(res.body.comparison.unparseableRetryAfterCount).toBe(0);
    expect(res.body.comparison.errorCodesNotInKnownList).toEqual([]);
    expect(res.body.comparison.verdict).toContain("match what the retry path handles");
  });

  it("names a mismatch: unknown errorCode and unparseable Retry-After flip the verdict with the fix", async () => {
    const real = await realFabricApi();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const responses = [
        { status: 429, retryAfter: "-1", body: { errorCode: "SomethingNewFromMicrosoft" } },
        { status: 429, retryAfter: "5", body: { errorCode: "TooManyRequests" } },
      ];
      const fetchImpl = (async () => {
        const next = responses.shift()!;
        return {
          status: next.status,
          headers: {
            get: (n: string) => (n.toLowerCase() === "retry-after" ? next.retryAfter : null),
          },
          text: async () => JSON.stringify(next.body),
        } as unknown as Response;
      }) as unknown as typeof fetch;
      const deps = { fetchImpl, sleep: async () => {} };
      await real.listWorkspaceItems({ token: "tok", workspaceId: WS }, deps);
      await real.listWorkspaceItems({ token: "tok", workspaceId: WS }, deps);
    } finally {
      warn.mockRestore();
    }
    mocks.user = ADMIN;
    const res = await request(buildApp()).get("/api/admin/fabric-movement/throttle-observations");
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(2);
    expect(res.body.comparison.errorCodesNotInKnownList).toEqual(["SomethingNewFromMicrosoft"]);
    expect(res.body.comparison.unparseableRetryAfterCount).toBe(1);
    expect(res.body.comparison.verdict).toContain("MISMATCH");
    expect(res.body.comparison.verdict).toContain("regression test");
  });

  it("a mismatch evicted from the bounded ring still flips the verdict — aggregates are the source of truth", async () => {
    const real = await realFabricApi();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      let call = 0;
      const fetchImpl = (async () => {
        call += 1;
        const first = call === 1;
        return {
          status: 429,
          headers: {
            get: (n: string) =>
              n.toLowerCase() === "retry-after" ? (first ? "in a bit" : "1") : null,
          },
          text: async () =>
            JSON.stringify({ errorCode: first ? "EvictedMismatchCode" : "TooManyRequests" }),
        } as unknown as Response;
      }) as unknown as typeof fetch;
      const deps = { fetchImpl, sleep: async () => {} };
      const n = real.THROTTLE_OBSERVATION_CAP + 3;
      for (let i = 0; i < n; i += 1) {
        await real.listWorkspaceItems({ token: "tok", workspaceId: WS }, deps);
      }
    } finally {
      warn.mockRestore();
    }
    mocks.user = ADMIN;
    const res = await request(buildApp()).get("/api/admin/fabric-movement/throttle-observations");
    expect(res.status).toBe(200);
    // The ring no longer holds the mismatch…
    expect(
      (res.body.observations as Array<{ errorCode: string | null }>).some(
        (o) => o.errorCode === "EvictedMismatchCode",
      ),
    ).toBe(false);
    // …but the verdict still reports it, from aggregate counters…
    expect(res.body.comparison.verdict).toContain("MISMATCH");
    expect(res.body.comparison.errorCodesNotInKnownList).toEqual(["EvictedMismatchCode"]);
    expect(res.body.comparison.unknownErrorCodeCount).toBe(1);
    expect(res.body.comparison.unparseableRetryAfterCount).toBe(1);
    // …and the pinned store still holds the raw wire form verbatim.
    expect(res.body.mismatchObservations).toHaveLength(1);
    expect(res.body.mismatchObservations[0]).toMatchObject({
      errorCode: "EvictedMismatchCode",
      retryAfterRaw: "in a bit",
      retryAfterForm: "unparseable",
    });
  });
});
