/**
 * Task #562 — the PHI purge marker against a REAL sqlite database, the
 * provider that local single-user hospital installs AND the public portal
 * actually run.
 *
 * Twin of `retentionPurge.mssql.integration.test.ts` (Task #554): same
 * assertion inventory, but aimed at the sqlite-flavored bug classes that
 * mocked unit tests can never surface:
 *   - TEXT-ISO timestamp storage: `COALESCE(completed_at, updated_at) <
 *     cutoff` is a lexicographic STRING comparison here. Both write paths
 *     emit the same 'YYYY-MM-DDTHH:MM:SS.mmmZ' shape, so order == time —
 *     explicit at-cutoff / 1ms-inside boundary rows pin that contract at
 *     millisecond precision, and the stored purge stamp's raw TEXT shape
 *     is asserted directly.
 *   - RETURNING semantics of the conditional UPDATE (mssql goes through
 *     OUTPUT; sqlite's `.$call(returnAll)` emits RETURNING *).
 *   - two sweepers over one batch: no applock on sqlite — the driver
 *     facade's `begin immediate` rewrite plus the single-connection mutex
 *     must serialize them into winner-takes-all (each job marked once,
 *     audited exactly once, loser marks zero rows and mints NO audit row).
 *   - the audit row rides the REAL SHA-chained writer (64-hex row_hash),
 *     with purgedJobIds/purgedCount merged into the caller's details.
 *
 * Boot mirrors `landingFactsVersion.integration.test.ts`: scratch tmpdir
 * DB + provider/boot cache resets; everything under test is real code.
 * No row cleanup: the whole database file is deleted afterAll (audit rows
 * are per-install and go with it — the append-only chain is never edited).
 */
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "kysely";

let tmp: string;
let db: (typeof import("../db"))["db"];
let storage: (typeof import("./index"))["storage"];

const TAG = `rp${process.pid}${Date.now().toString(36)}`;
const insertedJobIds: string[] = [];

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();
const CUTOFF = new Date(NOW - 30 * DAY);

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), "qs-retention-"));
  process.env.SQLITE_DB_PATH = join(tmp, "it.db");
  process.env.DB_PROVIDER = "sqlite";
  const { __resetDbProviderCacheForTests } = await import("../db/provider");
  const { ensureSqliteReady, __resetSqliteBootForTests } = await import("../db/sqliteBoot");
  __resetDbProviderCacheForTests();
  __resetSqliteBootForTests();
  const { __closeSqliteForTests } = await import("../db.sqlite");
  await __closeSqliteForTests();
  await ensureSqliteReady();
  ({ db } = await import("../db"));
  ({ storage } = await import("./index"));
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

async function rawJob(opts: {
  name: string;
  status: string;
  completedAt: Date | null;
  updatedAt: Date;
  outputPath?: string | null;
  purgedAt?: Date | null;
}): Promise<string> {
  const id = randomUUID();
  insertedJobIds.push(id);
  await db
    .insertInto("conversion_jobs")
    .values({
      id,
      name: `${TAG}_${opts.name}`,
      status: opts.status,
      priority: "normal",
      source_file_name: `${TAG}_${opts.name}.qvf`,
      source_file_size: 10,
      source_file_type: "qvf",
      source_file_path: `/blobs/${TAG}_${opts.name}_src`,
      output_file_path:
        opts.outputPath === undefined ? `/blobs/${TAG}_${opts.name}_out` : opts.outputPath,
      envelope_kek_provider: "local",
      envelope_kek_version: "1",
      envelope_iv: "aXY=",
      envelope_auth_tag: "dGFn",
      envelope_wrapped_dek: "ZGVr",
      envelope_plain_size_bytes: 1234,
      submitted_by: `${TAG}-suite`,
      completed_at: opts.completedAt,
      updated_at: opts.updatedAt,
      blobs_purged_at: opts.purgedAt ?? null,
    } as any)
    .execute();
  return id;
}

