import { storage } from "../storage";
import { isFatalConversionAttemptError, runConversion } from "./processor";
import { log } from "../index";
import { subscribeToJobs, type JobNotifier } from "./notifier";
import { workerConfig, retentionConfig } from "../config";
import { runRetentionSweep } from "./retention";
import type { ConversionJob } from "@shared/schema";

export interface WorkerLoopOptions {
  /** Stable identifier for this worker process (recorded on claimed jobs). */
  workerId: string;
  /**
   * Fallback polling interval (ms) when no jobs are available AND no
   * in-process wakeup arrives. Default 30000. SQL Server has no LISTEN/NOTIFY,
   * so cross-process pickup is *always* by polling (1 s default in
   * `workerConfig`); the in-process notifier only wakes waiters in the same
   * Node process that just enqueued. Set lower if disabling notifications
   * via `disableNotify`.
   */
  pollIntervalMs?: number;
  /**
   * How often to scan for stalled jobs (ms). Default 60_000.
   * Set to 0 to disable reaping in this worker (e.g. if you run a dedicated
   * reaper sidecar).
   */
  reapIntervalMs?: number;
  /**
   * A job is considered stalled if its lease is older than this. Default
   * 15 minutes — well above typical conversion duration but short enough that
   * crashed workers don't park jobs for hours. Override via env REAP_STALE_MS.
   */
  staleMs?: number;
  /** What to do with stalled jobs: 'requeue' (default) or 'fail'. */
  reapAction?: "requeue" | "fail";
  /** Set false to stop the loop after the next idle tick (used by tests). */
  shouldContinue?: () => boolean;
  /**
   * Disable the in-process notifier subscription (falls back to pure polling).
   * Useful for tests that drive the loop manually.
   */
  disableNotify?: boolean;
  /**
   * Task #8: how many jobs to claim per worker tick. Default 1 (legacy
   * single-claim behavior, preserved so existing single-job tests are
   * unaffected). The production worker entrypoint passes
   * `workerConfig.batchSize` (default 8). Multiplies effective queue
   * throughput by collapsing N TDS round-trips into one.
   */
  batchSize?: number;
  /**
   * Task #8: cap on jobs run concurrently inside this worker process.
   * Defaults to `batchSize` so the whole batch fans out in parallel. Lower
   * this to bound CPU / memory pressure when each conversion is heavy.
   */
  maxConcurrency?: number;
  /**
   * Production worker hook: fatal watchdog/lease errors terminate the isolated
   * process immediately so abandoned work cannot coexist with a replacement.
   */
  onFatalAttemptError?: (error: unknown) => void;
  /**
   * Task #293: how often to run the PHI retention sweep (ms). Default
   * `retentionConfig.sweepIntervalMs` (6h). Set to 0 to disable the tick
   * in this worker (e.g. tests, or a dedicated sweeper sidecar). The
   * sweep itself is ALSO a no-op unless `RETENTION_PURGE_AFTER_DAYS > 0`,
   * so leaving this at the default is safe out of the box.
   */
  retentionIntervalMs?: number;
}

/**
 * Long-running worker loop. Claims pending jobs in priority order using a
 * SQL Server claim CTE (`WITH (UPDLOCK, READPAST, ROWLOCK)` + `OUTPUT
 * inserted.*`) so multiple worker instances are safe — `READPAST` is the
 * SQL Server analogue of Postgres' `FOR UPDATE SKIP LOCKED`. When
 * `batchSize > 1` the loop claims up to N jobs per tick (Task #8) and
 * fans them out concurrently up to `maxConcurrency`, amortizing the TDS
 * round-trip and accelerating thousands-of-dashboards backlog drain.
 * Periodically reaps stalled jobs whose lease has expired (crashed
 * workers).
 */
