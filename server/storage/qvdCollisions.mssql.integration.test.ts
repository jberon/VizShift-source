/**
 * Task #554 (draft #419) — QVD name-collision signals against a REAL
 * SQL Server.
 *
 * Task #412's collision evidence was proven on sqlite + mocked storage
 * only. The MSSQL-only risk surface covered here:
 *   - migration 0051's .down/.up round-trip is valid T-SQL (batch-split
 *     on GO) and leaves the schema intact;
 *   - the ISJSON CHECK on job_qvd_index.dir_paths actually rejects junk
 *     on the real engine;
 *   - a >150-row report crosses the INSERT_CHUNK boundary (the 2100-
 *     parameter cap mitigation) without losing rows;
 *   - listQvdCollisionSignals round-trips dir_paths JSON / hashes /
 *     table names, and the pure detector run on those REAL rows yields
 *     the same verdicts the sqlite fixtures pin;
 *   - dismiss / re-surface-on-signature-change / undismiss round-trips
 *     through the update-then-insert upsert (no native MERGE) on MSSQL.
 *
 * GATED by `RUN_MSSQL_INTEGRATION=1`; holds the shared applock (it
 * rewrites schema briefly during the migration round-trip and reads the
 * global signals list).
 */
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "kysely";
import { db } from "../db.mssql";
import { storage } from "./index";
import { computeQvdCollisions } from "../services/qvdCollisionDetector";

const GATED = process.env.RUN_MSSQL_INTEGRATION === "1";
const TAG = `qcol${process.pid}${Date.now().toString(36)}`.toLowerCase();
const insertedJobIds: string[] = [];
const dismissalKeys: string[] = [];

/** Run an mssql migration file batch-by-batch (files use GO separators). */
async function runSqlFile(path: string): Promise<void> {
  const text = readFileSync(path, "utf-8");
  const batches = text
    .split(/^\s*GO\s*$/im)
    .map((b) => b.trim())
    .filter((b) => b.length > 0);
  for (const batch of batches) {
    await sql.raw(batch).execute(db);
  }
}

async function colExists(table: string, column: string): Promise<boolean> {
  const r = await sql
    .raw(`SELECT COL_LENGTH('${table}', '${column}') AS len`)
    .execute(db);
  return (r.rows[0] as any)?.len != null;
}

async function createJob(name: string): Promise<string> {
  const job = await storage.createConversionJob({
    name: `${TAG}_${name}`,
    status: "completed",
    priority: "normal",
    progress: 100,
    sourceFileName: `${TAG}_${name}.qvf`,
    sourceFileSize: 10,
    sourceFileType: "qvf",
    sourceFilePath: `/it/${TAG}_${name}`,
    submittedBy: `${TAG}-suite`,
  } as any);
  insertedJobIds.push(job.id);
  return job.id;
}

/** Raw evidence row insert — the detector reads whatever the sync wrote. */
async function rawIndexRow(opts: {
  jobId: string;
  basename: string;
  dirPaths?: string[] | null;
  contentSha256?: string | null;
  qvdTableName?: string | null;
  ord?: number;
}): Promise<void> {
  await db
    .insertInto("job_qvd_index")
    .values({
      job_id: opts.jobId,
      relation: "ref",
      basename: opts.basename,
      basename_lower: opts.basename.toLowerCase(),
      ord: opts.ord ?? 0,
      placeholder_count: 0,
      qvd_table_count: 0,
      qvd_real_count: 0,
      qvd_placeholder_count: 0,
      dir_paths:
        opts.dirPaths && opts.dirPaths.length > 0 ? JSON.stringify(opts.dirPaths) : null,
      content_sha256: opts.contentSha256 ?? null,
      qvd_table_name: opts.qvdTableName ?? null,
    } as any)
    .execute();
}

const hexHash = (seed: string) => seed.repeat(64).slice(0, 64).toLowerCase();

async function tagSignals() {
  const ours = new Set(insertedJobIds.map((id) => id.toLowerCase()));
  const all = await storage.listQvdCollisionSignals();
  return all.filter((s) => ours.has(s.jobId.toLowerCase()));
}

async function tagDismissals() {
  const all = await storage.listQvdCollisionDismissals();
  return all.filter((d) => d.basenameLower.startsWith(TAG));
}

