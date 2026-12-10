-- =====================================================================
-- Migration 0013 — Measure naming convention + Display Folders (Task #59)
-- =====================================================================
-- Extends `audit_logs.action` with `measure_naming_updated` and
-- `measure_naming_cleared`. The convention itself lives in
-- `app_settings` under `measureNaming.config`, encrypted with the same
-- envelope used for the OpenAI key and OhioHealth theme — no new
-- table is needed. Per-job overrides live inside the existing
-- `conversion_jobs.conversion_report` JSON sidecar.
--
-- Mirrors the idempotent recreate pattern from migrations
-- 0003/0004/0005/0007/0008/0010/0011. Full enum list MUST stay in sync
-- with the union in `shared/schema.mssql.ts` (`AuditLogsTable.action`)
-- and the array in `shared/schema.ts` (`auditActionValues`).
--
-- Idempotent — safe to re-run.
-- =====================================================================

IF EXISTS (
  SELECT 1 FROM sys.check_constraints
  WHERE name = 'audit_logs_action_chk'
    AND parent_object_id = OBJECT_ID('audit_logs')
)
BEGIN
  ALTER TABLE [audit_logs] DROP CONSTRAINT [audit_logs_action_chk];
END
GO

ALTER TABLE [audit_logs]
  ADD CONSTRAINT [audit_logs_action_chk] CHECK ([action] IN
    ('file_uploaded','conversion_started','conversion_progress','conversion_completed',
     'conversion_failed','file_downloaded','file_deleted',
     'ai_credentials_updated','ai_credentials_cleared',
     'data_sources_discovered','validation_suite_generated','validation_suite_regenerated',
     'visuals_translated',
     'watcher_ingested','qvd_registry_changed','qvd_registry_validated',
     'qvd_registry_drift_detected',
     'ai_suggestion_proposed','ai_suggestion_accepted','ai_suggestion_rejected',
     'branding_theme_updated','branding_theme_cleared',
     'measure_naming_updated','measure_naming_cleared'));
GO
