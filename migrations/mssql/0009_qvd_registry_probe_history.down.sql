-- Rollback for 0009. Drops the probe-history table.
IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'qvd_registry_probe_history')
BEGIN
  DROP TABLE [qvd_registry_probe_history];
END
GO
