/**
 * Integration tests: run the probe script as a child process against a
 * locally-spawned HTTP server with controlled responses.
 *
 * These tests exercise the HTTP-driven path (checks 1-4) end-to-end,
 * complementing the pure-logic unit tests in probe-live-portal.test.ts.
 *
 * Why child-process rather than import + mocked fetch:
 *   - probe-live-portal.ts calls process.exit(); mocking exit in-process
 *     is fragile and affects sibling tests.
 *   - Spawning via npx tsx exercises the real script as CI would,
 *     including the loadEnv import and the invokedDirectly guard.
 *
 * Coverage:
 *   Anonymous check 1 — gate status:
 *     ✓ {"unlocked":false} → pass
 *     ✓ {"unlocked":true}  → FAIL (red)
 *     ✓ wrong JSON shape (missing unlocked)        → FAIL (red)
 *     ✓ non-200 status on /api/gate/status         → FAIL (red)
 *   Anonymous check 2 — GET /api/download/source:
 *     ✓ 401 GATE_LOCKED → pass
 *     ✓ 200             → FAIL (red — the 2026-08-14 leak class)
 *     ✓ 401 with wrong code (not GATE_LOCKED) → FAIL (red)
 *     ✓ 401 with no code field                → FAIL (red)
 *   Anonymous check 3 — HEAD /api/download/source:
 *     ✓ 401 → pass
 *     ✓ 200 → FAIL (red)
 *   Optional check 4 — authenticated zip-content scan:
 *     ✓ clean zip (no runtime-state entries)   → exit 0
 *     ✓ leaking zip (contains .data/ entry)    → exit 1 (red)
 *     ✓ unlock rejected (wrong password)       → exit 1 (red)
 *     ✓ unlock returns no session cookie       → exit 1 (red)
 *     ✓ zip download returns non-200 after unlock → exit 1 (red)
 *   Error conditions:
 *     ✓ no URL argument  → exit 2 (usage error, not a portal failure)
 *     ✓ unreachable URL  → exit 1 (probe error, not a silent skip)
 */

import { describe, it, expect } from "vitest";
import * as http from "http";
import * as childProcess from "child_process";
import * as path from "path";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

type RouteHandler = (
  req: http.IncomingMessage,
  res: http.ServerResponse,
) => void;

type RouteMap = Record<
  string,
  | { status: number; body: unknown; headers?: Record<string, string> }
  | RouteHandler
>;

/**
 * Spin up a minimal HTTP server that responds with the given route table.
 * Keys are "METHOD /path" or a RouteHandler function.
 * All other routes return 404.
 */
function startServer(
  routes: RouteMap,
): Promise<{ url: string; close: () => Promise<void> }> {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const key = `${req.method?.toUpperCase()} ${req.url?.split("?")[0]}`;
      const entry = routes[key] ?? null;

      if (!entry) {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "not found" }));
        return;
      }

      if (typeof entry === "function") {
        entry(req, res);
        return;
      }

      const body =
        Buffer.isBuffer(entry.body)
          ? entry.body
          : typeof entry.body === "string"
            ? entry.body
            : JSON.stringify(entry.body);
      const ct = Buffer.isBuffer(body)
        ? "application/octet-stream"
        : "application/json";
      res.writeHead(entry.status, {
        "Content-Type": ct,
        ...entry.headers,
      });
      res.end(body);
    });

    server.listen(0, "127.0.0.1", () => {
      const addr = server.address() as { port: number };
      const url = `http://127.0.0.1:${addr.port}`;
      resolve({
        url,
        close: () =>
          new Promise((res, rej) =>
            server.close((err) => (err ? rej(err) : res())),
          ),
      });
    });

    server.on("error", reject);
  });
}

