/**
 * Task #571 — durable PHI retention sweep.
 *
 * Deletes object-storage blobs (source QVD/QVW/QVF, generated PBIX,
 * validated PBIX, visual-fidelity images — plus their envelope/meta
 * sidecars via `StorageAdapter.deleteObject`) for jobs that reached a
 * terminal state (`completed`/`failed`) more than
 * `retentionConfig.purgeAfterDays` days ago, then marks them purged in
 * ONE transaction that also appends a single SHA-256-chained
 * `retention_purged` audit row for the batch.
 *
 * Each eligible job and object is first frozen into a database ledger.
 * Workers claim jobs with expiring generation-fenced leases, acknowledge
 * each provider deletion immediately, and set the authoritative conversion
 * purge marker only after every immutable object row is durably succeeded.
 *
 * Audit rows are NEVER purged — they are the HIPAA forensic record and
 * `job_id` is part of the hash chain (see migration 0040 rationale).
 *
 * DEFAULT OFF: `RETENTION_PURGE_AFTER_DAYS=0` (unset) disables the
 * sweep entirely. Destroying PHI is an operator policy decision.
 */
import { storage } from "../storage";
import { getStorageAdapter } from "../storage-adapter";
import { retentionConfig } from "../config";
import { logger } from "../middleware/logger";

export interface RetentionSweepResult {
  /** false = retention disabled (RETENTION_PURGE_AFTER_DAYS=0); nothing scanned. */
  enabled: boolean;
  /** Eligible jobs examined this tick (bounded by RETENTION_PURGE_BATCH_SIZE). */
  scanned: number;
  /** Jobs whose blobs were all deleted AND that were marked purged in the DB. */
  purgedJobs: number;
  /** Individual object paths handed to the adapter (includes idempotent no-ops). */
  deletedObjects: number;
  /** Jobs skipped this tick because at least one blob deletion failed (retried next sweep). */
  failedJobs: number;
  discoveredJobs: number;
  claimedJobs: number;
  retryableFailures: number;
  terminalFailures: number;
  reconciliationDrift: number;
  reconciliationUnknown: number;
  durationMs: number;
}

/**
 * One retention sweep tick. Safe to run concurrently from N workers:
 * an atomic parent claim prevents duplicate processing while ownership
 * and every later write are fenced by a monotonically increasing lease
 * generation.
 */
