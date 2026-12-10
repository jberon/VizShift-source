-- Rollback for 0005. Drops watch_folder_ingests + qvd_source_registry
-- tables and rolls audit_logs.action back to the 0004 set.
IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'watch_folder_ingests')
BEGIN
  DROP TABLE [watch_folder_ingests];
END
GO

IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'qvd_source_registry')
BEGIN
  DROP TABLE [qvd_source_registry];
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
     'visuals_translated'));
GO
