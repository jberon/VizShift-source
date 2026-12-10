/**
 * Task #488 — full-journey proof of the Fabric data-movement path against
 * a REAL database with the REAL audit chain and the REAL fabricApi client
 * logic (LRO polling, paging, indeterminate marking, classification).
 *
 * The sibling suite (fabricMovement.test.ts) mocks the movement store and
 * the whole Fabric client, so it proves route logic in isolation. This
 * suite closes the two gaps that leaves:
 *
 *   1. The real fabric_movement_items claim/CAS rows, the real
 *      app_settings config/credential rows (real AES-GCM crypto), and the
 *      real tamper-evident audit chain — read back through the exact
 *      GET /api/audit-logs endpoint the admin UI uses.
 *   2. The real fabricApi request/response handling — only the HTTP layer
 *      is simulated, by a fake Microsoft tenant that speaks the documented
 *      Fabric REST shapes (201/202+LRO creates, continuationUri paging,
 *      job-instance polling, getDefinition read-back).
 *
 * Scenario coverage maps to docs/fabric-pilot-runbook.md's mishap table:
 * M-1 (Viewer-only SP), M-2 (no capacity), M-3 (run before binding),
 * M-4 (tenant setting off), M-5 (create outcome lost → reservation →
 * adoption), plus the happy walkthrough and two-replica interleavings.
 *
 * ONLY auth is mocked (principal injection) — and ../index's log helper
 * so jobs.ts (GET /api/audit-logs) doesn't drag in the server bootstrap.
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express, { type Express, type Request, type Response, type NextFunction } from "express";
import request from "supertest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.SESSION_SECRET = process.env.SESSION_SECRET ?? "x".repeat(32);

const WS = "11111111-2222-3333-4444-555555555555";
const FABRIC_ORIGIN = "https://api.fabric.microsoft.com/v1";

// ─── Fake Microsoft tenant ────────────────────────────────────────────────
// State container for the simulated Fabric tenant. Hoisted because the
// fabricApi vi.mock factory (also hoisted) closes over it. Behavior lives
// in fakeFabricFetch below; tests flip these knobs per scenario.
const sim = vi.hoisted(() => ({
  role: "contributor" as "contributor" | "viewer",
  spApiEnabled: true,
  onCapacity: true,
  createMode: "direct" as "direct" | "lro",
  /** M-5: record the item, then lose the response (socket drop). */
  dropCreateResponse: false,
  /** Entra refuses the token (credentialFactory throws this). */
  tokenError: null as string | null,
  /** id → { id, displayName, content } — the workspace's Copy job items. */
  items: new Map<string, { id: string; displayName: string; content: unknown }>(),
  ops: new Map<string, { itemId: string }>(),
  jobs: new Map<string, { itemId: string; script: string[]; cursor: number }>(),
  /** Statuses successive polls of a NEW job see (clamped at the end). */
  jobScript: ["InProgress", "Completed"] as string[],
  jobFailureReason: null as null | { errorCode: string; message: string },
  /** Copy-job list page size — finite values exercise continuationUri paging. */
  listPageSize: Number.POSITIVE_INFINITY,
  /** Latch: create POSTs block here until the test releases them. */
  createGate: null as null | Promise<void>,
  /** Task #491 — the workspace's lakehouse (SQL analytics endpoint lookup). */
  lakehouse: {
    missing: false,
    connectionString: "sim-lh.datawarehouse.fabric.microsoft.com" as string | null,
    provisioningStatus: "Success",
    displayName: "SimLakehouse",
  },
  /** Task #491 — scripted TDS COUNT_BIG outcome (the only simulated seam). */
  sqlCount: { ok: true, rows: 123456 } as
    | { ok: true; rows: number }
    | { ok: false; kind: "signin" | "table_not_found" | "query" | "transport"; error: string },
  sqlCountCalls: [] as Array<Record<string, unknown>>,
  counters: { item: 0, op: 0, job: 0, createCalls: 0, listCalls: 0 },
}));

function jsonResponse(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): { status: number; headers: Headers; text: () => Promise<string> } {
  return {
    status,
    headers: new Headers(headers),
    text: async () => (body === undefined ? "" : JSON.stringify(body)),
  };
}

