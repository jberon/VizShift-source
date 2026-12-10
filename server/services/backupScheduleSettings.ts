/**
 * Task #330 — Automatic local-backup schedule setting.
 *
 * Two small pieces of state, both in `app_settings` (same encrypted-blob
 * pattern as backupRetentionSettings):
 *
 *   - `localBackups.schedule`   — { enabled } (daily automatic backups,
 *     OFF by default; admins flip it from the Settings card).
 *   - `localBackups.autoStatus` — the outcome of the most recent automatic
 *     backup attempt (success or failure), so the Settings card can surface
 *     failures instead of them dying silently in server logs.
 *
 * Like retention, this only matters on sqlite installs; the scheduler
 * itself checks the provider and no-ops honestly on MSSQL.
 */
import { storage } from "../storage";
import { decryptSecret, encryptSecret } from "./secretCrypto";

export const BACKUP_SCHEDULE_KEY = "localBackups.schedule";
export const BACKUP_AUTO_STATUS_KEY = "localBackups.autoStatus";

export interface BackupScheduleMeta {
  /** True when an admin has saved a value (vs. the off-by-default). */
  configured: boolean;
  /** Daily automatic backups on/off. Default: off. */
  enabled: boolean;
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface AutoBackupStatus {
  /** ISO timestamp of the attempt. */
  at: string;
  ok: boolean;
  /** Present when ok === false. */
  error?: string;
  /** Present when ok === true. */
  backupDir?: string;
  prunedCount?: number;
}

export async function loadBackupScheduleMeta(): Promise<BackupScheduleMeta> {
  const row = await storage.getAppSetting(BACKUP_SCHEDULE_KEY);
  if (!row) {
    return { configured: false, enabled: false, updatedAt: null, updatedBy: null };
  }
  try {
    const json = JSON.parse(decryptSecret(row.value)) as { enabled?: unknown };
    if (typeof json.enabled !== "boolean") {
      return {
        configured: false,
        enabled: false,
        updatedAt: row.updatedAt.toISOString(),
        updatedBy: row.updatedBy,
      };
    }
    return {
      configured: true,
      enabled: json.enabled,
      updatedAt: row.updatedAt.toISOString(),
      updatedBy: row.updatedBy,
    };
  } catch {
    // Corrupt payload → fall back to the safe default (off), never throw.
    return {
      configured: false,
      enabled: false,
      updatedAt: row.updatedAt.toISOString(),
      updatedBy: row.updatedBy,
    };
  }
}

export async function saveBackupSchedule(
  enabled: boolean,
  updatedBy: string | null,
): Promise<void> {
  if (typeof enabled !== "boolean") {
    throw new Error("enabled must be a boolean");
  }
  await storage.setAppSetting(
    BACKUP_SCHEDULE_KEY,
    encryptSecret(JSON.stringify({ enabled })),
    updatedBy,
  );
}

export async function loadAutoBackupStatus(): Promise<AutoBackupStatus | null> {
  const row = await storage.getAppSetting(BACKUP_AUTO_STATUS_KEY);
  if (!row) return null;
  try {
    const json = JSON.parse(decryptSecret(row.value)) as AutoBackupStatus;
    if (typeof json?.at !== "string" || typeof json?.ok !== "boolean") return null;
    return json;
  } catch {
    return null;
  }
}

export async function recordAutoBackupStatus(
  status: AutoBackupStatus,
): Promise<void> {
  await storage.setAppSetting(
    BACKUP_AUTO_STATUS_KEY,
    encryptSecret(JSON.stringify(status)),
    "localBackupScheduler",
  );
}