async function seedChildren(jobId: string, prefix: string) {
  await db
    .insertInto("pbix_postprocess_jobs")
    .values({
      job_id: jobId,
      output_file_path: `/blobs/${prefix}_pbix_out`,
      output_file_name: `${prefix}.pbix`,
      validated_pbix_path: `/blobs/${prefix}_pbix_validated`,
    } as any)
    .execute();
  const vfjId = randomUUID();
  await db
    .insertInto("visual_fidelity_jobs")
    .values({
      id: vfjId,
      job_id: jobId,
      output_file_path: `/blobs/${prefix}_vfj_out`,
      output_file_name: `${prefix}_vfj.pbix`,
    } as any)
    .execute();
  await db
    .insertInto("visual_fidelity_pages")
    .values({
      fidelity_job_id: vfjId,
      job_id: jobId,
      page_name: `${prefix}_page`,
      render_object_key: `/blobs/${prefix}_render`,
      baseline_object_key: `/blobs/${prefix}_baseline`,
      heatmap_object_key: `/blobs/${prefix}_heatmap`,
    } as any)
    .execute();
  await db.insertInto("visual_baselines").values({
    job_id: jobId,
    sheet_id: `${prefix}_sheet`,
    sheet_name: `${prefix}_sheet`,
    image_object_key: `/blobs/${prefix}_visual_baseline`,
  } as any).execute();
}

async function auditRows(username: string) {
  const rows = await db
    .selectFrom("audit_logs")
    .select(["action", "username", "details", "row_hash"])
    .where("action", "=", "retention_purged" as any)
    .where("username", "=", username)
    .execute();
  return rows.map((r) => ({
    ...r,
    parsedDetails: r.details ? JSON.parse(String(r.details)) : null,
  }));
}

async function establishSucceededLedger(jobIds: string[]) {
  await storage.discoverRetentionPurgeJobs({ cutoff: CUTOFF, limit: 500 });
  const parents = await db.selectFrom("retention_purge_jobs").select("id")
    .where("conversion_job_id", "in", jobIds).execute();
  await db.updateTable("retention_purge_objects").set({
    state: "succeeded", succeeded_at: new Date(), completed_at: new Date(),
  }).where("purge_job_id", "in", parents.map((p) => p.id)).execute();
}

/** Exact payload shape the sweep sends — server/worker/retention.ts. */
function makeAudit(username: string, scanned: number) {
  return {
    jobId: null,
    action: "retention_purged",
    details: { retentionDays: 30, cutoff: CUTOFF.toISOString(), scanned, failedJobs: 0 },
    ipAddress: "worker",
    userAgent: "vizshift-worker",
    userId: null,
    username,
  } as any;
}

const lc = (s: string) => s.toLowerCase();