/** The documented Fabric REST surface the movement path touches. */
async function fakeFabricFetch(
  rawUrl: string | URL,
  init?: { method?: string; body?: string },
): Promise<ReturnType<typeof jsonResponse>> {
  const url = new URL(String(rawUrl));
  const method = (init?.method ?? "GET").toUpperCase();
  const path = url.pathname;

  if (!sim.spApiEnabled) {
    // The tenant switch rejects service principals on EVERY API call.
    return jsonResponse(401, {
      errorCode: "PowerBINotAuthorizedException",
      message: "The caller is not authorized",
    });
  }

  const wsMatch = path.match(/^\/v1\/workspaces\/([^/]+)/);
  if (wsMatch && wsMatch[1] !== WS) {
    // Fabric hides workspaces a caller cannot see — wrong GUID and no
    // access are indistinguishable 404s.
    return jsonResponse(404, { errorCode: "WorkspaceNotFound", message: "Workspace not found" });
  }

  // Access-check probe: first page of the workspace item list (any type).
  if (method === "GET" && path === `/v1/workspaces/${WS}/items` && !url.searchParams.get("type")) {
    return jsonResponse(200, { value: [] });
  }

  // Adopt-by-name lookup: Copy job items, paged via continuationUri.
  if (method === "GET" && path === `/v1/workspaces/${WS}/items` && url.searchParams.get("type") === "CopyJob") {
    sim.counters.listCalls++;
    const all = Array.from(sim.items.values()).map((i) => ({ id: i.id, displayName: i.displayName }));
    const offset = Number(url.searchParams.get("offset") ?? "0");
    const page = Number.isFinite(sim.listPageSize)
      ? all.slice(offset, offset + sim.listPageSize)
      : all;
    const nextOffset = offset + page.length;
    const hasMore = Number.isFinite(sim.listPageSize) && nextOffset < all.length;
    return jsonResponse(200, {
      value: page,
      ...(hasMore
        ? { continuationUri: `${FABRIC_ORIGIN}/workspaces/${WS}/items?type=CopyJob&offset=${nextOffset}` }
        : {}),
    });
  }

  // Create Copy job item.
  if (method === "POST" && path === `/v1/workspaces/${WS}/copyJobs`) {
    sim.counters.createCalls++;
    if (sim.role === "viewer") {
      return jsonResponse(403, {
        errorCode: "InsufficientPrivileges",
        message: "The caller does not have Contributor permission on the workspace",
      });
    }
    if (!sim.onCapacity) {
      // M-2 — Microsoft's wording varies by SKU state; what matters is the
      // verbatim passthrough, so any distinctive text works here.
      return jsonResponse(400, {
        errorCode: "FeatureNotAvailable",
        message: "The workspace is not assigned to a Fabric capacity that supports this item type",
      });
    }
    if (sim.createGate) await sim.createGate;
    const body = JSON.parse(init?.body ?? "{}") as {
      displayName?: string;
      definition?: { parts?: Array<{ path?: string; payload?: string }> };
    };
    const part = body.definition?.parts?.find((p) => p.path === "copyjob-content.json");
    const content = part?.payload
      ? JSON.parse(Buffer.from(part.payload, "base64").toString("utf8"))
      : null;
    const id = `sim-item-${++sim.counters.item}`;
    sim.items.set(id, { id, displayName: body.displayName ?? "(unnamed)", content });
    if (sim.dropCreateResponse) {
      // The POST reached Fabric and the item EXISTS — the response is lost.
      throw new Error("socket hang up");
    }
    if (sim.createMode === "direct") return jsonResponse(201, { id });
    const opId = `op-${++sim.counters.op}`;
    sim.ops.set(opId, { itemId: id });
    return jsonResponse(202, undefined, {
      Location: `${FABRIC_ORIGIN}/operations/${opId}`,
      "Retry-After": "0",
    });
  }

  // LRO operation poll + result.
  const opPoll = path.match(/^\/v1\/operations\/([^/]+)$/);
  if (method === "GET" && opPoll) {
    return sim.ops.has(opPoll[1])
      ? jsonResponse(200, { status: "Succeeded" })
      : jsonResponse(404, { errorCode: "OperationNotFound", message: "unknown operation" });
  }
  const opResult = path.match(/^\/v1\/operations\/([^/]+)\/result$/);
  if (method === "GET" && opResult) {
    const op = sim.ops.get(opResult[1]);
    return op
      ? jsonResponse(200, { id: op.itemId })
      : jsonResponse(404, { errorCode: "OperationNotFound", message: "unknown operation" });
  }

  // Run on demand.
  const runMatch = path.match(new RegExp(`^/v1/workspaces/${WS}/items/([^/]+)/jobs/instances$`));
  if (method === "POST" && runMatch) {
    if (!sim.items.has(runMatch[1])) {
      return jsonResponse(404, { errorCode: "ItemNotFound", message: "item not found" });
    }
    const ji = `ji-${++sim.counters.job}`;
    sim.jobs.set(ji, { itemId: runMatch[1], script: [...sim.jobScript], cursor: 0 });
    return jsonResponse(202, undefined, {
      Location: `${FABRIC_ORIGIN}/workspaces/${WS}/items/${runMatch[1]}/jobs/instances/${ji}`,
    });
  }

  // Job-instance poll — each poll advances the scripted status.
  const pollMatch = path.match(
    new RegExp(`^/v1/workspaces/${WS}/items/([^/]+)/jobs/instances/([^/]+)$`),
  );
  if (method === "GET" && pollMatch) {
    const job = sim.jobs.get(pollMatch[2]);
    if (!job) return jsonResponse(404, { errorCode: "JobInstanceNotFound", message: "gone" });
    const status = job.script[Math.min(job.cursor, job.script.length - 1)];
    job.cursor++;
    const terminal = status === "Completed" || status === "Failed" || status === "Cancelled";
    return jsonResponse(200, {
      status,
      startTimeUtc: "2026-08-22T01:00:00Z",
      ...(terminal ? { endTimeUtc: "2026-08-22T01:09:00Z" } : {}),
      ...(status === "Failed" && sim.jobFailureReason ? { failureReason: sim.jobFailureReason } : {}),
    });
  }

  // Definition read-back (binding tri-state evidence).
  const defMatch = path.match(new RegExp(`^/v1/workspaces/${WS}/copyJobs/([^/]+)/getDefinition$`));
  if (method === "POST" && defMatch) {
    const item = sim.items.get(defMatch[1]);
    if (!item) return jsonResponse(404, { errorCode: "ItemNotFound", message: "item not found" });
    return jsonResponse(200, {
      definition: {
        parts: [
          {
            path: "copyjob-content.json",
            payload: Buffer.from(JSON.stringify(item.content), "utf8").toString("base64"),
            payloadType: "InlineBase64",
          },
        ],
      },
    });
  }

  // Lakehouse read — SQL analytics endpoint discovery (Task #491).
  const lhMatch = path.match(new RegExp(`^/v1/workspaces/${WS}/lakehouses/([^/]+)$`));
  if (method === "GET" && lhMatch) {
    if (sim.lakehouse.missing) {
      return jsonResponse(404, { errorCode: "ItemNotFound", message: "no such lakehouse" });
    }
    return jsonResponse(200, {
      displayName: sim.lakehouse.displayName,
      properties: {
        sqlEndpointProperties: {
          ...(sim.lakehouse.connectionString
            ? { connectionString: sim.lakehouse.connectionString }
            : {}),
          provisioningStatus: sim.lakehouse.provisioningStatus,
        },
      },
    });
  }

  return jsonResponse(404, { errorCode: "RouteNotFound", message: `${method} ${path}` });
}

// Real fabricApi logic over the simulated HTTP layer: every function is the
// ORIGINAL implementation with fetchImpl/credentialFactory/sleep injected.
vi.mock("../services/fabricApi", async (importOriginal) => {
  const real = await importOriginal<typeof import("../services/fabricApi")>();
  const deps = (): import("../services/fabricApi").FabricApiDeps => ({
    fetchImpl: fakeFabricFetch as unknown as typeof fetch,
    sleep: async () => {},
    credentialFactory: async () => ({
      getToken: async () => {
        if (sim.tokenError) throw new Error(sim.tokenError);
        return { token: "sim-entra-token" };
      },
    }),
  });
  return {
    ...real,
    acquireFabricApiToken: (
      cred: Parameters<typeof real.acquireFabricApiToken>[0],
      timeoutMs: number,
    ) => real.acquireFabricApiToken(cred, timeoutMs, deps()),
    createCopyJobItem: (args: Parameters<typeof real.createCopyJobItem>[0]) =>
      real.createCopyJobItem(args, deps()),
    listCopyJobItems: (args: Parameters<typeof real.listCopyJobItems>[0]) =>
      real.listCopyJobItems(args, deps()),
    listWorkspaceItems: (args: Parameters<typeof real.listWorkspaceItems>[0]) =>
      real.listWorkspaceItems(args, deps()),
    runCopyJobOnDemand: (args: Parameters<typeof real.runCopyJobOnDemand>[0]) =>
      real.runCopyJobOnDemand(args, deps()),
    getJobInstance: (args: Parameters<typeof real.getJobInstance>[0]) =>
      real.getJobInstance(args, deps()),
    getCopyJobSourceBinding: (args: Parameters<typeof real.getCopyJobSourceBinding>[0]) =>
      real.getCopyJobSourceBinding(args, deps()),
    getLakehouseSqlEndpoint: (args: Parameters<typeof real.getLakehouseSqlEndpoint>[0]) =>
      real.getLakehouseSqlEndpoint(args, deps()),
  };
});

