-- 0048: add 'fabric_warehouse' to the QVD registry upstream-kind CHECK
-- constraints (registry + suggestions).
--
-- Microsoft Fabric Warehouse exposes a T-SQL (TDS) SQL endpoint, so the M
-- emitter binds it with the same `Sql.Database` connector as sql_server —
-- but the kind is stored distinctly so registry rows say what they actually
-- point at, the UI can show endpoint-specific guidance (Entra ID auth, no
-- SQL-auth probe), and future Fabric-specific behavior has a stable hook.
--
-- Pattern: forward-only constraint swap re-stating the FULL kind list
-- (same approach as 0044's audit-action constraint swap). Both tables
-- mirror the same enum and must stay in lock-step.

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
