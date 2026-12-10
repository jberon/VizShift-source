import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtempSync, rmSync, statSync, readFileSync, readdirSync, existsSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import BetterSqlite3 from "better-sqlite3";

const execFileAsync = promisify(execFile);

/**
 * End-to-end runs of the two DB-touching maintenance CLIs against a REAL
 * sqlite database (review follow-up: both used to import db.mssql directly,
 * which would have silently targeted SQL Server while a local install's
 * data sat in sqlite). "Imports the right barrel" is not enough for the
 * tamper-evidence story — these spawn the actual scripts:
 *
 *   - audit-anchor-job: anchored / empty / BROKEN-refuses-to-anchor paths,
 *     anchor file contents + 0440 mode, and the auditable record chaining
 *     onto the tail it anchored.
 *   - lineage-backfill: dry-run, real dispatch into a local HTTP sink
 *     playing Marquez, outbox idempotency on re-run.
 */
const TSX = join(process.cwd(), "node_modules", ".bin", "tsx");
const FIXTURES = join(process.cwd(), "server", "db", "__test__");

let tmp: string;

function childEnv(dbPath: string, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  return {
    ...process.env,
    DB_PROVIDER: "sqlite",
    SQLITE_DB_PATH: dbPath,
    ...extra,
  };
}

async function runFixture(fixture: string, dbPath: string, extra: Record<string, string> = {}) {
  await execFileAsync(TSX, [join(FIXTURES, fixture)], {
    env: childEnv(dbPath, extra),
    timeout: 60_000,
  });
}

async function runScript(
  script: string,
  args: string[],
  dbPath: string,
  extra: Record<string, string> = {},
): Promise<{ stdout: string; stderr: string }> {
  return execFileAsync(TSX, [join(process.cwd(), "scripts", script), ...args], {
    env: childEnv(dbPath, extra),
    timeout: 60_000,
  });
}

/** Migrate a fresh db file and (optionally) seed n audit rows via the real chain path. */
async function freshDb(name: string, seedAuditRows = 0): Promise<string> {
  const dbPath = join(tmp, name);
  await runFixture("migrateRaceChild.ts", dbPath);
  if (seedAuditRows > 0) {
    await runFixture("chainRaceChild.ts", dbPath, { RACE_APPENDS: String(seedAuditRows) });
  }
  return dbPath;
}

function readRows<T>(dbPath: string, sql: string, params: unknown[] = []): T[] {
  const raw = new BetterSqlite3(dbPath, { readonly: true });
  try {
    return raw.prepare(sql).all(...(params as [])) as T[];
  } finally {
    raw.close();
  }
}

beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), "qs-sqlite-scripts-"));
});

afterAll(() => {
  rmSync(tmp, { recursive: true, force: true });
});

