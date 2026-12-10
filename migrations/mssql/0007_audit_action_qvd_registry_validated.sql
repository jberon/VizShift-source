-- =====================================================================
-- Migration 0007 — Extend audit_logs.action with qvd_registry_validated
-- =====================================================================
-- Task #32 (registry drift detector) adds a new admin endpoint
-- `POST /api/admin/qvd-registry/validate` which audits as
-- `qvd_registry_validated`. Without this migration, every validate call
-- would fail the existing `audit_logs_action_chk` CHECK constraint and
-- surface as a 500 to the admin.
--
-- Idempotent recreate (mirrors migrations 0003 / 0004 / 0005). The full
-- enum list below MUST stay in sync with the union in
-- `shared/schema.mssql.ts` (`AuditAction`) and the array in
-- `shared/schema.ts` (`auditActionEnum`).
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
     'watcher_ingested','qvd_registry_changed','qvd_registry_validated'));
GO
