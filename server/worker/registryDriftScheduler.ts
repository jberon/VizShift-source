/**
 * Nightly registry-drift scheduler (Task #37).
 *
 * Runs `runRegistryDriftCheck({trigger: "scheduled"})` once per 24h
 * window so admins find out about a renamed-table or moved-share the
 * day it happens, not the day someone clicks Validate. Uses a plain
 * setTimeout loop rather than node-cron — we have one cadence (daily)
 * and a tight environment, and a third-party cron lib would be more
 * surface area than the 30 lines below.
 *
 * Design notes:
 * - First tick fires immediately after a configurable delay so a fresh
 *   deploy gets its baseline snapshot without waiting 24h.
 * - The loop catches every error: a probe failure, an MSSQL hiccup,
 *   anything — must not crash the API server / worker process.
 * - Returns a `stop()` so tests + graceful shutdown can cancel the
 *   pending timer without leaking.
 * - The scheduler is started once per node — if both the inline server
 *   AND an external worker are running, set
 *   `REGISTRY_DRIFT_SCHEDULER=off` on whichever side you don't want
 *   to host the scheduler. Default ON in the inline server, OFF in
 *   the external worker (the API server is always running; an external
 *   worker is optional).
 */
import { runRegistryDriftCheck } from "../services/qvdRegistryDriftDetector";
import { log } from "../index";

export interface DriftSchedulerOptions {
  /**
   * Cadence in ms between runs. Default 24h. Override via
   * `REGISTRY_DRIFT_INTERVAL_MS` env var (intended for tests / on-prem
   * tuning — production should leave this at 24h).
   */
  intervalMs?: number;
  /**
   * Delay before the FIRST run after start. Default 60_000ms so a
   * boot storm doesn't probe upstreams before the API is fully up.
   * Set to 0 to fire immediately (used by tests).
   */
  initialDelayMs?: number;
  /** Injectable for tests. */
  runner?: () => Promise<{ count: number; newlyBroken: { length: number } } | null>;
  /** Injectable timer for tests. */
  setTimer?: (cb: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  logger?: (msg: string, level?: "info" | "warn" | "error") => void;
}

const DEFAULT_INTERVAL_MS = 24 * 60 * 60_000;
const DEFAULT_INITIAL_DELAY_MS = 60_000;

/**
 * Start the daily drift scheduler. Returns a stop function — call it
 * during graceful shutdown to cancel the pending timer. Calling stop()
 * twice is a no-op.
 */
export function startRegistryDriftScheduler(
  opts: DriftSchedulerOptions = {},
): () => void {
  const intervalMs = Math.max(
    60_000,
    opts.intervalMs ?? envInt("REGISTRY_DRIFT_INTERVAL_MS", DEFAULT_INTERVAL_MS),
  );
  const initialDelayMs = Math.max(
    0,
    opts.initialDelayMs ?? envInt("REGISTRY_DRIFT_INITIAL_DELAY_MS", DEFAULT_INITIAL_DELAY_MS),
  );
  const setTimer = opts.setTimer ?? ((cb, ms) => setTimeout(cb, ms));
  const clearTimer = opts.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  const logFn = opts.logger ?? ((m, l) => log(m, l ?? "info"));
  const runner =
    opts.runner ??
    (async () => {
      const r = await runRegistryDriftCheck({ trigger: "scheduled" });
      return { count: r.count, newlyBroken: r.newlyBroken };
    });

  let stopped = false;
  let handle: unknown = null;

  const tick = async () => {
    if (stopped) return;
    try {
      const r = await runner();
      if (r) {
        const drift = r.newlyBroken.length;
        const msg =
          drift > 0
            ? `Registry drift scheduler: probed ${r.count} entries, ${drift} newly-broken (audit emitted)`
            : `Registry drift scheduler: probed ${r.count} entries, no new drift`;
        logFn(msg, drift > 0 ? "warn" : "info");
      }
    } catch (err) {
      logFn(
        `Registry drift scheduler tick failed: ${(err as Error).message}`,
        "error",
      );
    }
    if (stopped) return;
    handle = setTimer(tick, intervalMs);
  };

  logFn(
    `Registry drift scheduler started (initialDelay=${initialDelayMs}ms, interval=${intervalMs}ms)`,
    "info",
  );
  handle = setTimer(tick, initialDelayMs);

  return () => {
    if (stopped) return;
    stopped = true;
    if (handle != null) {
      try {
        clearTimer(handle);
      } catch {
        /* ignore */
      }
      handle = null;
    }
  };
}

function envInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}
