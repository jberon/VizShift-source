/**
 * Centralized worker/queue configuration (Sprint #8).
 *
 * Single source of truth so the server, worker loop, and frontend (via
 * `GET /api/config`) all agree on identical numbers. Override any value via
 * environment variable for on-prem tuning. Defaults match what individual
 * sprints chose when the values were inlined.
 */

function envInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw == null || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) {
    // eslint-disable-next-line no-console
    console.warn(`Invalid ${name}=${raw}, using default ${fallback}`);
    return fallback;
  }
  return n;
}

/**
 * Task #293 — like `envInt` but 0 is a VALID value (meaning "disabled").
 * Used for the retention window where the safe default is off.
 */
function envIntAllowZero(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw == null || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) {
    // eslint-disable-next-line no-console
    console.warn(`Invalid ${name}=${raw}, using default ${fallback}`);
    return fallback;
  }
  return Math.floor(n);
}

export const workerConfig = {
  /** A claimed lease older than this is considered stalled and reaped. */
  staleMs: envInt("STALE_MS", 15 * 60_000),
  /** Reaper scans at this cadence. */
  reapIntervalMs: envInt("REAP_INTERVAL_MS", 60_000),
  /** Fallback poll cadence when LISTEN/NOTIFY is unavailable. */
  pollIntervalMs: envInt("POLL_INTERVAL_MS", 30_000),
  /** Permanently fail a job after this many claim attempts. */
  maxClaimAttempts: envInt("MAX_CLAIM_ATTEMPTS", 3),
  /** Base for exponential backoff on requeue (Sprint #7). */
  retryBaseMs: envInt("RETRY_BASE_MS", 5000),
  /**
   * Task #144: auto-retry transient worker failures (SQL connection blips,
   * sidecar timeouts, S3 throttles) by requeuing the job to `pending`
   * instead of marking it `failed`. Permanent errors (parse / validation /
   * must-rewrite) ALWAYS fail immediately regardless of this switch.
   * Default ON — analysts can still force-fail via the admin UI.
   */
  autoRetryEnabled: (process.env.WORKER_AUTO_RETRY_ENABLED ?? "true").toLowerCase() !== "false",
  /**
   * Task #144: cap on auto-retry attempts. Counted against the same
   * `attempt_count` column the lease reaper uses, so a job that has burned
   * its lease retries on crashes ALSO burns its budget here. Default 2 —
   * after the original attempt + 2 transient retries, the next failure is
   * permanent. Bound by `maxClaimAttempts` for safety.
   */
  transientRetryLimit: envInt("WORKER_TRANSIENT_RETRY_LIMIT", 2),
  /** Intra-phase heartbeat cadence inside the processor. */
  heartbeatIntervalMs: envInt("HEARTBEAT_INTERVAL_MS", 30_000),
  /**
   * Task #302: watchdog budget for the post-admission conversion phases
   * (source load → parse → convert → PBIX generation). A conversion whose
   * promise never settles keeps its heartbeat alive, so the stale-lease
   * reaper never reclaims it — and the worker loop's batch barrier means
   * that one hung job stops the worker from ever claiming again. The
   * watchdog fails the job loudly (`conversion_failed` audit + errorMessage
   * naming the knob) and lets the loop move on. Admission-queue wait time
   * is deliberately NOT counted — a job waiting for parse-memory budget is
   * queued, not stuck. 0 disables — so this MUST use envIntAllowZero
   * (envInt floors at 1 and would silently turn an explicit disable back
   * into the 30-minute default). Override via `JOB_WATCHDOG_MS`.
   */
  jobWatchdogMs: envIntAllowZero("JOB_WATCHDOG_MS", 30 * 60_000),
  /**
   * Task #553: ceiling on how long a job may WAIT in the parse-memory
   * admission queue before it fails with a distinct, PERMANENT error.
   * The post-admission watchdog above deliberately excludes admission
   * wait (queued ≠ stuck) — but when a budget-holder wedges in a way the
   * watchdog can't catch (watchdog disabled, or a hang outside the raced
   * phases), the queue behind it would otherwise wait forever with only
   * a periodic log warning. Generous by design (45 min > the 30-min
   * watchdog): legitimate queueing behind a full batch must never trip
   * it. The ceilinged waiter is REMOVED from the FIFO so jobs behind it
   * drain past. 0 disables — envIntAllowZero for the same reason as
   * JOB_WATCHDOG_MS above. Override via `ADMISSION_WAIT_CEILING_MS`.
   */
  admissionWaitCeilingMs: envIntAllowZero("ADMISSION_WAIT_CEILING_MS", 45 * 60_000),
  /**
   * Task #8: number of jobs a single worker tick claims in one round-trip.
   * Higher values amortize the TDS round-trip cost across the queue when
   * there is a backlog (thousands-of-dashboards scenario). Default 8 is a
   * conservative starting point — bump for batch nights, drop for latency-
   * sensitive single-job workloads. Setting to 1 reproduces the legacy
   * single-claim behavior exactly. Override via `WORKER_BATCH_SIZE`.
   */
  batchSize: envInt("WORKER_BATCH_SIZE", 8),
  /**
   * Task #8: maximum jobs a single worker process runs concurrently.
   * Defaults to `batchSize` (so the whole batch can run in parallel). Set
   * lower than `batchSize` to cap CPU/memory pressure. Override via
   * `WORKER_MAX_CONCURRENCY`.
   */
  maxConcurrency: envInt("WORKER_MAX_CONCURRENCY", envInt("WORKER_BATCH_SIZE", 8)),
  /**
   * Task #294: upper bound on how many bytes of a `.qvd` file the worker
   * reads while looking for the `</QvdTableHeader>` terminator. QVD headers
   * are XML field metadata at the very front of the file (rarely more than a
   * few MB even for wide tables); the binary symbol/bit-index payload behind
   * them is never needed for analysis. A QVD whose terminator does not appear
   * within this bound fails honestly (`header_too_large`) rather than
   * buffering the whole file. Override via `QVD_HEADER_MAX_BYTES`.
   */
  qvdHeaderMaxBytes: envInt("QVD_HEADER_MAX_BYTES", 16 * 1024 * 1024),
  /**
   * Task #294: cumulative in-flight source-bytes budget for the parse phase.
   * The batch claim can fan out up to `maxConcurrency` (default 8) jobs at
   * once; with the 500 MB upload cap that is a ~4 GB worst-case RSS demand
   * from source buffers alone. The admission semaphore
   * (`server/worker/admission.ts`) queues buffer-load+parse work beyond this
   * budget (claims/leases are unaffected — heartbeats keep queued jobs
   * fresh). A single job larger than the whole budget is clamped to the
   * budget so it can still run (alone). `0` disables admission control.
   * Override via `WORKER_MEMORY_BUDGET_BYTES`. Default 1.5 GB ≈ three
   * concurrent worst-case files.
   */
  memoryBudgetBytes: envIntAllowZero("WORKER_MEMORY_BUDGET_BYTES", 1536 * 1024 * 1024),
  /**
   * Task #304: admission cost charged for a FULL-read job whose recorded
   * size is unknown (null/0) and cannot be cheaply determined. Without
   * this floor such jobs were admitted at cost 0, letting arbitrarily
   * large blobs (e.g. envelope-encrypted uploads) bypass the memory
   * budget entirely — the exact OOM the budget exists to prevent.
   * Default 512 MB ≈ the upload size cap, i.e. the worst case a file can
   * legally be. Uses envInt DELIBERATELY (not envIntAllowZero): 0 would
   * recreate the bypass, so zero/invalid values clamp to the default.
   * Override via `WORKER_UNKNOWN_SIZE_COST_BYTES`.
   */
  unknownSizeFullReadCostBytes: envInt("WORKER_UNKNOWN_SIZE_COST_BYTES", 512 * 1024 * 1024),
} as const;