describe("retention purge marker (real sqlite)", () => {
  let oldCompleted = "";
  let oldFailedNullCompletedAt = "";
  let boundaryInside = "";

  it("listRetentionCandidates: eligible jobs oldest-first with every PHI path; TEXT-ISO boundary, status and purged exclusions hold", async () => {
    oldCompleted = await rawJob({
      name: "old-completed",
      status: "completed",
      completedAt: new Date(NOW - 40 * DAY),
      updatedAt: new Date(NOW - 40 * DAY),
    });
    await seedChildren(oldCompleted, `${TAG}_oc`);
    // COALESCE path: completed_at NULL → updated_at decides.
    oldFailedNullCompletedAt = await rawJob({
      name: "old-failed-nullts",
      status: "failed",
      completedAt: null,
      updatedAt: new Date(NOW - 35 * DAY),
    });
    // TEXT-ISO boundary: the cutoff test is a lexicographic string compare
    // on sqlite. One millisecond inside the window must qualify…
    boundaryInside = await rawJob({
      name: "cutoff-minus-1ms",
      status: "failed",
      completedAt: new Date(CUTOFF.getTime() - 1),
      updatedAt: new Date(CUTOFF.getTime() - 1),
      outputPath: null,
    });
    // …and exactly AT the cutoff must not (strict <, identical strings).
    await rawJob({
      name: "at-cutoff",
      status: "completed",
      completedAt: CUTOFF,
      updatedAt: CUTOFF,
    });
    await rawJob({
      name: "too-new",
      status: "completed",
      completedAt: new Date(NOW - 1 * DAY),
      updatedAt: new Date(NOW - 1 * DAY),
    });
    await rawJob({
      name: "non-terminal",
      status: "pending",
      completedAt: null,
      updatedAt: new Date(NOW - 60 * DAY),
    });
    await rawJob({
      name: "already-purged",
      status: "completed",
      completedAt: new Date(NOW - 50 * DAY),
      updatedAt: new Date(NOW - 50 * DAY),
      purgedAt: new Date(NOW - 10 * DAY),
    });

    const ours = new Set(insertedJobIds.map(lc));
    const candidates = (
      await storage.listRetentionCandidates({ cutoff: CUTOFF, limit: 500 })
    ).filter((c) => ours.has(lc(c.jobId)));

    expect(candidates.map((c) => lc(c.jobId))).toEqual([
      lc(oldCompleted), // 40d — oldest first
      lc(oldFailedNullCompletedAt), // 35d via COALESCE(updated_at)
      lc(boundaryInside), // cutoff-1ms — newest admissible row
    ]);

    const first = candidates[0];
    // TEXT-ISO → Date round-trip is exact at millisecond precision.
    expect(first.terminalAt?.getTime()).toBe(NOW - 40 * DAY);
    expect(new Set(first.paths)).toEqual(
      new Set([
        `/blobs/${TAG}_old-completed_src`,
        `/blobs/${TAG}_old-completed_out`,
        `/blobs/${TAG}_oc_pbix_out`,
        `/blobs/${TAG}_oc_pbix_validated`,
        `/blobs/${TAG}_oc_vfj_out`,
        `/blobs/${TAG}_oc_visual_baseline`,
        `/blobs/${TAG}_oc_render`,
        `/blobs/${TAG}_oc_baseline`,
        `/blobs/${TAG}_oc_heatmap`,
      ]),
    );
    expect(new Set(candidates[1].paths)).toEqual(
      new Set([
        `/blobs/${TAG}_old-failed-nullts_src`,
        `/blobs/${TAG}_old-failed-nullts_out`,
      ]),
    );
    // NULL output blob → only the source path is gathered.
    expect(candidates[2].paths).toEqual([`/blobs/${TAG}_cutoff-minus-1ms_src`]);
  });

  it("markJobsBlobsPurged: TEXT-ISO purge-stamp round-trip, PHI nulled, source retained, ONE chained audit row", async () => {
    const target = [oldCompleted, oldFailedNullCompletedAt, boundaryInside];
    expect(await storage.markJobsBlobsPurged({
      jobIds: target,
      audit: makeAudit(`${TAG}-legacy-without-ledger`, 3),
    })).toEqual([]);
    expect(await auditRows(`${TAG}-legacy-without-ledger`)).toEqual([]);
    await establishSucceededLedger(target);
    await db.updateTable("pbix_postprocess_jobs").set({ status: "passed" })
      .where("job_id", "in", target).execute();
    await db.updateTable("visual_fidelity_jobs").set({ status: "passed" })
      .where("job_id", "in", target).execute();
    const before = Date.now();
    const marked = await storage.markJobsBlobsPurged({
      jobIds: target,
      audit: makeAudit(`${TAG}-sweeper-a`, 3),
    });
    const after = Date.now();
    expect(new Set(marked.map(lc))).toEqual(new Set(target.map(lc)));

    const row = await db
      .selectFrom("conversion_jobs")
      .select([
        "blobs_purged_at",
        "output_file_path",
        "source_file_path",
        "envelope_kek_provider",
        "envelope_iv",
        "envelope_auth_tag",
        "envelope_wrapped_dek",
        "envelope_plain_size_bytes",
      ])
      .where("id", "=", oldCompleted)
      .executeTakeFirstOrThrow();
    // TEXT-ISO → JS Date round-trip. Embedded DB shares the process clock,
    // so the instant must land INSIDE the call window — no skew slack.
    const purgedAt = new Date(row.blobs_purged_at as any).getTime();
    expect(Number.isNaN(purgedAt)).toBe(false);
    expect(purgedAt).toBeGreaterThanOrEqual(before);
    expect(purgedAt).toBeLessThanOrEqual(after);
    expect(row.output_file_path).toBeNull();
    expect(row.envelope_kek_provider).toBeNull();
    expect(row.envelope_iv).toBeNull();
    expect(row.envelope_auth_tag).toBeNull();
    expect(row.envelope_wrapped_dek).toBeNull();
    expect(row.envelope_plain_size_bytes).toBeNull();
    // Deliberately retained (non-PHI UUID path).
    expect(row.source_file_path).toBe(`/blobs/${TAG}_old-completed_src`);

    // The stored purge stamp is the canonical 3-digit-ms ISO shape — the
    // exact property that makes lexicographic cutoff compares chronological
    // (aliased expression dodges the column-name Date conversion).
    const raw = await db
      .selectFrom("conversion_jobs")
      .select(sql<string>`blobs_purged_at`.as("raw_purged_at"))
      .where("id", "=", oldCompleted)
      .executeTakeFirstOrThrow();
    expect(raw.raw_purged_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);

    const ppj = await db
      .selectFrom("pbix_postprocess_jobs")
      .select(["validated_pbix_path", "output_file_path"])
      .where("job_id", "=", oldCompleted)
      .executeTakeFirstOrThrow();
    expect(ppj.validated_pbix_path).toBeNull();
    // NOT NULL by schema — mirrors the job's own retained UUID path.
    expect(ppj.output_file_path).toBe(`/blobs/${TAG}_oc_pbix_out`);
    const vfp = await db
      .selectFrom("visual_fidelity_pages")
      .select(["render_object_key", "baseline_object_key", "heatmap_object_key"])
      .where("job_id", "=", oldCompleted)
      .executeTakeFirstOrThrow();
    expect(vfp.render_object_key).toBeNull();
    expect(vfp.baseline_object_key).toBeNull();
    expect(vfp.heatmap_object_key).toBeNull();

    const audits = await auditRows(`${TAG}-sweeper-a`);
    expect(audits.length).toBe(1);
    expect(audits[0].parsedDetails.purgedCount).toBe(3);
    expect(new Set((audits[0].parsedDetails.purgedJobIds as string[]).map(lc))).toEqual(
      new Set(target.map(lc)),
    );
    // Caller-supplied details survive the merge.
    expect(audits[0].parsedDetails.retentionDays).toBe(30);
    // The row went through the real SHA-chained writer, not a shortcut insert.
    expect(String(audits[0].row_hash)).toMatch(/^[0-9a-f]{64}$/);

    // Purged rows leave the candidate pool.
    const ours = new Set(target.map(lc));
    const remaining = (
      await storage.listRetentionCandidates({ cutoff: CUTOFF, limit: 500 })
    ).filter((c) => ours.has(lc(c.jobId)));
    expect(remaining).toEqual([]);
  });

  it("second sweep over the same jobs marks nothing and mints NO audit row", async () => {
    const marked = await storage.markJobsBlobsPurged({
      jobIds: [oldCompleted, oldFailedNullCompletedAt, boundaryInside],
      audit: makeAudit(`${TAG}-sweeper-b`, 3),
    });
    expect(marked).toEqual([]);
    expect((await auditRows(`${TAG}-sweeper-b`)).length).toBe(0);
  });

  it("two sweepers racing the same batch: single writer serializes them, winner takes all, exactly one audit row", async () => {
    const j1 = await rawJob({
      name: "race-1",
      status: "completed",
      completedAt: new Date(NOW - 45 * DAY),
      updatedAt: new Date(NOW - 45 * DAY),
    });
    const j2 = await rawJob({
      name: "race-2",
      status: "failed",
      completedAt: new Date(NOW - 44 * DAY),
      updatedAt: new Date(NOW - 44 * DAY),
    });
    await establishSucceededLedger([j1, j2]);

    const settled = await Promise.allSettled([
      storage.markJobsBlobsPurged({ jobIds: [j1, j2], audit: makeAudit(`${TAG}-racer-1`, 2) }),
      storage.markJobsBlobsPurged({ jobIds: [j1, j2], audit: makeAudit(`${TAG}-racer-2`, 2) }),
    ]);
    // Neither call may error (no SQLITE_BUSY leak — `begin immediate` +
    // the connection mutex queue the writers instead of failing them).
    expect(settled.filter((s) => s.status === "rejected")).toEqual([]);
    const results = settled.map((s) => (s as PromiseFulfilledResult<string[]>).value);

    // Every job marked exactly once across both sweepers…
    const all = results.flat().map(lc).sort();
    expect(all).toEqual([j1, j2].map(lc).sort());
    // …by a single winner (the loser's conditional UPDATE matched 0 rows).
    expect(results.some((r) => r.length === 0)).toBe(true);
    expect(results.some((r) => r.length === 2)).toBe(true);

    const audits = [
      ...(await auditRows(`${TAG}-racer-1`)),
      ...(await auditRows(`${TAG}-racer-2`)),
    ];
    expect(audits.length).toBe(1);
    const auditedIds = (audits[0].parsedDetails.purgedJobIds as string[]).map(lc).sort();
    expect(auditedIds).toEqual([j1, j2].map(lc).sort());
  });
});
