/**
 * Transient-error classifier for the conversion worker auto-retry path.
 *
 * Background: the worker's outer catch block (`server/worker/processor.ts`)
 * marks any thrown error as `status='failed'` + audits `conversion_failed`,
 * which puts the job in front of a human even when the underlying cause is
 * a flaky DB connection / sidecar timeout / transient network blip that
 * would self-resolve on the next attempt. For "as automated as possible"
 * thousands-of-dashboards ingest, those failure modes should be retried
 * automatically before paging an analyst.
 *
 * Lease-level retry (worker crashed mid-job, no terminal write) is already
 * handled by the reaper in `server/storage/jobs.ts` via `MAX_CLAIM_ATTEMPTS`.
 * This module covers the OTHER half: the worker IS alive and DOES catch the
 * error, but the error is recoverable.
 *
 * Conservative classifier: only patterns we're confident are recoverable
 * are returned `transient`. Everything else (parse errors, validation
 * failures, must-rewrite placeholders, DAX translation faults, PBIX
 * round-trip-gate throws) stays permanent so analysts see it immediately.
 */

const TRANSIENT_PATTERNS: readonly RegExp[] = [
  // tedious / tarn (SQL Server driver) connection / pool errors
  /ESOCKET/i,
  /ETIMEDOUT/i,
  /ECONNRESET/i,
  /ECONNREFUSED/i,
  /EHOSTUNREACH/i,
  /ENETUNREACH/i,
  /EAI_AGAIN/i,           // DNS lookup transient — common during k8s rollouts
  /EPIPE/i,               // broken pipe — common during graceful restarts
  /Connection lost/i,
  /Connection is closed/i,
  /Failed to connect/i,
  /socket hang up/i,
  /pool is draining/i,
  /Resource timed out/i, // tarn pool acquisition timeout
  // SQL Server transient failures (deadlock, snapshot, unavailable)
  /deadlock/i,
  /SQLSTATE 40001/i,
  /transport-level error/i,
  // Sidecar / outbound HTTP transient failures
  /fetch failed/i,
  /network timeout/i,
  /UND_ERR_SOCKET/i,
  /UND_ERR_CONNECT_TIMEOUT/i,
  // Object-storage transient failures (S3 / local rename races)
  /SlowDown/i,
  /RequestTimeout/i,
  /ServiceUnavailable/i,
  /503 Service Unavailable/i,
  /Internal Server Error/i,
];

/**
 * Returns true when the error message matches a known-transient pattern.
 * Defensive: never throws, returns false on any non-error input.
 */
export function isTransientError(err: unknown): boolean {
  if (!err) return false;
  const message =
    err instanceof Error
      ? err.message
      : typeof err === "string"
        ? err
        : "";
  if (!message) return false;
  for (const pattern of TRANSIENT_PATTERNS) {
    if (pattern.test(message)) return true;
  }
  return false;
}
