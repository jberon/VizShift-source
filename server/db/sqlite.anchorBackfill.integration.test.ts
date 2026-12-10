import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, rmSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { __resetDbProviderCacheForTests } from "./provider";
import { ensureSqliteReady, __resetSqliteBootForTests } from "./sqliteBoot";
import type { RunEvent } from "../services/lineage/facets";

/**
 * Task #320 — run the scheduled audit-anchor job and the lineage backfill
 * end-to-end against a REAL sqlite database (ephemeral SQLITE_DB_PATH,
 * real baseline migration), through the exact cores the CLIs execute
 * (`server/audit/anchorJobDeps.ts`, `server/services/lineage/backfill.ts`).
 * These scripts used to import SQL Server directly; "imports the right
 * barrel" is not enough for tamper-evidence tooling — this suite proves an
 * anchor row lands and the chain still verifies, and that the backfill is
 * idempotent, on the engine a local install actually runs.
 */
let tmp: string;

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), "qs-sqlite-anchor-it-"));
  process.env.SQLITE_DB_PATH = join(tmp, "it.db");
  process.env.DB_PROVIDER = "sqlite";
  __resetDbProviderCacheForTests();
  __resetSqliteBootForTests();
  const { __closeSqliteForTests } = await import("../db.sqlite");
  await __closeSqliteForTests();
  await ensureSqliteReady(); // applies migrations/sqlite/0001_initial.sql
}, 60_000);

afterAll(async () => {
  const { __closeSqliteForTests } = await import("../db.sqlite");
  await __closeSqliteForTests();
  Reflect.deleteProperty(process.env, "SQLITE_DB_PATH");
  process.env.DB_PROVIDER = "mssql"; // restore the suite-wide pin
  __resetDbProviderCacheForTests();
  __resetSqliteBootForTests();
  rmSync(tmp, { recursive: true, force: true });
});

async function barrelDb() {
  const { db } = await import("../db");
  return db;
}

describe("audit-anchor job core on sqlite", () => {
  it("empty chain is a no-op (no file, no audit row)", async () => {
    const { runAuditAnchor } = await import("../audit/anchor");
    const { buildAnchorJobDeps } = await import("../audit/anchorJobDeps");
    const outDir = join(tmp, "anchors-empty");
    const result = await runAuditAnchor(buildAnchorJobDeps(), { outDir, source: "it" });
    expect(result.status).toBe("empty");
    expect(existsSync(outDir)).toBe(false);
    const db = await barrelDb();
    const rows = await db.selectFrom("audit_logs").select(["id"]).execute();
    expect(rows).toHaveLength(0);
  });

  it("anchors a real chain: file written, auditable record lands, chain still verifies", async () => {
    const { appendAuditLog } = await import("../audit/chain");
    const base = {
      jobId: null,
      details: { it: "anchor" },
      ipAddress: "127.0.0.1",
      userAgent: "sqlite-anchor-it",
      userId: null,
      username: "local-admin",
    };
    await appendAuditLog({ ...base, action: "file_uploaded" });
    const tailHash = await appendAuditLog({ ...base, action: "conversion_started" });

    const { runAuditAnchor } = await import("../audit/anchor");
    const { buildAnchorJobDeps } = await import("../audit/anchorJobDeps");
    const outDir = join(tmp, "anchors");
    const result = await runAuditAnchor(buildAnchorJobDeps(), { outDir, source: "it" });
    expect(result.status).toBe("anchored");
    if (result.status !== "anchored") return;

    // The anchor document pins the pre-anchor tail and verified count.
    const doc = JSON.parse(readFileSync(result.anchorPath, "utf8"));
    expect(doc.schema).toBe("vizshift.audit-anchor.v1");
    expect(doc.tail.rowHash).toBe(tailHash);
    expect(doc.verify).toEqual({ ok: true, totalRows: 2 });

    // The auditable record of the anchor itself landed in the chain…
    const db = await barrelDb();
    const rows = await db
      .selectFrom("audit_logs")
      .selectAll()
      .orderBy("created_at", "asc")
      .orderBy("id", "asc")
      .execute();
    expect(rows).toHaveLength(3);
    const anchorRow = rows[2];
    expect(anchorRow.action).toBe("file_downloaded");
    const details = JSON.parse(anchorRow.details as string);
    expect(details.op).toBe("audit_chain_anchor");
    expect(details.tailRowHash).toBe(tailHash);
    expect(anchorRow.prev_hash).toBe(tailHash); // chained onto the anchored tail

    // …and the chain (including the anchor record) still verifies.
    const { storage } = await import("../storage");
    const verdict = await storage.verifyAuditChain();
    expect(verdict.ok).toBe(true);
    expect(verdict.totalRows).toBe(3);
  });

  it("refuses to anchor a tampered chain", async () => {
    const { rawSqliteHandle } = await import("../db.sqlite");
    const handle = rawSqliteHandle();
    const victim = handle
      .prepare("SELECT id, username FROM audit_logs ORDER BY created_at ASC, id ASC LIMIT 1")
      .get() as { id: string; username: string };
    handle
      .prepare("UPDATE audit_logs SET username = 'tampered' WHERE id = ?")
      .run(victim.id);
    try {
      const { runAuditAnchor } = await import("../audit/anchor");
      const { buildAnchorJobDeps } = await import("../audit/anchorJobDeps");
      const outDir = join(tmp, "anchors-broken");
      const result = await runAuditAnchor(buildAnchorJobDeps(), { outDir, source: "it" });
      expect(result.status).toBe("broken");
      expect(existsSync(outDir)).toBe(false);
    } finally {
      handle
        .prepare("UPDATE audit_logs SET username = ? WHERE id = ?")
        .run(victim.username, victim.id);
    }
    const { storage } = await import("../storage");
    expect((await storage.verifyAuditChain()).ok).toBe(true); // restored
  });
});

