/**
 * End-to-end tests for the four bulk-import routes (Task #28) on the
 * QVD source registry, covering auth wiring, CSRF enforcement, multer
 * cap, route ordering vs `/:id`, audit-log payloads, and the secret
 * never being echoed back from GET /catalog-credentials.
 *
 * The routes are mounted on a real Express app (with `csrfProtection`
 * + body-parser) and exercised over supertest, so middleware
 * composition is part of the test rather than mocked away.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import express, { type Request, type Response, type NextFunction } from "express";
import request from "supertest";
import http from "node:http";
import multer from "multer";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.SESSION_SECRET = process.env.SESSION_SECRET ?? "x".repeat(32);

const mocks = vi.hoisted(() => ({
  // storage
  listQvdRegistry: vi.fn(),
  bulkUpsertQvdRegistry: vi.fn(),
  getAppSetting: vi.fn(),
  setAppSetting: vi.fn(),
  deleteAppSetting: vi.fn(),
  // audit
  appendAuditLog: vi.fn(),
  // qlik catalog
  fetchCatalog: vi.fn(),
  // current user (mutated per-test)
  user: null as null | { id: string; username: string; role: "admin" | "analyst" | "viewer" },
}));

vi.mock("../storage", () => ({
  storage: {
    listQvdRegistry: mocks.listQvdRegistry,
    bulkUpsertQvdRegistry: mocks.bulkUpsertQvdRegistry,
    getAppSetting: mocks.getAppSetting,
    setAppSetting: mocks.setAppSetting,
    deleteAppSetting: mocks.deleteAppSetting,
    // unused-but-imported by the surrounding registerQvdRegistryRoutes
    createQvdRegistryEntry: vi.fn(),
    updateQvdRegistryEntry: vi.fn(),
    deleteQvdRegistryEntry: vi.fn(),
    getQvdRegistryEntry: vi.fn(),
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

vi.mock("../services/qlikCatalogClient", async () => {
  const actual = await vi.importActual<typeof import("../services/qlikCatalogClient")>(
    "../services/qlikCatalogClient",
  );
  return {
    ...actual,
    fetchCatalog: mocks.fetchCatalog,
  };
});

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
import { encryptSecret } from "../services/secretCrypto";
import { toBulkImportRowError } from "../services/bulkImportError";

function buildApp() {
  const app = express();
  app.use(express.json({ limit: "2mb" }));
  app.use(csrfProtection);
  registerQvdRegistryRoutes(app);
  // Surface async errors as JSON 500s rather than HTML.
  app.use((err: Error & { code?: string }, _req: Request, res: Response, _next: NextFunction) => {
    res.status(500).json({ error: err.message, code: err.code });
  });
  return app;
}

const ADMIN = { id: "u-admin", username: "alice", role: "admin" as const };
const ANALYST = { id: "u-analyst", username: "bob", role: "analyst" as const };

const VALID_CSV =
  "filename_pattern,upstream_kind,server,database,schema,table,query,dsn,file_path,tns_name,notes\n" +
  "Sales_*.qvd,sql_server,wh.example.com,EDW,dbo,fact_sales,,,,,bulk seed\n";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.user = ADMIN;
  mocks.listQvdRegistry.mockResolvedValue([]);
  mocks.bulkUpsertQvdRegistry.mockResolvedValue({ created: 1, updated: 0 });
  mocks.getAppSetting.mockResolvedValue(undefined);
  mocks.setAppSetting.mockResolvedValue(undefined);
  mocks.deleteAppSetting.mockResolvedValue(true);
  mocks.appendAuditLog.mockResolvedValue("audit-id");
  mocks.fetchCatalog.mockResolvedValue([]);
});

// ─── GET /template.csv ────────────────────────────────────────────────
describe("GET /api/admin/qvd-registry/template.csv", () => {
  it("401 when unauthenticated", async () => {
    mocks.user = null;
    const res = await request(buildApp()).get("/api/admin/qvd-registry/template.csv");
    expect(res.status).toBe(401);
  });

  it("403 when authenticated but not admin", async () => {
    mocks.user = ANALYST;
    const res = await request(buildApp()).get("/api/admin/qvd-registry/template.csv");
    expect(res.status).toBe(403);
  });

  it("returns the canonical CSV with attachment headers for an admin", async () => {
    const res = await request(buildApp()).get("/api/admin/qvd-registry/template.csv");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/text\/csv/);
    expect(res.headers["content-disposition"]).toMatch(/qvd-registry-template\.csv/);
    expect(res.text.split("\n")[0]).toContain("filename_pattern");
    expect(res.text.split("\n")[0]).toContain("upstream_kind");
  });
});

// ─── POST /import (CSV) ────────────────────────────────────────────────
describe("POST /api/admin/qvd-registry/import", () => {
  it("401 when unauthenticated", async () => {
    mocks.user = null;
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/import")
      .set("X-Requested-With", "XMLHttpRequest")
      .attach("file", Buffer.from(VALID_CSV), "x.csv");
    expect(res.status).toBe(401);
  });

  it("403 when authenticated but not admin", async () => {
    mocks.user = ANALYST;
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/import")
      .set("X-Requested-With", "XMLHttpRequest")
      .attach("file", Buffer.from(VALID_CSV), "x.csv");
    expect(res.status).toBe(403);
  });

  it("403 when X-Requested-With is missing (CSRF guard)", async () => {
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/import")
      .attach("file", Buffer.from(VALID_CSV), "x.csv");
    expect(res.status).toBe(403);
    expect(res.body.error).toMatch(/csrf/i);
    expect(mocks.bulkUpsertQvdRegistry).not.toHaveBeenCalled();
    expect(mocks.appendAuditLog).not.toHaveBeenCalled();
  });

  it("400 when no file is attached", async () => {
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/import")
      .set("X-Requested-With", "XMLHttpRequest");
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/csv file is required/i);
  });

  it("dry-run by default — returns plan, does NOT write or audit", async () => {
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/import")
      .set("X-Requested-With", "XMLHttpRequest")
      .attach("file", Buffer.from(VALID_CSV), "x.csv");
    expect(res.status).toBe(200);
    expect(res.body.dryRun).toBe(true);
    expect(res.body.counts).toEqual({ create: 1, update: 0, skip: 0 });
    expect(res.body.create[0]).toMatchObject({
      rowNumber: 2,
      filenamePattern: "Sales_*.qvd",
      upstreamKind: "sql_server",
    });
    expect(mocks.bulkUpsertQvdRegistry).not.toHaveBeenCalled();
    expect(mocks.appendAuditLog).not.toHaveBeenCalled();
  });

  it("?confirm=true commits via bulkUpsert and writes a bulk_import_csv audit row", async () => {
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/import?confirm=true")
      .set("X-Requested-With", "XMLHttpRequest")
      .attach("file", Buffer.from(VALID_CSV), "seed.csv");
    expect(res.status).toBe(200);
    expect(res.body.dryRun).toBe(false);
    expect(res.body.applied).toEqual({ created: 1, updated: 0 });
    expect(mocks.bulkUpsertQvdRegistry).toHaveBeenCalledTimes(1);
    expect(mocks.bulkUpsertQvdRegistry).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.arrayContaining([
          expect.objectContaining({ filenamePattern: "Sales_*.qvd", upstreamKind: "sql_server" }),
        ]),
        update: [],
        createdBy: "alice",
      }),
    );
    expect(mocks.appendAuditLog).toHaveBeenCalledTimes(1);
    expect(mocks.appendAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "qvd_registry_changed",
        userId: "u-admin",
        username: "alice",
        details: expect.objectContaining({
          op: "bulk_import_csv",
          created: 1,
          updated: 0,
          skipped: 0,
          fileName: "seed.csv",
        }),
      }),
    );
  });

  it("returns row attribution without retaining or surfacing raw driver text", async () => {
    const hostile =
      "password=hunter2 api=XRF-unsafe -----BEGIN PRIVATE KEY----- host.internal";
    mocks.bulkUpsertQvdRegistry.mockRejectedValue(
      toBulkImportRowError(new Error(hostile), {
        rowNumber: 2,
        phase: "create",
        pattern: "Sales_*.qvd",
      }),
    );
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/import?confirm=true")
      .set("X-Requested-With", "XMLHttpRequest")
      .attach("file", Buffer.from(VALID_CSV), "seed.csv");
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("BULK_IMPORT_ROW_REJECTED");
    expect(res.body.rowError).toEqual({
      rowNumber: 2,
      phase: "create",
      pattern: "Sales_*.qvd",
      reason: "Database rejected the row",
      sqlNumber: null,
    });
    expect(res.body.rowError).not.toHaveProperty("sqlMessage");
    expect(JSON.stringify(res.body)).not.toContain("hunter2");
    expect(JSON.stringify(res.body)).not.toContain("XRF-unsafe");
    expect(JSON.stringify(res.body)).not.toContain("PRIVATE KEY");
    expect(JSON.stringify(res.body)).not.toContain("host.internal");
    expect(mocks.appendAuditLog).not.toHaveBeenCalled();
  });

  it("?confirm=true with nothing to apply returns applied:0/0 and skips audit", async () => {
    // Empty CSV that contains only the header row — buildImportPlan
    // produces zero create/update rows so the route short-circuits before
    // calling bulkUpsert/appendAuditLog.
    const headerOnly =
      "filename_pattern,upstream_kind,server,database,schema,table,query,dsn,file_path,tns_name,notes\n";
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/import?confirm=true")
      .set("X-Requested-With", "XMLHttpRequest")
      .attach("file", Buffer.from(headerOnly), "empty.csv");
    expect(res.status).toBe(200);
    expect(res.body.dryRun).toBe(false);
    expect(res.body.applied).toEqual({ created: 0, updated: 0 });
    expect(mocks.bulkUpsertQvdRegistry).not.toHaveBeenCalled();
    expect(mocks.appendAuditLog).not.toHaveBeenCalled();
  });

  it("rejects payloads larger than the 5 MB multer cap", async () => {
    const fat = Buffer.alloc(6 * 1024 * 1024, "a");
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/import")
      .set("X-Requested-With", "XMLHttpRequest")
      .attach("file", fat, "big.csv");
    expect(res.status).toBe(500);
    expect(res.body.code).toBe("LIMIT_FILE_SIZE");
    expect(mocks.bulkUpsertQvdRegistry).not.toHaveBeenCalled();
    expect(mocks.appendAuditLog).not.toHaveBeenCalled();
  });

  it("rejects a second file before the import handler", async () => {
    const res = await request(buildApp()).post("/api/admin/qvd-registry/import")
      .set("X-Requested-With", "XMLHttpRequest")
      .attach("file", Buffer.from(VALID_CSV), "a.csv")
      .attach("file", Buffer.from(VALID_CSV), "b.csv");
    expect(res.body.code).toBe("LIMIT_FILE_COUNT");
    expect(mocks.listQvdRegistry).not.toHaveBeenCalled();
  });

  it("rejects excessive fields without importing", async () => {
    const fields = Array.from({ length: 19 }, (_, i) => [String(i), "x"] as const);
    const post = (count: number) => {
      let req = request(buildApp()).post("/api/admin/qvd-registry/import")
        .set("X-Requested-With", "XMLHttpRequest")
        .attach("file", Buffer.from(VALID_CSV), "a.csv");
      for (const [key, value] of fields.slice(0, count)) req = req.field(key, value);
      return req;
    };
    expect((await post(17)).body.code).toBe("LIMIT_FIELD_COUNT");
    expect(mocks.listQvdRegistry).not.toHaveBeenCalled();
    expect(mocks.appendAuditLog).not.toHaveBeenCalled();
  });

  it("enforces the total-parts limit with real multer independently of field/file caps", async () => {
    const app = express();
    app.post("/multipart", multer({
      storage: multer.memoryStorage(), limits: { files: 3, fields: 3, parts: 2 },
    }).single("file"), (_req, res) => res.sendStatus(200));
    app.use((err: Error & { code?: string }, _req: Request, res: Response, _next: NextFunction) =>
      res.status(400).json({ code: err.code }));
    const res = await request(app).post("/multipart")
      .field("first", "a").field("second", "b").field("third", "c");
    expect(res.body.code).toBe("LIMIT_PART_COUNT");
  });

  it("rejects malformed multipart input and remains responsive afterwards", async () => {
    const app = buildApp();
    const malformed = await request(app).post("/api/admin/qvd-registry/import")
      .set("X-Requested-With", "XMLHttpRequest")
      .set("Content-Type", "multipart/form-data; boundary=missing")
      .send("--missing\r\nContent-Disposition: form-data; name=\"file\"; filename=\"a.csv\"\r\n\r\npartial");
    expect(malformed.status).toBe(500);
    expect(mocks.listQvdRegistry).not.toHaveBeenCalled();
    const good = await request(app).post("/api/admin/qvd-registry/import")
      .set("X-Requested-With", "XMLHttpRequest")
      .attach("file", Buffer.from(VALID_CSV), "a.csv");
    expect(good.status).toBe(200);
  });

  it("runs CSRF, authentication and role checks before parsing even broken multipart", async () => {
    const sendBroken = (csrf: boolean) => {
      const req = request(buildApp()).post("/api/admin/qvd-registry/import")
        .set("Content-Type", "multipart/form-data; boundary=broken");
      if (csrf) req.set("X-Requested-With", "XMLHttpRequest");
      return req.send("--broken\r\nincomplete");
    };
    mocks.user = null;
    expect((await sendBroken(true)).status).toBe(401);
    mocks.user = ANALYST;
    expect((await sendBroken(true)).status).toBe(403);
    mocks.user = ADMIN;
    const csrfDenied = await sendBroken(false);
    expect(csrfDenied.status).toBe(403);
    expect(csrfDenied.body.error).toMatch(/csrf/i);
    expect(mocks.listQvdRegistry).not.toHaveBeenCalled();
  });

  it("handles a real socket disconnect mid-file without running the import", async () => {
    const dir = await mkdtemp(join(tmpdir(), "csv-abort-"));
    const previous = process.env.TMPDIR;
    process.env.TMPDIR = dir;
    const app = buildApp();
    let sawAbort!: () => void;
    const aborted = new Promise<void>((resolve) => { sawAbort = resolve; });
    // Observe the raw request independently of multer's own abort listener.
    const server = http.createServer((req, res) => {
      req.once("aborted", sawAbort);
      app(req, res);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    let abortTimeout: NodeJS.Timeout | undefined;
    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("No test listener");
      const client = http.request({
        host: "127.0.0.1", port: address.port, method: "POST",
        path: "/api/admin/qvd-registry/import",
        headers: {
          "X-Requested-With": "XMLHttpRequest",
          "Content-Type": "multipart/form-data; boundary=disconnect",
          "Content-Length": "1000000",
        },
      });
      client.on("error", () => {}); // ECONNRESET is expected on client abort.
      client.write('--disconnect\r\nContent-Disposition: form-data; name="file"; filename="a.csv"\r\n\r\n');
      await new Promise<void>((resolve, reject) => {
        client.write(Buffer.alloc(64 * 1024, "x"), (err) => err ? reject(err) : resolve());
      });
      client.destroy();
      await Promise.race([
        aborted,
        new Promise<never>((_, reject) => {
          abortTimeout = setTimeout(() => reject(new Error("multipart abort hung")), 2000);
        }),
      ]);
      expect(mocks.listQvdRegistry).not.toHaveBeenCalled();
      const good = await request(server).post("/api/admin/qvd-registry/import")
        .set("X-Requested-With", "XMLHttpRequest")
        .attach("file", Buffer.from(VALID_CSV), "a.csv");
      expect(good.status).toBe(200);
      expect(await readdir(dir)).toEqual([]);
    } finally {
      if (abortTimeout) clearTimeout(abortTimeout);
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      if (previous === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = previous;
      await rm(dir, { recursive: true, force: true });
    }
  }, 5000);

  it("memory-storage uploads leave no temp files on parser or downstream failure", async () => {
    const dir = await mkdtemp(join(tmpdir(), "csv-multer-"));
    const previous = process.env.TMPDIR;
    process.env.TMPDIR = dir;
    try {
      const app = buildApp();
      const invalid = await request(app).post("/api/admin/qvd-registry/import")
        .set("X-Requested-With", "XMLHttpRequest")
        .set("Content-Type", "multipart/form-data; boundary=bad")
        .send("--bad\r\nContent-Disposition: form-data; name=\"file\"; filename=\"bad.csv\"\r\n\r\npartial");
      expect(invalid.status).toBe(500);
      mocks.listQvdRegistry.mockRejectedValueOnce(new Error("downstream unavailable"));
      const failed = await request(app).post("/api/admin/qvd-registry/import")
        .set("X-Requested-With", "XMLHttpRequest")
        .attach("file", Buffer.from(VALID_CSV), "a.csv");
      expect(failed.status).toBe(500);
      expect(failed.body.error).toBe("downstream unavailable");
      expect(await readdir(dir)).toEqual([]);
    } finally {
      if (previous === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = previous;
      await rm(dir, { recursive: true, force: true });
    }
  });
});

// ─── Probe-credential impact of a bulk import (Task #370) ─────────────
// An imported update row can rewrite an entry's kind/server wholesale —
// a retarget in disguise. The response must report every move off a
// credentialed fingerprint (same lost-coverage rule as Task #361) while
// NEVER blocking or altering the upsert itself.
describe("POST /api/admin/qvd-registry/import — probeCredential impact", () => {
  const OLD_FP = "sql_server:wh-old.example.com:1433";
  const NEW_FP = "sql_server:wh-new.example.com:1433";
  const FABRIC_FP = "fabric_warehouse:ws.datawarehouse.fabric.microsoft.com:1433";

  const entryOn = (id: string, pattern: string) => ({
    id,
    filenamePattern: pattern,
    upstreamKind: "sql_server",
    upstreamConfig: {
      server: "wh-old.example.com",
      database: "EDW",
      schema: "dbo",
      table: "fact_sales",
    },
  });

  const HEADER =
    "filename_pattern,upstream_kind,server,database,schema,table,query,dsn,file_path,tns_name,notes\n";
  const MOVE_CSV =
    HEADER + "Sales_*.qvd,sql_server,wh-new.example.com,EDW,dbo,fact_sales,,,,,moved\n";

  async function storeProbeCredFor(...fingerprints: string[]) {
    const { settingsKeyFor } = await import("../services/qvdProbeCredentials");
    const keys = new Set(fingerprints.map((fp) => settingsKeyFor(fp)));
    mocks.getAppSetting.mockImplementation(async (key: string) =>
      keys.has(key) ? { value: "encrypted-blob" } : undefined,
    );
  }

  it("dry-run reports a same-kind move off a credentialed host (carry-eligible) without writing", async () => {
    mocks.listQvdRegistry.mockResolvedValue([entryOn("e-sales", "Sales_*.qvd")]);
    await storeProbeCredFor(OLD_FP);
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/import")
      .set("X-Requested-With", "XMLHttpRequest")
      .attach("file", Buffer.from(MOVE_CSV), "move.csv");
    expect(res.status).toBe(200);
    expect(res.body.dryRun).toBe(true);
    expect(res.body.counts).toEqual({ create: 0, update: 1, skip: 0 });
    expect(res.body.probeCredentials).toEqual([
      {
        previousFingerprint: OLD_FP,
        newFingerprint: NEW_FP,
        previousHadCredential: true,
        newHasCredential: false,
        credentialLost: true,
        carryEligible: true,
        entries: [{ rowNumber: 2, filenamePattern: "Sales_*.qvd" }],
      },
    ]);
    expect(mocks.bulkUpsertQvdRegistry).not.toHaveBeenCalled();
    expect(mocks.appendAuditLog).not.toHaveBeenCalled();
  });

  it("?confirm=true still applies the upsert, carries the report, and stamps the audit row", async () => {
    mocks.listQvdRegistry.mockResolvedValue([entryOn("e-sales", "Sales_*.qvd")]);
    await storeProbeCredFor(OLD_FP);
    mocks.bulkUpsertQvdRegistry.mockResolvedValue({ created: 0, updated: 1 });
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/import?confirm=true")
      .set("X-Requested-With", "XMLHttpRequest")
      .attach("file", Buffer.from(MOVE_CSV), "move.csv");
    expect(res.status).toBe(200);
    expect(res.body.dryRun).toBe(false);
    expect(res.body.applied).toEqual({ created: 0, updated: 1 });
    expect(res.body.probeCredentials).toEqual([
      expect.objectContaining({
        previousFingerprint: OLD_FP,
        newFingerprint: NEW_FP,
        credentialLost: true,
        carryEligible: true,
        entries: [{ rowNumber: 2, filenamePattern: "Sales_*.qvd" }],
      }),
    ]);
    // Reporting only: the upsert ran exactly as before.
    expect(mocks.bulkUpsertQvdRegistry).toHaveBeenCalledTimes(1);
    const audit = mocks.appendAuditLog.mock.calls[0][0];
    expect(audit.details.op).toBe("bulk_import_csv");
    expect(audit.details.probeCredentialLost).toBe(1);
  });

  it("groups rows by fingerprint move and flags cross-kind moves as not carry-eligible", async () => {
    mocks.listQvdRegistry.mockResolvedValue([
      entryOn("e1", "Sales_*.qvd"),
      entryOn("e2", "Inv_*.qvd"),
      entryOn("e3", "Orders_*.qvd"),
    ]);
    await storeProbeCredFor(OLD_FP);
    const csv =
      HEADER +
      "Sales_*.qvd,sql_server,wh-new.example.com,EDW,dbo,fact_sales,,,,,moved\n" +
      "Inv_*.qvd,sql_server,wh-new.example.com,EDW,dbo,fact_inventory,,,,,moved\n" +
      "Orders_*.qvd,fabric_warehouse,ws.datawarehouse.fabric.microsoft.com,GoldWH,dbo,fact_orders,,,,,to fabric\n";
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/import")
      .set("X-Requested-With", "XMLHttpRequest")
      .attach("file", Buffer.from(csv), "moves.csv");
    expect(res.status).toBe(200);
    expect(res.body.probeCredentials).toHaveLength(2);
    const sameKind = res.body.probeCredentials.find(
      (g: { newFingerprint: string }) => g.newFingerprint === NEW_FP,
    );
    expect(sameKind).toMatchObject({
      previousFingerprint: OLD_FP,
      credentialLost: true,
      carryEligible: true,
    });
    expect(sameKind.entries).toEqual([
      { rowNumber: 2, filenamePattern: "Sales_*.qvd" },
      { rowNumber: 3, filenamePattern: "Inv_*.qvd" },
    ]);
    const crossKind = res.body.probeCredentials.find(
      (g: { newFingerprint: string }) => g.newFingerprint === FABRIC_FP,
    );
    expect(crossKind).toMatchObject({
      previousFingerprint: OLD_FP,
      credentialLost: true,
      carryEligible: false,
      entries: [{ rowNumber: 4, filenamePattern: "Orders_*.qvd" }],
    });
  });

  it("omits the report when no stored sign-in is affected", async () => {
    mocks.listQvdRegistry.mockResolvedValue([entryOn("e-sales", "Sales_*.qvd")]);
    // No credentials stored anywhere (default getAppSetting → undefined).
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/import")
      .set("X-Requested-With", "XMLHttpRequest")
      .attach("file", Buffer.from(MOVE_CSV), "move.csv");
    expect(res.status).toBe(200);
    expect(res.body.probeCredentials).toBeUndefined();
  });

  it("omits the report when the new endpoint is already covered by a stored sign-in", async () => {
    mocks.listQvdRegistry.mockResolvedValue([entryOn("e-sales", "Sales_*.qvd")]);
    await storeProbeCredFor(OLD_FP, NEW_FP);
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/import")
      .set("X-Requested-With", "XMLHttpRequest")
      .attach("file", Buffer.from(MOVE_CSV), "move.csv");
    expect(res.status).toBe(200);
    expect(res.body.probeCredentials).toBeUndefined();
  });

  it("a failing credential lookup degrades to no report — the import itself is never blocked", async () => {
    mocks.listQvdRegistry.mockResolvedValue([entryOn("e-sales", "Sales_*.qvd")]);
    mocks.getAppSetting.mockRejectedValue(new Error("settings table down"));
    mocks.bulkUpsertQvdRegistry.mockResolvedValue({ created: 0, updated: 1 });
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/import?confirm=true")
      .set("X-Requested-With", "XMLHttpRequest")
      .attach("file", Buffer.from(MOVE_CSV), "move.csv");
    expect(res.status).toBe(200);
    expect(res.body.applied).toEqual({ created: 0, updated: 1 });
    expect(res.body.probeCredentials).toBeUndefined();
    const audit = mocks.appendAuditLog.mock.calls[0][0];
    expect(audit.details.probeCredentialLost).toBeUndefined();
  });
});

// ─── GET / PUT / DELETE /catalog-credentials ──────────────────────────
describe("/api/admin/qvd-registry/catalog-credentials", () => {
  it("GET 401 when unauthenticated", async () => {
    mocks.user = null;
    const res = await request(buildApp()).get(
      "/api/admin/qvd-registry/catalog-credentials",
    );
    expect(res.status).toBe(401);
  });

  it("GET 403 when not admin", async () => {
    mocks.user = ANALYST;
    const res = await request(buildApp()).get(
      "/api/admin/qvd-registry/catalog-credentials",
    );
    expect(res.status).toBe(403);
  });

  it("GET returns {configured:false} when no credentials are saved", async () => {
    const res = await request(buildApp()).get(
      "/api/admin/qvd-registry/catalog-credentials",
    );
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ configured: false });
  });

  it("GET NEVER echoes the apiKey, only a masked preview", async () => {
    const apiKey = "sk-supersecret-AAAA-BBBB-CCCC-1234";
    const stored = JSON.stringify({
      baseUrl: "https://qlik.internal",
      apiKey,
      path: "/qrs/dataconnection/full",
    });
    mocks.getAppSetting.mockResolvedValue({
      key: "qlikCatalog.credentials",
      value: encryptSecret(stored),
      updatedAt: new Date("2026-05-08T10:00:00Z"),
      updatedBy: "alice",
    });
    const res = await request(buildApp()).get(
      "/api/admin/qvd-registry/catalog-credentials",
    );
    expect(res.status).toBe(200);
    expect(res.body.configured).toBe(true);
    expect(res.body.baseUrl).toBe("https://qlik.internal");
    expect(res.body.path).toBe("/qrs/dataconnection/full");
    expect(res.body.updatedBy).toBe("alice");
    expect(res.body.keyPreview).toBeTruthy();
    // Hard guarantee: no secret material on the wire.
    const wire = JSON.stringify(res.body);
    expect(wire).not.toContain(apiKey);
    expect(wire).not.toContain("supersecret");
    expect(res.body).not.toHaveProperty("apiKey");
  });

  it("PUT 403 without X-Requested-With (CSRF guard)", async () => {
    const res = await request(buildApp())
      .put("/api/admin/qvd-registry/catalog-credentials")
      .send({ baseUrl: "https://q.example", apiKey: "k".repeat(20) });
    expect(res.status).toBe(403);
    expect(mocks.setAppSetting).not.toHaveBeenCalled();
  });

  it("PUT 400 on invalid body (apiKey too short)", async () => {
    const res = await request(buildApp())
      .put("/api/admin/qvd-registry/catalog-credentials")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ baseUrl: "https://q.example", apiKey: "abc" });
    expect(res.status).toBe(400);
    expect(mocks.setAppSetting).not.toHaveBeenCalled();
  });

  it("PUT encrypts and stores credentials, audits 'catalog_credentials_updated'", async () => {
    const res = await request(buildApp())
      .put("/api/admin/qvd-registry/catalog-credentials")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        baseUrl: "https://qlik.internal",
        apiKey: "sk-this-is-long-enough-12345",
        path: "/qrs/dataconnection/full",
      });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    expect(mocks.setAppSetting).toHaveBeenCalledTimes(1);
    const [key, valueOnDisk, updatedBy] = mocks.setAppSetting.mock.calls[0];
    expect(key).toBe("qlikCatalog.credentials");
    // The encrypted blob must NOT contain the plaintext key.
    expect(valueOnDisk).not.toContain("sk-this-is-long-enough-12345");
    expect(updatedBy).toBe("u-admin");
    expect(mocks.appendAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "qvd_registry_changed",
        userId: "u-admin",
        details: expect.objectContaining({
          op: "catalog_credentials_updated",
          baseUrl: "https://qlik.internal",
        }),
      }),
    );
  });

  it("DELETE clears stored credentials and audits 'catalog_credentials_cleared'", async () => {
    const res = await request(buildApp())
      .delete("/api/admin/qvd-registry/catalog-credentials")
      .set("X-Requested-With", "XMLHttpRequest");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    expect(mocks.deleteAppSetting).toHaveBeenCalledWith("qlikCatalog.credentials");
    expect(mocks.appendAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        details: expect.objectContaining({ op: "catalog_credentials_cleared" }),
      }),
    );
  });

  // ─── Route-ordering regression guard ────────────────────────────────
  // Express matches routes in registration order. The bulk routes are
  // wired BEFORE `app.put('/api/admin/qvd-registry/:id', …)`, so a PUT
  // to /catalog-credentials must hit the literal handler — and reach
  // the body-validation 400 — never the `:id` handler (which would have
  // tried to update an entry with id='catalog-credentials').
  it("PUT /catalog-credentials does NOT fall through to the `:id` handler", async () => {
    const res = await request(buildApp())
      .put("/api/admin/qvd-registry/catalog-credentials")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({}); // empty body → catalogCredsSchema 400, NOT updateSchema's update flow
    expect(res.status).toBe(400);
    // If we accidentally hit the `:id` handler, the storage update mock
    // would have been called with id="catalog-credentials". It must not.
    const storageMod = await import("../storage");
    expect((storageMod.storage as any).updateQvdRegistryEntry).not.toHaveBeenCalled();
  });

  it("DELETE /catalog-credentials does NOT fall through to the `:id` handler", async () => {
    await request(buildApp())
      .delete("/api/admin/qvd-registry/catalog-credentials")
      .set("X-Requested-With", "XMLHttpRequest");
    const storageMod = await import("../storage");
    expect((storageMod.storage as any).deleteQvdRegistryEntry).not.toHaveBeenCalled();
    expect(mocks.deleteAppSetting).toHaveBeenCalledWith("qlikCatalog.credentials");
  });
});

// ─── POST /import-from-catalog ────────────────────────────────────────
describe("POST /api/admin/qvd-registry/import-from-catalog", () => {
  function storeCreds() {
    mocks.getAppSetting.mockResolvedValue({
      key: "qlikCatalog.credentials",
      value: encryptSecret(
        JSON.stringify({ baseUrl: "https://qlik.internal", apiKey: "k".repeat(20) }),
      ),
      updatedAt: new Date(),
      updatedBy: "alice",
    });
  }

  it("401 when unauthenticated", async () => {
    mocks.user = null;
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/import-from-catalog")
      .set("X-Requested-With", "XMLHttpRequest");
    expect(res.status).toBe(401);
  });

  it("403 when not admin", async () => {
    mocks.user = ANALYST;
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/import-from-catalog")
      .set("X-Requested-With", "XMLHttpRequest");
    expect(res.status).toBe(403);
  });

  it("403 without X-Requested-With (CSRF guard)", async () => {
    const res = await request(buildApp()).post(
      "/api/admin/qvd-registry/import-from-catalog",
    );
    expect(res.status).toBe(403);
  });

  it("400 + CATALOG_NOT_CONFIGURED when no credentials are saved", async () => {
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/import-from-catalog")
      .set("X-Requested-With", "XMLHttpRequest");
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("CATALOG_NOT_CONFIGURED");
    expect(mocks.fetchCatalog).not.toHaveBeenCalled();
  });

  it("502 + CATALOG_FETCH_FAILED when the catalog client throws", async () => {
    storeCreds();
    const hostile =
      "password=hunter2 api=XRF-unsafe -----BEGIN PRIVATE KEY----- host.internal";
    mocks.fetchCatalog.mockRejectedValue(new Error(hostile));
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/import-from-catalog")
      .set("X-Requested-With", "XMLHttpRequest");
    expect(res.status).toBe(502);
    expect(res.body.code).toBe("CATALOG_FETCH_FAILED");
    expect(res.body.error).toBe(
      "Qlik catalog fetch failed. Verify the saved catalog connection and try again.",
    );
    expect(JSON.stringify(res.body)).not.toContain("hunter2");
    expect(JSON.stringify(res.body)).not.toContain("XRF-unsafe");
    expect(JSON.stringify(res.body)).not.toContain("PRIVATE KEY");
    expect(JSON.stringify(res.body)).not.toContain("host.internal");
    expect(mocks.bulkUpsertQvdRegistry).not.toHaveBeenCalled();
    expect(mocks.appendAuditLog).not.toHaveBeenCalled();
  });

  it("dry-run by default — returns plan with source:'qlik_catalog', does NOT commit or audit", async () => {
    storeCreds();
    mocks.fetchCatalog.mockResolvedValue([
      {
        name: "Sales_*.qvd",
        type: "OLEDB",
        connectionString:
          "Provider=SQLOLEDB.1;Data Source=wh.example.com;Initial Catalog=EDW;",
      },
    ]);
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/import-from-catalog")
      .set("X-Requested-With", "XMLHttpRequest");
    expect(res.status).toBe(200);
    expect(res.body.dryRun).toBe(true);
    expect(res.body.source).toBe("qlik_catalog");
    expect(res.body.counts).toBeDefined();
    expect(mocks.bulkUpsertQvdRegistry).not.toHaveBeenCalled();
    expect(mocks.appendAuditLog).not.toHaveBeenCalled();
  });

  it("?confirm=true commits and audits 'bulk_import_catalog'", async () => {
    storeCreds();
    mocks.fetchCatalog.mockResolvedValue([
      {
        name: "Sales_*.qvd",
        type: "OLEDB",
        connectionString:
          "Provider=SQLOLEDB.1;Data Source=wh.example.com;Initial Catalog=EDW;",
      },
    ]);
    mocks.bulkUpsertQvdRegistry.mockResolvedValue({ created: 1, updated: 0 });
    const res = await request(buildApp())
      .post("/api/admin/qvd-registry/import-from-catalog?confirm=true")
      .set("X-Requested-With", "XMLHttpRequest");
    expect(res.status).toBe(200);
    expect(res.body.dryRun).toBe(false);
    expect(res.body.source).toBe("qlik_catalog");
    expect(res.body.applied).toEqual({ created: 1, updated: 0 });
    expect(mocks.bulkUpsertQvdRegistry).toHaveBeenCalledTimes(1);
    expect(mocks.appendAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "qvd_registry_changed",
        details: expect.objectContaining({
          op: "bulk_import_catalog",
          created: 1,
          baseUrl: "https://qlik.internal",
        }),
      }),
    );
  });
});
