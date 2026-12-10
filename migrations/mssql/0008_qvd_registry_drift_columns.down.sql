-- Rollback for 0008. Drops the four drift-probe columns added to
-- qvd_source_registry and rolls audit_logs back to the 0007 set.
IF COL_LENGTH('qvd_source_registry', 'last_status') IS NOT NULL
BEGIN
  ALTER TABLE [qvd_source_registry] DROP COLUMN
    [last_status], [last_message], [last_checked_at], [last_duration_ms];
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
     'watcher_ingested','qvd_registry_changed','qvd_registry_validated'));
GO
