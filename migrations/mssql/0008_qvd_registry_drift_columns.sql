-- =====================================================================
-- Migration 0008 — Persist drift-probe results on qvd_source_registry
--                  + add `qvd_registry_drift_detected` audit action
-- =====================================================================
-- Task #37 (scheduled drift detection) runs the same probe nightly and
-- persists the latest result per row so the UI can show "checked Xh ago"
-- without re-probing, and so the scheduler can diff against the previous
-- run to detect newly-broken mappings. Without these columns the probe
-- output would have to live in memory only and a restart would silently
-- erase the drift baseline.
--
-- Idempotent — safe to re-run.
-- =====================================================================

IF NOT EXISTS (
  SELECT 1 FROM sys.columns
  WHERE object_id = OBJECT_ID('qvd_source_registry') AND name = 'last_status'
)
BEGIN
  ALTER TABLE [qvd_source_registry] ADD
    [last_status]       NVARCHAR(32)  NULL,
    [last_message]      NVARCHAR(MAX) NULL,
    [last_checked_at]   DATETIME2(3)  NULL,
    [last_duration_ms]  INT           NULL;
END
GO

-- Extend audit_logs.action with the new scheduled-drift action. Idempotent
-- recreate (mirrors migrations 0003 / 0004 / 0005 / 0007). The full enum
-- list below MUST stay in sync with `auditActionEnum` in
-- `shared/schema.ts` and the `AuditAction` union in
-- `shared/schema.mssql.ts`.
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
     'qvd_registry_drift_detected'));
GO
