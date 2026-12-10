/**
 * Filesystem-only helpers for local (sqlite) backups — listing and
 * traversal-safe retention pruning under <dataDir>/backups.
 *
 * Deliberately imports NOTHING beyond node:fs / node:path: the CLI
 * (scripts/sqlite-backup.ts) loads this module after a cron backup, and
 * pulling in the Express route module would drag the whole server
 * bootstrap (server/index.ts) into a one-shot script. The admin routes in
 * server/routes/localBackup.ts re-export these same functions.
 */
import { readdirSync, statSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";

export interface LocalBackupEntry {
  /** Directory (or legacy single-file) name under <dataDir>/backups. */
  name: string;
  /** "directory" for `db:backup` folders, "file" for legacy .db snapshots. */
  kind: "directory" | "file";
  /** Size of the database snapshot in bytes. */
  sizeBytes: number;
  /** mtime of the snapshot, ISO-8601. */
  createdAt: string;
  /** Whether the backup folder bundles the session-secret. */
  includesSessionSecret: boolean;
  /** Copy-pasteable restore command (run with the server STOPPED). */
  restoreCommand: string;
}

const BACKUP_DB = "vizshift.db";
const SECRET = "session-secret";

/** Lists backups under `root`, newest first. Exported for tests. */
export function listLocalBackups(root: string): LocalBackupEntry[] {
  if (!existsSync(root)) return [];
  const entries: LocalBackupEntry[] = [];
  for (const ent of readdirSync(root, { withFileTypes: true })) {
    const full = join(root, ent.name);
    try {
      if (ent.isDirectory()) {
        const dbFile = join(full, BACKUP_DB);
        if (!existsSync(dbFile)) continue; // not one of ours
        const st = statSync(dbFile);
        entries.push({
          name: ent.name,
          kind: "directory",
          sizeBytes: st.size,
          createdAt: st.mtime.toISOString(),
          includesSessionSecret: existsSync(join(full, SECRET)),
          restoreCommand: `npm run db:restore -- "${full}" --yes`,
        });
      } else if (ent.isFile() && ent.name.endsWith(".db")) {
        // Legacy single-file snapshots from the no-subcommand CLI mode.
        const st = statSync(full);
        entries.push({
          name: ent.name,
          kind: "file",
          sizeBytes: st.size,
          createdAt: st.mtime.toISOString(),
          includesSessionSecret: existsSync(`${full}.session-secret`),
          restoreCommand: `npm run db:restore -- "${full}" --yes`,
        });
      }
    } catch {
      // A backup vanishing mid-listing (e.g. operator pruning) is not an
      // error worth failing the whole listing for.
    }
  }
  return entries.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/**
 * Prunes `root` down to the newest `keepLast` backups. Only entries returned
 * by listLocalBackups are ever removed (same traversal-safe rule as DELETE),
 * and `protectName` (the backup just created) is never pruned even if the
 * listing somehow mis-sorts it. Removal failures are collected, not thrown —
 * a prune hiccup must never fail the backup that just succeeded.
 * Exported for tests.
 */
export function pruneLocalBackups(
  root: string,
  keepLast: number,
  protectName?: string,
): { pruned: string[]; errors: string[] } {
  const pruned: string[] = [];
  const errors: string[] = [];
  if (!Number.isInteger(keepLast) || keepLast < 1) return { pruned, errors };
  const excess = listLocalBackups(root)
    .slice(keepLast)
    .filter((b) => b.name !== protectName);
  for (const entry of excess) {
    const full = join(root, entry.name);
    try {
      if (entry.kind === "directory") {
        rmSync(full, { recursive: true, force: true });
      } else {
        rmSync(full, { force: true });
        rmSync(`${full}.session-secret`, { force: true });
      }
      pruned.push(entry.name);
    } catch (err) {
      errors.push(
        `${entry.name}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  return { pruned, errors };
}