/** Run probe-live-portal.ts as a child process; resolve with { exitCode, stdout, stderr }. */
function runProbe(
  url: string | null,
  env: Record<string, string> = {},
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const probeScript = path.resolve(__dirname, "probe-live-portal.ts");
    const args = url ? [probeScript, url] : [probeScript];
    const proc = childProcess.spawn("npx", ["tsx", ...args], {
      env: {
        ...process.env,
        // Default: optional unlock + zip scan self-skips (no password).
        SHARED_GATE_PASSWORD: "",
        NODE_ENV: "test",
        ...env,
      },
      cwd: path.resolve(__dirname, ".."),
    });
    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", (d: Buffer) => {
      stdout += d.toString();
    });
    proc.stderr.on("data", (d: Buffer) => {
      stderr += d.toString();
    });
    proc.on("close", (code) => {
      resolve({ exitCode: code ?? 1, stdout, stderr });
    });
  });
}

// ---------------------------------------------------------------------------
// Minimal ZIP builder (store-compression, no dependencies)
// ---------------------------------------------------------------------------

/**
 * Build a minimal valid ZIP buffer containing the given entries.
 * Uses store (no compression) so no zlib is needed.
 * Only entry NAMES matter for the probe's zip-content scan.
 */
function buildZip(entries: Array<{ name: string; content?: string }>): Buffer {
  const localHeaders: Buffer[] = [];
  const centralDir: Buffer[] = [];
  let localOffset = 0;

  for (const { name, content = "" } of entries) {
    const nameB = Buffer.from(name, "utf8");
    const dataB = Buffer.from(content, "utf8");

    // Local file header (30 bytes) + name + data
    const lh = Buffer.alloc(30 + nameB.length + dataB.length);
    lh.writeUInt32LE(0x04034b50, 0); // local file header sig
    lh.writeUInt16LE(20, 4); // version needed
    lh.writeUInt16LE(0, 6); // flags
    lh.writeUInt16LE(0, 8); // compression: store
    lh.writeUInt16LE(0, 10); // mod time
    lh.writeUInt16LE(0, 12); // mod date
    lh.writeUInt32LE(0, 14); // crc32 (0 ok for test)
    lh.writeUInt32LE(dataB.length, 18); // compressed size
    lh.writeUInt32LE(dataB.length, 22); // uncompressed size
    lh.writeUInt16LE(nameB.length, 26); // file name length
    lh.writeUInt16LE(0, 28); // extra field length
    nameB.copy(lh, 30);
    dataB.copy(lh, 30 + nameB.length);

    // Central directory header (46 bytes) + name
    const cd = Buffer.alloc(46 + nameB.length);
    cd.writeUInt32LE(0x02014b50, 0); // central dir sig
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0, 8);
    cd.writeUInt16LE(0, 10);
    cd.writeUInt16LE(0, 12);
    cd.writeUInt16LE(0, 14);
    cd.writeUInt32LE(0, 16);
    cd.writeUInt32LE(dataB.length, 20);
    cd.writeUInt32LE(dataB.length, 24);
    cd.writeUInt16LE(nameB.length, 28);
    cd.writeUInt16LE(0, 30); // extra len
    cd.writeUInt16LE(0, 32); // comment len
    cd.writeUInt16LE(0, 34); // disk start
    cd.writeUInt16LE(0, 36); // int attrs
    cd.writeUInt32LE(0, 38); // ext attrs
    cd.writeUInt32LE(localOffset, 42); // local header offset
    nameB.copy(cd, 46);

    localHeaders.push(lh);
    centralDir.push(cd);
    localOffset += lh.length;
  }

  const cdBuf = Buffer.concat(centralDir);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // EOCD sig
  eocd.writeUInt16LE(0, 4); // disk number
  eocd.writeUInt16LE(0, 6); // disk with central dir
  eocd.writeUInt16LE(centralDir.length, 8); // entries on disk
  eocd.writeUInt16LE(centralDir.length, 10); // total entries
  eocd.writeUInt32LE(cdBuf.length, 12); // central dir size
  eocd.writeUInt32LE(localOffset, 16); // central dir offset
  eocd.writeUInt16LE(0, 20); // comment length

  return Buffer.concat([...localHeaders, cdBuf, eocd]);
}