export async function runRetentionSweep(opts?: {
  workerId?: string;
  now?: Date;
}): Promise<RetentionSweepResult> {
  const startedMs = Date.now();
  const days = retentionConfig.purgeAfterDays;
  if (days <= 0) {
    return {
      enabled: false, scanned: 0, purgedJobs: 0, deletedObjects: 0, failedJobs: 0,
      discoveredJobs: 0, claimedJobs: 0, retryableFailures: 0, terminalFailures: 0,
      reconciliationDrift: 0, reconciliationUnknown: 0, durationMs: 0,
    };
  }

  const now = opts?.now ?? new Date();
  const workerId = opts?.workerId ?? "retention-worker";
  const cutoff = new Date(now.getTime() - days * 86_400_000);
  const counters = {
    discoveredJobs: 0,
    claimedJobs: 0,
    deletedObjects: 0,
    retryableFailures: 0,
    terminalFailures: 0,
    reconciliationDrift: 0,
    reconciliationUnknown: 0,
  };
  const sweep = await storage.startRetentionPurgeSweep({ workerId, now });
  let purgedJobs = 0;
  let failedJobs = 0;

  const operationNow = () => opts?.now ?? new Date();
  const renew = (purgeJobId: string, generation: number) =>
    storage.renewRetentionPurgeJobLease({
      purgeJobId,
      workerId,
      generation,
      now: operationNow(),
      leaseMs: retentionConfig.leaseMs,
    });

  try {
    const adapter = getStorageAdapter();
    const deleteWithTimeout = async (objectPath: string): Promise<"success" | "timeout"> => {
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([
          adapter.deleteObject(objectPath, { signal: controller.signal }).then(() => "success" as const),
          new Promise<"timeout">((resolve) => {
            timer = setTimeout(() => {
              controller.abort();
              resolve("timeout");
            }, retentionConfig.deleteTimeoutMs);
          }),
        ]);
      } finally {
        if (timer) clearTimeout(timer);
      }
    };

    const discovered = await storage.discoverRetentionPurgeJobs({
      cutoff,
      limit: retentionConfig.batchSize,
    });
    counters.discoveredJobs = discovered.length;
    const claimed = await storage.claimRetentionPurgeJobs({
      workerId,
      now: operationNow(),
      leaseMs: retentionConfig.leaseMs,
      limit: retentionConfig.batchSize,
    });
    counters.claimedJobs = claimed.length;

    for (const job of claimed) {
      let ownsLease = true;
      for (const object of job.objects) {
        if (object.state === "succeeded") continue;
        if (!await renew(job.id, job.leaseGeneration)) {
          ownsLease = false;
          break;
        }
        const attemptNow = operationNow();
        const started = await storage.startRetentionPurgeObject({
          objectId: object.id,
          purgeJobId: job.id,
          workerId,
          generation: job.leaseGeneration,
          now: attemptNow,
        });
        if (!started) {
          ownsLease = false;
          break;
        }

        let safeError = "Storage provider rejected deletion";
        try {
          const outcome = await deleteWithTimeout(object.objectKey);
          if (outcome === "success") {
            const acknowledged = await storage.ackRetentionPurgeObjectSuccess({
              objectId: object.id,
              workerId,
              generation: job.leaseGeneration,
              now: operationNow(),
            });
            if (!acknowledged) {
              ownsLease = false;
              break;
            }
            counters.deletedObjects += 1;
            continue;
          }
          safeError = "Storage deletion timed out";
        } catch {
          // Provider details, paths, and filenames must not enter persistence
          // or logs. All provider rejection shapes share this safe class.
        }

        const attempt = object.attemptCount + 1;
        const terminal = attempt >= retentionConfig.maxAttempts;
        const delay = Math.min(
          retentionConfig.retryCapMs,
          retentionConfig.retryBaseMs * (2 ** Math.max(0, attempt - 1)),
        );
        const failureNow = operationNow();
        const acknowledged = await storage.ackRetentionPurgeObjectFailure({
          objectId: object.id,
          workerId,
          generation: job.leaseGeneration,
          now: failureNow,
          state: terminal ? "terminal_failed" : "retryable_failed",
          nextAttemptAt: terminal ? null : new Date(failureNow.getTime() + delay),
          error: safeError,
        });
        if (!acknowledged) {
          ownsLease = false;
          break;
        }
        if (terminal) counters.terminalFailures += 1;
        else counters.retryableFailures += 1;
      }

      if (!ownsLease || !await renew(job.id, job.leaseGeneration)) {
        failedJobs += 1;
        continue;
      }
      const finalState = await storage.finishRetentionPurgeJob({
        purgeJobId: job.id,
        workerId,
        generation: job.leaseGeneration,
        now: operationNow(),
        audit: {
          jobId: job.conversionJobId,
          action: "retention_purged",
          details: {
            retentionDays: days,
            cutoff: cutoff.toISOString(),
            sweepId: sweep.id,
            retryBaseMs: retentionConfig.retryBaseMs,
            retryCapMs: retentionConfig.retryCapMs,
            maxAttempts: retentionConfig.maxAttempts,
          },
          ipAddress: "worker",
          userAgent: "vizshift-worker",
          userId: null,
          username: `retention-sweep:${workerId}`,
        },
        remediatedDrift: job.reconciliationState === "drift_present",
      });
      if (finalState === "succeeded") purgedJobs += 1;
      else if (finalState) failedJobs += 1;
      // null is a stale fence: do not pretend the parent was finalized.
      else failedJobs += 1;
    }

    const reconciliation = await storage.listRetentionPurgeReconciliation({
      limit: retentionConfig.reconciliationBatchSize,
    });
    for (const object of reconciliation) {
      try {
        const inspected = await adapter.inspectPurgeObject(object.objectKey);
        const result = inspected === "present"
          ? "drift_present"
          : inspected === "absent"
            ? "confirmed_absent"
            : "unknown";
        const recorded = await storage.recordRetentionPurgeReconciliation({
          objectId: object.id,
          expectedState: object.state,
          result,
          now: operationNow(),
          ...(result === "unknown" ? { error: "Storage inspection unavailable" } : {}),
        });
        if (recorded && result === "drift_present") counters.reconciliationDrift += 1;
        if (recorded && result === "unknown") counters.reconciliationUnknown += 1;
      } catch {
        const recorded = await storage.recordRetentionPurgeReconciliation({
          objectId: object.id,
          expectedState: object.state,
          result: "unknown",
          now: operationNow(),
          error: "Storage inspection unavailable",
        });
        if (recorded) counters.reconciliationUnknown += 1;
      }
    }

    const finished = await storage.finishRetentionPurgeSweep({
      sweepId: sweep.id,
      workerId,
      now: operationNow(),
      status: "succeeded",
      ...counters,
    });
    if (!finished) throw new Error("Retention sweep finalization lost ownership");
  } catch (error) {
    try {
      await storage.finishRetentionPurgeSweep({
        sweepId: sweep.id,
        workerId,
        now: operationNow(),
        status: "failed",
        ...counters,
        error: "Retention sweep failed",
      });
    } catch {
      // Preserve the original executor/storage failure.
    }
    throw error;
  }

  const result: RetentionSweepResult = {
    ...counters,
    enabled: true,
    scanned: counters.claimedJobs,
    purgedJobs,
    failedJobs,
    durationMs: Date.now() - startedMs,
  };

  if (result.scanned > 0) {
    logger.info(
      {
        scanned: result.scanned,
        purgedJobs: result.purgedJobs,
        deletedObjects: result.deletedObjects,
        failedJobs: result.failedJobs,
        durationMs: result.durationMs,
      },
      "retention sweep completed",
    );
  }
  return result;
}