// Task #491 — the TDS driver is the ONLY simulated seam in the verify path:
// endpoint discovery, verdict computation, run-keyed CAS write, audit, and
// export sanitization all run for real above it.
vi.mock("../services/fabricSqlCount", async (importOriginal) => {
  const real = await importOriginal<typeof import("../services/fabricSqlCount")>();
  return {
    ...real,
    countFabricTableRows: async (
      args: Parameters<typeof real.countFabricTableRows>[0],
    ) => {
      sim.sqlCountCalls.push({
        host: args.host,
        database: args.database,
        schema: args.schema,
        table: args.table,
      });
      return sim.sqlCount;
    },
  };
});

const mocks = vi.hoisted(() => ({
  user: null as null | { id: string; username: string; role: "admin" | "analyst" | "viewer" },
}));

// ONLY auth is mocked (principal injection) — storage, the movement store,
// secret crypto, and the audit chain all run for real.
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

// jobs.ts (GET /api/audit-logs) imports { log } from "../index" — mock just
// that helper so the server bootstrap stays out of this suite.
vi.mock("../index", () => ({ log: vi.fn() }));

let tmp: string;
let app: Express;
let barrel: typeof import("../db");
let CLAIM_LEASE_MS: number;

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), "qs-fabmov-journey-"));
  process.env.SQLITE_DB_PATH = join(tmp, "it.db");
  process.env.DB_PROVIDER = "sqlite";
  const { __resetDbProviderCacheForTests } = await import("../db/provider");
  const { ensureSqliteReady, __resetSqliteBootForTests } = await import("../db/sqliteBoot");
  __resetDbProviderCacheForTests();
  __resetSqliteBootForTests();
  const { __closeSqliteForTests } = await import("../db.sqlite");
  await __closeSqliteForTests();
  await ensureSqliteReady();
  barrel = await import("../db");
  ({ CLAIM_LEASE_MS } = await import("../services/fabricMovementStore"));

  const { registerFabricMovementRoutes } = await import("./fabricMovement");
  const { registerQvdRegistryRoutes } = await import("./qvdRegistry");
  const { registerJobRoutes } = await import("./jobs");
  const { csrfProtection } = await import("../middleware/csrf");
  app = express();
  app.use(express.json({ limit: "2mb" }));
  app.use(csrfProtection);
  registerFabricMovementRoutes(app);
  registerQvdRegistryRoutes(app);
  registerJobRoutes(app); // GET /api/audit-logs — the surface the UI reads
}, 120_000);

afterAll(async () => {
  const { __closeSqliteForTests } = await import("../db.sqlite");
  await __closeSqliteForTests();
  const { __resetDbProviderCacheForTests } = await import("../db/provider");
  const { __resetSqliteBootForTests } = await import("../db/sqliteBoot");
  Reflect.deleteProperty(process.env, "SQLITE_DB_PATH");
  process.env.DB_PROVIDER = "mssql"; // restore the suite-wide pin
  __resetDbProviderCacheForTests();
  __resetSqliteBootForTests();
  rmSync(tmp, { recursive: true, force: true });
});

beforeEach(() => {
  mocks.user = { id: "u1", username: "admin", role: "admin" };
  sim.role = "contributor";
  sim.spApiEnabled = true;
  sim.onCapacity = true;
  sim.createMode = "direct";
  sim.dropCreateResponse = false;
  sim.tokenError = null;
  sim.items.clear();
  sim.ops.clear();
  sim.jobs.clear();
  sim.jobScript = ["InProgress", "Completed"];
  sim.jobFailureReason = null;
  sim.listPageSize = Number.POSITIVE_INFINITY;
  sim.createGate = null;
  sim.lakehouse = {
    missing: false,
    connectionString: "sim-lh.datawarehouse.fabric.microsoft.com",
    provisioningStatus: "Success",
    displayName: "SimLakehouse",
  };
  sim.sqlCount = { ok: true, rows: 123456 };
  sim.sqlCountCalls = [];
});

const XHR = "X-Requested-With";
const put = (a: Express, url: string) => request(a).put(url).set(XHR, "XMLHttpRequest");
const post = (a: Express, url: string) => request(a).post(url).set(XHR, "XMLHttpRequest");

const SECRET_VALUE = "journey-client-secret-value";

/** Save workspace config + a client_secret credential through the real routes. */
async function configureLive(target: Express = app, lakehouseId?: string): Promise<void> {
  const cfg = await put(target, "/api/admin/fabric-movement/config").send({
    workspaceId: WS,
    ...(lakehouseId ? { lakehouseId } : {}),
    enabled: true,
  });
  expect(cfg.status).toBe(200);
  const cred = await put(target, "/api/admin/fabric-movement/credential").send({
    authMode: "client_secret",
    tenantId: "journey-tenant",
    clientId: "journey-client",
    clientSecret: SECRET_VALUE,
  });
  expect(cred.status).toBe(200);
}

/** Create a REAL registry mapping through the registry route; returns its id. */
async function seedMapping(pattern: string): Promise<string> {
  const res = await post(app, "/api/admin/qvd-registry").send({
    filenamePattern: pattern,
    upstreamKind: "sql_server",
    upstreamConfig: {
      server: "edw-prod.corp.example.org",
      database: "ClaimsDW",
      schema: "dbo",
      table: "FactJourney",
    },
  });
  expect(res.status).toBe(201);
  return res.body.entry.id as string;
}

async function auditRows(): Promise<Array<Record<string, any>>> {
  const res = await request(app).get("/api/audit-logs");
  expect(res.status).toBe(200);
  return res.body as Array<Record<string, any>>;
}

