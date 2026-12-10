-- Rollback for 0011. Drops the use_theme column on conversion_jobs
-- and rolls audit_logs back to the 0010 set.
IF EXISTS (
  SELECT 1 FROM sys.default_constraints
  WHERE name = 'df_conversion_jobs_use_theme'
    AND parent_object_id = OBJECT_ID('conversion_jobs')
)
BEGIN
  ALTER TABLE [conversion_jobs] DROP CONSTRAINT [df_conversion_jobs_use_theme];
END
GO

IF COL_LENGTH('conversion_jobs', 'use_theme') IS NOT NULL
BEGIN
  ALTER TABLE [conversion_jobs] DROP COLUMN [use_theme];
END
GO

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
     'ai_suggestion_proposed','ai_suggestion_accepted','ai_suggestion_rejected'));
GO
