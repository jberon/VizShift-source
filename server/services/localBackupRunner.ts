/**
 * Task #330 — the ONE place a local sqlite backup actually runs.
 *
 * Extracted from the POST /api/admin/local-backups handler so the
 * automatic scheduler (worker/localBackupScheduler.ts) and the in-app
 * "Back up now" button execute the exact same path:
 * createSqliteBackup() (online, WAL-safe, integrity-checked) followed by
 * retention pruning that protects the backup just created.
 *
 * Callers are responsible for the provider check (sqlite-only) — this
 * module throws if invoked without a durable sqlite database.
 */
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { resolveDataDir } from "../db/dataDir";
import { loadBackupRetentionMeta } from "./backupRetentionSettings";
import { pruneLocalBackups } from "../routes/localBackup";

/** Thrown when there is no on-disk sqlite database to back up. */
export class NoDurableDatabaseError extends Error {}

export interface LocalBackupRunResult {
  backupDir: string;
  sizeBytes: number;
  includedSessionSecret: boolean;
  createdAt: string;
  pruned: string[];
  pruneErrors: string[];
}

export async function runLocalBackup(): Promise<LocalBackupRunResult> {
  // Dynamic imports keep better-sqlite3 + the script out of the module
  // graph until a backup actually runs (same rationale as the route).
  const [{ createSqliteBackup }, { rawSqliteHandle, resolveSqlitePath }] =
    await Promise.all([
      import("../../scripts/sqlite-backup"),
      import("../db.sqlite"),
    ]);
  const dbPath = resolveSqlitePath();
  if (dbPath === ":memory:" || !existsSync(dbPath)) {
    throw new NoDurableDatabaseError(
      `No durable database to back up (${dbPath}).`,
    );
  }
  const dataDir = resolveDataDir();
  const result = await createSqliteBackup({
    raw: rawSqliteHandle(),
    destRoot: join(dataDir, "backups"),
    sessionSecretPath: join(dataDir, "session-secret"),
    log: () => {}, // callers surface outcomes themselves
  });
  const st = statSync(result.dbFile);
  // Retention: prune to the newest N after a successful backup. The
  // just-created backup is explicitly protected, and prune errors are
  // reported but never fail the backup that already succeeded.
  const { keepLast } = await loadBackupRetentionMeta();
  const justCreated = result.backupDir.split(/[/\\]/).pop();
  const pruneResult = pruneLocalBackups(
    join(dataDir, "backups"),
    keepLast,
    justCreated,
  );
  return {
    backupDir: result.backupDir,
    sizeBytes: st.size,
    includedSessionSecret: result.includedSessionSecret,
    createdAt: st.mtime.toISOString(),
    pruned: pruneResult.pruned,
    pruneErrors: pruneResult.errors,
  };
}
