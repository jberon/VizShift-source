/**
 * Task #294 — size-aware admission control for the parse phase.
 *
 * The batch claim (Task #8) fans out up to `WORKER_MAX_CONCURRENCY` jobs in
 * one worker process, and each conversion buffers its source bytes before
 * parsing. With the 500 MB upload cap a burst of large QVWs can demand
 * multiple GB of RSS at once — an OOM crash that takes down every in-flight
 * job on the worker. This module gates the memory-expensive section
 * (buffer load + parse) by cumulative in-flight bytes WITHOUT touching
 * claim/lease semantics: queued jobs stay `claimed` and their heartbeat
 * keeps `claimed_at` fresh, so the reaper never mistakes a queued job for a
 * crashed worker.
 *
 * Invariants:
 * - `inFlightBytes` never exceeds `budget` (for costs within the budget).
 * - A job whose cost exceeds the whole budget is clamped to the budget, so
 *   it can still run — alone — instead of deadlocking forever.
 * - Strict FIFO: a large waiter at the head of the queue cannot be starved
 *   by a stream of small jobs admitted around it.
 * - `release()` is idempotent (safe in `finally` even after an early call).
 * - `budget <= 0` disables admission entirely (acquire is a no-op).
 */

import { workerConfig } from "../config";

/**
 * Task #553 — thrown when a job WAITS in the admission queue longer than
 * the configured ceiling. The message deliberately avoids every transient
 * phrasing (`transientErrors.ts` patterns: "timed out", "timeout",
 * "failed to connect", …) so `isTransientError()` classifies it PERMANENT:
 * an auto-retry would only re-enter the same starved queue and mask the
 * wedged budget-holder an operator needs to look at.
 */
export class AdmissionWaitCeilingError extends Error {
  constructor(waitedMs: number, ceilingMs: number) {
    super(
      `Memory-admission ceiling: job waited ~${Math.max(1, Math.round(waitedMs / 60_000))} min ` +
        `for parse-memory budget, past the configured ceiling of ` +
        `${Math.round(ceilingMs / 60_000)} min (ADMISSION_WAIT_CEILING_MS). ` +
        `Another conversion is likely wedged while holding budget; this job was ` +
        `removed from the admission queue so jobs behind it can proceed`,
    );
    this.name = "AdmissionWaitCeilingError";
  }
}

interface Waiter {
  cost: number;
  resolve: () => void;
}

export class ByteBudgetSemaphore {
  private inFlight = 0;
  private readonly waiters: Waiter[] = [];

  constructor(readonly budget: number) {}

  /** Currently admitted bytes (test/observability hook). */
  get inFlightBytes(): number {
    return this.inFlight;
  }

  /** Waiting acquirers (test/observability hook). */
  get queueDepth(): number {
    return this.waiters.length;
  }

  /**
   * Wait until `bytes` (clamped to the budget) fit under the budget, then
   * admit. Resolves to an idempotent release function — call it in
   * `finally` once the memory-expensive section is done.
   *
   * `maxWaitMs` (Task #553) puts a ceiling on the WAIT itself: a waiter
   * still queued when it expires is REMOVED from the FIFO (so followers
   * drain past it) and the acquire rejects with
   * `AdmissionWaitCeilingError`. `0`/omitted waits indefinitely (legacy
   * behavior). A ceilinged waiter never held budget, so there is nothing
   * to release.
   */
  async acquire(
    bytes: number,
    opts?: { maxWaitMs?: number; signal?: AbortSignal },
  ): Promise<() => void> {
    if (this.budget <= 0) return () => {};
    if (opts?.signal?.aborted) {
      throw opts.signal.reason ?? new Error("Admission wait aborted");
    }
    const numeric = Number.isFinite(bytes) ? Math.floor(bytes) : 0;
    const cost = Math.min(Math.max(numeric, 0), this.budget);
    const maxWaitMs = opts?.maxWaitMs ?? 0;
    const waitStart = Date.now();
    await new Promise<void>((resolve, reject) => {
      let ceilingTimer: ReturnType<typeof setTimeout> | undefined;
      const signal = opts?.signal;
      const onAbort = () => {
        const idx = this.waiters.indexOf(waiter);
        if (idx === -1) return;
        this.waiters.splice(idx, 1);
        if (ceilingTimer) clearTimeout(ceilingTimer);
        this.drain();
        reject(signal?.reason ?? new Error("Admission wait aborted"));
      };
      const waiter: Waiter = {
        cost,
        resolve: () => {
          if (ceilingTimer) clearTimeout(ceilingTimer);
          signal?.removeEventListener("abort", onAbort);
          resolve();
        },
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      if (maxWaitMs > 0) {
        ceilingTimer = setTimeout(() => {
          const idx = this.waiters.indexOf(waiter);
          // Already admitted (resolve raced the timer) — admission wins.
          if (idx === -1) return;
          this.waiters.splice(idx, 1);
          signal?.removeEventListener("abort", onAbort);
          // Removing a (possibly head) waiter can unblock everyone behind it.
          this.drain();
          reject(new AdmissionWaitCeilingError(Date.now() - waitStart, maxWaitMs));
        }, maxWaitMs);
        ceilingTimer.unref?.();
      }
      this.waiters.push(waiter);
      this.drain();
    });
    // `drain()` already added `cost` to `inFlight` before resolving.
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.inFlight -= cost;
      this.drain();
    };
  }

  /** Admit waiters strictly in FIFO order while they fit. */
  private drain(): void {
    while (
      this.waiters.length > 0 &&
      this.inFlight + this.waiters[0].cost <= this.budget
    ) {
      const next = this.waiters.shift()!;
      this.inFlight += next.cost;
      next.resolve();
    }
  }
}

/**
 * Process-wide singleton sized from `WORKER_MEMORY_BUDGET_BYTES`
 * (default 1.5 GB, 0 = disabled). Shared by the worker loop's fan-out and
 * inline conversions so total parse-phase memory pressure in this process
 * is bounded by one budget.
 */
export const parseAdmission = new ByteBudgetSemaphore(workerConfig.memoryBudgetBytes);
