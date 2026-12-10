/**
 * In-process job notifier for the worker queue.
 *
 * History: this module previously used Postgres LISTEN/NOTIFY to give the
 * worker loop sub-second pickup latency without sub-second polling. With
 * the SQL Server port (see .local/tasks/sqlserver-port.md step 6),
 * LISTEN/NOTIFY is no longer available. Per the threat model G6 update,
 * cross-process job-availability signaling is dropped entirely in favor of
 * a short polling interval — workers in other processes will pick up new
 * jobs on their next poll tick (default ~1s).
 *
 * What remains here is purely an *in-process* fast path: when code in the
 * same Node process enqueues a job and calls `notifyJobAvailable()`, any
 * `waitForJob()` currently parked in that same process resolves
 * immediately rather than waiting out its timeout. This keeps the
 * single-instance dev/test loop snappy while the multi-instance
 * production loop relies on polling.
 *
 * Public surface (preserved for backward compatibility with routes/storage
 * callers and tests):
 *   - `NOTIFY_CHANNEL` constant (no longer meaningful, kept for callers
 *     that pass it explicitly).
 *   - `JobNotifier` interface with `waitForJob` / `close`.
 *   - `subscribeToJobs(channel?)` returning a `JobNotifier`.
 *   - `notifyJobAvailable(channel?)` for fire-and-forget wakeups.
 */

export const NOTIFY_CHANNEL = "vizshift_jobs";

export interface JobNotifier {
  /** Resolves when a wakeup arrives or the timeout elapses. */
  waitForJob(timeoutMs: number): Promise<"notified" | "timeout">;
  /** Detaches this notifier from the shared resolver set. Idempotent. */
  close(): Promise<void>;
}

// Module-level set of waiters across every active subscriber in this
// process. `notifyJobAvailable()` wakes them all.
const pendingResolvers = new Set<(reason: "notified" | "timeout") => void>();

// "Wakeup pending" flag — set by `notifyJobAvailable()` if there are no
// current waiters, consumed by the next `waitForJob()` call so a
// notification fired between waits is not lost.
let wakeupPending = false;

function wakeAll(reason: "notified" | "timeout"): void {
  // Snapshot + clear before invoking so re-entrant settle() removals are
  // no-ops on an already-empty set.
  const snapshot = Array.from(pendingResolvers);
  pendingResolvers.clear();
  for (const resolve of snapshot) resolve(reason);
}

/**
 * Subscribe to in-process job notifications. The `channel` argument is
 * accepted for backward compatibility but ignored — there is only one
 * logical channel now.
 */
export async function subscribeToJobs(
  _channel: string = NOTIFY_CHANNEL,
): Promise<JobNotifier> {
  // Track this subscriber's own active resolvers so `close()` can detach
  // only its own waiters from the shared set.
  const ownResolvers = new Set<(reason: "notified" | "timeout") => void>();
  let activeTimer: NodeJS.Timeout | null = null;
  let closed = false;

  return {
    async waitForJob(timeoutMs: number): Promise<"notified" | "timeout"> {
      if (closed) return "timeout";
      // Consume any wakeup that fired between waits.
      if (wakeupPending) {
        wakeupPending = false;
        return "notified";
      }
      return new Promise((resolve) => {
        let settled = false;
        const settle = (reason: "notified" | "timeout") => {
          if (settled) return;
          settled = true;
          if (activeTimer) {
            clearTimeout(activeTimer);
            activeTimer = null;
          }
          pendingResolvers.delete(settle);
          ownResolvers.delete(settle);
          resolve(reason);
        };
        // Cap the wait at 1s so the polling loop ticks at least that
        // often; callers can pass a longer timeout but we'll wake them
        // sooner to re-check the queue.
        const effectiveTimeout = Math.max(0, Math.min(timeoutMs, 1000));
        activeTimer = setTimeout(() => settle("timeout"), effectiveTimeout);
        if (typeof activeTimer.unref === "function") activeTimer.unref();
        pendingResolvers.add(settle);
        ownResolvers.add(settle);
      });
    },
    async close(): Promise<void> {
      if (closed) return;
      closed = true;
      if (activeTimer) {
        clearTimeout(activeTimer);
        activeTimer = null;
      }
      // Detach our waiters from the shared set and resolve them so any
      // in-flight `waitForJob` doesn't strand the caller.
      const snapshot = Array.from(ownResolvers);
      ownResolvers.clear();
      for (const resolve of snapshot) {
        pendingResolvers.delete(resolve);
        resolve("notified");
      }
    },
  };
}

/**
 * Wake any in-process waiters. If there are none, set the "pending"
 * flag so the next `waitForJob()` resolves immediately. This is a no-op
 * for cross-process notification — other workers will see the new job on
 * their next poll tick.
 */
export async function notifyJobAvailable(
  _channel: string = NOTIFY_CHANNEL,
): Promise<void> {
  if (pendingResolvers.size === 0) {
    wakeupPending = true;
    return;
  }
  wakeAll("notified");
}
