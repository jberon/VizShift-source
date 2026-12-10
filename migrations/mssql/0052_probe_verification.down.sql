-- Down for 0052 — drop the probe-verification columns.
IF COL_LENGTH('qvd_registry_probe_history', 'verification') IS NOT NULL
BEGIN
  ALTER TABLE [qvd_registry_probe_history] DROP COLUMN [verification];
END
GO

IF COL_LENGTH('qvd_source_registry', 'last_verification') IS NOT NULL
BEGIN
  ALTER TABLE [qvd_source_registry] DROP COLUMN [last_verification];
END
GO