export async function runWorkerLoop(opts: WorkerLoopOptions): Promise<void> {
  const pollIntervalMs = opts.pollIntervalMs ?? workerConfig.pollIntervalMs;
  const reapIntervalMs = opts.reapIntervalMs ?? workerConfig.reapIntervalMs;
  const staleMs = opts.staleMs ?? workerConfig.staleMs;
  const reapAction = opts.reapAction ?? "requeue";
  const shouldContinue = opts.shouldContinue ?? (() => true);
  const workerId = opts.workerId;
  const batchSize = Math.max(1, Math.floor(opts.batchSize ?? 1));
  const maxConcurrency = Math.max(1, Math.floor(opts.maxConcurrency ?? batchSize));
  // Lease-freshness clamp (Task #8 follow-up). The claim CTE leases every
  // returned row immediately (status='claimed', claimed_at=NOW), but only
  // `maxConcurrency` of them start running on this tick. If batchSize >
  // maxConcurrency, the queued-but-not-yet-started rows would sit in
  // memory while their lease counter ticked toward staleMs — the reaper
  // could then requeue them and a sibling worker could double-claim,
  // burning extra attempt_count and audit-log noise (the ownership guard
  // still prevents final state corruption). Clamping the effective batch
  // to maxConcurrency means every claimed row enters `runConversion` —
  // which heartbeats — within the same tick, so leases stay fresh. The
  // production default has batchSize === maxConcurrency, so this is a
  // no-op for the recommended configuration.
  const effectiveBatchSize = Math.min(batchSize, maxConcurrency);

  log(`Worker loop started (workerId=${workerId}, reapIntervalMs=${reapIntervalMs}, staleMs=${staleMs})`, "info");

  // Subscribe to the in-process notifier for instant wakeup on jobs enqueued
  // in *this* Node process. Cross-process pickup happens via the polling
  // fallback (SQL Server has no LISTEN/NOTIFY). If the subscribe call itself
  // fails we log and proceed with pure polling — the loop must never refuse
  // to start.
  let notifier: JobNotifier | null = null;
  if (!opts.disableNotify) {
    try {
      notifier = await subscribeToJobs();
      log(`Worker subscribed to in-process job notifier`, "info");
    } catch (err) {
      log(`Worker notifier subscribe failed (falling back to polling): ${(err as Error).message}`, "warn");
    }
  }

  // One-shot recovery for jobs left in active state with no lease (e.g. after
  // upgrading from a pre-lease build, or restoring a DB snapshot). These
  // wouldn't be touched by the periodic reaper because its filter requires a
  // non-null claimed_at.
  try {
    const recovered = await storage.recoverOrphanedJobs();
    if (recovered.recoveredJobIds.length > 0) {
      log(
        `Startup recovery: requeued ${recovered.recoveredJobIds.length} orphaned job(s) ` +
        `(active status with no lease): ${recovered.recoveredJobIds.join(", ")}`,
        "warn",
      );
    }
  } catch (err) {
    log(`Startup recovery error: ${(err as Error).message}`, "error");
  }

  let lastReapAt = 0;
  const retentionIntervalMs = opts.retentionIntervalMs ?? retentionConfig.sweepIntervalMs;
  // First sweep runs on the first tick after startup (not `retentionIntervalMs`
  // later) so an operator who just enabled retention sees it act promptly.
  let lastRetentionAt = 0;

  while (shouldContinue()) {
    try {
      // Task #293: periodic PHI retention sweep. Every worker may run it —
      // blob deletion is idempotent and the purge-mark transaction marks
      // each job at most once, so concurrent sweeps are safe without
      // coordination. No-op unless RETENTION_PURGE_AFTER_DAYS > 0.
      if (retentionIntervalMs > 0 && Date.now() - lastRetentionAt >= retentionIntervalMs) {
        lastRetentionAt = Date.now();
        try {
          const sweep = await runRetentionSweep({ workerId });
          if (sweep.enabled && (sweep.purgedJobs > 0 || sweep.failedJobs > 0)) {
            log(
              `Retention sweep: purged ${sweep.purgedJobs} job(s) (${sweep.deletedObjects} object(s) deleted` +
              (sweep.failedJobs > 0 ? `, ${sweep.failedJobs} job(s) had delete failures and will retry` : "") +
              `)`,
              sweep.failedJobs > 0 ? "warn" : "info",
            );
          }
        } catch (err) {
          log(`Retention sweep error: ${(err as Error).message}`, "error");
        }
      }

      // Periodic reaper — every worker runs it; the SKIP LOCKED query makes it
      // safe to do so concurrently without coordination.
      if (reapIntervalMs > 0 && Date.now() - lastReapAt >= reapIntervalMs) {
        lastReapAt = Date.now();
        try {
          const result = await storage.reapStalledJobs({ staleMs, action: reapAction });
          if (result.reapedJobIds.length > 0) {
            log(
              `Reaper: ${reapAction}d ${result.reapedJobIds.length} stalled job(s) ` +
              `(>${Math.round(staleMs / 1000)}s lease): ${result.reapedJobIds.join(", ")}`,
              "warn",
            );
          }
        } catch (err) {
          log(`Reaper error: ${(err as Error).message}`, "error");
        }
      }

      // Task #8: batch claim. When effectiveBatchSize === 1 the singular
      // path is preserved (so legacy tests that mock `claimNextPendingJob`
      // keep working); otherwise we claim up to N jobs per round-trip.
      // `effectiveBatchSize` is clamped to `maxConcurrency` to keep every
      // claimed row's lease fresh (see clamp comment above).
      const claimed = effectiveBatchSize === 1
        ? await singletonClaim(workerId)
        : await storage.claimNextPendingJobs(workerId, effectiveBatchSize);

      if (claimed.length === 0) {
        // Wait for either an in-process notifier wakeup or the fallback poll
        // interval. If the notifier is unavailable we just sleep.
        if (notifier) {
          await notifier.waitForJob(pollIntervalMs);
        } else {
          await sleep(pollIntervalMs);
        }
        continue;
      }

      log(
        `Worker ${workerId} claimed ${claimed.length} job(s)` +
        (claimed.length === 1 ? ` (${claimed[0].id} ${claimed[0].name})` : ""),
        "info",
      );

      // Bounded concurrency fan-out. Each job runs through the existing
      // ownership-guarded `runConversion` path, so per-job safety and audit
      // semantics are unchanged from the single-claim path. `runConversion`
      // errors are caught + logged per-job below; `runWithConcurrency` also
      // collects any escaped throw as a defense-in-depth backstop so one bad
      // task can never wedge the pool or leak an unhandled rejection.
      const { errors } = await runWithConcurrency(claimed, maxConcurrency, async (job) => {
        try {
          await runConversion(job.id, null, {
            ipAddress: "worker",
            userAgent: "vizshift-worker",
            workerId,
            attemptGeneration: job.attemptGeneration,
          });
        } catch (jobErr) {
          log(`runConversion(${job.id}) error: ${(jobErr as Error).message}`, "error");
          if (isFatalConversionAttemptError(jobErr)) {
            opts.onFatalAttemptError?.(jobErr);
            throw jobErr;
          }
        }
      });
      const fatalError = errors.find(isFatalConversionAttemptError);
      if (fatalError) throw fatalError;
      if (errors.length > 0) {
        log(
          `Worker ${workerId}: ${errors.length} job task(s) threw outside the per-job handler during the concurrent batch`,
          "error",
        );
      }
    } catch (err) {
      if (isFatalConversionAttemptError(err)) throw err;
      log(`Worker loop error: ${(err as Error).message}`, "error");
      await sleep(pollIntervalMs);
    }
  }
  if (notifier) {
    try { await notifier.close(); } catch (err) {
      log(`Notifier close error: ${(err as Error).message}`, "warn");
    }
  }
  log("Worker loop exited", "info");
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Singular claim wrapper preserved for back-compat with tests + callers
 * that explicitly want one-at-a-time claim semantics. Returns an array of
 * length 0 or 1 so the loop body can treat both batch and singular cases
 * uniformly.
 */
async function singletonClaim(workerId: string): Promise<ConversionJob[]> {
  const job = await storage.claimNextPendingJob(workerId);
  return job ? [job] : [];
}

/**
 * Tiny inline bounded-concurrency runner. Avoids adding a `p-limit`
 * dependency for what is a ~15-line helper. Each `task(item)` is wrapped
 * in try/catch so a single thrown task can never (a) reject the worker
 * promise — which would leak its still-in-flight siblings and surface as
 * an unhandled rejection — nor (b) starve the pool by aborting the worker
 * mid-drain. Every item is always attempted; thrown errors are collected
 * and returned so the caller can log an aggregate. The returned promise
 * resolves once every task settles and NEVER rejects.
 *
 * Exported for unit testing (Task #253).
 */
export async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  task: (item: T) => Promise<void>,
): Promise<{ errors: unknown[] }> {
  const errors: unknown[] = [];
  if (items.length === 0) return { errors };
  const cap = Math.max(1, Math.min(limit, items.length));
  let cursor = 0;
  const workers: Promise<void>[] = [];
  for (let i = 0; i < cap; i++) {
    workers.push((async () => {
      while (true) {
        const idx = cursor++;
        if (idx >= items.length) return;
        try {
          await task(items[idx]);
        } catch (err) {
          errors.push(err);
        }
      }
    })());
  }
  await Promise.all(workers);
  return { errors };
}
