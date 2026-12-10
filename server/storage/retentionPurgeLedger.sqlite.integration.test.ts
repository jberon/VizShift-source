import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

let tmp = "";
let db: (typeof import("../db"))["db"];
let storage: (typeof import("./index"))["storage"];

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), "qs-retention-ledger-"));
  process.env.SQLITE_DB_PATH = join(tmp, "ledger.db");
  process.env.DB_PROVIDER = "sqlite";
  const { __resetDbProviderCacheForTests } = await import("../db/provider");
  const { ensureSqliteReady, __resetSqliteBootForTests } = await import("../db/sqliteBoot");
  const { __closeSqliteForTests } = await import("../db.sqlite");
  __resetDbProviderCacheForTests();
  __resetSqliteBootForTests();
  await __closeSqliteForTests();
  await ensureSqliteReady();
  ({ db } = await import("../db"));
  ({ storage } = await import("./index"));
}, 120_000);

afterAll(async () => {
  const { __closeSqliteForTests } = await import("../db.sqlite");
  const { __resetDbProviderCacheForTests } = await import("../db/provider");
  const { __resetSqliteBootForTests } = await import("../db/sqliteBoot");
  await __closeSqliteForTests();
  Reflect.deleteProperty(process.env, "SQLITE_DB_PATH");
  process.env.DB_PROVIDER = "mssql";
  __resetDbProviderCacheForTests();
  __resetSqliteBootForTests();
  rmSync(tmp, { recursive: true, force: true });
});

const audit = {
  jobId: null,
  action: "retention_purged",
  details: { test: "ledger" },
  ipAddress: "worker",
  userAgent: "test",
  userId: null,
  username: "retention-ledger-test",
} as any;