describe("Fabric movement full journey (real DB, real chain, simulated Microsoft)", () => {
  it(
    "configure → store credential → access check → create → binding evidence → run → Completed → export, with the whole trail on the audit chain",
    async () => {
      const mappingId = await seedMapping("journey_happy_*.qvd");
      await configureLive();

      // Access check — green, with the honest Viewer/Contributor limit.
      const check = await post(app, "/api/admin/fabric-movement/check-access");
      expect(check.status).toBe(200);
      expect(check.body.result.status).toBe("ok");
      expect(check.body.result.note).toContain("Viewer");
      expect(check.body.result.note).toContain("Contributor");

      // Create — the simulated workspace really receives the minimal
      // documented definition under the deterministic display name.
      const create = await post(app, "/api/admin/fabric-movement/items").send({ mappingId });
      expect(create.status).toBe(201);
      const itemId: string = create.body.state.itemId;
      expect(itemId).toMatch(/^sim-item-/);
      expect(create.body.state.sourceBinding).toBe("unknown"); // never asserted at create time
      const { movementDisplayName, MINIMAL_COPY_JOB_CONTENT } = await import(
        "@shared/fabricMovement"
      );
      const simItem = sim.items.get(itemId)!;
      expect(simItem.displayName).toBe(movementDisplayName("journey_happy_*.qvd", mappingId));
      expect(simItem.content).toEqual(MINIMAL_COPY_JOB_CONTENT);

      // Status before any run: the read-back PROVES still-empty → "unbound".
      const status1 = await post(app, `/api/admin/fabric-movement/items/${mappingId}/status`);
      expect(status1.status).toBe(200);
      expect(status1.body.state.sourceBinding).toBe("unbound");
      expect(status1.body.state.bindingBasis).toBe("definition_minimal");

      // The operator binds the source in the Fabric UI (definition changes).
      simItem.content = {
        properties: { jobMode: "Batch" },
        activities: [{ id: "copy-1", source: { connectionId: "customer-conn" } }],
      };
      const status2 = await post(app, `/api/admin/fabric-movement/items/${mappingId}/status`);
      expect(status2.status).toBe(200);
      // A changed definition is all the read proves — never "bound".
      expect(status2.body.state.sourceBinding).toBe("unknown");
      expect(status2.body.state.bindingBasis).toBe("definition_modified");

      // Run — job instance id comes from the Location header Fabric returned.
      const run = await post(app, `/api/admin/fabric-movement/items/${mappingId}/run`);
      expect(run.status).toBe(202);
      const jobInstanceId: string = run.body.jobInstanceId;
      expect(jobInstanceId).toMatch(/^ji-/);
      expect(run.body.note).toContain("nothing counts as moved");

      // Poll to Completed through the scripted job statuses.
      const poll1 = await post(app, `/api/admin/fabric-movement/items/${mappingId}/status`);
      expect(poll1.body.state.lastRun.status).toBe("InProgress");
      const poll2 = await post(app, `/api/admin/fabric-movement/items/${mappingId}/status`);
      expect(poll2.body.state.lastRun.status).toBe("Completed");
      expect(poll2.body.state.lastRun.endTimeUtc).toBe("2026-08-22T01:09:00Z");

      // Dashboard merges the state row into the mapping list.
      const dash = await request(app).get("/api/admin/fabric-movement");
      expect(dash.status).toBe(200);
      const mapping = dash.body.mappings.find((m: any) => m.id === mappingId);
      expect(mapping.state.itemId).toBe(itemId);
      expect(mapping.state.lastRun.status).toBe("Completed");

      // Export floor still works and stays honest about support.
      const exportRes = await request(app).get("/api/admin/fabric-movement/export");
      expect(exportRes.status).toBe(200);
      const bundle = JSON.parse(exportRes.text);
      expect(bundle.totals.mappings).toBeGreaterThanOrEqual(1);
      expect(
        bundle.definitions.some((d: any) => d.mapping.id === mappingId),
      ).toBe(true);

      // The WHOLE trail is on the real chain, readable through the UI's
      // endpoint, hash-linked, and free of secret material.
      const rows = await auditRows();
      const ops = (op: string) =>
        rows.filter((r) => r.details?.op === op);
      expect(
        ops("movement_config_updated").some((r) => r.details.workspaceId === WS),
      ).toBe(true);
      expect(ops("movement_credential_stored").length).toBeGreaterThanOrEqual(1);
      expect(
        ops("movement_access_checked").some((r) => r.details.outcome === "ok"),
      ).toBe(true);
      const created = ops("movement_item_created").filter((r) => r.details.itemId === itemId);
      expect(created).toHaveLength(1);
      expect(created[0].rowHash).toMatch(/^[0-9a-f]{64}$/);
      expect(
        ops("movement_run_started").filter((r) => r.details.jobInstanceId === jobInstanceId),
      ).toHaveLength(1);
      const transitions = ops("movement_run_status_changed").filter(
        (r) => r.details.jobInstanceId === jobInstanceId,
      );
      // (audit-logs endpoint returns newest-first; assert the exact set)
      expect(transitions.map((r) => `${r.details.from}→${r.details.to}`).sort()).toEqual([
        "InProgress→Completed",
        "NotStarted→InProgress",
      ]);
      expect(JSON.stringify(rows)).not.toContain(SECRET_VALUE);
    },
    30_000,
  );

  it("LRO create + paged adopt-lookup run through the REAL client logic", async () => {
    const mappingId = await seedMapping("journey_lro_*.qvd");
    await configureLive();
    // Three decoy items force the adopt-by-name lookup through multiple
    // continuationUri pages before concluding there is nothing to adopt.
    for (let i = 0; i < 3; i++) {
      const id = `decoy-${i}`;
      sim.items.set(id, { id, displayName: `Decoy ${i}`, content: null });
    }
    sim.listPageSize = 1;
    sim.createMode = "lro";

    const listCallsBefore = sim.counters.listCalls;
    const create = await post(app, "/api/admin/fabric-movement/items").send({ mappingId });
    expect(create.status).toBe(201);
    expect(create.body.state.itemId).toMatch(/^sim-item-/);
    expect(create.body.state.adopted).toBeUndefined();
    // Paging really happened: the pre-create adopt-lookup saw 3 decoys at
    // 1/page → 3 continuationUri-chained calls before concluding "nothing
    // to adopt".
    expect(sim.counters.listCalls - listCallsBefore).toBeGreaterThanOrEqual(3);
  });

  it("M-1 — Viewer-only SP: access check passes with the disclosed limit; create fails 502 with the verbatim 403 plus the read-worked diagnosis; mapping retryable at once", async () => {
    const mappingId = await seedMapping("journey_m1_*.qvd");
    await configureLive();
    sim.role = "viewer";

    const check = await post(app, "/api/admin/fabric-movement/check-access");
    expect(check.body.result.status).toBe("ok"); // listing needs only Viewer

    const create = await post(app, "/api/admin/fabric-movement/items").send({ mappingId });
    expect(create.status).toBe(502);
    expect(create.body.error).toContain("InsufficientPrivileges"); // verbatim
    expect(create.body.error).toContain("Contributor"); // the specific fix
    // No item state row survives; fixing the role makes the SAME mapping
    // creatable immediately (definitive rejection released the claim).
    sim.role = "contributor";
    const retry = await post(app, "/api/admin/fabric-movement/items").send({ mappingId });
    expect(retry.status).toBe(201);
  });

  it("M-2 — workspace not on capacity: Microsoft's error passes through verbatim and the claim releases", async () => {
    const mappingId = await seedMapping("journey_m2_*.qvd");
    await configureLive();
    sim.onCapacity = false;

    const create = await post(app, "/api/admin/fabric-movement/items").send({ mappingId });
    expect(create.status).toBe(502);
    expect(create.body.error).toContain("FeatureNotAvailable");
    expect(create.body.error).toContain("capacity");
    // Definitive rejection — retry allowed the moment capacity exists.
    sim.onCapacity = true;
    expect((await post(app, "/api/admin/fabric-movement/items").send({ mappingId })).status).toBe(201);
  });

  it("M-3 — run before the one-time binding: job Failed with Microsoft's failureReason surfaced; binding evidence stays 'still empty'", async () => {
    const mappingId = await seedMapping("journey_m3_*.qvd");
    await configureLive();
    sim.jobScript = ["Failed"];
    sim.jobFailureReason = {
      errorCode: "CopyJobSourceMissing",
      message: "The copy job has no source connection configured",
    };

    expect((await post(app, "/api/admin/fabric-movement/items").send({ mappingId })).status).toBe(201);
    const run = await post(app, `/api/admin/fabric-movement/items/${mappingId}/run`);
    expect(run.status).toBe(202);

    const poll = await post(app, `/api/admin/fabric-movement/items/${mappingId}/status`);
    expect(poll.status).toBe(200);
    expect(poll.body.state.lastRun.status).toBe("Failed");
    expect(JSON.stringify(poll.body.state.lastRun)).toContain("no source connection configured");
    // The definition was never touched — the read-back still proves empty.
    expect(poll.body.state.sourceBinding).toBe("unbound");
    expect(poll.body.state.bindingBasis).toBe("definition_minimal");
    // The Failed transition is on the chain — failure is evidence too.
    const rows = await auditRows();
    expect(
      rows.some(
        (r) =>
          r.details?.op === "movement_run_status_changed" &&
          r.details.to === "Failed" &&
          r.details.mappingId === mappingId,
      ),
    ).toBe(true);
  });

  it("M-4 — tenant setting disabled: access check fails classified with the exact switch; a create attempt carries the same guidance appended to the verbatim 401", async () => {
    const mappingId = await seedMapping("journey_m4_*.qvd");
    await configureLive();
    sim.spApiEnabled = false;

    const check = await post(app, "/api/admin/fabric-movement/check-access");
    expect(check.status).toBe(200);
    expect(check.body.result.status).toBe("failed");
    expect(check.body.result.classification).toBe("tenant_setting");
    expect(check.body.result.guidance).toContain("Service principals can use Fabric APIs");
    expect(check.body.result.detail).toContain("PowerBINotAuthorizedException");
    // The failed verdict is audited on the real chain.
    const rows = await auditRows();
    expect(
      rows.some(
        (r) =>
          r.details?.op === "movement_access_checked" &&
          r.details.outcome === "failed" &&
          r.details.classification === "tenant_setting",
      ),
    ).toBe(true);

    // If the admin skips the check, the create path fails with the same
    // guidance appended to the verbatim Fabric 401 (adopt-lookup rejection).
    const create = await post(app, "/api/admin/fabric-movement/items").send({ mappingId });
    expect(create.status).toBe(502);
    expect(create.body.error).toContain("PowerBINotAuthorizedException");
    expect(create.body.error).toContain("Service principals can use Fabric APIs");
  });

  it("M-5 — create outcome lost: mapping stays reserved, then a post-lease retry ADOPTS the orphan instead of duplicating it", async () => {
    const mappingId = await seedMapping("journey_m5_*.qvd");
    await configureLive();
    sim.dropCreateResponse = true;

    const create = await post(app, "/api/admin/fabric-movement/items").send({ mappingId });
    expect(create.status).toBe(502);
    expect(create.body.error).toContain("outcome is unknown");
    expect(create.body.error).toContain("reserved");
    // Fabric DID create the item — exactly one orphan exists in the tenant.
    expect(sim.items.size).toBe(1);
    const orphanId = Array.from(sim.items.keys())[0];

    // While the lease holds, a retry is refused — no duplicate-inviting path.
    sim.dropCreateResponse = false;
    const during = await post(app, "/api/admin/fabric-movement/items").send({ mappingId });
    expect(during.status).toBe(409);

    // After the lease expires (crashed-creator simulation), the retry finds
    // the orphan by its deterministic name and adopts it.
    await barrel.db
      .updateTable("fabric_movement_items")
      .set({ claimed_at: new Date(Date.now() - CLAIM_LEASE_MS - 60_000) })
      .where("mapping_id", "=", mappingId)
      .execute();
    const retry = await post(app, "/api/admin/fabric-movement/items").send({ mappingId });
    expect(retry.status).toBe(201);
    expect(retry.body.state.itemId).toBe(orphanId);
    expect(retry.body.state.adopted).toBe(true);
    expect(retry.body.note).toContain("adopted");
    // Still exactly ONE item in the workspace — no duplicate was created.
    expect(sim.items.size).toBe(1);
    // The adoption is audited as such on the real chain.
    const rows = await auditRows();
    const created = rows.filter(
      (r) => r.details?.op === "movement_item_created" && r.details.itemId === orphanId,
    );
    expect(created).toHaveLength(1);
    expect(created[0].details.adopted).toBe(true);
  });

  it("Entra refusal (expired secret) classifies as auth with the verbatim AADSTS code, before any Fabric call", async () => {
    await seedMapping("journey_auth_*.qvd");
    await configureLive();
    sim.tokenError = "AADSTS7000222: The provided client secret keys are expired";

    const check = await post(app, "/api/admin/fabric-movement/check-access");
    expect(check.status).toBe(200);
    expect(check.body.result.status).toBe("failed");
    expect(check.body.result.classification).toBe("auth");
    expect(check.body.result.detail).toContain("AADSTS7000222");
  });

  it("two replicas, one mapping: concurrent creates yield exactly one Fabric item; concurrent status polls audit exactly one transition", async () => {
    const mappingId = await seedMapping("journey_replicas_*.qvd");
    await configureLive();

    // Second express app over the SAME database — route-level stand-in for
    // a second helm replica (the cross-process guarantee is the DB's PK,
    // proven in the store's integration suite).
    const { registerFabricMovementRoutes } = await import("./fabricMovement");
    const { csrfProtection } = await import("../middleware/csrf");
    const app2 = express();
    app2.use(express.json({ limit: "2mb" }));
    app2.use(csrfProtection);
    registerFabricMovementRoutes(app2);

    // Hold the Fabric create open until BOTH requests are committed, so the
    // loser is refused by the DB claim while the winner is still mid-create.
    let release!: () => void;
    sim.createGate = new Promise<void>((r) => (release = r));
    const createCallsBefore = sim.counters.createCalls;
    const p1 = post(app, "/api/admin/fabric-movement/items").send({ mappingId });
    const p2 = post(app2, "/api/admin/fabric-movement/items").send({ mappingId });
    await new Promise((r) => setTimeout(r, 100));
    release();
    const [r1, r2] = await Promise.all([p1, p2]);
    expect([r1.status, r2.status].sort()).toEqual([201, 409]);
    expect(sim.counters.createCalls - createCallsBefore).toBe(1); // Microsoft saw ONE create
    expect(sim.items.size).toBe(1);

    // Run once, then poll from BOTH replicas concurrently with Fabric
    // already reporting Completed — the versioned CAS lets exactly one
    // poller claim the transition, so the chain shows it once.
    sim.jobScript = ["Completed"];
    const run = await post(app, `/api/admin/fabric-movement/items/${mappingId}/run`);
    expect(run.status).toBe(202);
    const ji: string = run.body.jobInstanceId;
    const [s1, s2] = await Promise.all([
      post(app, `/api/admin/fabric-movement/items/${mappingId}/status`),
      post(app2, `/api/admin/fabric-movement/items/${mappingId}/status`),
    ]);
    expect(s1.status).toBe(200);
    expect(s2.status).toBe(200);
    const rows = await auditRows();
    const transitions = rows.filter(
      (r) =>
        r.details?.op === "movement_run_status_changed" && r.details.jobInstanceId === ji,
    );
    expect(transitions).toHaveLength(1);
    expect(transitions[0].details.from).toBe("NotStarted");
    expect(transitions[0].details.to).toBe("Completed");
  }, 30_000);

  it("analyst can export but cannot configure, check access, create, or run (role floor holds end-to-end)", async () => {
    const mappingId = await seedMapping("journey_rbac_*.qvd");
    await configureLive();
    mocks.user = { id: "u2", username: "analyst", role: "analyst" };
    expect((await request(app).get("/api/admin/fabric-movement/export")).status).toBe(200);
    expect(
      (await put(app, "/api/admin/fabric-movement/config").send({ workspaceId: WS, enabled: true }))
        .status,
    ).toBe(403);
    expect((await post(app, "/api/admin/fabric-movement/check-access")).status).toBe(403);
    expect(
      (await post(app, "/api/admin/fabric-movement/items").send({ mappingId })).status,
    ).toBe(403);
    expect(
      (await post(app, `/api/admin/fabric-movement/items/${mappingId}/run`)).status,
    ).toBe(403);
  });
});