describe("audit-anchor-job on sqlite", () => {
  it(
    "anchors a healthy chain: file on stdout, 0440 mode, auditable record chains on",
    async () => {
      const dbPath = await freshDb("anchor-happy.db", 3);
      const outDir = join(tmp, "anchors-happy");

      const { stdout } = await runScript(
        "audit-anchor-job.ts",
        ["--out-dir", outDir, "--source", "itest"],
        dbPath,
      );
      const anchorPath = stdout.trim();
      expect(anchorPath.startsWith(outDir)).toBe(true);

      // Anchor document: schema, verified totals, tail matches the DB tail.
      const doc = JSON.parse(readFileSync(anchorPath, "utf8"));
      expect(doc.schema).toBe("vizshift.audit-anchor.v1");
      expect(doc.verify).toEqual({ ok: true, totalRows: 3 });
      expect(doc.source).toBe("itest");
      const preAnchorTail = readRows<{ id: string; row_hash: string }>(
        dbPath,
        "SELECT id, row_hash FROM audit_logs ORDER BY created_at ASC, id ASC",
      ).at(2)!; // 3rd seeded row = the tail the job saw
      expect(doc.tail.rowHash).toBe(preAnchorTail.row_hash);
      expect(doc.tail.id).toBe(preAnchorTail.id);

      // WORM-friendly read-only mode.
      expect(statSync(anchorPath).mode & 0o777).toBe(0o440);

      // The auditable record chains onto the anchored tail (4th row).
      const rows = readRows<{
        action: string;
        details: string;
        prev_hash: string | null;
        row_hash: string;
      }>(dbPath, "SELECT action, details, prev_hash, row_hash FROM audit_logs ORDER BY created_at ASC, id ASC");
      expect(rows).toHaveLength(4);
      expect(rows[3].action).toBe("file_downloaded");
      expect(JSON.parse(rows[3].details).op).toBe("audit_chain_anchor");
      expect(JSON.parse(rows[3].details).tailRowHash).toBe(preAnchorTail.row_hash);
      expect(rows[3].prev_hash).toBe(rows[2].row_hash); // still one unforked line
    },
    120_000,
  );

  it(
    "empty chain is a clean no-op: exit 0, empty stdout, no file",
    async () => {
      const dbPath = await freshDb("anchor-empty.db", 0);
      const outDir = join(tmp, "anchors-empty");
      const { stdout } = await runScript(
        "audit-anchor-job.ts",
        ["--out-dir", outDir],
        dbPath,
      );
      expect(stdout.trim()).toBe("");
      expect(existsSync(outDir) ? readdirSync(outDir) : []).toEqual([]);
    },
    120_000,
  );

  it(
    "REFUSES to anchor a tampered chain: exit 1, no file, no audit record",
    async () => {
      const dbPath = await freshDb("anchor-broken.db", 3);
      // Tamper the middle row's payload without recomputing its hash — the
      // exact attack the chain exists to catch.
      const raw = new BetterSqlite3(dbPath);
      try {
        raw.prepare(
          `UPDATE audit_logs SET details = '{"tampered":true}'
           WHERE id = (SELECT id FROM audit_logs ORDER BY created_at ASC, id ASC LIMIT 1 OFFSET 1)`,
        ).run();
      } finally {
        raw.close();
      }

      const outDir = join(tmp, "anchors-broken");
      let code: number | undefined;
      let stderr = "";
      try {
        await runScript("audit-anchor-job.ts", ["--out-dir", outDir], dbPath);
      } catch (err) {
        const e = err as { code?: number; stderr?: string };
        code = e.code;
        stderr = e.stderr ?? "";
      }
      expect(code).toBe(1);
      expect(stderr).toContain("refusing to anchor");
      expect(existsSync(outDir) ? readdirSync(outDir) : []).toEqual([]); // no file
      const count = readRows<{ n: number }>(dbPath, "SELECT COUNT(*) AS n FROM audit_logs")[0];
      expect(count.n).toBe(3); // no forensic-legitimacy audit record either
    },
    120_000,
  );
});

describe("audit-anchor-job usage errors (exit 2)", () => {
  // Task #321 — the systemd contract is `ANCHOR=$(audit-anchor-job ...)`;
  // a usage error must exit 2 with EMPTY stdout so a broken unit file can
  // never smuggle garbage into the upload variable.
  async function runExpectingFailure(args: string[], dbPath: string) {
    try {
      await runScript("audit-anchor-job.ts", args, dbPath);
      throw new Error("expected non-zero exit");
    } catch (err) {
      const e = err as { code?: number; stdout?: string; stderr?: string };
      return { code: e.code, stdout: e.stdout ?? "", stderr: e.stderr ?? "" };
    }
  }

  it(
    "unknown argument: exit 2, empty stdout, error on stderr",
    async () => {
      const dbPath = await freshDb("anchor-badarg.db", 0);
      const r = await runExpectingFailure(["--out-dir", join(tmp, "x"), "--bogus"], dbPath);
      expect(r.code).toBe(2);
      expect(r.stdout).toBe("");
      expect(r.stderr).toContain("Unknown argument: --bogus");
    },
    120_000,
  );

  it(
    "missing --out-dir: exit 2, empty stdout",
    async () => {
      const dbPath = await freshDb("anchor-noargs.db", 0);
      const r = await runExpectingFailure([], dbPath);
      expect(r.code).toBe(2);
      expect(r.stdout).toBe("");
      expect(r.stderr).toContain("--out-dir is required");
    },
    120_000,
  );
});