describe("lineage backfill core on sqlite", () => {
  async function seedJob(name: string, approvalState: string) {
    const db = await barrelDb();
    const { returnAll } = await import("./sqlCompat");
    return db
      .insertInto("conversion_jobs")
      .values({
        name,
        source_file_name: `${name}.qvf`,
        source_file_size: 10,
        source_file_type: "qvf",
        source_file_path: `/tmp/${name}.qvf`,
        is_sample_data: false,
        status: "completed",
        approval_state: approvalState,
        completed_at: new Date(),
      } as never)
      .$call(returnAll)
      .executeTakeFirstOrThrow();
  }

  it("dispatches approved jobs once and skips them on re-run (idempotent)", async () => {
    const approved = await seedJob("bf-approved", "approved");
    await seedJob("bf-unreviewed", "submitted"); // must NOT be picked up

    const emitted: RunEvent[] = [];
    const provider = {
      name: "it-fake",
      emit: async (event: RunEvent) => {
        emitted.push(event);
      },
    };

    const { runLineageBackfill } = await import("../services/lineage/backfill");
    const first = await runLineageBackfill({
      limit: 100,
      dryRun: false,
      provider,
      log: () => {},
    });
    expect(first).toEqual({ candidates: 1, dispatched: 1, skipped: 0, failed: 0 });
    expect(emitted).toHaveLength(1);
    expect(emitted[0].run.runId).toBe(approved.id);

    // Outbox row persisted as dispatched for (runId, provider).
    const db = await barrelDb();
    const outbox = await db
      .selectFrom("lineage_dispatch_outbox")
      .selectAll()
      .where("run_id", "=", approved.id as string)
      .execute();
    expect(outbox).toHaveLength(1);
    expect(outbox[0].status).toBe("dispatched");
    expect(outbox[0].provider).toBe("it-fake");
    expect(outbox[0].dispatched_at).toBeInstanceOf(Date);

    // Re-run: nothing re-emitted, the already-dispatched job is skipped.
    const second = await runLineageBackfill({
      limit: 100,
      dryRun: false,
      provider,
      log: () => {},
    });
    expect(second).toEqual({ candidates: 1, dispatched: 0, skipped: 1, failed: 0 });
    expect(emitted).toHaveLength(1);
    const outboxAfter = await db
      .selectFrom("lineage_dispatch_outbox")
      .select(["id"])
      .execute();
    expect(outboxAfter).toHaveLength(1);

    // The chain absorbed the lineage_emitted audit row and still verifies.
    const { storage } = await import("../storage");
    const verdict = await storage.verifyAuditChain();
    expect(verdict.ok).toBe(true);
  });

  it("dry-run emits nothing and writes no outbox rows", async () => {
    await seedJob("bf-dryrun", "approved");
    const emitted: RunEvent[] = [];
    const provider = {
      name: "it-dry",
      emit: async (event: RunEvent) => {
        emitted.push(event);
      },
    };
    const { runLineageBackfill } = await import("../services/lineage/backfill");
    const result = await runLineageBackfill({
      limit: 100,
      dryRun: true,
      provider,
      log: () => {},
    });
    expect(result.candidates).toBe(2); // both approved jobs listed
    expect(result.dispatched).toBe(0);
    expect(emitted).toHaveLength(0);
    const db = await barrelDb();
    const dryRows = await db
      .selectFrom("lineage_dispatch_outbox")
      .select(["id"])
      .where("provider", "=", "it-dry")
      .execute();
    expect(dryRows).toHaveLength(0);
  });
});