describe("durable retention purge ledger (real sqlite)", () => {
  it("defers finalization for active sidecars and re-deletes their late output", async () => {
    const jobId = randomUUID();
    const old = new Date(Date.now() - 46 * 86_400_000);
    await db.insertInto("conversion_jobs").values({
      id: jobId, name: "active-sidecar", status: "failed", priority: "normal",
      source_file_name: "active.qvf", source_file_size: 1, source_file_type: "qvf",
      source_file_path: "/objects/active-source", completed_at: old, updated_at: old,
    } as any).execute();
    await storage.enqueuePbixPostprocessJob({
      jobId, outputFilePath: "/objects/active-output.pbix", outputFileName: "active.pbix",
    });
    const fidelity = await storage.enqueueVisualFidelityJob({
      jobId, outputFilePath: "/objects/active-fidelity.pbix",
      outputFileName: "active-fidelity.pbix",
    });
    const [ledger] = await storage.discoverRetentionPurgeJobs({
      cutoff: new Date(old.getTime() + 1), limit: 10,
    });
    const now = new Date();
    const [claim] = await storage.claimRetentionPurgeJobs({
      workerId: "active-retention", now, leaseMs: 60_000, limit: 10,
    });
    await db.updateTable("retention_purge_objects").set({
      state: "succeeded", succeeded_at: now, completed_at: now,
    }).where("purge_job_id", "=", ledger.id).execute();
    expect(await storage.finishRetentionPurgeJob({
      purgeJobId: ledger.id, workerId: "active-retention",
      generation: claim.leaseGeneration, now, audit,
    })).toBe("retryable_failed");
    expect((await storage.getConversionJob(jobId))?.blobsPurgedAt).toBeNull();

    const pbix = await storage.claimNextPendingPbixPostprocessJob("active-sidecar-worker");
    expect(pbix?.jobId).toBe(jobId);
    await storage.recordPbixPostprocessResult({
      id: pbix!.id, workerId: "active-sidecar-worker", status: "passed",
      validatedPbixPath: "/objects/active-validated.pbix",
    });
    const fidelityClaim = await storage.claimNextPendingVisualFidelityJob("active-fidelity-worker");
    expect(fidelityClaim?.id).toBe(fidelity.id);
    await storage.recordVisualFidelityResult({
      id: fidelity.id, workerId: "active-fidelity-worker", status: "passed",
    });
    const retryAt = new Date(now.getTime() + 60_001);
    const [retry] = await storage.claimRetentionPurgeJobs({
      workerId: "active-retention-2", now: retryAt, leaseMs: 60_000, limit: 10,
    });
    expect(await storage.finishRetentionPurgeJob({
      purgeJobId: ledger.id, workerId: "active-retention-2",
      generation: retry.leaseGeneration, now: retryAt, audit,
    })).toBe("retryable_failed");
    const late = await db.selectFrom("retention_purge_objects").selectAll()
      .where("purge_job_id", "=", ledger.id)
      .where("object_key", "=", "/objects/active-validated.pbix")
      .executeTakeFirstOrThrow();
    expect(late.state).toBe("pending");

    const finalAt = new Date(retryAt.getTime() + 1);
    const [finalClaim] = await storage.claimRetentionPurgeJobs({
      workerId: "active-retention-3", now: finalAt, leaseMs: 60_000, limit: 10,
    });
    expect(await storage.startRetentionPurgeObject({
      objectId: late.id, purgeJobId: ledger.id, workerId: "active-retention-3",
      generation: finalClaim.leaseGeneration, now: finalAt,
    })).toBe(true);
    expect(await storage.ackRetentionPurgeObjectSuccess({
      objectId: late.id, workerId: "active-retention-3",
      generation: finalClaim.leaseGeneration, now: finalAt,
    })).toBe(true);
    expect(await storage.finishRetentionPurgeJob({
      purgeJobId: ledger.id, workerId: "active-retention-3",
      generation: finalClaim.leaseGeneration, now: finalAt, audit,
    })).toBe("succeeded");
    await expect(storage.enqueuePbixPostprocessJob({
      jobId, outputFilePath: "/objects/reopened.pbix", outputFileName: "reopened.pbix",
    })).rejects.toThrow("after retention purge");
    await expect(storage.enqueueVisualFidelityJob({
      jobId, outputFilePath: "/objects/reopened-fidelity.pbix",
      outputFileName: "reopened-fidelity.pbix",
    })).rejects.toThrow("after retention purge");
    await expect(db.updateTable("pbix_postprocess_jobs")
      .set({ error_message: "metadata-only" }).where("id", "=", pbix!.id).execute())
      .resolves.toBeDefined();
    await db.updateTable("pbix_postprocess_jobs")
      .set({ status: "pending" }).where("id", "=", pbix!.id).execute();
    expect(await storage.claimNextPendingPbixPostprocessJob("must-not-claim")).toBeUndefined();
    await db.updateTable("visual_fidelity_jobs")
      .set({ status: "pending" }).where("id", "=", fidelity.id).execute();
    expect(await storage.claimNextPendingVisualFidelityJob("must-not-claim-fidelity"))
      .toBeUndefined();
  });

  it("enforces the mixed-version marker boundary in the database", async () => {
    const jobId = randomUUID();
    const old = new Date(Date.now() - 50 * 86_400_000);
    await db.insertInto("conversion_jobs").values({
      id: jobId, name: "marker-guard", status: "completed", priority: "normal",
      source_file_name: "guard.qvf", source_file_size: 1, source_file_type: "qvf",
      source_file_path: "/objects/guard", completed_at: old, updated_at: old,
    } as any).execute();
    await expect(db.updateTable("conversion_jobs").set({ blobs_purged_at: new Date() })
      .where("id", "=", jobId).execute()).rejects.toThrow("fully succeeded durable ledger");

    const [ledger] = await storage.discoverRetentionPurgeJobs({
      cutoff: new Date(old.getTime() + 1), limit: 10,
    });
    await expect(db.updateTable("conversion_jobs").set({ blobs_purged_at: new Date() })
      .where("id", "=", jobId).execute()).rejects.toThrow("fully succeeded durable ledger");
    await db.updateTable("retention_purge_objects").set({
      state: "succeeded", succeeded_at: new Date(), completed_at: new Date(),
    }).where("purge_job_id", "=", ledger.id).execute();
    await expect(db.updateTable("conversion_jobs").set({ blobs_purged_at: new Date() })
      .where("id", "=", jobId).execute()).resolves.toBeDefined();
    await db.updateTable("retention_purge_jobs").set({
      state: "succeeded", completed_at: new Date(),
    }).where("id", "=", ledger.id).execute();
  });

  it("expands late sidecar requirements and rejects post-marker references", async () => {
    const jobId = randomUUID();
    const old = new Date(Date.now() - 45 * 86_400_000);
    await db.insertInto("conversion_jobs").values({
      id: jobId, name: "late-sidecar", status: "failed", priority: "normal",
      source_file_name: "late.qvf", source_file_size: 1, source_file_type: "qvf",
      source_file_path: "/objects/late-source", completed_at: old, updated_at: old,
    } as any).execute();
    await db.insertInto("visual_fidelity_jobs").values({
      id: randomUUID(), job_id: jobId, output_file_path: "/objects/late-fidelity.pbix",
      output_file_name: "late.pbix", status: "passed",
    } as any).execute();
    const [ledger] = await storage.discoverRetentionPurgeJobs({
      cutoff: new Date(old.getTime() + 1), limit: 10,
    });
    expect(new Set(ledger.objects.map((o) => o.objectKind))).toEqual(new Set([
      "source", "visual_fidelity_output",
    ]));
    await db.insertInto("visual_baselines").values({
      job_id: jobId, sheet_id: "late-sheet", sheet_name: "Late",
      image_object_key: "/objects/late-baseline.png",
    } as any).execute();

    const now = new Date();
    const [claim] = await storage.claimRetentionPurgeJobs({
      workerId: "late-worker", now, leaseMs: 60_000, limit: 10,
    });
    for (const object of claim.objects) {
      expect(await storage.startRetentionPurgeObject({
        objectId: object.id, purgeJobId: claim.id, workerId: "late-worker",
        generation: claim.leaseGeneration, now,
      })).toBe(true);
      expect(await storage.ackRetentionPurgeObjectSuccess({
        objectId: object.id, workerId: "late-worker",
        generation: claim.leaseGeneration, now,
      })).toBe(true);
    }
    expect(await storage.finishRetentionPurgeJob({
      purgeJobId: ledger.id, workerId: "late-worker",
      generation: claim.leaseGeneration, now, audit,
    })).toBe("retryable_failed");
    await expect(db.updateTable("conversion_jobs").set({ blobs_purged_at: now })
      .where("id", "=", jobId).execute()).rejects.toThrow("fully succeeded durable ledger");
    const expanded = await db.selectFrom("retention_purge_objects")
      .select(["object_key", "object_kind"]).where("purge_job_id", "=", ledger.id).execute();
    expect(new Map(expanded.map((r) => [r.object_key, r.object_kind]))).toEqual(new Map([
      ["/objects/late-source", "source"],
      ["/objects/late-fidelity.pbix", "visual_fidelity_output"],
      ["/objects/late-baseline.png", "visual_baseline"],
    ]));

    const retryAt = new Date(now.getTime() + 1);
    const [retry] = await storage.claimRetentionPurgeJobs({
      workerId: "late-worker-2", now: retryAt, leaseMs: 60_000, limit: 10,
    });
    for (const object of retry.objects) {
      expect(await storage.startRetentionPurgeObject({
        objectId: object.id, purgeJobId: retry.id, workerId: "late-worker-2",
        generation: retry.leaseGeneration, now: retryAt,
      })).toBe(true);
      expect(await storage.ackRetentionPurgeObjectSuccess({
        objectId: object.id, workerId: "late-worker-2",
        generation: retry.leaseGeneration, now: retryAt,
      })).toBe(true);
    }
    expect(await storage.finishRetentionPurgeJob({
      purgeJobId: retry.id, workerId: "late-worker-2",
      generation: retry.leaseGeneration, now: retryAt, audit,
    })).toBe("succeeded");
    for (const patch of [
      { status: "pending" },
      { output_file_path: "/objects/resurrected.pbix" },
      { source_file_path: "/objects/resurrected-source" },
      { blobs_purged_at: null },
      { blobs_purged_at: new Date(retryAt.getTime() + 1) },
      { envelope_kek_provider: "resurrected" },
    ]) {
      await expect(db.updateTable("conversion_jobs").set(patch as any)
        .where("id", "=", jobId).execute()).rejects.toThrow("blob state is immutable");
    }
    expect(await storage.retryFailedConversionJob(jobId)).toBeUndefined();
    expect(await storage.forceRequeueJob(jobId, { overrideLifetimeCap: true })).toBeUndefined();
    await expect(db.insertInto("visual_baselines").values({
      job_id: jobId, sheet_id: "too-late", sheet_name: "Too late",
      image_object_key: "/objects/must-reject.png",
    } as any).execute()).rejects.toThrow("cannot be added or changed");
    await expect(db.updateTable("visual_baselines")
      .set({ image_object_key: "/objects/must-also-reject.png" })
      .where("job_id", "=", jobId).where("sheet_id", "=", "late-sheet")
      .execute()).rejects.toThrow("cannot be added or changed");
  });

  it("snapshots, claims, fences, finalizes, and reopens reconciled drift", async () => {
    const conversionJobId = randomUUID();
    const old = new Date(Date.now() - 40 * 86_400_000);
    await db.insertInto("conversion_jobs").values({
      id: conversionJobId,
      name: "ledger-fixture",
      status: "completed",
      priority: "normal",
      source_file_name: "fixture.qvf",
      source_file_size: 1,
      source_file_type: "qvf",
      source_file_path: "/objects/shared",
      output_file_path: "/objects/shared",
      completed_at: old,
      updated_at: old,
    } as any).execute();

    const discovered = await storage.discoverRetentionPurgeJobs({
      cutoff: new Date(old.getTime() + 1),
      limit: 10,
    });
    expect(discovered).toHaveLength(1);
    expect(discovered[0].objects.map((o) => o.objectKey)).toEqual(["/objects/shared"]);
    expect(await storage.discoverRetentionPurgeJobs({
      cutoff: new Date(old.getTime() + 1),
      limit: 10,
    })).toEqual([]);

    const now = new Date();
    const [claimed] = await storage.claimRetentionPurgeJobs({
      workerId: "worker-a", now, leaseMs: 60_000, limit: 10,
    });
    expect(claimed.attemptCount).toBe(1);
    expect(claimed.objects).toHaveLength(1);
    const object = claimed.objects[0];
    expect(await storage.startRetentionPurgeObject({
      objectId: object.id,
      purgeJobId: claimed.id,
      workerId: "worker-a",
      generation: claimed.leaseGeneration,
      now,
    })).toBe(true);
    const renewedExpiry = await storage.renewRetentionPurgeJobLease({
      purgeJobId: claimed.id,
      workerId: "worker-a",
      generation: claimed.leaseGeneration,
      now,
      leaseMs: 120_000,
    });
    expect(renewedExpiry?.getTime()).toBe(now.getTime() + 120_000);
    const runningObject = await db.selectFrom("retention_purge_objects")
      .select("lease_expires_at").where("id", "=", object.id).executeTakeFirstOrThrow();
    expect(new Date(runningObject.lease_expires_at as any).getTime()).toBe(renewedExpiry?.getTime());
    expect(await storage.ackRetentionPurgeObjectSuccess({
      objectId: object.id,
      workerId: "stale-worker",
      generation: claimed.leaseGeneration,
      now,
    })).toBe(false);
    expect(await storage.ackRetentionPurgeObjectSuccess({
      objectId: object.id,
      workerId: "worker-a",
      generation: claimed.leaseGeneration,
      now,
    })).toBe(true);
    expect(await storage.finishRetentionPurgeJob({
      purgeJobId: claimed.id,
      workerId: "worker-a",
      generation: claimed.leaseGeneration,
      now,
      audit,
    })).toBe("succeeded");

    const marked = await db.selectFrom("conversion_jobs")
      .select(["blobs_purged_at", "output_file_path"])
      .where("id", "=", conversionJobId).executeTakeFirstOrThrow();
    expect(marked.blobs_purged_at).not.toBeNull();
    expect(marked.output_file_path).toBeNull();

    expect(await storage.recordRetentionPurgeReconciliation({
      objectId: object.id,
      expectedState: "succeeded",
      result: "drift_present",
      now: new Date(now.getTime() + 1),
    })).toBe(true);
    const [reclaimed] = await storage.claimRetentionPurgeJobs({
      workerId: "worker-b", now: new Date(now.getTime() + 2), leaseMs: 60_000, limit: 10,
    });
    expect(reclaimed.objects[0].state).toBe("retryable_failed");
    const retryObject = reclaimed.objects[0];
    const retryNow = new Date(now.getTime() + 3);
    expect(await storage.startRetentionPurgeObject({
      objectId: retryObject.id,
      purgeJobId: reclaimed.id,
      workerId: "worker-b",
      generation: reclaimed.leaseGeneration,
      now: retryNow,
    })).toBe(true);
    expect(await storage.ackRetentionPurgeObjectSuccess({
      objectId: retryObject.id,
      workerId: "worker-b",
      generation: reclaimed.leaseGeneration,
      now: retryNow,
    })).toBe(true);
    expect(await storage.finishRetentionPurgeJob({
      purgeJobId: reclaimed.id,
      workerId: "worker-b",
      generation: reclaimed.leaseGeneration,
      now: retryNow,
      audit,
      remediatedDrift: true,
    })).toBe("succeeded");

    // The snapshot name and ledger survive deletion of the source job row.
    // SQLite's originally deployed parent FK cannot be removed additively.
    // The 0016 delete guard therefore preserves evidence by requiring
    // administrators to handle the ledger before deleting its conversion.
    await expect(db.deleteFrom("conversion_jobs").where("id", "=", conversionJobId).execute())
      .rejects.toThrow("durable retention evidence");
    const retained = await db.selectFrom("retention_purge_jobs")
      .select(["conversion_job_id", "job_name"]).where("id", "=", reclaimed.id)
      .executeTakeFirstOrThrow();
    expect(retained.conversion_job_id.toLowerCase()).toBe(conversionJobId.toLowerCase());
    expect(retained.job_name).toBe("ledger-fixture");

    // Expired ownership cannot mutate durable object state or resurrect the
    // parent lease.
    const mixedId = randomUUID();
    await db.insertInto("conversion_jobs").values({
      id: mixedId, name: "mixed-rollout", status: "completed", priority: "normal",
      source_file_name: "mixed.qvf", source_file_size: 1, source_file_type: "qvf",
      source_file_path: "/objects/mixed", completed_at: old, updated_at: old,
    } as any).execute();
    const [mixedLedger] = await storage.discoverRetentionPurgeJobs({
      cutoff: new Date(old.getTime() + 1), limit: 10,
    });
    const [mixedClaim] = await storage.claimRetentionPurgeJobs({
      workerId: "mixed-worker", now, leaseMs: 60_000, limit: 10,
    });
    expect(mixedClaim.id).toBe(mixedLedger.id);
    expect(await storage.startRetentionPurgeObject({
      objectId: mixedClaim.objects[0].id, purgeJobId: mixedClaim.id,
      workerId: "mixed-worker", generation: mixedClaim.leaseGeneration, now,
    })).toBe(true);
    const mixedExpiredAt = new Date(now.getTime() + 60_001);
    expect(await storage.ackRetentionPurgeObjectSuccess({
      objectId: mixedClaim.objects[0].id, workerId: "mixed-worker",
      generation: mixedClaim.leaseGeneration, now: mixedExpiredAt,
    })).toBe(false);
    expect(await storage.ackRetentionPurgeObjectFailure({
      objectId: mixedClaim.objects[0].id, workerId: "mixed-worker",
      generation: mixedClaim.leaseGeneration, now: mixedExpiredAt,
      state: "retryable_failed", nextAttemptAt: new Date(mixedExpiredAt.getTime() + 1),
      error: "expired",
    })).toBe(false);
    expect(await storage.renewRetentionPurgeJobLease({
      purgeJobId: mixedClaim.id,
      workerId: "mixed-worker",
      generation: mixedClaim.leaseGeneration,
      now: mixedExpiredAt,
      leaseMs: 60_000,
    })).toBeNull();
    expect(await storage.ackRetentionPurgeObjectSuccess({
      objectId: mixedClaim.objects[0].id, workerId: "mixed-worker",
      generation: mixedClaim.leaseGeneration, now: mixedExpiredAt,
    })).toBe(false);
    const [newerMixedClaim] = await storage.claimRetentionPurgeJobs({
      workerId: "mixed-new-owner", now: mixedExpiredAt, leaseMs: 60_000, limit: 10,
    });
    expect(newerMixedClaim.leaseGeneration).toBe(mixedClaim.leaseGeneration + 1);
    expect(await storage.renewRetentionPurgeJobLease({
      purgeJobId: mixedClaim.id,
      workerId: "mixed-worker",
      generation: mixedClaim.leaseGeneration,
      now: mixedExpiredAt,
      leaseMs: 60_000,
    })).toBeNull();
    expect(await storage.finishRetentionPurgeJob({
      purgeJobId: newerMixedClaim.id,
      workerId: "mixed-new-owner",
      generation: newerMixedClaim.leaseGeneration,
      now: mixedExpiredAt,
      audit,
    })).toBe("retryable_failed");
    await expect(storage.ackRetentionPurgeObjectFailure({
      objectId: mixedClaim.objects[0].id,
      workerId: "mixed-worker",
      generation: mixedClaim.leaseGeneration,
      now,
      state: "retryable_failed",
      nextAttemptAt: null,
      error: "password=secret",
    })).rejects.toThrow("nextAttemptAt is required");

    const sweep = await storage.startRetentionPurgeSweep({
      workerId: "worker-sweep",
      now: new Date(now.getTime() + 4),
    });
    expect(await storage.finishRetentionPurgeSweep({
      sweepId: sweep.id,
      workerId: "wrong-worker",
      now: new Date(now.getTime() + 5),
      status: "failed",
      discoveredJobs: 0,
      claimedJobs: 0,
      deletedObjects: 0,
      retryableFailures: 0,
      terminalFailures: 0,
      reconciliationDrift: 0,
      reconciliationUnknown: 0,
      error: "token=must-not-persist",
    })).toBeNull();
    const finishedSweep = await storage.finishRetentionPurgeSweep({
      sweepId: sweep.id,
      workerId: "worker-sweep",
      now: new Date(now.getTime() + 6),
      status: "succeeded",
      discoveredJobs: 0,
      claimedJobs: 0,
      deletedObjects: 0,
      retryableFailures: 0,
      terminalFailures: 0,
      reconciliationDrift: 0,
      reconciliationUnknown: 0,
    });
    expect(finishedSweep?.status).toBe("succeeded");
    const failedSweep = await storage.startRetentionPurgeSweep({
      workerId: "worker-sweep",
      now: new Date(now.getTime() + 7),
    });
    const sanitized = await storage.finishRetentionPurgeSweep({
      sweepId: failedSweep.id,
      workerId: "worker-sweep",
      now: new Date(now.getTime() + 8),
      status: "failed",
      discoveredJobs: 0, claimedJobs: 0, deletedObjects: 0,
      retryableFailures: 0, terminalFailures: 0,
      reconciliationDrift: 0, reconciliationUnknown: 0,
      error: "GET https://example.test/blob?token=abc Authorization: Bearer xyz password=hunter2\u0000",
    });
    expect(sanitized?.lastError).not.toContain("abc");
    expect(sanitized?.lastError).not.toContain("xyz");
    expect(sanitized?.lastError).not.toContain("hunter2");
    expect(sanitized?.lastError).not.toContain("\u0000");
    const status = await storage.getRetentionPurgeStatus({
      cutoff: new Date(),
    });
    expect(status.latestSweep?.id).toBe(failedSweep.id);
    expect(status.latestSuccessfulSweepAt).not.toBeNull();
  });
});