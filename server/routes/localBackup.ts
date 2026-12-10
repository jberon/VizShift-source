/**
 * Task #322 — in-app backups for local (sqlite) installs.
 *
 *   GET  /api/admin/local-backups — is this a local install, where backups
 *        live, the existing backups (timestamps + sizes), and the exact
 *        restore command for each. Admin-only.
 *   POST /api/admin/local-backups — "Back up now": reuses the exact same
 *        createSqliteBackup() the `npm run db:backup` CLI uses (online,
 *        WAL-safe, integrity-checked). Admin-only.
 *   DELETE /api/admin/local-backups/:name — removes ONE backup. The name must
 *        exactly match an entry returned by the listing (no arbitrary paths —
 *        anything with a separator or that isn't currently listed is a 404),
 *        which makes path traversal structurally impossible. Admin-only.
 *
 * Restore deliberately has NO endpoint: a restore replaces the live database
 * file and requires a stopped server, so the UI only shows the CLI steps.
 * Both endpoints answer honestly on MSSQL installs (localMode:false / 409)
 * instead of pretending the feature exists there.
 */
import type { Express, Request, Response } from "express";
import { statSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { asyncHandler } from "../middleware/errorHandler";
import { requireRole } from "../middleware/auth";
import { resolveDbProvider } from "../db/provider";
import { resolveDataDir } from "../db/dataDir";
import {
  loadBackupRetentionMeta,
  saveBackupRetention,
  BACKUP_RETENTION_MIN_KEEP_LAST,
  BACKUP_RETENTION_MAX_KEEP_LAST,
} from "../services/backupRetentionSettings";
import {
  loadBackupScheduleMeta,
  saveBackupSchedule,
  loadAutoBackupStatus,
} from "../services/backupScheduleSettings";

// The listing + retention-pruning helpers live in a filesystem-only module
// so the backup CLI (scripts/sqlite-backup.ts) can reuse them WITHOUT
// dragging the Express server bootstrap into a one-shot cron script.
// Re-exported here so existing imports/tests keep working.
import {
  listLocalBackups,
  pruneLocalBackups,
  type LocalBackupEntry,
} from "../services/localBackupFs";

export { listLocalBackups, pruneLocalBackups, type LocalBackupEntry };

const SECRET = "session-secret";

export function registerLocalBackupRoutes(app: Express): void {
  app.get(
    "/api/admin/local-backups",
    requireRole("admin"),
    asyncHandler(async (_req: Request, res: Response) => {
      if (resolveDbProvider() !== "sqlite") {
        // Honest: on MSSQL installs the DBA backup process owns this.
        return res.json({ localMode: false, backups: [] });
      }
      const dataDir = resolveDataDir();
      const backupsDir = join(dataDir, "backups");
      res.json({
        localMode: true,
        dataDir,
        backupsDir,
        backups: listLocalBackups(backupsDir),
        retention: await loadBackupRetentionMeta(),
        schedule: await loadBackupScheduleMeta(),
        autoBackupStatus: await loadAutoBackupStatus(),
      });
    }),
  );

  app.post(
    "/api/admin/local-backups",
    requireRole("admin"),
    asyncHandler(async (_req: Request, res: Response) => {
      if (resolveDbProvider() !== "sqlite") {
        return res.status(409).json({
          error:
            "In-app backups are only available on local (SQLite) installs. " +
            "This install uses SQL Server — use your DBA backup process.",
        });
      }
      // Task #330: the actual backup + prune path lives in
      // services/localBackupRunner so the automatic scheduler and this
      // button run the exact same code. Dynamic import keeps
      // better-sqlite3 out of the module graph until it's needed.
      const { runLocalBackup, NoDurableDatabaseError } = await import(
        "../services/localBackupRunner"
      );
      try {
        const result = await runLocalBackup();
        res.status(201).json({
          backupDir: result.backupDir,
          sizeBytes: result.sizeBytes,
          includedSessionSecret: result.includedSessionSecret,
          createdAt: result.createdAt,
          pruned: result.pruned,
          pruneErrors: result.pruneErrors,
        });
      } catch (err) {
        if (err instanceof NoDurableDatabaseError) {
          return res.status(409).json({ error: err.message });
        }
        // createSqliteBackup already deleted the bad copy; surface the real
        // reason (e.g. failed integrity_check) instead of a generic 500.
        return res.status(500).json({
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }),
  );

  app.put(
    "/api/admin/local-backups/retention",
    requireRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      if (resolveDbProvider() !== "sqlite") {
        return res.status(409).json({
          error:
            "In-app backups are only available on local (SQLite) installs.",
        });
      }
      const keepLast = (req.body as { keepLast?: unknown } | undefined)
        ?.keepLast;
      if (
        typeof keepLast !== "number" ||
        !Number.isInteger(keepLast) ||
        keepLast < BACKUP_RETENTION_MIN_KEEP_LAST ||
        keepLast > BACKUP_RETENTION_MAX_KEEP_LAST
      ) {
        return res.status(400).json({
          error: `keepLast must be an integer between ${BACKUP_RETENTION_MIN_KEEP_LAST} and ${BACKUP_RETENTION_MAX_KEEP_LAST}.`,
        });
      }
      const username =
        (req.user as { username?: string } | undefined)?.username ?? null;
      await saveBackupRetention(keepLast, username);
      res.json({ ok: true, retention: await loadBackupRetentionMeta() });
    }),
  );

  app.put(
    "/api/admin/local-backups/schedule",
    requireRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      if (resolveDbProvider() !== "sqlite") {
        return res.status(409).json({
          error:
            "In-app backups are only available on local (SQLite) installs.",
        });
      }
      const enabled = (req.body as { enabled?: unknown } | undefined)?.enabled;
      if (typeof enabled !== "boolean") {
        return res.status(400).json({ error: "enabled must be a boolean." });
      }
      const username =
        (req.user as { username?: string } | undefined)?.username ?? null;
      await saveBackupSchedule(enabled, username);
      res.json({ ok: true, schedule: await loadBackupScheduleMeta() });
    }),
  );

  app.delete(
    "/api/admin/local-backups/:name",
    requireRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      if (resolveDbProvider() !== "sqlite") {
        return res.status(409).json({
          error:
            "In-app backups are only available on local (SQLite) installs.",
        });
      }
      const name = String(req.params.name ?? "");
      // Fail fast on anything that even smells like a path. The real guard
      // is the listing check below, but rejecting separators keeps the error
      // honest ("not a backup name") instead of a confusing 404.
      if (!name || /[/\\]|\.\./.test(name)) {
        return res.status(400).json({ error: "Invalid backup name." });
      }
      const backupsDir = join(resolveDataDir(), "backups");
      // Only names the listing itself returns are deletable — this is the
      // path-traversal guard: we never join user input that isn't a known,
      // currently-existing backup entry.
      const entry = listLocalBackups(backupsDir).find((b) => b.name === name);
      if (!entry) {
        return res.status(404).json({ error: `No such backup: ${name}` });
      }
      const full = join(backupsDir, entry.name);
      try {
        if (entry.kind === "directory") {
          rmSync(full, { recursive: true, force: true });
        } else {
          rmSync(full, { force: true });
          // Legacy single-file backups may have a sidecar secret file.
          rmSync(`${full}.session-secret`, { force: true });
        }
      } catch (err) {
        return res.status(500).json({
          error: err instanceof Error ? err.message : String(err),
        });
      }
      res.json({ deleted: entry.name });
    }),
  );
}
