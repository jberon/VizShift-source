import type {
  NotificationPreferences,
  InsertNotificationPreferences,
  ExportHistory,
  InsertExportHistory,
} from "@shared/schema";
import { sql } from "kysely";
import type { SqlBool } from "kysely";
import type { AppDatabase } from "../db";
import { returnAll, isMssql, sqlNowUtc } from "../db/sqlCompat";
import type { IStorage } from "./types";

function toNotificationPreferences(r: any): NotificationPreferences {
  return {
    id: r.id,
    userId: r.user_id,
    emailEnabled: r.email_enabled,
    emailAddress: r.email_address,
    notifyOnComplete: r.notify_on_complete,
    notifyOnFailed: r.notify_on_failed,
    notifyOnRiskAlert: r.notify_on_risk_alert,
    notifyOnCertification: r.notify_on_certification,
    slackWebhook: r.slack_webhook,
    slackEnabled: r.slack_enabled,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function notificationPreferencesInsert(p: InsertNotificationPreferences & { userId?: string }): any {
  const out: any = {};
  if (p.userId !== undefined) out.user_id = p.userId;
  if (p.emailEnabled !== undefined) out.email_enabled = p.emailEnabled;
  if (p.emailAddress !== undefined) out.email_address = p.emailAddress;
  if (p.notifyOnComplete !== undefined) out.notify_on_complete = p.notifyOnComplete;
  if (p.notifyOnFailed !== undefined) out.notify_on_failed = p.notifyOnFailed;
  if (p.notifyOnRiskAlert !== undefined) out.notify_on_risk_alert = p.notifyOnRiskAlert;
  if (p.notifyOnCertification !== undefined) out.notify_on_certification = p.notifyOnCertification;
  if (p.slackWebhook !== undefined) out.slack_webhook = p.slackWebhook;
  if (p.slackEnabled !== undefined) out.slack_enabled = p.slackEnabled;
  return out;
}

function toExportHistory(r: any): ExportHistory {
  return {
    id: r.id,
    jobId: r.job_id,
    exportType: r.export_type,
    fileName: r.file_name,
    fileSize: r.file_size,
    filePath: r.file_path,
    downloadCount: r.download_count,
    exportedBy: r.exported_by,
    ipAddress: r.ip_address,
    metadata: r.metadata ? JSON.parse(r.metadata) : null,
    createdAt: r.created_at,
    lastDownloadedAt: r.last_downloaded_at,
  };
}

function exportHistoryInsert(d: InsertExportHistory): any {
  return {
    job_id: d.jobId ?? null,
    export_type: d.exportType,
    file_name: d.fileName,
    file_size: d.fileSize ?? null,
    file_path: d.filePath ?? null,
    exported_by: d.exportedBy ?? null,
    ip_address: d.ipAddress ?? null,
    metadata:
      d.metadata === undefined || d.metadata === null
        ? null
        : JSON.stringify(d.metadata),
    last_downloaded_at: d.lastDownloadedAt ?? null,
  };
}

export function createAdminMethods(db: AppDatabase, getStorage: () => IStorage) {
  return {
    async getNotificationPreferences(userId: string): Promise<NotificationPreferences | undefined> {
      const row = await db
        .selectFrom("notification_preferences")
        .selectAll()
        .where("user_id", "=", userId)
        .executeTakeFirst();
      return row ? toNotificationPreferences(row) : undefined;
    },

    // Task #536: the owner arrives through a dedicated REQUIRED parameter —
    // never through the client-facing insert schema (whose `userId` is
    // z.never()). Routes derive it from the session/URL guard, so a row can
    // no longer be created without an owner or against someone else's id.
    async upsertNotificationPreferences(
      userId: string,
      prefs: InsertNotificationPreferences,
    ): Promise<NotificationPreferences> {
      const s = getStorage();
      const existing = await s.getNotificationPreferences(userId);
      if (existing) {
        const row = await db
          .updateTable("notification_preferences")
          .set({ ...notificationPreferencesInsert({ ...prefs, userId }), updated_at: new Date() })
          .where("user_id", "=", userId)
          .$call(returnAll)
          .executeTakeFirstOrThrow();
        return toNotificationPreferences(row);
      }
      const row = await db
        .insertInto("notification_preferences")
        .values(notificationPreferencesInsert({ ...prefs, userId }))
        .$call(returnAll)
        .executeTakeFirstOrThrow();
      return toNotificationPreferences(row);
    },

    async getExportHistory(opts?: {
      submittedBy?: string | null;
      scope?: import("../middleware/scope").ScopeContext | null;
    }): Promise<ExportHistory[]> {
      let query = db
        .selectFrom("export_history")
        .leftJoin("conversion_jobs", "conversion_jobs.id", "export_history.job_id")
        .selectAll("export_history")
        .orderBy("export_history.created_at", "desc");

      // A supplied owner marks a non-admin query. Matching through the
      // server-created conversion job excludes ownerless/legacy rows and
      // prevents the user-controlled exported_by field from granting access.
      if (opts?.submittedBy !== undefined) {
        if (!opts.submittedBy) {
          query = query.where(sql<SqlBool>`1=0`);
        } else {
          query = query.where("conversion_jobs.submitted_by", "=", opts.submittedBy);
        }
      }

      const scope = opts?.scope;
      if (scope && scope.role !== "admin") {
        const departments = scope.departmentAllowlist;
        const dataClasses = scope.dataClassAllowlist;
        if (departments !== null) {
          if (departments.length === 0) {
            query = query.where(sql<SqlBool>`1=0`);
          } else {
            query = query.where((eb) => eb.or([
              eb("conversion_jobs.department", "is", null),
              eb("conversion_jobs.department", "in", departments),
            ]));
          }
        }
        if (dataClasses !== null) {
          if (dataClasses.length === 0) {
            query = query.where(sql<SqlBool>`1=0`);
          } else {
            query = query.where("conversion_jobs.data_class", "in", dataClasses);
          }
        }
      }

      const rows = await query.execute();
      return rows.map(toExportHistory);
    },

    async getExportHistoryById(id: string): Promise<ExportHistory | undefined> {
      const row = await db
        .selectFrom("export_history")
        .selectAll()
        .where("id", "=", id)
        .executeTakeFirst();
      return row ? toExportHistory(row) : undefined;
    },

    async createExportHistory(data: InsertExportHistory): Promise<ExportHistory> {
      const row = await db
        .insertInto("export_history")
        .values(exportHistoryInsert(data))
        .$call(returnAll)
        .executeTakeFirstOrThrow();
      return toExportHistory(row);
    },

    async incrementExportDownloadCount(id: string): Promise<void> {
      await db
        .updateTable("export_history")
        .set({
          download_count: sql`download_count + 1` as any,
          last_downloaded_at: new Date(),
        })
        .where("id", "=", id)
        .execute();
    },

    async getAppSetting(key: string) {
      const row = await db
        .selectFrom("app_settings")
        .selectAll()
        .where("key", "=", key)
        .executeTakeFirst();
      if (!row) return undefined;
      return {
        key: row.key,
        value: row.value,
        updatedAt: new Date(row.updated_at as unknown as string | number | Date),
        updatedBy: row.updated_by,
      };
    },

    async setAppSetting(key: string, encryptedValue: string, updatedBy: string | null): Promise<void> {
      if (isMssql()) {
        // MERGE + HOLDLOCK makes the match-then-act atomic under concurrency.
        await sql`
          MERGE INTO app_settings WITH (HOLDLOCK) AS t
          USING (SELECT ${key} AS [key]) AS s ON t.[key] = s.[key]
          WHEN MATCHED THEN UPDATE SET
            value = ${encryptedValue},
            updated_by = ${updatedBy},
            updated_at = SYSDATETIMEOFFSET()
          WHEN NOT MATCHED THEN INSERT ([key], value, updated_by)
            VALUES (${key}, ${encryptedValue}, ${updatedBy});
        `.execute(db);
      } else {
        // SQLite native upsert; atomicity comes from the single writer.
        await sql`
          INSERT INTO app_settings (key, value, updated_by)
          VALUES (${key}, ${encryptedValue}, ${updatedBy})
          ON CONFLICT (key) DO UPDATE SET
            value = ${encryptedValue},
            updated_by = ${updatedBy},
            updated_at = ${sqlNowUtc()}
        `.execute(db);
      }
    },

    async createAppSettingIfAbsent(
      key: string,
      encryptedValue: string,
      updatedBy: string | null,
    ): Promise<boolean> {
      try {
        await db
          .insertInto("app_settings")
          .values({
            key,
            value: encryptedValue,
            updated_by: updatedBy,
          })
          .executeTakeFirstOrThrow();
        return true;
      } catch (err) {
        const error = err as {
          code?: unknown;
          number?: unknown;
          originalError?: { code?: unknown; number?: unknown };
        };
        if (isMssql()) {
          const number = Number(error.number ?? error.originalError?.number);
          if (number === 2601 || number === 2627) return false;
        } else {
          const code = String(error.code ?? error.originalError?.code ?? "");
          if (
            code === "SQLITE_CONSTRAINT_PRIMARYKEY" ||
            code === "SQLITE_CONSTRAINT_UNIQUE"
          ) {
            return false;
          }
        }
        throw err;
      }
    },

    async deleteAppSetting(key: string): Promise<boolean> {
      const result = await db.deleteFrom("app_settings").where("key", "=", key).execute();
      return result.some((r: any) => Number(r.numDeletedRows ?? 0) > 0);
    },

    async listAppSettingsWithPrefix(prefix: string) {
      const rows = await db
        .selectFrom("app_settings")
        .selectAll()
        .where("key", "like", `${prefix}%`)
        .execute();
      return rows.map((row) => ({
        key: row.key,
        value: row.value,
        updatedAt: new Date(row.updated_at as unknown as string | number | Date),
        updatedBy: row.updated_by,
      }));
    },
  };
}