// ─── Task #491 — arrival verification journey ────────────────────────────

const LH_JOURNEY = "99999999-8888-4777-a666-555555555555";

/**
 * A REAL completed standalone-QVD conversion in sqlite whose landing spec
 * matches the journey mapping (edw-prod.corp.example.org / ClaimsDW /
 * dbo.FactJourney): suggested table + header recordCount 123456. This is
 * the evidence chain the verify route consumes — nothing is stubbed
 * between the stored report and the verdict.
 */
async function seedLandingConversionJob(): Promise<void> {
  const { storage } = await import("../storage");
  await storage.createConversionJob({
    name: "Journey standalone QVD",
    status: "completed",
    sourceFileName: "journey_verify_2026.qvd",
    sourceFileSize: 2048,
    sourceFileType: "qvd",
    sourceFilePath: "/tmp/journey_verify_2026.qvd",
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
            tableName: "FactJourney",
            fidelity: "real",
            sourceKind: "qvd",
            provenance: "standalone_upload",
            qvdBasename: "journey_verify_2026.qvd",
          },
        ],
        dataSources: [
          {
            name: "journey_verify_2026.qvd",
            type: "file",
            kind: "qvd",
            upstreamKind: "sql_server",
            registryBound: true,
            server: "edw-prod.corp.example.org",
            database: "ClaimsDW",
            schema: "dbo",
            sourceTable: "FactJourney",
          },
        ],
        counts: { real: 1, placeholder: 0 },
      },
      dataTypeMapping: [
        { sourceField: "ClaimID", sourceType: "INTEGER", targetField: "ClaimID", targetType: "Int64" },
      ],
      qvdMetadata: {
        tableName: "FactJourney",
        creator: "QlikServer",
        creationTime: "2026-07-01 04:12:00",
        recordCount: 123456,
        fieldCount: 1,
      },
    },
  });
}

