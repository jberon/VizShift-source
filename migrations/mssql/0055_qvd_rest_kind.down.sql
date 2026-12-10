-- 0055 down: restore the eight-kind CHECK constraints. Rows using the
-- 'rest' kind are DELETED first — the tightened constraint cannot admit
-- them, and silently rewriting them to another kind would misrepresent
-- what the mapping points at.

DELETE FROM [qvd_registry_suggestions] WHERE [upstream_kind] = 'rest';
DELETE FROM [qvd_source_registry] WHERE [upstream_kind] = 'rest';
GO

IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'chk_qsr_kind' AND parent_object_id = OBJECT_ID('qvd_source_registry'))
BEGIN
  ALTER TABLE [qvd_source_registry] DROP CONSTRAINT [chk_qsr_kind];
END
GO

ALTER TABLE [qvd_source_registry] ADD CONSTRAINT [chk_qsr_kind] CHECK ([upstream_kind] IN
  ('sql_server','fabric_warehouse','postgres','mysql','oracle','odbc','parquet','csv'));
GO

IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'chk_qrs_kind' AND parent_object_id = OBJECT_ID('qvd_registry_suggestions'))
BEGIN
  ALTER TABLE [qvd_registry_suggestions] DROP CONSTRAINT [chk_qrs_kind];
END
GO

ALTER TABLE [qvd_registry_suggestions] ADD CONSTRAINT [chk_qrs_kind] CHECK ([upstream_kind] IN
  ('sql_server','fabric_warehouse','postgres','mysql','oracle','odbc','parquet','csv'));
GO
