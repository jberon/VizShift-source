-- Down for 0053 — Task #417 composite QVD identity.
--
-- Restoring UNIQUE(filename_pattern) requires that no two rows share a
-- pattern; if composite rows were created (same pattern, different pins),
-- this DOWN fails on index creation and the operator must consolidate
-- those rows first — silently dropping data is worse than a loud stop.
IF EXISTS (
  SELECT 1 FROM sys.indexes
  WHERE name = 'ux_qsr_identity' AND object_id = OBJECT_ID('qvd_source_registry')
)
BEGIN
  DROP INDEX [ux_qsr_identity] ON [qvd_source_registry];
END
GO

IF NOT EXISTS (
  SELECT 1 FROM sys.indexes
  WHERE name = 'ux_qsr_pattern' AND object_id = OBJECT_ID('qvd_source_registry')
)
BEGIN
  CREATE UNIQUE INDEX [ux_qsr_pattern] ON [qvd_source_registry]([filename_pattern]);
END
GO

IF COL_LENGTH('qvd_registry_suggestions', 'source_dir_path') IS NOT NULL
BEGIN
  ALTER TABLE [qvd_registry_suggestions] DROP COLUMN [source_dir_path];
END
GO

IF COL_LENGTH('qvd_source_registry', 'content_sha256') IS NOT NULL
BEGIN
  ALTER TABLE [qvd_source_registry] DROP COLUMN [content_sha256];
END
GO

IF COL_LENGTH('qvd_source_registry', 'source_dir_path') IS NOT NULL
BEGIN
  ALTER TABLE [qvd_source_registry] DROP COLUMN [source_dir_path];
END
GO
