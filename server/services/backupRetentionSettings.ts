/**
 * Task #328 — Local backup retention setting ("keep the last N backups").
 *
 * Stored in `app_settings` under `localBackups.retention` so admins can
 * tune it from Settings without a redeploy. Mirrors the
 * visualFidelitySettings pattern (encrypted-blob persistence, safe
 * fallback to the default when nothing is configured / payload corrupt).
 *
 * The value only drives pruning that runs AFTER a successful "Back up
 * now" — it never deletes anything on its own schedule.
 */
import { storage } from "../storage";
import { decryptSecret, encryptSecret } from "./secretCrypto";

export const BACKUP_RETENTION_KEY = "localBackups.retention";

/** Sensible default: keep the ten newest backups. */
export const BACKUP_RETENTION_DEFAULT_KEEP_LAST = 10;
export const BACKUP_RETENTION_MIN_KEEP_LAST = 1;
export const BACKUP_RETENTION_MAX_KEEP_LAST = 200;

export interface BackupRetentionMeta {
  /** True when an admin has saved a custom value. */
  configured: boolean;
  keepLast: number;
  updatedAt: string | null;
  updatedBy: string | null;
}

function isValidKeepLast(n: unknown): n is number {
  return (
    typeof n === "number" &&
    Number.isInteger(n) &&
    n >= BACKUP_RETENTION_MIN_KEEP_LAST &&
    n <= BACKUP_RETENTION_MAX_KEEP_LAST
  );
}

export async function loadBackupRetentionMeta(): Promise<BackupRetentionMeta> {
  const row = await storage.getAppSetting(BACKUP_RETENTION_KEY);
  if (!row) {
    return {
      configured: false,
      keepLast: BACKUP_RETENTION_DEFAULT_KEEP_LAST,
      updatedAt: null,
      updatedBy: null,
    };
  }
  try {
    const json = JSON.parse(decryptSecret(row.value)) as { keepLast?: unknown };
    if (!isValidKeepLast(json.keepLast)) {
      return {
        configured: false,
        keepLast: BACKUP_RETENTION_DEFAULT_KEEP_LAST,
        updatedAt: row.updatedAt.toISOString(),
        updatedBy: row.updatedBy,
      };
    }
    return {
      configured: true,
      keepLast: json.keepLast,
      updatedAt: row.updatedAt.toISOString(),
      updatedBy: row.updatedBy,
    };
  } catch {
    return {
      configured: false,
      keepLast: BACKUP_RETENTION_DEFAULT_KEEP_LAST,
      updatedAt: row.updatedAt.toISOString(),
      updatedBy: row.updatedBy,
    };
  }
}

export async function saveBackupRetention(
  keepLast: number,
  updatedBy: string | null,
): Promise<void> {
  if (!isValidKeepLast(keepLast)) {
    throw new Error(
      `keepLast must be an integer between ${BACKUP_RETENTION_MIN_KEEP_LAST} and ${BACKUP_RETENTION_MAX_KEEP_LAST}`,
    );
  }
  await storage.setAppSetting(
    BACKUP_RETENTION_KEY,
    encryptSecret(JSON.stringify({ keepLast })),
    updatedBy,
  );
}
