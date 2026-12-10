/**
 * Task #330 — daily automatic local backups (sqlite installs only).
 *
 * Same operational shape as registryDriftScheduler / chargebackScheduler:
 * lives in the API server (always running, no cron), polls on a modest
 * cadence, and no-ops honestly when it doesn't apply.
 *
 * Tick logic:
 *   - Not a sqlite install → do nothing (MSSQL backups belong to the DBA).
 *   - Schedule disabled (the default) → do nothing.
 *   - The newest existing backup (manual OR automatic) is younger than
 *     24h → do nothing. Counting manual backups avoids taking a redundant
 *     snapshot right after an admin clicked "Back up now".
 *   - Otherwise run the exact same runLocalBackup() path as the button
 *     (createSqliteBackup + retention pruning), then persist the outcome
 *     via recordAutoBackupStatus so the Settings card can show it.
 *
 * Failures are NEVER silent: they're logged AND recorded in the status
 * setting. A failed attempt backs off for an hour (in-memory) so a broken
 * disk doesn't get hammered every tick.
 */
import { join } from "node:path";
import { resolveDbProvider } from "../db/provider";
import { resolveDataDir } from "../db/dataDir";
import { listLocalBackups } from "../routes/localBackup";
import { runLocalBackup } from "../services/localBackupRunner";
import {
  loadBackupScheduleMeta,
  recordAutoBackupStatus,
} from "../services/backupScheduleSettings";

const DAY_MS = 24 * 60 * 60 * 1000;
const FAILURE_BACKOFF_MS = 60 * 60 * 1000; // retry at most hourly after a failure

export interface LocalBackupTickDeps {
  now?: () => Date;
  provider?: () => string;
  loadSchedule?: typeof loadBackupScheduleMeta;
  listBackups?: typeof listLocalBackups;
  run?: typeof runLocalBackup;
  recordStatus?: typeof recordAutoBackupStatus;
  log?: (msg: string) => void;
  logError?: (msg: string) => void;
}

/** Module-level so restarts reset it; per-scheduler in tests via deps. */
let lastFailureAt = 0;

/**
 * One scheduler tick. Exported for tests. Returns what happened so tests
 * don't have to infer it from side effects.
 */
export async function localBackupTick(
  deps: LocalBackupTickDeps = {},
): Promise<"not-sqlite" | "disabled" | "fresh" | "backoff" | "ran" | "failed"> {
  const now = deps.now ?? (() => new Date());
  const provider = deps.provider ?? resolveDbProvider;
  const loadSchedule = deps.loadSchedule ?? loadBackupScheduleMeta;
  const listBackups = deps.listBackups ?? listLocalBackups;
  const run = deps.run ?? runLocalBackup;
  const recordStatus = deps.recordStatus ?? recordAutoBackupStatus;
  const log = deps.log ?? ((m: string) => console.log(m));
  const logError = deps.logError ?? ((m: string) => console.error(m));

  if (provider() !== "sqlite") return "not-sqlite";
  const schedule = await loadSchedule();
  if (!schedule.enabled) return "disabled";

  const nowMs = now().getTime();
  const newest = listBackups(join(resolveDataDir(), "backups"))[0];
  if (newest && nowMs - Date.parse(newest.createdAt) < DAY_MS) return "fresh";
  if (nowMs - lastFailureAt < FAILURE_BACKOFF_MS) return "backoff";

  try {
    const result = await run();
    await recordStatus({
      at: now().toISOString(),
      ok: true,
      backupDir: result.backupDir,
      prunedCount: result.pruned.length,
    });
    lastFailureAt = 0;
    log(
      `[localBackupScheduler] automatic backup saved to ${result.backupDir}` +
        (result.pruned.length > 0
          ? ` (pruned ${result.pruned.length} old backup(s))`
          : "") +
        (result.pruneErrors.length > 0
          ? ` — prune errors: ${result.pruneErrors.join("; ")}`
          : ""),
    );
    return "ran";
  } catch (err) {
    lastFailureAt = nowMs;
    const message = err instanceof Error ? err.message : String(err);
    logError(`[localBackupScheduler] automatic backup FAILED: ${message}`);
    // Best-effort: surfacing the failure in Settings matters, but a DB
    // write failing here must not crash the scheduler loop.
    try {
      await recordStatus({ at: now().toISOString(), ok: false, error: message });
    } catch (recordErr) {
      logError(
        `[localBackupScheduler] could not record failure status: ${
          recordErr instanceof Error ? recordErr.message : String(recordErr)
        }`,
      );
    }
    return "failed";
  }
}

/** Exposed for tests to reset the in-memory failure backoff. */
export function _resetFailureBackoff(): void {
  lastFailureAt = 0;
}

export function startLocalBackupScheduler(opts?: {
  intervalMs?: number;
}): () => void {
  const intervalMs = opts?.intervalMs ?? 15 * 60 * 1000; // 15 min
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const tick = async () => {
    if (stopped) return;
    try {
      await localBackupTick();
    } catch (err) {
      // localBackupTick catches its own run failures; this only fires on
      // truly unexpected errors (e.g. settings load blew up).
      console.error(
        `[localBackupScheduler] tick failed: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    } finally {
      if (!stopped) timer = setTimeout(tick, intervalMs);
    }
  };

  // Immediate first tick: a laptop-style install that's only up for a few
  // hours a day would otherwise routinely miss a fixed-time window.
  timer = setTimeout(tick, 0);

  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
