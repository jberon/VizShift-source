-- 0055: add 'rest' to the QVD registry upstream-kind CHECK constraints
-- (registry + suggestions). Task #468.
--
-- REST/Web API extracts are a common Qlik QVD producer. A 'rest' registry
-- row lets an API-fed QVD bind to a live `Web.Contents` GET behind a URL
-- parameter — the same re-point mechanic database-fed QVDs get. GET-only
-- by application validation; header NAMES may be stored for guidance but
-- header VALUES never persist on the row.
--
-- Pattern: constraint swap re-stating the FULL kind list (same approach
-- as 0048's fabric_warehouse swap). Both tables mirror the same enum and
-- must stay in lock-step.

IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'chk_qsr_kind' AND parent_object_id = OBJECT_ID('qvd_source_registry'))
BEGIN
  ALTER TABLE [qvd_source_registry] DROP CONSTRAINT [chk_qsr_kind];
END
GO

ALTER TABLE [qvd_source_registry] ADD CONSTRAINT [chk_qsr_kind] CHECK ([upstream_kind] IN
  ('sql_server','fabric_warehouse','postgres','mysql','oracle','odbc','parquet','csv','rest'));
GO

IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'chk_qrs_kind' AND parent_object_id = OBJECT_ID('qvd_registry_suggestions'))
BEGIN
  ALTER TABLE [qvd_registry_suggestions] DROP CONSTRAINT [chk_qrs_kind];
END
GO

ALTER TABLE [qvd_registry_suggestions] ADD CONSTRAINT [chk_qrs_kind] CHECK ([upstream_kind] IN
  ('sql_server','fabric_warehouse','postgres','mysql','oracle','odbc','parquet','csv','rest'));
GO
