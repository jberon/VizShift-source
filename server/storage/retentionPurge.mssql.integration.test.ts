/**
 * Task #554 (draft #301) — the PHI purge marker against a REAL SQL Server.
 *
 * Task #293's `markJobsBlobsPurged` (one transaction: conditional UPDATE
 * with OUTPUT + `blobs_purged_at IS NULL` recheck, child PHI-pointer
 * nulling, ONE chained `retention_purged` audit row) is proven by mocked
 * unit tests only. The bug classes that need a real engine:
 *   - DATETIME2 round-trip of `blobs_purged_at` (and the COALESCE
 *     cutoff comparison in `listRetentionCandidates`);
 *   - OUTPUT-clause semantics of the conditional UPDATE;
 *   - two sweepers racing the same batch: locks must serialize them into
 *     winner-takes-all — each job purged once, audited exactly once, and
 *     neither transaction deadlocks.
 *
 * Audit rows are deliberately NOT cleaned up: audit_logs is an
 * append-only SHA-chained table — deleting rows would corrupt the chain.
 * Rows are TAG-scoped via `username` so reruns stay disjoint.
 *
 * GATED by `RUN_MSSQL_INTEGRATION=1`; holds the shared applock.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "kysely";
import { db } from "../db.mssql";
import { storage } from "./index";

const GATED = process.env.RUN_MSSQL_INTEGRATION === "1";
const TAG = `rp${process.pid}${Date.now().toString(36)}`;
const insertedJobIds: string[] = [];

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();
const CUTOFF = new Date(NOW - 30 * DAY);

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
      envelope_kek_version: 1,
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
      status: "passed",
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
      status: "passed",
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
    .select(["action", "username", "details"])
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

function makeAudit(username: string) {
  return {
    jobId: null,
    action: "retention_purged",
    details: { retentionDays: 30, cutoff: CUTOFF.toISOString(), scanned: 2, failedJobs: 0 },
    ipAddress: "worker",
    userAgent: "vizshift-worker",
    userId: null,
    username,
  } as any;
}

const lc = (s: string) => s.toLowerCase();

describe.skipIf(!GATED)("retention purge marker (real SQL Server)", () => {
  let lockHeld = false;

  beforeAll(async () => {
    await sql.raw(
      "EXEC sp_getapplock @Resource='qs_test_serializer', @LockMode='Exclusive', @LockOwner='Session', @LockTimeout=60000",
    ).execute(db);
    lockHeld = true;
  }, 70_000);

  afterAll(async () => {
    // Children first (visual_fidelity_pages hangs off visual_fidelity_jobs),
    // then the jobs. Audit rows stay — the chain is append-only.
    for (let i = 0; i < insertedJobIds.length; i += 200) {
      const chunk = insertedJobIds.slice(i, i + 200);
      const parents = await db.selectFrom("retention_purge_jobs").select("id")
        .where("conversion_job_id", "in", chunk).execute();
      const parentIds = parents.map((p) => p.id);
      if (parentIds.length) {
        await db.deleteFrom("retention_purge_objects").where("purge_job_id", "in", parentIds).execute();
        await db.deleteFrom("retention_purge_jobs").where("id", "in", parentIds).execute();
      }
      await db.deleteFrom("visual_fidelity_pages").where("job_id", "in", chunk).execute().catch(() => {});
      await db.deleteFrom("visual_fidelity_jobs").where("job_id", "in", chunk).execute().catch(() => {});
      await db.deleteFrom("pbix_postprocess_jobs").where("job_id", "in", chunk).execute().catch(() => {});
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

  let oldCompleted = "";
  let oldFailedNullCompletedAt = "";

  it("listRetentionCandidates: eligible jobs oldest-first with every PHI path; boundary/status/purged exclusions hold", async () => {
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
    const alreadyPurged = await rawJob({
      name: "already-purged",
      status: "completed",
      completedAt: new Date(NOW - 50 * DAY),
      updatedAt: new Date(NOW - 50 * DAY),
    });
    await establishSucceededLedger([alreadyPurged]);
    expect((await storage.markJobsBlobsPurged({
      jobIds: [alreadyPurged],
      audit: makeAudit(`${TAG}-already-purged-fixture`),
    })).map(lc)).toEqual([lc(alreadyPurged)]);

    const ours = new Set(insertedJobIds.map(lc));
    const candidates = (
      await storage.listRetentionCandidates({ cutoff: CUTOFF, limit: 500 })
    ).filter((c) => ours.has(lc(c.jobId)));

    expect(candidates.map((c) => lc(c.jobId))).toEqual([
      lc(oldCompleted), // 40d — oldest first
      lc(oldFailedNullCompletedAt), // 35d via COALESCE(updated_at)
    ]);

    const first = candidates[0];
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
  });

  it("markJobsBlobsPurged: DATETIME2 round-trip, PHI nulled, source retained, ONE chained audit row", async () => {
    const target = [oldCompleted, oldFailedNullCompletedAt];
    expect(await storage.markJobsBlobsPurged({
      jobIds: target,
      audit: makeAudit(`${TAG}-legacy-without-ledger`),
    })).toEqual([]);
    expect(await auditRows(`${TAG}-legacy-without-ledger`)).toEqual([]);
    await establishSucceededLedger(target);
    const before = Date.now();
    const marked = await storage.markJobsBlobsPurged({
      jobIds: target,
      audit: makeAudit(`${TAG}-sweeper-a`),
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
    // DATETIME2 → JS Date round-trip: a real instant inside the call
    // window (a UTC/local coercion bug would land hours away, not ms).
    const purgedAt = new Date(row.blobs_purged_at as any).getTime();
    expect(Number.isNaN(purgedAt)).toBe(false);
    expect(purgedAt).toBeGreaterThanOrEqual(before - 60_000);
    expect(purgedAt).toBeLessThanOrEqual(after + 60_000);
    expect(row.output_file_path).toBeNull();
    expect(row.envelope_kek_provider).toBeNull();
    expect(row.envelope_iv).toBeNull();
    expect(row.envelope_auth_tag).toBeNull();
    expect(row.envelope_wrapped_dek).toBeNull();
    expect(row.envelope_plain_size_bytes).toBeNull();
    // Deliberately retained (non-PHI UUID path).
    expect(row.source_file_path).toBe(`/blobs/${TAG}_old-completed_src`);

    const ppj = await db
      .selectFrom("pbix_postprocess_jobs")
      .select(["validated_pbix_path", "output_file_path"])
      .where("job_id", "=", oldCompleted)
      .executeTakeFirstOrThrow();
    expect(ppj.validated_pbix_path).toBeNull();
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
    expect(audits[0].parsedDetails.purgedCount).toBe(2);
    expect(new Set((audits[0].parsedDetails.purgedJobIds as string[]).map(lc))).toEqual(
      new Set(target.map(lc)),
    );
    // Caller-supplied details survive the merge.
    expect(audits[0].parsedDetails.retentionDays).toBe(30);

    // Purged rows leave the candidate pool.
    const ours = new Set(target.map(lc));
    const remaining = (
      await storage.listRetentionCandidates({ cutoff: CUTOFF, limit: 500 })
    ).filter((c) => ours.has(lc(c.jobId)));
    expect(remaining).toEqual([]);
  });

  it("second sweep over the same jobs marks nothing and mints NO audit row", async () => {
    const marked = await storage.markJobsBlobsPurged({
      jobIds: [oldCompleted, oldFailedNullCompletedAt],
      audit: makeAudit(`${TAG}-sweeper-b`),
    });
    expect(marked).toEqual([]);
    expect((await auditRows(`${TAG}-sweeper-b`)).length).toBe(0);
  });

  it("two sweepers racing the same batch: winner takes all, exactly one audit row, no deadlock", async () => {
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
      storage.markJobsBlobsPurged({ jobIds: [j1, j2], audit: makeAudit(`${TAG}-racer-1`) }),
      storage.markJobsBlobsPurged({ jobIds: [j1, j2], audit: makeAudit(`${TAG}-racer-2`) }),
    ]);
    // Neither transaction may deadlock or error.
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