describe("Task #491 — arrival verification journey (real verdict path, simulated TDS only)", () => {
  it("run lands → duration + run-keyed verdicts on the audit chain, sanitized in the export", async () => {
    const mappingId = await seedMapping("journey_verify_*.qvd");
    await seedLandingConversionJob();
    await configureLive(app, LH_JOURNEY);

    const create = await post(app, "/api/admin/fabric-movement/items").send({ mappingId });
    expect(create.status).toBe(201);
    const run = await post(app, `/api/admin/fabric-movement/items/${mappingId}/run`);
    expect(run.status).toBe(202);

    await post(app, `/api/admin/fabric-movement/items/${mappingId}/status`); // InProgress
    const status = await post(app, `/api/admin/fabric-movement/items/${mappingId}/status`);
    expect(status.body.state.lastRun.status).toBe("Completed");
    // Microsoft's clock, persisted verbatim — this is the 9-minute duration
    // the Data Movement page derives (never our own wall clock).
    expect(status.body.state.lastRun.startTimeUtc).toBe("2026-08-22T01:00:00Z");
    expect(status.body.state.lastRun.endTimeUtc).toBe("2026-08-22T01:09:00Z");
    const ji: string = status.body.state.lastRun.jobInstanceId;

    // 1) Verified — the simulated endpoint counts exactly the header count.
    const ok = await post(app, `/api/admin/fabric-movement/items/${mappingId}/verify`);
    expect(ok.status).toBe(200);
    expect(ok.body.verification).toMatchObject({
      verdict: "verified",
      jobInstanceId: ji,
      destinationTable: "dbo.FactJourney",
      destinationBasis: "landing_suggestion",
      countedRows: 123456,
      expectedRows: 123456,
      expectedBasis: "qvd_header",
    });
    expect(ok.body.stateWarning).toBeUndefined();
    // The count ran against the endpoint Microsoft returned for THIS lakehouse.
    expect(sim.sqlCountCalls).toEqual([
      {
        host: "sim-lh.datawarehouse.fabric.microsoft.com",
        database: "SimLakehouse",
        schema: "dbo",
        table: "FactJourney",
      },
    ]);

    // 2) Mismatch — loud verdict, both numbers kept.
    sim.sqlCount = { ok: true, rows: 99999 };
    const bad = await post(app, `/api/admin/fabric-movement/items/${mappingId}/verify`);
    expect(bad.body.verification).toMatchObject({
      verdict: "mismatch",
      countedRows: 99999,
      expectedRows: 123456,
    });

    // 3) table_not_found — raw driver text stays on the admin surface only.
    sim.sqlCount = {
      ok: false,
      kind: "table_not_found",
      error: "Invalid object name 'dbo.FactJourney'.",
    };
    const nf = await post(app, `/api/admin/fabric-movement/items/${mappingId}/verify`);
    expect(nf.body.verification).toMatchObject({
      verdict: "unverifiable",
      reason: "table_not_found",
    });
    expect(nf.body.verification.reasonDetail).toContain("Invalid object name");

    // Dashboard carries the persisted latest verdict, keyed to the run.
    const dash = await request(app).get("/api/admin/fabric-movement");
    expect(dash.status).toBe(200);
    const m = dash.body.mappings.find((x: { id: string }) => x.id === mappingId);
    expect(m.state.verification).toMatchObject({
      verdict: "unverifiable",
      reason: "table_not_found",
      jobInstanceId: ji,
    });

    // Audit chain: one structured row per verdict; raw driver text never lands.
    const rows = await auditRows();
    const va = rows.filter(
      (r) =>
        r.details?.op === "movement_verification_recorded" && r.details?.mappingId === mappingId,
    );
    expect(va).toHaveLength(3);
    expect(va.map((r) => r.details.verdict).sort()).toEqual([
      "mismatch",
      "unverifiable",
      "verified",
    ]);
    expect(va.every((r) => r.details.jobInstanceId === ji)).toBe(true);
    expect(JSON.stringify(va)).not.toContain("Invalid object name");

    // Export: reasonLabel + note ride along; the raw driver text never does.
    const { MOVEMENT_UNVERIFIABLE_REASON_LABELS } = await import("@shared/fabricMovement");
    const exp = await request(app).get("/api/admin/fabric-movement/export");
    expect(exp.status).toBe(200);
    const def = JSON.parse(exp.text).definitions.find(
      (d: { mapping: { id: string } }) => d.mapping.id === mappingId,
    );
    expect(def.verification.verdict).toBe("unverifiable");
    expect(def.verification.reasonLabel).toBe(
      MOVEMENT_UNVERIFIABLE_REASON_LABELS.table_not_found,
    );
    expect(def.verification.reasonDetail).toBeUndefined();
    expect(exp.text).not.toContain("Invalid object name");

    // 4) Endpoint not resolvable → honest sql_endpoint_unavailable, no guess.
    sim.lakehouse.connectionString = null;
    sim.sqlCount = { ok: true, rows: 123456 };
    const noEp = await post(app, `/api/admin/fabric-movement/items/${mappingId}/verify`);
    expect(noEp.body.verification.reason).toBe("sql_endpoint_unavailable");
    expect(noEp.body.verification.reasonDetail).toContain(
      "no SQL analytics endpoint connection string",
    );

    // 5) A hostile endpoint host in the API response is refused before any
    //    SQL session — fail-closed, still honestly "unverifiable".
    sim.lakehouse.connectionString = "attacker.example.com";
    const hostile = await post(app, `/api/admin/fabric-movement/items/${mappingId}/verify`);
    expect(hostile.body.verification.reason).toBe("sql_endpoint_unavailable");
    expect(hostile.body.verification.reasonDetail).toContain("refuses to connect");
    expect(sim.sqlCountCalls).toHaveLength(3); // verified + mismatch + table_not_found only
  }, 30_000);
});