describe.skipIf(!GATED)("QVD collision signals (real SQL Server)", () => {
  let lockHeld = false;

  beforeAll(async () => {
    await sql.raw(
      "EXEC sp_getapplock @Resource='qs_test_serializer', @LockMode='Exclusive', @LockOwner='Session', @LockTimeout=60000",
    ).execute(db);
    lockHeld = true;
  }, 70_000);

  afterAll(async () => {
    for (const key of dismissalKeys) {
      await db
        .deleteFrom("qvd_collision_dismissals")
        .where("basename_lower", "=", key)
        .execute()
        .catch(() => {});
    }
    for (let i = 0; i < insertedJobIds.length; i += 200) {
      const chunk = insertedJobIds.slice(i, i + 200);
      await db.deleteFrom("conversion_jobs").where("id", "in", chunk).execute();
    }
    if (lockHeld) {
      await sql
        .raw("EXEC sp_releaseapplock @Resource='qs_test_serializer', @LockOwner='Session'")
        .execute(db)
        .catch((err: unknown) => {
          if (!String((err as Error)?.message ?? err).includes("not currently held")) throw err;
        });
    }
  }, 60_000);

  it(
    "migration 0051 rolls back and re-applies cleanly (GO-batched T-SQL)",
    async () => {
      // Down: drops qvd_collision_dismissals + the three evidence columns.
      // DESTRUCTIVE by nature — this is why the gated suites require the
      // dedicated, disposable vizshift_test DB (docs/mssql-smoke.md).
      // The finally re-applies the up-script even when the down or an
      // assertion dies mid-way (its idempotent guards tolerate partial
      // state), so an aborted run cannot strand the DB schema-less for
      // the suites that follow.
      try {
        await runSqlFile("migrations/mssql/0051_qvd_collision_signals.down.sql");
        expect(await colExists("job_qvd_index", "dir_paths")).toBe(false);
        expect(await colExists("job_qvd_index", "content_sha256")).toBe(false);
        expect(await colExists("job_qvd_index", "qvd_table_name")).toBe(false);
      } finally {
        // Up: restores everything (idempotent guards make re-runs safe).
        await runSqlFile("migrations/mssql/0051_qvd_collision_signals.sql");
      }
      expect(await colExists("job_qvd_index", "dir_paths")).toBe(true);
      expect(await colExists("job_qvd_index", "content_sha256")).toBe(true);
      expect(await colExists("job_qvd_index", "qvd_table_name")).toBe(true);
      expect(await colExists("qvd_collision_dismissals", "signature")).toBe(true);
    },
    120_000,
  );

  it("ISJSON CHECK rejects non-JSON dir_paths on the real engine", async () => {
    const jobId = await createJob("isjson-guard");
    await expect(
      rawIndexRow({ jobId, basename: `${TAG}_junk.qvd`, ord: 7 } as any).then(() =>
        db
          .updateTable("job_qvd_index")
          .set({ dir_paths: "definitely not json" } as any)
          .where("job_id", "=", jobId)
          .execute(),
      ),
    ).rejects.toThrow(/CHECK|constraint|conflicted/i);
  });

  it(
    "a 160-ref report crosses the 150-row INSERT_CHUNK boundary without dropping rows",
    async () => {
      const jobId = await createJob("chunk-boundary");
      const lines: string[] = [];
      for (let i = 0; i < 160; i++) {
        lines.push(`LOAD * FROM [dir${i}/${TAG}_chunk${i}.qvd] (qvd);`);
      }
      await storage.updateConversionJob(jobId, {
        conversionReport: {
          summary: {
            totalFields: 1,
            convertedFields: 1,
            warningsCount: 0,
            errorsCount: 0,
            recordsProcessed: 1,
          },
          qvdMetadata: {
            tableName: "T",
            creator: "it",
            creationTime: "2026-01-01",
            recordCount: 1,
            fieldCount: 1,
            loadScript: lines.join("\n"),
          },
        } as any,
      });
      const rows = await db
        .selectFrom("job_qvd_index")
        .select(["basename", "dir_paths", "ord"])
        .where("job_id", "=", jobId)
        .orderBy("ord")
        .execute();
      expect(rows.length).toBe(160);
      // Row 155 lives in the SECOND chunk — evidence survived the split.
      const beyond = rows.find((r) => r.basename === `${TAG}_chunk155.qvd`);
      expect(beyond).toBeDefined();
      expect(JSON.parse(String(beyond!.dir_paths))).toEqual(["dir155"]);
    },
    60_000,
  );

  describe("detector verdicts from REAL rows + dismissal round-trip", () => {
    const dupName = `${TAG}_dup.qvd`;
    const dirName = `${TAG}_dirs.qvd`;
    const feedName = `${TAG}_feed.qvd`;
    let jobA = "";
    let jobB = "";

    beforeAll(async () => {
      jobA = await createJob("evidence-a");
      jobB = await createJob("evidence-b");
      // Content + table-name conflict: two uploads, same basename,
      // different hashes AND different header table names.
      await rawIndexRow({ jobId: jobA, basename: dupName, contentSha256: hexHash("a"), qvdTableName: "Sales" });
      await rawIndexRow({ jobId: jobB, basename: dupName, contentSha256: hexHash("b"), qvdTableName: "Inventory" });
      // Directory conflict: same basename referenced from incompatible dirs.
      await rawIndexRow({ jobId: jobA, basename: dirName, ord: 1, dirPaths: ["warehouse/finance"] });
      await rawIndexRow({ jobId: jobB, basename: dirName, ord: 1, dirPaths: ["archive/hr"] });
      // Exonerated refresh: different hashes but SAME table name on all rows.
      await rawIndexRow({ jobId: jobA, basename: feedName, ord: 2, contentSha256: hexHash("c"), qvdTableName: "Feed" });
      await rawIndexRow({ jobId: jobB, basename: feedName, ord: 2, contentSha256: hexHash("d"), qvdTableName: "Feed" });
    }, 60_000);

    it("real MSSQL rows produce the pinned verdicts (content+table_names, directories, exonerated)", async () => {
      const groups = computeQvdCollisions(await tagSignals(), await tagDismissals());
      const byName = new Map(groups.map((g) => [g.basenameLower, g]));

      const dup = byName.get(dupName.toLowerCase());
      expect(dup).toBeDefined();
      expect(dup!.reasons).toEqual(expect.arrayContaining(["content", "table_names"]));
      expect(dup!.signature).toMatch(/^[0-9a-f]{64}$/);

      const dirs = byName.get(dirName.toLowerCase());
      expect(dirs).toBeDefined();
      expect(dirs!.reasons).toEqual(["directories"]);

      // Same table name on every hash row = data refresh, never a collision.
      expect(byName.has(feedName.toLowerCase())).toBe(false);
    });

    it("dismiss → resurface-on-new-evidence → re-dismiss → undismiss, all on the real upsert", async () => {
      let groups = computeQvdCollisions(await tagSignals(), await tagDismissals());
      const dup = groups.find((g) => g.basenameLower === dupName.toLowerCase())!;

      // Dismiss with the CURRENT signature.
      dismissalKeys.push(dupName.toLowerCase());
      await storage.upsertQvdCollisionDismissal({
        basenameLower: dupName.toLowerCase(),
        signature: dup.signature,
        dismissedBy: null,
        note: `${TAG} reviewed`,
      });
      const stored = (await tagDismissals()).find(
        (d) => d.basenameLower === dupName.toLowerCase(),
      );
      expect(stored).toBeDefined();
      expect(stored!.signature).toBe(dup.signature);
      // DATETIME2 → ISO normalization must yield a parseable timestamp.
      expect(stored!.dismissedAt).toBeTruthy();
      expect(Number.isNaN(new Date(stored!.dismissedAt!).getTime())).toBe(false);

      groups = computeQvdCollisions(await tagSignals(), await tagDismissals());
      expect(groups.find((g) => g.basenameLower === dupName.toLowerCase())!.dismissed).toBe(true);

      // New evidence (third distinct hash) changes the signature → the
      // warning resurfaces as previouslyDismissed, not silently hidden.
      // Must be a THIRD job: (job_id, relation, basename) is UNIQUE on
      // the real schema (job_qvd_index_job_rel_base_uq), so one job can
      // never contribute two evidence rows for the same basename.
      const jobC = await createJob("evidence-c");
      await rawIndexRow({ jobId: jobC, basename: dupName, ord: 0, contentSha256: hexHash("e"), qvdTableName: "Refunds" });
      groups = computeQvdCollisions(await tagSignals(), await tagDismissals());
      const resurfaced = groups.find((g) => g.basenameLower === dupName.toLowerCase())!;
      expect(resurfaced.dismissed).toBe(false);
      expect(resurfaced.previouslyDismissed).toBe(true);
      expect(resurfaced.signature).not.toBe(dup.signature);

      // Re-dismiss with the NEW signature → exercises the UPDATE arm of
      // the update-then-insert upsert; still exactly one row.
      await storage.upsertQvdCollisionDismissal({
        basenameLower: dupName.toLowerCase(),
        signature: resurfaced.signature,
        dismissedBy: null,
        note: `${TAG} re-reviewed`,
      });
      const rows = await db
        .selectFrom("qvd_collision_dismissals")
        .select(["basename_lower", "signature", "note"])
        .where("basename_lower", "=", dupName.toLowerCase())
        .execute();
      expect(rows.length).toBe(1);
      expect(rows[0].signature).toBe(resurfaced.signature);
      expect(rows[0].note).toBe(`${TAG} re-reviewed`);
      groups = computeQvdCollisions(await tagSignals(), await tagDismissals());
      expect(groups.find((g) => g.basenameLower === dupName.toLowerCase())!.dismissed).toBe(true);

      // Undismiss: delete returns true, then false once gone.
      expect(await storage.deleteQvdCollisionDismissal(dupName.toLowerCase())).toBe(true);
      expect(await storage.deleteQvdCollisionDismissal(dupName.toLowerCase())).toBe(false);
      groups = computeQvdCollisions(await tagSignals(), await tagDismissals());
      const finalGroup = groups.find((g) => g.basenameLower === dupName.toLowerCase())!;
      expect(finalGroup.dismissed).toBe(false);
      expect(finalGroup.previouslyDismissed).toBe(false);
    });
  });
});