export type WorkerConfig = typeof workerConfig;

/**
 * Task #293 — PHI retention/purge policy. The worker retention sweep
 * deletes source/output/child blobs for terminal jobs older than the
 * window, then stamps `blobs_purged_at` + writes one chained
 * `retention_purged` audit row per batch. Audit rows are NEVER purged.
 *
 * DEFAULT OFF (`purgeAfterDays: 0`): purging PHI is a data-destroying
 * policy decision, so an operator must opt in explicitly by setting
 * `RETENTION_PURGE_AFTER_DAYS` to a positive number of days.
 */
export const retentionConfig = {
  /** Days after a job reaches a terminal state before its blobs are purged. 0 = disabled. */
  purgeAfterDays: envIntAllowZero("RETENTION_PURGE_AFTER_DAYS", 0),
  /** Sweep cadence inside the worker loop. */
  sweepIntervalMs: envInt("RETENTION_SWEEP_INTERVAL_MS", 6 * 3_600_000),
  /** Max jobs purged per sweep tick (bounds blob-delete fan-out + audit batch size). */
  batchSize: envInt("RETENTION_PURGE_BATCH_SIZE", 100),
  /** Parent fencing lease. */
  leaseMs: envInt("RETENTION_PURGE_LEASE_MS", 60_000),
  /** Per-object provider deadline (clamped below the parent lease). */
  deleteTimeoutMs: Math.min(
    envInt("RETENTION_PURGE_DELETE_TIMEOUT_MS", 30_000),
    Math.max(1, envInt("RETENTION_PURGE_LEASE_MS", 60_000) - 5_000),
  ),
  retryBaseMs: envInt("RETENTION_PURGE_RETRY_BASE_MS", 60_000),
  retryCapMs: envInt("RETENTION_PURGE_RETRY_CAP_MS", 6 * 3_600_000),
  maxAttempts: envInt("RETENTION_PURGE_MAX_ATTEMPTS", 8),
  reconciliationBatchSize: envInt("RETENTION_PURGE_RECONCILIATION_BATCH_SIZE", 100),
} as const;

export type RetentionConfig = typeof retentionConfig;