// ─── Task #492 — whole-estate bulk + unattended follower journey ─────────

/**
 * Landing evidence for the bulk mappings (dbo.FactBulk), separate from the
 * Task #491 job so neither describe depends on the other's seeds.
 */
async function seedBulkLandingJob(): Promise<void> {
  const { storage } = await import("../storage");
  await storage.createConversionJob({
    name: "Bulk journey standalone QVD",
    status: "completed",
    sourceFileName: "journey_bulk_2026.qvd",
    sourceFileSize: 4096,
    sourceFileType: "qvd",
    sourceFilePath: "/tmp/journey_bulk_2026.qvd",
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
            tableName: "FactBulk",
            fidelity: "real",
            sourceKind: "qvd",
            provenance: "standalone_upload",
            qvdBasename: "journey_bulk_2026.qvd",
          },
        ],
        dataSources: [
          {
            name: "journey_bulk_2026.qvd",
            type: "file",
            kind: "qvd",
            upstreamKind: "sql_server",
            registryBound: true,
            server: "edw-prod.corp.example.org",
            database: "ClaimsDW",
            schema: "dbo",
            sourceTable: "FactBulk",
          },
        ],
        counts: { real: 1, placeholder: 0 },
      },
      dataTypeMapping: [
        { sourceField: "RowID", sourceType: "INTEGER", targetField: "RowID", targetType: "Int64" },
      ],
      qvdMetadata: {
        tableName: "FactBulk",
        creator: "QlikServer",
        creationTime: "2026-07-02 03:00:00",
        recordCount: 123456,
        fieldCount: 1,
      },
    },
  });
}

/** Registry mapping pointing at the bulk landing spec (dbo.FactBulk). */
async function seedBulkMapping(pattern: string): Promise<string> {
  const res = await post(app, "/api/admin/qvd-registry").send({
    filenamePattern: pattern,
    upstreamKind: "sql_server",
    upstreamConfig: {
      server: "edw-prod.corp.example.org",
      database: "ClaimsDW",
      schema: "dbo",
      table: "FactBulk",
    },
  });
  expect(res.status).toBe(201);
  return res.body.entry.id as string;
}

