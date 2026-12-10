-- Rollback for 0006. Drops the qvd_registry_suggestions table.
IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'qvd_registry_suggestions')
BEGIN
  DROP TABLE [qvd_registry_suggestions];
END
GO