// ---------------------------------------------------------------------------
// Reusable "healthy portal" route table (anonymous checks pass, no zip scan)
// ---------------------------------------------------------------------------

function healthyRoutes(): RouteMap {
  return {
    "GET /api/gate/status": {
      status: 200,
      body: { unlocked: false },
    },
    "GET /api/download/source": {
      status: 401,
      body: { code: "GATE_LOCKED" },
    },
    "HEAD /api/download/source": {
      status: 401,
      body: "",
    },
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

// tsx cold-start + up to 3 HTTP requests + optional zip download
const TIMEOUT = 60_000;

describe("probe-live-portal integration — anonymous checks", () => {
  it(
    "exits 0 when all three anonymous checks pass",
    async () => {
      const srv = await startServer(healthyRoutes());
      try {
        const { exitCode, stdout } = await runProbe(srv.url);
        expect(exitCode).toBe(0);
        expect(stdout).toContain("PASS");
        expect(stdout).toMatch(/Gate-enforcement checks passed/i);
      } finally {
        await srv.close();
      }
    },
    TIMEOUT,
  );

  it(
    "exits 1 when the gate reports unlocked — the 2026-08-14 leak class",
    async () => {
      const routes = healthyRoutes();
      routes["GET /api/gate/status"] = { status: 200, body: { unlocked: true } };
      const srv = await startServer(routes);
      try {
        const { exitCode, stdout, stderr } = await runProbe(srv.url);
        expect(exitCode).toBe(1);
        expect(stdout + stderr).toMatch(/FAIL|gate is NOT enforcing/i);
      } finally {
        await srv.close();
      }
    },
    TIMEOUT,
  );

  it(
    "exits 1 when gate status returns wrong JSON shape (missing unlocked field)",
    async () => {
      const routes = healthyRoutes();
      routes["GET /api/gate/status"] = { status: 200, body: { status: "ok" } };
      const srv = await startServer(routes);
      try {
        const { exitCode, stdout, stderr } = await runProbe(srv.url);
        expect(exitCode).toBe(1);
        expect(stdout + stderr).toContain("FAIL");
      } finally {
        await srv.close();
      }
    },
    TIMEOUT,
  );

  it(
    "exits 1 when gate status returns a non-200 status code",
    async () => {
      const routes = healthyRoutes();
      routes["GET /api/gate/status"] = { status: 401, body: { error: "Unauthorized" } };
      const srv = await startServer(routes);
      try {
        const { exitCode } = await runProbe(srv.url);
        expect(exitCode).toBe(1);
      } finally {
        await srv.close();
      }
    },
    TIMEOUT,
  );

  it(
    "exits 1 when GET /api/download/source returns 200 — anonymous zip access",
    async () => {
      const routes = healthyRoutes();
      routes["GET /api/download/source"] = {
        status: 200,
        body: "PK\x03\x04source data served anonymously",
      };
      const srv = await startServer(routes);
      try {
        const { exitCode, stdout, stderr } = await runProbe(srv.url);
        expect(exitCode).toBe(1);
        expect(stdout + stderr).toMatch(/FAIL|expected 401|anonymous visitors/i);
      } finally {
        await srv.close();
      }
    },
    TIMEOUT,
  );

  it(
    "exits 1 when GET /api/download/source returns 401 but wrong error code",
    async () => {
      const routes = healthyRoutes();
      routes["GET /api/download/source"] = {
        status: 401,
        body: { code: "UNAUTHORIZED" }, // not GATE_LOCKED
      };
      const srv = await startServer(routes);
      try {
        const { exitCode, stdout, stderr } = await runProbe(srv.url);
        expect(exitCode).toBe(1);
        expect(stdout + stderr).toMatch(/FAIL|GATE_LOCKED/i);
      } finally {
        await srv.close();
      }
    },
    TIMEOUT,
  );

  it(
    "exits 1 when GET /api/download/source returns 401 with no code field",
    async () => {
      const routes = healthyRoutes();
      routes["GET /api/download/source"] = {
        status: 401,
        body: { message: "not allowed" }, // missing code field
      };
      const srv = await startServer(routes);
      try {
        const { exitCode, stdout, stderr } = await runProbe(srv.url);
        expect(exitCode).toBe(1);
        expect(stdout + stderr).toMatch(/FAIL|GATE_LOCKED/i);
      } finally {
        await srv.close();
      }
    },
    TIMEOUT,
  );

  it(
    "exits 1 when HEAD /api/download/source returns 200",
    async () => {
      const routes = healthyRoutes();
      routes["HEAD /api/download/source"] = { status: 200, body: "" };
      const srv = await startServer(routes);
      try {
        const { exitCode, stdout, stderr } = await runProbe(srv.url);
        expect(exitCode).toBe(1);
        expect(stdout + stderr).toMatch(/FAIL|HEAD \/api\/download\/source/i);
      } finally {
        await srv.close();
      }
    },
    TIMEOUT,
  );
});

describe("probe-live-portal integration — authenticated zip-content scan (check 4)", () => {
  const GATE_PASSWORD = "test-gate-pass-for-probe";
  const SESSION_COOKIE = "connect.sid=s%3Atest-session-token";

  /**
   * Build a route table for authenticated zip-scan tests.
   * The mock server issues a session cookie on unlock and gates the
   * source download behind it, mirroring production behaviour.
   */
  function authenticatedRoutes(zipBuf: Buffer): RouteMap {
    return {
      ...healthyRoutes(),
      "POST /api/gate/unlock": (req, res) => {
        // Read body to consume it, then issue a session cookie.
        let body = "";
        req.on("data", (chunk: Buffer) => { body += chunk.toString(); });
        req.on("end", () => {
          try {
            const parsed = JSON.parse(body) as { password?: string };
            if (parsed.password !== GATE_PASSWORD) {
              res.writeHead(401, { "Content-Type": "application/json" });
              res.end(JSON.stringify({ error: "wrong password" }));
              return;
            }
          } catch {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: "bad json" }));
            return;
          }
          res.writeHead(200, {
            "Content-Type": "application/json",
            "Set-Cookie": `${SESSION_COOKIE}; Path=/; HttpOnly`,
          });
          res.end(JSON.stringify({ ok: true }));
        });
      },
      "GET /api/download/source": (req, res) => {
        const cookie = req.headers["cookie"] ?? "";
        if (!cookie.includes("connect.sid")) {
          // No session → anonymous → 401
          res.writeHead(401, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ code: "GATE_LOCKED" }));
          return;
        }
        res.writeHead(200, { "Content-Type": "application/zip" });
        res.end(zipBuf);
      },
    };
  }

  it(
    "exits 0 when the zip contains only clean source entries",
    async () => {
      const cleanZip = buildZip([
        { name: "server/app.ts", content: "export default 1;" },
        { name: "client/src/App.tsx", content: "export default 2;" },
        { name: "package.json", content: "{}" },
      ]);
      const srv = await startServer(authenticatedRoutes(cleanZip));
      try {
        const { exitCode, stdout } = await runProbe(srv.url, {
          SHARED_GATE_PASSWORD: GATE_PASSWORD,
        });
        expect(exitCode).toBe(0);
        expect(stdout).toContain("PASS");
        expect(stdout).toMatch(/zip clean|All live-portal checks passed/i);
      } finally {
        await srv.close();
      }
    },
    TIMEOUT,
  );

  it(
    "exits 1 when the zip contains a runtime-state entry (.data/vizshift.db)",
    async () => {
      const leakyZip = buildZip([
        { name: "server/app.ts", content: "ok" },
        { name: ".data/vizshift.db", content: "SQLite format 3" }, // leak!
      ]);
      const srv = await startServer(authenticatedRoutes(leakyZip));
      try {
        const { exitCode, stdout, stderr } = await runProbe(srv.url, {
          SHARED_GATE_PASSWORD: GATE_PASSWORD,
        });
        expect(exitCode).toBe(1);
        const combined = stdout + stderr;
        expect(combined).toMatch(/FAIL|LEAKS instance data/i);
        expect(combined).toContain(".data/vizshift.db");
      } finally {
        await srv.close();
      }
    },
    TIMEOUT,
  );

  it(
    "exits 1 when the zip contains a .env file",
    async () => {
      const leakyZip = buildZip([
        { name: "server/app.ts", content: "ok" },
        { name: ".env.production", content: "SESSION_SECRET=leaked" }, // leak!
      ]);
      const srv = await startServer(authenticatedRoutes(leakyZip));
      try {
        const { exitCode, stdout, stderr } = await runProbe(srv.url, {
          SHARED_GATE_PASSWORD: GATE_PASSWORD,
        });
        expect(exitCode).toBe(1);
        expect(stdout + stderr).toMatch(/FAIL|LEAKS instance data/i);
      } finally {
        await srv.close();
      }
    },
    TIMEOUT,
  );

  it(
    "exits 1 when the unlock request is rejected (wrong password)",
    async () => {
      const cleanZip = buildZip([{ name: "server/app.ts", content: "ok" }]);
      const srv = await startServer(authenticatedRoutes(cleanZip));
      try {
        const { exitCode, stdout, stderr } = await runProbe(srv.url, {
          SHARED_GATE_PASSWORD: "wrong-password",
        });
        expect(exitCode).toBe(1);
        expect(stdout + stderr).toMatch(/FAIL|cannot scan zip/i);
      } finally {
        await srv.close();
      }
    },
    TIMEOUT,
  );

  it(
    "exits 1 when unlock succeeds but returns no session cookie",
    async () => {
      const cleanZip = buildZip([{ name: "server/app.ts", content: "ok" }]);
      const routes = authenticatedRoutes(cleanZip);
      // Override unlock: returns 200 but omits Set-Cookie.
      routes["POST /api/gate/unlock"] = (req, res) => {
        req.resume(); // drain body
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true })); // no Set-Cookie
      };
      const srv = await startServer(routes);
      try {
        const { exitCode, stdout, stderr } = await runProbe(srv.url, {
          SHARED_GATE_PASSWORD: GATE_PASSWORD,
        });
        expect(exitCode).toBe(1);
        expect(stdout + stderr).toMatch(/FAIL|no session cookie/i);
      } finally {
        await srv.close();
      }
    },
    TIMEOUT,
  );

  it(
    "exits 1 when the zip download returns non-200 after a successful unlock",
    async () => {
      const routes = authenticatedRoutes(
        buildZip([{ name: "server/app.ts" }]),
      );
      // Override download: always 500 even with a valid cookie.
      routes["GET /api/download/source"] = (_req, res) => {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "storage failure" }));
      };
      const srv = await startServer(routes);
      try {
        const { exitCode, stdout, stderr } = await runProbe(srv.url, {
          SHARED_GATE_PASSWORD: GATE_PASSWORD,
        });
        expect(exitCode).toBe(1);
        expect(stdout + stderr).toMatch(/FAIL|expected 200/i);
      } finally {
        await srv.close();
      }
    },
    TIMEOUT,
  );
});

describe("probe-live-portal integration — error conditions", () => {
  it(
    "exits 2 (usage error) when no URL argument is supplied",
    async () => {
      const { exitCode, stderr } = await runProbe(null);
      expect(exitCode).toBe(2);
      expect(stderr).toMatch(/usage/i);
    },
    TIMEOUT,
  );

  it(
    "exits 1 (probe error) when the portal is unreachable — not a silent skip",
    async () => {
      // Port 1 is effectively never in use; connection refused → fetch throws.
      const { exitCode, stdout, stderr } = await runProbe("http://127.0.0.1:1");
      expect(exitCode).toBe(1);
      expect(stdout + stderr).toMatch(/failed|ECONNREFUSED|connect/i);
    },
    TIMEOUT,
  );
});
