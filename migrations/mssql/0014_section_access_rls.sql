-- =====================================================================
-- Migration 0014 — Section Access → RLS edge cases (Task #60)
-- =====================================================================
-- Extends `audit_logs.action` with the three new actions emitted by
-- the RLS translator + AD-domain admin route:
--
--   ad_domain_updated         -- admin saved/updated the AD domain config
--   ad_domain_cleared         -- admin reverted to the OhioHealth default
--   section_access_translated -- worker stamped the conversion report
--                                with translator results (per-job tally)
--
-- The AD domain config itself lives in `app_settings` under
-- `adDomain.config`, encrypted with the same envelope used for the
-- OpenAI key / theme / measure-naming convention — no new table is
-- needed. Per-job translation results ride on the existing
-- `conversion_jobs.conversion_report` JSON sidecar.
--
-- Mirrors the idempotent recreate pattern from migrations
-- 0003/0004/0005/0007/0008/0010/0011/0013. Full enum list MUST stay
-- in sync with the union in `shared/schema.mssql.ts`
-- (`AuditLogsTable.action`) and the array in `shared/schema.ts`
-- (`auditActionValues`).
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
     'measure_naming_updated','measure_naming_cleared',
     'ad_domain_updated','ad_domain_cleared','section_access_translated'));
GO