describe("lineage-backfill provider misconfig (exit 2)", () => {
  // Task #321 — operator error (provider none/unset or incomplete env)
  // must exit 2 and never silently no-op the whole backfill.
  async function runExpectingExit2(dbPath: string, env: Record<string, string | undefined>) {
    const childEnvClean: NodeJS.ProcessEnv = { ...childEnv(dbPath) };
    // Explicit undefined = ensure the parent's value can't leak into the child.
    for (const [k, v] of Object.entries(env)) {
      if (v === undefined) delete childEnvClean[k];
      else childEnvClean[k] = v;
    }
    try {
      await execFileAsync(TSX, [join(process.cwd(), "scripts", "lineage-backfill.ts")], {
        env: childEnvClean,
        timeout: 60_000,
      });
      throw new Error("expected non-zero exit");
    } catch (err) {
      const e = err as { code?: number; stdout?: string; stderr?: string };
      return { code: e.code, stdout: e.stdout ?? "", stderr: e.stderr ?? "" };
    }
  }

  it(
    "LINEAGE_PROVIDER=none: exit 2 with refusal message",
    async () => {
      const dbPath = await freshDb("backfill-none.db", 0);
      const r = await runExpectingExit2(dbPath, {
        LINEAGE_PROVIDER: "none",
        MARQUEZ_URL: undefined,
      });
      expect(r.code).toBe(2);
      expect(r.stderr).toContain("LINEAGE_PROVIDER=none — refusing to run");
    },
    120_000,
  );

  it(
    "LINEAGE_PROVIDER unset resolves to none: exit 2",
    async () => {
      const dbPath = await freshDb("backfill-unset.db", 0);
      const r = await runExpectingExit2(dbPath, {
        LINEAGE_PROVIDER: undefined,
        MARQUEZ_URL: undefined,
      });
      expect(r.code).toBe(2);
      expect(r.stderr).toContain("refusing to run");
    },
    120_000,
  );

  it(
    "provider named but env incomplete (marquez w/o MARQUEZ_URL): exit 2",
    async () => {
      const dbPath = await freshDb("backfill-noenv.db", 0);
      const r = await runExpectingExit2(dbPath, {
        LINEAGE_PROVIDER: "marquez",
        MARQUEZ_URL: undefined,
      });
      expect(r.code).toBe(2);
      expect(r.stderr).toContain("missing required env");
    },
    120_000,
  );
});

describe("lineage-backfill on sqlite", () => {
  let sink: Server;
  let sinkUrl: string;
  const received: Array<{ url: string; body: unknown }> = [];

  beforeAll(async () => {
    sink = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        received.push({
          url: req.url ?? "",
          body: JSON.parse(Buffer.concat(chunks).toString("utf8") || "null"),
        });
        res.statusCode = 201;
        res.end("{}");
      });
    });
    await new Promise<void>((resolve) => sink.listen(0, "127.0.0.1", resolve));
    const addr = sink.address();
    if (addr === null || typeof addr === "string") throw new Error("sink failed to bind");
    sinkUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) =>
      sink.close((err) => (err ? reject(err) : resolve())),
    );
  });

  it(
    "dry-run previews, real run dispatches to the catalog, re-run is idempotent",
    async () => {
      const dbPath = await freshDb("backfill.db", 0);
      // Seed one governance-merged job (completed + approved) — the only
      // population the backfill may publish.
      const raw = new BetterSqlite3(dbPath);
      let jobId: string;
      try {
        raw.prepare(
          `INSERT INTO conversion_jobs
             (name, source_file_name, source_file_size, source_file_type, source_file_path,
              status, approval_state, completed_at)
           VALUES (?, ?, ?, ?, ?, 'completed', 'approved', ?)`,
        ).run("Backfill Itest", "itest.qvf", 1234, "qvf", "/tmp/itest.qvf", new Date().toISOString());
        jobId = (raw.prepare("SELECT id FROM conversion_jobs").get() as { id: string }).id;
      } finally {
        raw.close();
      }
      const lineageEnv = { LINEAGE_PROVIDER: "marquez", MARQUEZ_URL: sinkUrl };

      // Dry-run: previews, dispatches nothing.
      const dry = await runScript("lineage-backfill.ts", ["--dry-run"], dbPath, lineageEnv);
      expect(dry.stdout).toContain("candidates: 1");
      expect(dry.stdout).toContain(`would emit lineage for ${jobId}`);
      expect(received).toHaveLength(0);

      // Real run: one RunEvent lands in the catalog, outbox row dispatched.
      const real = await runScript("lineage-backfill.ts", [], dbPath, lineageEnv);
      expect(real.stdout).toContain("done: dispatched=1 failed=0 skipped=0");
      expect(received).toHaveLength(1);
      expect(received[0].url).toBe("/api/v1/lineage");
      expect((received[0].body as { run: { runId: string } }).run.runId).toBe(jobId);
      const outbox = readRows<{ run_id: string; provider: string; status: string }>(
        dbPath,
        "SELECT run_id, provider, status FROM lineage_dispatch_outbox",
      );
      expect(outbox).toEqual([{ run_id: jobId, provider: "marquez", status: "dispatched" }]);

      // Re-run: outbox makes it idempotent — nothing re-dispatched.
      const rerun = await runScript("lineage-backfill.ts", [], dbPath, lineageEnv);
      expect(rerun.stdout).toContain("done: dispatched=0 failed=0 skipped=1");
      expect(received).toHaveLength(1);
    },
    120_000,
  );
});
