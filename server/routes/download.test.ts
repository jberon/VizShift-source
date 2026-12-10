/**
 * Sprint #14 — Tests for the download + health-check route module.
 *
 * The interesting endpoint here is `/api/health`, which Sprint #12/#13
 * deepened from a pure liveness probe into a real readiness probe that
 * checks the DB pool AND the active storage adapter. The behavior the
 * load balancer / Docker HEALTHCHECK relies on:
 *   - both probes ok    → 200, status "ok"
 *   - either probe down → 503, status "degraded", per-check detail
 *   - probe hangs       → race timeout fires inside 2s, treated as down
 *
 * We register the routes against a minimal Express app and drive them
 * with supertest. The DB pool and storage adapter are mocked at the
 * module boundary so a CI run without a live Postgres can still exercise
 * the success/failure/timeout branches.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import express from "express";
import request from "supertest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { WINDOWS_SECURITY_REFRESH_PATH } from "@shared/windowsRelease";
import { makeWindowsFixture } from "../releases/windowsFixture";
import { csrfProtection } from "../middleware/csrf";

// Mock BEFORE importing the route module so the route picks up the mocks.
//
// `download.ts` imports `ping as dbPing` from `../db` (the Kysely-backed
// MSSQL client exports a side-effect-free `ping()` for the readiness
// probe). The pre-replatform shape was `pool.query("SELECT 1")` against
// `pg.Pool`; both are mocked here for the success / failure branches.
const dbPingMock = vi.fn();
vi.mock("../db", () => ({
  ping: (...args: unknown[]) => dbPingMock(...args),
}));

const pingMock = vi.fn();
vi.mock("../storage-adapter", () => ({
  getStorageAdapter: () => ({ ping: pingMock }),
}));

const access = vi.hoisted(() => ({ authenticated: true, gateUnlocked: true, role: "admin" }));
vi.mock("../middleware/gate", () => ({
  requireGate: (_req: any, res: any, next: any) =>
    access.gateUnlocked ? next() : res.status(401).json({ code: "GATE_LOCKED" }),
  isGateUnlocked: () => true,
}));

// `download.ts` now also guards `/api/download/source` with `requireAuth`
// (source zip needs auth AND the gate — threat_model G4). Mock it as a
// pass-through so the health-probe tests here don't 401.
vi.mock("../middleware/auth", () => ({
  requireAuth: (_req: any, res: any, next: any) =>
    access.authenticated ? next() : res.status(401).json({ error: "Authentication required" }),
  requireMinRole: (minimum: string) => (_req: any, res: any, next: any) =>
    minimum === "admin" && access.role === "admin"
      ? next() : res.status(403).json({ error: "Insufficient role" }),
}));

// Task #416: the source-zip route appends a best-effort `file_downloaded`
// audit row before streaming. Mock the chain so tests stay DB-free.
const auditLogMock = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => "row-hash"));
vi.mock("../audit/chain", () => ({ appendAuditLog: auditLogMock }));
const refreshMock = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => undefined));
vi.mock("../releases/windowsSecurity", async (importOriginal) => ({
  ...await importOriginal<typeof import("../releases/windowsSecurity")>(),
  refreshWindowsSecurity: refreshMock,
}));

// The private desktop registrar has its own guarded route/probe tests. Avoid
// importing its AI/provider graph into these isolated download/gate tests.
vi.mock("../desktop/routes", () => ({
  registerDesktopRoutes: vi.fn(),
}));

import { registerDownloadRoutes } from "./download";

function makeApp(windowsReleaseDir?: string) {
  const app = express();
  app.use(express.json());
  app.use(csrfProtection);
  registerDownloadRoutes(app, { windowsReleaseDir });
  return app;
}

beforeEach(() => {
  access.authenticated = true;
  access.gateUnlocked = true;
  access.role = "admin";
  dbPingMock.mockReset();
  pingMock.mockReset();
  auditLogMock.mockReset();
  auditLogMock.mockResolvedValue("row-hash");
  refreshMock.mockReset();
  refreshMock.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("Windows download gate and release evidence", () => {
  let temporaryRelease: string | undefined;
  afterEach(async () => {
    if (temporaryRelease) await rm(temporaryRelease, { recursive: true, force: true });
    temporaryRelease = undefined;
  });

  async function makeRelease(verified: boolean) {
    const { directory, bytes, manifest } = await makeWindowsFixture({
      manifest: verified ? {} : {
        verification: { status: "not_run", platform: "win32", completedAt: null, checks: [] },
      },
    });
    temporaryRelease = directory;
    return { app: makeApp(temporaryRelease), bytes, manifest };
  }

  it("does not stream an unverified package or pretend source is a Windows app", async () => {
    const { app } = await makeRelease(false);
    const info = await request(app).get("/api/download/windows-info");
    expect(info.status).toBe(200);
    expect(info.body).toMatchObject({ available: false, verifiedOnWindows: false });
    const download = await request(app).get("/api/download/windows");
    expect(download.status).toBe(503);
    expect(download.body.code).toBe("WINDOWS_PACKAGE_UNAVAILABLE");
  });

  it("requires both account access and the existing download gate", async () => {
    const { app } = await makeRelease(true);
    access.authenticated = false;
    expect((await request(app).get("/api/download/windows")).status).toBe(401);
    access.authenticated = true;
    access.gateUnlocked = false;
    const locked = await request(app).get("/api/download/windows");
    expect(locked.status).toBe(401);
    expect(locked.body.code).toBe("GATE_LOCKED");
    // Coarse availability metadata is not a download and never unlocks it.
    expect((await request(app).get("/api/download/windows-info")).body.available).toBe(true);
  });

  it("streams only verified bytes and exposes the matching checksum", async () => {
    const { app, manifest } = await makeRelease(true);
    const response = await request(app).get("/api/download/windows").buffer(true);
    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toMatch(/zip/);
    expect(response.headers["x-content-sha256"]).toBe(manifest.sha256);
    expect(response.headers["content-disposition"]).toContain(manifest.fileName);
    expect(response.headers["cache-control"]).toBe("no-store");
  });

  it("withholds a passed ZIP when its installed inventory or current check is missing", async () => {
    const { app } = await makeRelease(true);
    await rm(path.join(temporaryRelease!, "dependency-advisory-check.json"));
    const info = await request(app).get("/api/download/windows-info");
    const response = await request(app).get("/api/download/windows");
    expect(info.body).toMatchObject({ available: false, verifiedOnWindows: true, unavailableReason: "security" });
    expect(response.status).toBe(503);
    expect(response.body.code).toBe("WINDOWS_PACKAGE_UNAVAILABLE");
    for (const body of [info.body, response.body]) {
      expect(JSON.stringify(body)).not.toContain(temporaryRelease);
      expect(JSON.stringify(body)).not.toContain("dependency-inventory.json");
    }
  });
});

describe(`POST ${WINDOWS_SECURITY_REFRESH_PATH}`, () => {
  let directory: string;
  afterEach(async () => {
    if (directory) await rm(directory, { recursive: true, force: true });
    directory = "";
  });
  async function ready() {
    const fixture = await makeWindowsFixture();
    directory = fixture.directory;
    return makeApp(directory);
  }
  const post = (app: express.Express) => request(app).post(WINDOWS_SECURITY_REFRESH_PATH)
    .set("X-Requested-With", "XMLHttpRequest");

  it("requires authentication and admin role before invoking any audit or refresh", async () => {
    const app = await ready();
    access.authenticated = false;
    expect((await post(app)).status).toBe(401);
    access.authenticated = true;
    access.role = "viewer";
    expect((await post(app)).status).toBe(403);
    expect(refreshMock).not.toHaveBeenCalled();
    expect(auditLogMock).not.toHaveBeenCalled();
  });

  it("uses the real global CSRF guard for missing XHR or cross-origin requests", async () => {
    const app = await ready();
    expect((await request(app).post(WINDOWS_SECURITY_REFRESH_PATH)).status).toBe(403);
    expect((await post(app).set("Origin", "https://attacker.invalid")
      .set("Host", "portal.example")).status).toBe(403);
    expect(refreshMock).not.toHaveBeenCalled();
    expect(auditLogMock).not.toHaveBeenCalled();
  });

  it("records admin intent before refreshing only the operator-selected directory, ignoring request paths and audit claims", async () => {
    const app = await ready();
    const response = await post(app).send({
      directory: "/private/request-supplied-path", path: "/private/request-supplied-path",
      audit: { status: "clean" }, inventory: { full: {} },
    });
    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body).toMatchObject({
      available: true, verifiedOnWindows: true, unavailableReason: null,
      security: { status: "clean" },
    });
    expect(auditLogMock).toHaveBeenCalledTimes(1);
    expect(auditLogMock.mock.calls[0][0]).toMatchObject({
      action: "governance_record_updated", details: { op: "windows_security_recheck_requested" },
    });
    expect(refreshMock).toHaveBeenCalledExactlyOnceWith(directory);
    expect(JSON.stringify(response.body)).not.toContain(directory);
    expect(JSON.stringify(response.body)).not.toContain("/private/request-supplied-path");
  });

  it("fails closed if recording request intent fails and never invokes refresh", async () => {
    const app = await ready();
    const sentinel = "/private/raw-audit-driver-error";
    auditLogMock.mockRejectedValueOnce(new Error(sentinel));
    const response = await post(app);
    expect(response.status).toBe(503);
    expect(refreshMock).not.toHaveBeenCalled();
    expect(JSON.stringify(response.body)).not.toContain(sentinel);
    expect(JSON.stringify(response.body)).not.toContain(directory);
  });

  it("never echoes raw refresh errors or installed release paths", async () => {
    const app = await ready();
    const sentinel = "/private/registry-error";
    refreshMock.mockRejectedValueOnce(new Error(sentinel));
    const response = await post(app);
    expect(response.status).toBe(503);
    expect(JSON.stringify(response.body)).not.toContain(sentinel);
    expect(JSON.stringify(response.body)).not.toContain(directory);
  });
});

describe("GET /api/health", () => {
  it("returns 200 + status:ok when DB and storage are healthy", async () => {
    dbPingMock.mockResolvedValue(undefined);
    pingMock.mockResolvedValue({ ok: true, detail: "fs ok" });

    const res = await request(makeApp()).get("/api/health");

    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");
    expect(res.body.checks.db.status).toBe("ok");
    expect(res.body.checks.db.error).toBeNull();
    expect(res.body.checks.storage.status).toBe("ok");
    // Public endpoint: adapter detail (paths/bucket names) is logged
    // server-side only — the body must never echo it.
    expect(res.body.checks.storage.detail).toBeNull();
    expect(res.body.app).toBe("vizshift");
    expect(typeof res.body.uptime).toBe("number");
    expect(res.body.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    // Outbound-proxy contract (#309): coarse status only — never the
    // proxy URL, which can embed credentials.
    expect(res.body.checks.ai.proxy).toBe("not_configured");
    expect(JSON.stringify(res.body.checks.ai)).not.toMatch(/https?:\/\//);
  });

  it("returns 503 + degraded when the DB probe rejects", async () => {
    dbPingMock.mockRejectedValue(new Error("connection refused"));
    pingMock.mockResolvedValue({ ok: true });

    const res = await request(makeApp()).get("/api/health");

    expect(res.status).toBe(503);
    expect(res.body.status).toBe("degraded");
    expect(res.body.checks.db.status).toBe("down");
    // Raw driver errors embed the DB host:port — the public body gets a
    // generic category only.
    expect(res.body.checks.db.error).toBe("connection failed");
    expect(res.body.checks.storage.status).toBe("ok");
  });

  it("returns 503 + degraded when storage.ping returns ok:false", async () => {
    dbPingMock.mockResolvedValue(undefined);
    pingMock.mockResolvedValue({ ok: false, detail: "EACCES uploads/" });

    const res = await request(makeApp()).get("/api/health");

    expect(res.status).toBe(503);
    expect(res.body.status).toBe("degraded");
    expect(res.body.checks.storage.status).toBe("down");
    expect(res.body.checks.storage.detail).toBe("probe failed");
    expect(res.body.checks.db.status).toBe("ok");
  });

  it("treats a thrown storage.ping() as down", async () => {
    dbPingMock.mockResolvedValue(undefined);
    pingMock.mockRejectedValue(new Error("adapter blew up"));

    const res = await request(makeApp()).get("/api/health");

    expect(res.status).toBe(503);
    expect(res.body.checks.storage.status).toBe("down");
    expect(res.body.checks.storage.detail).toBe("probe failed");
  });

  it("returns 503 when both probes fail (overall degraded)", async () => {
    dbPingMock.mockRejectedValue(new Error("db down"));
    pingMock.mockResolvedValue({ ok: false, detail: "fs down" });

    const res = await request(makeApp()).get("/api/health");

    expect(res.status).toBe(503);
    expect(res.body.status).toBe("degraded");
    expect(res.body.checks.db.status).toBe("down");
    expect(res.body.checks.storage.status).toBe("down");
  });

  it("sets the CORS allow-origin header so external monitors can probe", async () => {
    dbPingMock.mockResolvedValue(undefined);
    pingMock.mockResolvedValue({ ok: true });
    const res = await request(makeApp()).get("/api/health");
    expect(res.headers["access-control-allow-origin"]).toBe("*");
  });
});

describe("OPTIONS /api/health", () => {
  it("returns 204 with the CORS preflight headers", async () => {
    const res = await request(makeApp()).options("/api/health");
    expect(res.status).toBe(204);
    expect(res.headers["access-control-allow-origin"]).toBe("*");
    expect(res.headers["access-control-allow-methods"]).toBe("GET, OPTIONS");
  });
});

describe("GET /api/download/source", () => {
  // The zip endpoint is the only place that exercises walk() and
  // shouldIncludeEntry(); without this branch the file sits at ~47%.
  // We don't decode the zip — supertest just collects the bytes — but we
  // assert: 200, content-type, content-disposition, non-trivial body, and
  // the zip magic bytes (PK\x03\x04).
  it("streams a zip with the expected headers and a non-empty body", async () => {
    const res = await request(makeApp())
      .get("/api/download/source")
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on("data", (c) => chunks.push(Buffer.from(c)));
        r.on("end", () => cb(null, Buffer.concat(chunks)));
      });
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("application/zip");
    expect(res.headers["content-disposition"]).toMatch(
      /attachment; filename="vizshift-source-\d{4}-\d{2}-\d{2}\.zip"/,
    );
    const body = res.body as Buffer;
    expect(Buffer.isBuffer(body)).toBe(true);
    expect(body.length).toBeGreaterThan(1024); // not an empty zip
    // PK\x03\x04 — local file header magic
    expect(body.subarray(0, 4)).toEqual(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  }, 30_000);

  it("fails explicitly for a packaged layout, but only after auth and gate", async () => {
    const emptyRoot = await mkdtemp(path.join(tmpdir(), "vizshift-packaged-source-test-"));
    try {
      const app = express();
      registerDownloadRoutes(app, { sourceRoot: emptyRoot });

      access.authenticated = false;
      expect((await request(app).get("/api/download/source")).status).toBe(401);

      access.authenticated = true;
      access.gateUnlocked = false;
      expect((await request(app).get("/api/download/source")).status).toBe(401);

      access.gateUnlocked = true;
      const unavailable = await request(app).get("/api/download/source");
      expect(unavailable.status).toBe(503);
      expect(unavailable.body).toEqual({
        code: "SOURCE_EXPORT_UNAVAILABLE",
        error:
          "The Developer / IT source export is unavailable in this packaged application. Use a full VizShift source checkout.",
      });
      expect(unavailable.headers["content-disposition"]).toBeUndefined();
    } finally {
      await rm(emptyRoot, { recursive: true, force: true });
    }
  });
});

describe("GET /api/download/env", () => {
  // Body is application/octet-stream so supertest puts it in res.body
  // as a Buffer, not res.text. Decode to a string for assertions.
  const body = (res: request.Response) =>
    typeof res.text === "string" && res.text.length > 0
      ? res.text
      : Buffer.isBuffer(res.body)
        ? res.body.toString("utf8")
        : String(res.body);

  it("returns a generated .env with a fresh 64-char SESSION_SECRET", async () => {
    const res = await request(makeApp())
      .get("/api/download/env")
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on("data", (c) => chunks.push(Buffer.from(c)));
        res.on("end", () => cb(null, Buffer.concat(chunks)));
      });
    expect(res.status).toBe(200);
    expect(res.headers["content-disposition"]).toContain('filename=".env"');
    const text = body(res);
    // Post-replatform: env file ships an MSSQL connection string, not
    // DATABASE_URL. We assert on the stable key + a SQL Server fingerprint
    // (server/port/database/login) rather than the full string so future
    // copy edits to the surrounding comments don't break the test.
    expect(text).toMatch(/^MSSQL_CONNECTION_STRING=Server=localhost,1433;Database=vizshift/m);
    const secretMatch = text.match(/^SESSION_SECRET=([0-9a-f]+)$/m);
    expect(secretMatch).not.toBeNull();
    expect(secretMatch![1]).toHaveLength(64); // 32 bytes hex-encoded
  });

  it("generates a different secret on each request (no static value)", async () => {
    const parser = (res: import("http").IncomingMessage, cb: (err: Error | null, body: Buffer) => void) => {
      const chunks: Buffer[] = [];
      res.on("data", (c) => chunks.push(Buffer.from(c)));
      res.on("end", () => cb(null, Buffer.concat(chunks)));
    };
    const a = body(await request(makeApp()).get("/api/download/env").buffer(true).parse(parser));
    const b = body(await request(makeApp()).get("/api/download/env").buffer(true).parse(parser));
    const sa = a.match(/SESSION_SECRET=([0-9a-f]+)/)![1];
    const sb = b.match(/SESSION_SECRET=([0-9a-f]+)/)![1];
    expect(sa).not.toBe(sb);
  });
});

// ── Zip content boundary (review finding) ────────────────────────────
// The source zip must never ship runtime/instance state. Plant sentinel
// files in every runtime root and assert the archive omits them while
// keeping tracked product content (evidence/dr-template.md).
describe("GET /api/download/source — zip never ships runtime state", () => {
  const ROOT = process.cwd();
  const sentinelFiles = [
    ".data/zip-sentinel-test.db",
    "data/storage/uploads/zip-sentinel-test.bin",
    "storage/chargeback/2099-01/zip-sentinel-test.csv",
    "evidence/dr-2099-01-01T000000Z.md",
    ".agents/zip-sentinel-test.txt",
    "test-results/zip-sentinel-test.xml",
    "playwright-report/zip-sentinel-test.html",
    ".cache/zip-sentinel-test.bin",
  ];

  beforeEach(async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    for (const rel of sentinelFiles) {
      const full = path.join(ROOT, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, "SENTINEL-NEVER-SHIP");
    }
  });

  afterEach(async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    for (const rel of sentinelFiles) {
      fs.rmSync(path.join(ROOT, rel), { force: true });
    }
    fs.rmSync(path.join(ROOT, "storage/chargeback/2099-01"), {
      recursive: true,
      force: true,
    });
  });

  it("omits runtime dirs, DB artifacts, and DR evidence outputs; keeps product content", async () => {
    const JSZip = (await import("jszip")).default;
    const res = await request(makeApp())
      .get("/api/download/source")
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on("data", (c: Buffer) => chunks.push(c));
        r.on("end", () => cb(null, Buffer.concat(chunks)));
      });
    expect(res.status).toBe(200);

    const zip = await JSZip.loadAsync(res.body as Buffer);
    const names = Object.keys(zip.files);

    const leaked = names.filter(
      (n) =>
        n.startsWith(".data/") ||
        n.startsWith("data/") ||
        n.startsWith("storage/") ||
        n.startsWith(".agents/") ||
        /\.(db|sqlite3?)(-shm|-wal|-journal)?$/.test(n) ||
        /(^|\/)dr-\d{4}-\d{2}-\d{2}T.*\.md$/.test(n) ||
        n.includes("zip-sentinel-test"),
    );
    expect(leaked).toEqual([]);

    expect(names).toContain("package.json");
    expect(names).toContain("evidence/dr-template.md");
  }, 60_000);
});
