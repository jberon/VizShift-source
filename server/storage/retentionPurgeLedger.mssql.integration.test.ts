import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "kysely";
import { db } from "../db.mssql";
import { storage } from "./index";
import { lockSidecarParent } from "./sidecarParentLock";

const GATED = process.env.RUN_MSSQL_INTEGRATION === "1";
const TAG = `rpl${process.pid}${Date.now().toString(36)}`;
const jobIds: string[] = [];
let lockHeld = false;

async function seed(name: string) {
  const id = randomUUID();
  jobIds.push(id);
  const old = new Date(Date.now() - 40 * 86_400_000);
  await db.insertInto("conversion_jobs").values({
    id, name: `${TAG}-${name}`, status: "failed", priority: "normal",
    source_file_name: `${name}.qvf`, source_file_size: 1, source_file_type: "qvf",
    source_file_path: `/objects/${TAG}/${name}`, completed_at: old, updated_at: old,
  } as any).execute();
  return { id, old };
}

const audit = {
  jobId: null, action: "retention_purged", details: { suite: TAG },
  ipAddress: "worker", userAgent: "test", userId: null, username: TAG,
} as any;

const sameId = (left: string | null | undefined, right: string) =>
  left?.toLowerCase() === right.toLowerCase();

describe.skipIf(!GATED)("durable retention purge ledger (real SQL Server)", () => {
  beforeAll(async () => {
    await sql.raw(
      "EXEC sp_getapplock @Resource='qs_test_serializer', @LockMode='Exclusive', @LockOwner='Session', @LockTimeout=60000",
    ).execute(db);
    lockHeld = true;
    const rcsi = await sql<{ is_read_committed_snapshot_on: number }>`
      SELECT is_read_committed_snapshot_on
      FROM sys.databases
      WHERE name = DB_NAME()
    `.execute(db);
    expect(Number(rcsi.rows[0]?.is_read_committed_snapshot_on ?? 0)).toBe(1);
  }, 70_000);

  afterAll(async () => {
    if (jobIds.length) {
      const parents = await db.selectFrom("retention_purge_jobs").select("id")
        .where("conversion_job_id", "in", jobIds).execute();
      const parentIds = parents.map((p) => p.id);
      if (parentIds.length) {
        await db.deleteFrom("retention_purge_objects").where("purge_job_id", "in", parentIds).execute();
        await db.deleteFrom("retention_purge_jobs").where("id", "in", parentIds).execute();
      }
      await db.deleteFrom("conversion_jobs").where("id", "in", jobIds).execute();
    }
    if (lockHeld) {
      await sql.raw(
        "EXEC sp_releaseapplock @Resource='qs_test_serializer', @LockOwner='Session'",
      ).execute(db).catch(() => {});
    }
  }, 60_000);

  it("never double-claims concurrent work and eventually drains every unlocked job", async () => {
    const fixtures = await Promise.all(
      Array.from({ length: 7 }, (_, index) => seed(`concurrent-${index}`)),
    );
    const fixtureIds = new Set(fixtures.map((fixture) => fixture.id.toLowerCase()));
    const cutoff = new Date(Math.max(...fixtures.map((fixture) => fixture.old.getTime())) + 1);
    await storage.discoverRetentionPurgeJobs({ cutoff, limit: 20 });
    const parents = await db.selectFrom("retention_purge_jobs")
      .select(["id", "conversion_job_id"])
      .where("conversion_job_id", "in", fixtures.map((fixture) => fixture.id))
      .execute();
    expect(parents).toHaveLength(fixtures.length);
    await db.updateTable("retention_purge_jobs")
      .set({ eligible_at: new Date("1900-01-01T00:00:00.000Z") })
      .where("id", "in", parents.map((parent) => parent.id))
      .execute();

    const seen = new Set<string>();
    for (let round = 0; round < 10 && seen.size < fixtures.length; round++) {
      const now = new Date(Date.now() + round);
      const batches = await Promise.all([
        storage.claimRetentionPurgeJobs({
          workerId: `${TAG}-concurrent-a-${round}`, now, leaseMs: 60_000, limit: 2,
        }),
        storage.claimRetentionPurgeJobs({
          workerId: `${TAG}-concurrent-b-${round}`, now, leaseMs: 60_000, limit: 2,
        }),
      ]);
      const claimed = batches.flat().filter((item) =>
        fixtureIds.has(item.conversionJobId.toLowerCase()));
      for (const item of claimed) {
        const id = item.conversionJobId.toLowerCase();
        expect(seen.has(id)).toBe(false);
        seen.add(id);
      }
      if (claimed.length) {
        await db.updateTable("retention_purge_jobs").set({
          state: "succeeded", completed_at: now,
          lease_owner: null, lease_expires_at: null,
        }).where("id", "in", claimed.map((item) => item.id)).execute();
      }
    }

    expect(seen).toEqual(fixtureIds);
    expect(await db.selectFrom("retention_purge_jobs").select("id")
      .where("conversion_job_id", "in", fixtures.map((fixture) => fixture.id))
      .where("state", "!=", "succeeded").execute()).toEqual([]);
  });

  it("claims once, fences expired owners, recovers failures, and finalizes exactly once", async () => {
    const fixture = await seed("main");
    const fidelity = await storage.enqueueVisualFidelityJob({
      jobId: fixture.id, outputFilePath: `/objects/${TAG}/fidelity.pbix`,
      outputFileName: "fidelity.pbix",
    });
    await storage.upsertVisualBaseline({
      jobId: fixture.id, sheetId: `${TAG}-sheet`, sheetName: "Sheet",
      imageObjectKey: `/objects/${TAG}/baseline.png`,
      width: 10, height: 10, source: "qlik_rest",
    });
    await storage.enqueuePbixPostprocessJob({
      jobId: fixture.id, outputFilePath: `/objects/${TAG}/post.pbix`,
      outputFileName: "post.pbix",
    });
    const pbix = await storage.claimNextPendingPbixPostprocessJob(`${TAG}-pbix`);
    expect(sameId(pbix?.jobId, fixture.id)).toBe(true);
    await storage.recordPbixPostprocessValidatedPath({
      id: pbix!.id, workerId: `${TAG}-pbix`,
      validatedPbixPath: `/objects/${TAG}/validated.pbix`,
    });
    const fidelityClaim = await storage.claimNextPendingVisualFidelityJob(`${TAG}-fidelity`);
    expect(sameId(fidelityClaim?.id, fidelity.id)).toBe(true);
    await storage.recordVisualFidelityPage({
      fidelityJobId: fidelity.id, workerId: `${TAG}-fidelity`, pageName: "Page",
      matchedSheetId: null, renderObjectKey: `/objects/${TAG}/render.png`,
      baselineObjectKey: `/objects/${TAG}/page-base.png`,
      heatmapObjectKey: `/objects/${TAG}/heat.png`, ssimScore: null,
      pixelDiffScore: null, combinedScore: null, requiresReview: false,
      diffStatus: "passed", errorMessage: null, width: 10, height: 10,
    });
    await storage.recordVisualFidelityResult({
      id: fidelity.id, workerId: `${TAG}-fidelity`, status: "passed",
    });
    await storage.recordPbixPostprocessResult({
      id: pbix!.id, workerId: `${TAG}-pbix`, status: "passed",
      validatedPbixPath: `/objects/${TAG}/validated.pbix`,
    });
    expect((await storage.updateConversionJob(fixture.id, { priority: "high" }))?.priority)
      .toBe("high");
    const discovered = await storage.discoverRetentionPurgeJobs({
      cutoff: new Date(fixture.old.getTime() + 1), limit: 10,
    });
    const ledger = discovered.find((item) => sameId(item.conversionJobId, fixture.id))!;
    expect(new Set(ledger.objects.map((o) => o.objectKind))).toEqual(new Set([
      "source", "pbix_output", "validated_pbix", "visual_fidelity_output", "visual_baseline",
      "fidelity_render", "fidelity_baseline", "fidelity_heatmap",
    ]));
    const now = new Date();
    const claims = await Promise.all([
      storage.claimRetentionPurgeJobs({ workerId: `${TAG}-a`, now, leaseMs: 1000, limit: 1 }),
      storage.claimRetentionPurgeJobs({ workerId: `${TAG}-b`, now, leaseMs: 1000, limit: 1 }),
    ]);
    expect(claims.flat()).toHaveLength(1);
    const first = claims.flat()[0];
    expect(await storage.startRetentionPurgeObject({
      objectId: first.objects[0].id, purgeJobId: first.id,
      workerId: first.leaseOwner!, generation: first.leaseGeneration, now,
    })).toBe(true);
    expect((await storage.renewRetentionPurgeJobLease({
      purgeJobId: ledger.id,
      workerId: first.leaseOwner!,
      generation: first.leaseGeneration,
      now,
      leaseMs: 2000,
    }))?.getTime()).toBe(now.getTime() + 2000);
    const expired = new Date(now.getTime() + 2001);
    expect(await storage.ackRetentionPurgeObjectSuccess({
      objectId: first.objects[0].id, workerId: first.leaseOwner!,
      generation: first.leaseGeneration, now: expired,
    })).toBe(false);
    expect(await storage.ackRetentionPurgeObjectFailure({
      objectId: first.objects[0].id, workerId: first.leaseOwner!,
      generation: first.leaseGeneration, now: expired,
      state: "retryable_failed", nextAttemptAt: new Date(expired.getTime() + 1),
      error: "expired",
    })).toBe(false);
    expect(await storage.renewRetentionPurgeJobLease({
      purgeJobId: ledger.id,
      workerId: first.leaseOwner!,
      generation: first.leaseGeneration,
      now: expired,
      leaseMs: 2000,
    })).toBeNull();
    expect(await storage.ackRetentionPurgeObjectSuccess({
      objectId: first.objects[0].id, workerId: first.leaseOwner!,
      generation: first.leaseGeneration, now: expired,
    })).toBe(false);
    expect(await storage.finishRetentionPurgeJob({
      purgeJobId: ledger.id, workerId: first.leaseOwner!,
      generation: first.leaseGeneration, now: expired, audit,
    })).toBeNull();

    const [recovered] = await storage.claimRetentionPurgeJobs({
      workerId: `${TAG}-recovery`, now: expired, leaseMs: 60_000, limit: 1,
    });
    expect(await storage.renewRetentionPurgeJobLease({
      purgeJobId: ledger.id,
      workerId: first.leaseOwner!,
      generation: first.leaseGeneration,
      now: expired,
      leaseMs: 2000,
    })).toBeNull();
    const object = recovered.objects[0];
    expect(await storage.startRetentionPurgeObject({
      objectId: object.id, purgeJobId: recovered.id, workerId: `${TAG}-recovery`,
      generation: recovered.leaseGeneration, now: expired,
    })).toBe(true);
    const due = new Date(expired.getTime() + 1000);
    expect(await storage.ackRetentionPurgeObjectFailure({
      objectId: object.id, workerId: `${TAG}-recovery`,
      generation: recovered.leaseGeneration, now: expired,
      state: "retryable_failed", nextAttemptAt: due,
      error: "Authorization: Bearer never-store token=also-never",
    })).toBe(true);
    expect(await storage.finishRetentionPurgeJob({
      purgeJobId: recovered.id, workerId: `${TAG}-recovery`,
      generation: recovered.leaseGeneration, now: expired, audit,
    })).toBe("retryable_failed");
    expect((await db.selectFrom("retention_purge_objects").select("last_error")
      .where("id", "=", object.id).executeTakeFirstOrThrow()).last_error).not.toContain("never-store");

    const [finalClaim] = await storage.claimRetentionPurgeJobs({
      workerId: `${TAG}-final`, now: due, leaseMs: 60_000, limit: 1,
    });
    for (const finalObject of finalClaim.objects) {
      expect(await storage.startRetentionPurgeObject({
        objectId: finalObject.id, purgeJobId: finalClaim.id, workerId: `${TAG}-final`,
        generation: finalClaim.leaseGeneration, now: due,
      })).toBe(true);
      expect(await storage.ackRetentionPurgeObjectSuccess({
        objectId: finalObject.id, workerId: `${TAG}-final`,
        generation: finalClaim.leaseGeneration, now: due,
      })).toBe(true);
    }
    expect(await storage.finishRetentionPurgeJob({
      purgeJobId: finalClaim.id, workerId: `${TAG}-final`,
      generation: finalClaim.leaseGeneration, now: due, audit,
    })).toBe("succeeded");
    expect((await db.selectFrom("conversion_jobs").select("blobs_purged_at")
      .where("id", "=", fixture.id).executeTakeFirstOrThrow()).blobs_purged_at).not.toBeNull();
    expect(await db.selectFrom("audit_logs").select("id")
      .where("action", "=", "retention_purged" as any).where("username", "=", TAG).execute()).toHaveLength(1);
    expect(await storage.retryFailedConversionJob(fixture.id)).toBeUndefined();
    expect(await storage.forceRequeueJob(fixture.id, { overrideLifetimeCap: true })).toBeUndefined();
    for (const patch of [
      { status: "pending" }, { output_file_path: `/objects/${TAG}/resurrected.pbix` },
      { source_file_path: `/objects/${TAG}/resurrected-source` },
      { blobs_purged_at: null }, { blobs_purged_at: new Date(due.getTime() + 1) },
      { envelope_kek_provider: "paired", envelope_kek_version: "v2" },
      { status: "pending", source_file_path: `/objects/${TAG}/paired-source` },
      { output_file_path: `/objects/${TAG}/paired-output`, blobs_purged_at: null },
    ]) {
      await expect(db.updateTable("conversion_jobs").set(patch as any)
        .where("id", "=", fixture.id).execute()).rejects.toThrow();
    }
    await expect(storage.updateConversionJob(fixture.id, { priority: "normal" }))
      .resolves.toMatchObject({ priority: "normal" });
    await expect(db.updateTable("pbix_postprocess_jobs")
      .set({ validated_pbix_path: `/objects/${TAG}/blocked-validated.pbix` })
      .where("job_id", "=", fixture.id).execute()).rejects.toThrow();
    await expect(db.updateTable("visual_fidelity_jobs")
      .set({ output_file_path: `/objects/${TAG}/blocked-fidelity.pbix` })
      .where("job_id", "=", fixture.id).execute()).rejects.toThrow();
    await expect(db.updateTable("visual_baselines")
      .set({ image_object_key: `/objects/${TAG}/blocked-baseline.png` })
      .where("job_id", "=", fixture.id).execute()).rejects.toThrow();
    await expect(db.updateTable("visual_fidelity_pages")
      .set({ render_object_key: `/objects/${TAG}/blocked-render.png` })
      .where("job_id", "=", fixture.id).execute()).rejects.toThrow();
    await expect(db.insertInto("pbix_postprocess_jobs").values({
      id: randomUUID(), job_id: fixture.id, output_file_path: `/objects/${TAG}/new-post.pbix`,
      output_file_name: "new.pbix",
    } as any).execute()).rejects.toThrow();
    await expect(db.insertInto("visual_fidelity_jobs").values({
      id: randomUUID(), job_id: fixture.id, output_file_path: `/objects/${TAG}/new-fidelity.pbix`,
      output_file_name: "new.pbix",
    } as any).execute()).rejects.toThrow();
    await expect(db.insertInto("visual_baselines").values({
      job_id: fixture.id, sheet_id: `${TAG}-new`, sheet_name: "New",
      image_object_key: `/objects/${TAG}/new-baseline.png`,
    } as any).execute()).rejects.toThrow();
    await expect(db.insertInto("visual_fidelity_pages").values({
      id: randomUUID(), fidelity_job_id: fidelity.id, job_id: fixture.id, page_name: "New",
      render_object_key: `/objects/${TAG}/new-render.png`,
    } as any).execute()).rejects.toThrow();
    const destination = await seed("paired-destination");
    await expect(db.updateTable("pbix_postprocess_jobs").set({
      job_id: destination.id,
      output_file_path: `/objects/${TAG}/paired-move.pbix`,
    } as any).where("job_id", "=", fixture.id).execute()).rejects.toThrow();
    await expect(db.updateTable("visual_baselines").set({
      job_id: destination.id,
      image_object_key: `/objects/${TAG}/paired-move.png`,
    } as any).where("job_id", "=", fixture.id).execute()).rejects.toThrow();
  });

  it("does not accept an old-worker marker while immutable objects are unfinished", async () => {
    const fixture = await seed("mixed");
    const now = new Date();
    await expect(db.updateTable("conversion_jobs").set({ blobs_purged_at: now })
      .where("id", "=", fixture.id).execute()).rejects.toThrow();
    const serializedLedgers = await storage.discoverRetentionPurgeJobs({
      cutoff: new Date(fixture.old.getTime() + 1), limit: 10,
    });
    const ledger = serializedLedgers.find((item) => sameId(item.conversionJobId, fixture.id))!;
    await db.insertInto("visual_baselines").values({
      job_id: fixture.id, sheet_id: `${TAG}-late`, sheet_name: "Late",
      image_object_key: `/objects/${TAG}/late-after-discovery.png`,
    } as any).execute();
    const claims = await storage.claimRetentionPurgeJobs({
      workerId: `${TAG}-mixed`, now, leaseMs: 60_000, limit: 10,
    });
    const claim = claims.find((item) => sameId(item.conversionJobId, fixture.id))!;
    for (const object of claim.objects) {
      expect(await storage.startRetentionPurgeObject({
        objectId: object.id, purgeJobId: claim.id, workerId: `${TAG}-mixed`,
        generation: claim.leaseGeneration, now,
      })).toBe(true);
      expect(await storage.ackRetentionPurgeObjectSuccess({
        objectId: object.id, workerId: `${TAG}-mixed`,
        generation: claim.leaseGeneration, now,
      })).toBe(true);
    }
    expect(await storage.finishRetentionPurgeJob({
      purgeJobId: ledger.id, workerId: `${TAG}-mixed`,
      generation: claim.leaseGeneration, now, audit,
    })).toBe("retryable_failed");
    expect((await db.selectFrom("retention_purge_jobs").select("state")
      .where("id", "=", ledger.id).executeTakeFirstOrThrow()).state).toBe("retryable_failed");
    expect(await db.selectFrom("retention_purge_objects").select("id")
      .where("purge_job_id", "=", ledger.id)
      .where("object_kind", "=", "visual_baseline").execute()).toHaveLength(1);
    await expect(db.updateTable("conversion_jobs").set({ blobs_purged_at: now })
      .where("id", "=", fixture.id).execute()).rejects.toThrow();
    await db.updateTable("retention_purge_objects").set({
      state: "succeeded", succeeded_at: now, completed_at: now,
    }).where("purge_job_id", "=", ledger.id).execute();
    const [retry] = await storage.claimRetentionPurgeJobs({
      workerId: `${TAG}-mixed-final`, now: new Date(now.getTime() + 1),
      leaseMs: 60_000, limit: 1,
    });
    expect(await storage.finishRetentionPurgeJob({
      purgeJobId: retry.id, workerId: `${TAG}-mixed-final`,
      generation: retry.leaseGeneration, now: new Date(now.getTime() + 1), audit,
    })).toBe("succeeded");
    await expect(db.insertInto("visual_baselines").values({
      job_id: fixture.id, sheet_id: `${TAG}-blocked`, sheet_name: "Blocked",
      image_object_key: `/objects/${TAG}/blocked.png`,
    } as any).execute()).rejects.toThrow();
    await expect(db.updateTable("visual_baselines")
      .set({ image_object_key: `/objects/${TAG}/blocked-update.png` })
      .where("job_id", "=", fixture.id).where("sheet_id", "=", `${TAG}-late`)
      .execute()).rejects.toThrow();
  });

  it("serializes a late sidecar result ahead of finalization without deadlock", async () => {
    const fixture = await seed("serialized-sidecar");
    const pbix = await storage.enqueuePbixPostprocessJob({
      jobId: fixture.id, outputFilePath: `/objects/${TAG}/serialized.pbix`,
      outputFileName: "serialized.pbix",
    });
    const claimedPbix = await storage.claimNextPendingPbixPostprocessJob(`${TAG}-serialized`);
    expect(sameId(claimedPbix?.id, pbix.id)).toBe(true);
    const serializedLedgers = await storage.discoverRetentionPurgeJobs({
      cutoff: new Date(fixture.old.getTime() + 1), limit: 10,
    });
    const ledger = serializedLedgers.find((item) => sameId(item.conversionJobId, fixture.id))!;
    const now = new Date();
    const claims = await storage.claimRetentionPurgeJobs({
      workerId: `${TAG}-serialized-retention`, now, leaseMs: 60_000, limit: 10,
    });
    const claim = claims.find((item) => sameId(item.conversionJobId, fixture.id))!;
    await db.updateTable("retention_purge_objects").set({
      state: "succeeded", succeeded_at: now, completed_at: now,
    }).where("purge_job_id", "=", ledger.id).execute();

    let releaseSidecar!: () => void;
    const release = new Promise<void>((resolve) => { releaseSidecar = resolve; });
    let parentLocked!: () => void;
    const locked = new Promise<void>((resolve) => { parentLocked = resolve; });
    const sidecarTxn = db.transaction().execute(async (trx) => {
      await lockSidecarParent(trx as any, fixture.id);
      parentLocked();
      await release;
      await trx.updateTable("pbix_postprocess_jobs").set({
        status: "passed",
        validated_pbix_path: `/objects/${TAG}/serialized-late.pbix`,
        completed_at: now,
      } as any).where("id", "=", pbix.id).where("status", "=", "running").execute();
    });
    await locked;
    const finishing = storage.finishRetentionPurgeJob({
      purgeJobId: ledger.id, workerId: `${TAG}-serialized-retention`,
      generation: claim.leaseGeneration, now, audit,
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    releaseSidecar();
    await expect(Promise.race([
      Promise.all([sidecarTxn, finishing]),
      new Promise((_, reject) => setTimeout(() => reject(new Error("deadlock timeout")), 10_000)),
    ])).resolves.toEqual([undefined, "retryable_failed"]);
    expect(await db.selectFrom("retention_purge_objects").select("id")
      .where("purge_job_id", "=", ledger.id)
      .where("object_key", "=", `/objects/${TAG}/serialized-late.pbix`)
      .executeTakeFirst()).toBeDefined();
  }, 20_000);
});