describe("Task #492 — bulk create/run + unattended follower (real DB, real chain)", () => {
  it(
    "one bulk create (create+adopt mix) → one bulk run → concurrent follower ticks land Completed + verified on the chain with nobody watching",
    async () => {
      const { clearFabricTokenCache } = await import("../services/fabricTokenCache");
      const { followFabricRunsOnce, resetFollowerMemory } = await import(
        "../worker/fabricRunFollower"
      );
      clearFabricTokenCache();
      resetFollowerMemory();

      const idA = await seedBulkMapping("journey_bulk_a_*.qvd");
      const idB = await seedBulkMapping("journey_bulk_b_*.qvd");
      await seedBulkLandingJob();
      await configureLive(app, LH_JOURNEY);

      // B already has an orphan item in the tenant under its deterministic
      // name (a crashed earlier attempt) — bulk create must ADOPT it.
      const { movementDisplayName, MINIMAL_COPY_JOB_CONTENT } = await import(
        "@shared/fabricMovement"
      );
      sim.items.set("orphan-b", {
        id: "orphan-b",
        displayName: movementDisplayName("journey_bulk_b_*.qvd", idB),
        content: MINIMAL_COPY_JOB_CONTENT,
      });

      // ONE bulk create for the whole estate (earlier journeys' mappings
      // without state rows ride along — the assertions stay scoped to the
      // two bulk mappings).
      const bc = await post(app, "/api/admin/fabric-movement/items/bulk-create");
      expect(bc.status).toBe(200);
      const bcRows = new Map(
        (bc.body.results as Array<{ mappingId: string; outcome: string }>).map((r) => [
          r.mappingId,
          r,
        ]),
      );
      expect(bcRows.get(idA)?.outcome).toBe("created");
      expect(bcRows.get(idB)?.outcome).toBe("adopted");
      expect(bc.body.totals.adopted).toBe(1);
      expect(bc.body.totals.failed).toBe(0);
      expect(bc.body.totals.remaining).toBe(0);

      // ONE bulk run.
      const br = await post(app, "/api/admin/fabric-movement/items/bulk-run");
      expect(br.status).toBe(200);
      const brRows = new Map(
        (br.body.results as Array<{ mappingId: string; outcome: string }>).map((r) => [
          r.mappingId,
          r,
        ]),
      );
      expect(brRows.get(idA)?.outcome).toBe("started");
      expect(brRows.get(idB)?.outcome).toBe("started");
      // Earlier journeys' mappings ride along here too; ones whose sim
      // items vanished with the per-test sim reset fail honestly — only
      // the two bulk mappings are this test's concern.
      expect(br.body.totals.started).toBeGreaterThanOrEqual(2);

      const dash1 = await request(app).get("/api/admin/fabric-movement");
      const mA = dash1.body.mappings.find((m: { id: string }) => m.id === idA);
      const mB = dash1.body.mappings.find((m: { id: string }) => m.id === idB);
      expect(mA.state.itemId).toMatch(/^sim-item-/);
      expect(mB.state.itemId).toBe("orphan-b");
      expect(mB.state.adopted).toBe(true);
      expect(mA.state.lastRun.status).toBe("NotStarted");
      const jiA: string = mA.state.lastRun.jobInstanceId;
      const jiB: string = mB.state.lastRun.jobInstanceId;

      // ── From here on, NOBODY touches an HTTP status route: only the
      // follower advances anything. Tick 1 hears InProgress everywhere
      // for the two bulk runs. (Stray Completed-but-unverified runs left
      // by earlier journeys may get RECOVERED verdicts this tick, so the
      // no-verification-yet claim is scoped to the two bulk mappings,
      // not the aggregate counter.)
      const tick1 = await followFabricRunsOnce({ minGapMs: 0 });
      expect(tick1.enabled).toBe(true);
      expect(tick1.polled).toBeGreaterThanOrEqual(2);
      const mid = await request(app).get("/api/admin/fabric-movement");
      for (const id of [idA, idB]) {
        const m = mid.body.mappings.find((x: { id: string }) => x.id === id);
        expect(m.state.lastRun.status).toBe("InProgress");
        expect(m.state.verification).toBeUndefined();
      }

      // Tick 2 runs TWICE CONCURRENTLY — two replicas racing over the same
      // rows. The versioned CAS admits exactly one Completed transition and
      // exactly one verification per run.
      const [t2a, t2b] = await Promise.all([
        followFabricRunsOnce({ minGapMs: 0 }),
        followFabricRunsOnce({ minGapMs: 0 }),
      ]);
      expect(t2a.verified + t2b.verified).toBeGreaterThanOrEqual(2);

      const dash2 = await request(app).get("/api/admin/fabric-movement");
      const doneA = dash2.body.mappings.find((m: { id: string }) => m.id === idA);
      const doneB = dash2.body.mappings.find((m: { id: string }) => m.id === idB);
      expect(doneA.state.lastRun.status).toBe("Completed");
      expect(doneB.state.lastRun.status).toBe("Completed");
      expect(doneA.state.lastRun.followerStalledAt).toBeUndefined();
      expect(doneA.state.verification).toMatchObject({
        verdict: "verified",
        jobInstanceId: jiA,
        destinationTable: "dbo.FactBulk",
        countedRows: 123456,
        expectedRows: 123456,
      });
      expect(doneB.state.verification).toMatchObject({
        verdict: "verified",
        jobInstanceId: jiB,
        destinationTable: "dbo.FactBulk",
      });

      // Chain evidence: per run EXACTLY ONE Completed transition and ONE
      // verification, both stamped by the follower's own actor.
      const rows = await auditRows();
      for (const ji of [jiA, jiB]) {
        const completed = rows.filter(
          (r) =>
            r.details?.op === "movement_run_status_changed" &&
            r.details?.jobInstanceId === ji &&
            r.details?.to === "Completed",
        );
        expect(completed).toHaveLength(1);
        expect(completed[0].username).toBe("fabric-run-follower");
        const verifs = rows.filter(
          (r) =>
            r.details?.op === "movement_verification_recorded" &&
            r.details?.jobInstanceId === ji,
        );
        expect(verifs).toHaveLength(1);
        expect(verifs[0].username).toBe("fabric-run-follower");
        expect(verifs[0].details.verdict).toBe("verified");
      }
      // Bulk summaries are on the chain too (counts only, no per-item spam).
      expect(rows.some((r) => r.details?.op === "movement_bulk_create_completed")).toBe(true);
      expect(rows.some((r) => r.details?.op === "movement_bulk_run_completed")).toBe(true);
      // No secret material anywhere in the trail.
      expect(JSON.stringify(rows)).not.toContain(SECRET_VALUE);
    },
    30_000,
  );
});

describe("Task #493 — PHI gate + evidence pack journey (real DB, real classifier, real chain)", () => {
  beforeEach(async () => {
    // Both caches are module-level; a verdict or policy cached by an
    // earlier journey test must not leak into this one.
    const { resetPolicyForTest } = await import("../services/phiPolicyStore");
    const { invalidateMovementPhiCache } = await import("../services/movementPhiGate");
    resetPolicyForTest();
    invalidateMovementPhiCache();
  });

  it(
    "flags a PHI-looking mapping, refuses movement, unlocks after a signature-bound acknowledgment, and the pack records all of it",
    async () => {
      await configureLive();
      const mappingId = await seedMapping("journey_phi_patient_*.qvd");

      // The snapshot carries the server-evaluated verdict.
      const snap = await request(app).get("/api/admin/fabric-movement");
      expect(snap.status).toBe(200);
      const row = snap.body.mappings.find((m: { id: string }) => m.id === mappingId);
      expect(row.phi.classification.status).toBe("flagged");
      expect(row.phi.gate).toBe("require_ack");
      expect(
        row.phi.classification.triggers.some(
          (t: { class: string }) => t.class === "phi_indicative_field_name",
        ),
      ).toBe(true);
      const signature: string = row.phi.classification.signature;

      // Movement is refused while unacknowledged.
      const refused = await post(app, "/api/admin/fabric-movement/items").send({ mappingId });
      expect(refused.status).toBe(409);
      expect(refused.body.phi?.gate).toBe("require_ack");

      // A stale/foreign signature cannot acknowledge.
      const stale = await post(
        app,
        `/api/admin/fabric-movement/phi/${mappingId}/acknowledge`,
      ).send({ signature: "0".repeat(64) });
      expect(stale.status).toBe(409);

      // The current signature can.
      const ack = await post(app, `/api/admin/fabric-movement/phi/${mappingId}/acknowledge`).send(
        { signature, note: "Reviewed with compliance." },
      );
      expect(ack.status).toBe(200);
      expect(ack.body.phi.gate).toBe("allow");
      expect(ack.body.phi.acknowledgment.current).toBe(true);

      // Create and run now pass, against the REAL sqlite ack row.
      const create = await post(app, "/api/admin/fabric-movement/items").send({ mappingId });
      expect(create.status).toBe(201);
      const run = await post(app, `/api/admin/fabric-movement/items/${mappingId}/run`);
      expect(run.status).toBe(202);
      const ji: string = run.body.jobInstanceId;

      // The evidence pack (CSV) records the flag, the ack, and the run.
      const csv = await request(app).get(
        `/api/admin/fabric-movement/evidence-pack?format=csv&mappingId=${mappingId}`,
      );
      expect(csv.status).toBe(200);
      expect(csv.text).toContain("journey_phi_patient_*.qvd");
      expect(csv.text).toContain("does not read or sample");
      expect(csv.text).toContain("movement_phi_acknowledged");
      expect(csv.text).toContain(ji);

      // PDF variant is real PDF bytes.
      const pdf = await request(app).get(
        `/api/admin/fabric-movement/evidence-pack?format=pdf&mappingId=${mappingId}`,
      );
      expect(pdf.status).toBe(200);
      expect(pdf.headers["content-type"]).toContain("application/pdf");

      // The tamper-evident chain holds the acknowledgment and the download.
      const rows = await auditRows();
      expect(
        rows.some(
          (r) =>
            r.details?.op === "movement_phi_acknowledged" && r.details?.mappingId === mappingId,
        ),
      ).toBe(true);
      expect(rows.some((r) => r.details?.op === "movement_evidence_pack")).toBe(true);
    },
    30_000,
  );
});
