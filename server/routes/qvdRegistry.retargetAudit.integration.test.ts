/**
 * Task #366 — end-to-end flow proof that an admin's bulk on-prem → Fabric
 * move is VISIBLE in the audit log the admin UI reads.
 *
 * The sibling retarget suite (qvdRegistry.retarget.test.ts) mocks storage
 * and the audit chain, so it can only prove `appendAuditLog` was CALLED —
 * not that the row survives the real chain writer, the real database, and
 * the real `GET /api/audit-logs` read path (including the JSON `details`
 * round-trip the AuditLogs page depends on). This suite runs the whole
 * loop against a scratch SQLite file with ONLY the auth middleware mocked
 * (admin principal injection):
 *
 *   POST /api/admin/qvd-registry                 create a sql_server entry
 *   POST /api/admin/qvd-registry/bulk-retarget   confirm:true → fabric_warehouse
 *   GET  /api/audit-logs                         the exact endpoint AuditLogs.tsx queries
 *     → a bulk_retarget row with the correct before/after kind + server
 *
 * plus the per-row PUT kind-flip `retarget: {from, to}` detail through the
 * same read path.
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express, { type Express, type Request, type Response, type NextFunction } from "express";
import request from "supertest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.SESSION_SECRET = process.env.SESSION_SECRET ?? "x".repeat(32);

const mocks = vi.hoisted(() => ({
  user: null as null | { id: string; username: string; role: "admin" | "analyst" | "viewer" },
}));

// ONLY auth is mocked (principal injection) — storage, the audit chain and
// the database run for real. That is the point of this suite.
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

// jobs.ts (home of GET /api/audit-logs) imports { log } from "../index".
// Mock just that helper so the server-bootstrap module graph (routes/index,
// session wiring, vite) stays out of this suite — nothing else from
// ../index is used by the modules under test.
vi.mock("../index", () => ({ log: vi.fn() }));

let tmp: string;
let app: Express;

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), "qs-retarget-audit-it-"));
  process.env.SQLITE_DB_PATH = join(tmp, "it.db");
  process.env.DB_PROVIDER = "sqlite";
  const { __resetDbProviderCacheForTests } = await import("../db/provider");
  const { ensureSqliteReady, __resetSqliteBootForTests } = await import("../db/sqliteBoot");
  __resetDbProviderCacheForTests();
  __resetSqliteBootForTests();
  const { __closeSqliteForTests } = await import("../db.sqlite");
  await __closeSqliteForTests();
  await ensureSqliteReady(); // real baseline migration into the scratch file

  const { registerQvdRegistryRoutes } = await import("./qvdRegistry");
  const { registerJobRoutes } = await import("./jobs");
  app = express();
  app.use(express.json());
  registerQvdRegistryRoutes(app);
  registerJobRoutes(app); // registers GET /api/audit-logs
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
});

describe("bulk retarget → audit log UI surface (real DB, real chain)", () => {
  it("round-trips a registry row through the real SQLite mapper", async () => {
    const { storage } = await import("../storage");
    const created = await storage.createQvdRegistryEntry({
      filenamePattern: "sqlite_mapper_roundtrip_*.qvd",
      upstreamKind: "sql_server",
      upstreamConfig: {
        server: "sqlite-proof.example",
        database: "MapperDb",
        schema: "dbo",
        table: "MapperTable",
      },
      sourceDirPath: "landing/mapper",
      contentSha256: "a".repeat(64),
      notes: "typed mapper integration proof",
      createdBy: "integration-test",
    });
    try {
      const selected = await storage.getQvdRegistryEntry(created.id);
      expect(selected).toMatchObject({
        id: created.id,
        filenamePattern: "sqlite_mapper_roundtrip_*.qvd",
        upstreamKind: "sql_server",
        upstreamConfig: {
          server: "sqlite-proof.example",
          database: "MapperDb",
          schema: "dbo",
          table: "MapperTable",
        },
        sourceDirPath: "landing/mapper",
        contentSha256: "a".repeat(64),
        notes: "typed mapper integration proof",
        createdBy: "integration-test",
      });
      expect(selected?.createdAt).toBeInstanceOf(Date);
      expect(selected?.updatedAt).toBeInstanceOf(Date);
    } finally {
      expect(await storage.deleteQvdRegistryEntry(created.id)).toBe(true);
    }
  }, 30_000);

  it("records a bulk sql_server → fabric_warehouse move in GET /api/audit-logs with correct before/after kind + server", async () => {
    // 1. Create the on-prem entry through the real route + real storage.
    const created = await request(app).post("/api/admin/qvd-registry").send({
      filenamePattern: "encounter_*.qvd",
      upstreamKind: "sql_server",
      upstreamConfig: {
        server: "edw-prod.corp.example.org",
        database: "ClaimsDW",
        schema: "dbo",
        table: "EncounterFacts",
      },
    });
    expect(created.status).toBe(201);
    const entryId: string = created.body.entry.id;
    expect(entryId).toBeTruthy();

    // 2. Bulk-retarget it to Fabric (confirmed apply, not a dry run).
    const bulk = await request(app).post("/api/admin/qvd-registry/bulk-retarget").send({
      fromKind: "sql_server",
      fromServer: "edw-prod.corp.example.org",
      target: {
        upstreamKind: "fabric_warehouse",
        server: "abc.datawarehouse.fabric.microsoft.com",
        databaseMap: { ClaimsDW: "GoldWH" },
      },
      confirm: true,
    });
    expect(bulk.status).toBe(200);
    expect(bulk.body.updated).toBe(1);

    // 3. The move really happened — the registry row flipped kind/server/db.
    const list = await request(app).get("/api/admin/qvd-registry");
    expect(list.status).toBe(200);
    const moved = list.body.entries.find((e: any) => e.id === entryId);
    expect(moved).toBeDefined();
    expect(moved.upstreamKind).toBe("fabric_warehouse");
    expect(moved.upstreamConfig.server).toBe("abc.datawarehouse.fabric.microsoft.com");
    expect(moved.upstreamConfig.database).toBe("GoldWH");
    expect(moved.upstreamConfig.table).toBe("EncounterFacts"); // carried over

    // 4. The audit surface the admin UI reads shows the move.
    const logs = await request(app).get("/api/audit-logs");
    expect(logs.status).toBe(200);
    // AuditLogs.tsx consumes the plain-array shape with `details` already
    // parsed to an object (it renders/searches JSON.stringify(details)).
    expect(Array.isArray(logs.body)).toBe(true);
    const bulkRows = logs.body.filter(
      (r: any) =>
        r.action === "qvd_registry_changed" &&
        r.details?.op === "bulk_retarget" &&
        r.details?.scope !== "entry",
    );
    expect(bulkRows).toHaveLength(1);
    const row = bulkRows[0];
    expect(row.details.from).toEqual({ kind: "sql_server", server: "edw-prod.corp.example.org" });
    expect(row.details.to).toEqual({
      kind: "fabric_warehouse",
      server: "abc.datawarehouse.fabric.microsoft.com",
    });
    expect(row.details.databaseMap).toEqual({ ClaimsDW: "GoldWH" });
    expect(row.details.matched).toBe(1);
    expect(row.details.count).toBe(1);
    expect(row.details.ids).toEqual([entryId]);
    // Attribution + renderability: the table shows who did it and when.
    expect(row.username).toBe("admin");
    expect(Number.isNaN(new Date(row.createdAt).getTime())).toBe(false);
    // The row went through the REAL tamper-evident chain writer, not a
    // shortcut insert — a fabricated write would have no row hash.
    expect(row.rowHash).toMatch(/^[0-9a-f]{64}$/);
  }, 30_000);

  it("stamps a per-row retarget {from,to} detail on a plain PUT kind-flip, visible through the same endpoint", async () => {
    const created = await request(app).post("/api/admin/qvd-registry").send({
      filenamePattern: "lab_*.qvd",
      upstreamKind: "sql_server",
      upstreamConfig: {
        server: "edw-prod.corp.example.org",
        database: "LabsDW",
        schema: "dbo",
        table: "LabResults",
      },
    });
    expect(created.status).toBe(201);
    const id: string = created.body.entry.id;

    const put = await request(app)
      .put(`/api/admin/qvd-registry/${id}`)
      .send({
        upstreamKind: "fabric_warehouse",
        upstreamConfig: {
          server: "abc.datawarehouse.fabric.microsoft.com",
          database: "GoldWH",
          schema: "dbo",
          table: "LabResults",
        },
      });
    expect(put.status).toBe(200);

    const logs = await request(app).get("/api/audit-logs");
    expect(logs.status).toBe(200);
    const row = logs.body.find(
      (r: any) =>
        r.action === "qvd_registry_changed" && r.details?.op === "update" && r.details?.id === id,
    );
    expect(row).toBeDefined();
    expect(row.details.retarget).toEqual({ from: "sql_server", to: "fabric_warehouse" });
    expect(row.username).toBe("admin");
  }, 30_000);

  it("keeps the audit log admin-gated — an analyst cannot read the retarget trail", async () => {
    mocks.user = { id: "u2", username: "analyst", role: "analyst" };
    const res = await request(app).get("/api/audit-logs");
    expect(res.status).toBe(403);
  });
});
