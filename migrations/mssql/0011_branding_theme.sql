-- =====================================================================
-- Migration 0011 — OhioHealth Power BI theme auto-apply (Task #56)
-- =====================================================================
-- (1) Adds `use_theme BIT NOT NULL DEFAULT 1` to `conversion_jobs` so
--     analysts can opt out of OhioHealth branding for one-off jobs
--     (default ON). The PBIX emitter consults this flag before injecting
--     `Report/StaticResources/SharedResources/BaseThemes/<name>.json`.
--
-- (2) Extends `audit_logs.action` with `branding_theme_updated` and
--     `branding_theme_cleared`. Mirrors the idempotent recreate pattern
--     from migrations 0003/0004/0005/0007/0008/0010. Full enum list MUST
--     stay in sync with the union in `shared/schema.mssql.ts`
--     (`AuditLogsTable.action`) and the array in `shared/schema.ts`
--     (`auditActionValues`).
--
-- Idempotent — safe to re-run.
-- =====================================================================

IF NOT EXISTS (
  SELECT 1 FROM sys.columns
  WHERE object_id = OBJECT_ID('conversion_jobs') AND name = 'use_theme'
)
BEGIN
  ALTER TABLE [conversion_jobs]
    ADD [use_theme] BIT NOT NULL CONSTRAINT [df_conversion_jobs_use_theme] DEFAULT (1);
END
GO

-- ─── Extend audit_logs.action with the two new branding-theme actions ──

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
     'branding_theme_updated','branding_theme_cleared'));
GO
