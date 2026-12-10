-- Rollback for 0012. Drops qvd_registry_rebind_suggestions.
IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'qvd_registry_rebind_suggestions')
BEGIN
  DROP TABLE [qvd_registry_rebind_suggestions];
END
GO
