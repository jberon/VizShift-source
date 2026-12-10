-- Rollback for 0002. Drops the source-discriminator index, CHECK
-- constraint, default constraint, and column. Note: rolling back
-- will fail if the column has been backfilled with non-default
-- values from validation_results — that is intentional, the
-- operator should snapshot first.
IF EXISTS (
  SELECT 1 FROM sys.indexes
  WHERE name = 'validation_rules_job_source_idx'
    AND object_id = OBJECT_ID('validation_rules')
)
BEGIN
  DROP INDEX [validation_rules_job_source_idx] ON [validation_rules];
END
GO

IF EXISTS (
  SELECT 1 FROM sys.check_constraints
  WHERE name = 'validation_rules_source_chk'
    AND parent_object_id = OBJECT_ID('validation_rules')
)
BEGIN
  ALTER TABLE [validation_rules] DROP CONSTRAINT [validation_rules_source_chk];
END
GO

-- The default constraint's NAME depends on provenance:
--   * Legacy installs (provisioned before `source` existed in 0001)
--     ran this migration's forward script, which names it
--     [DF_validation_rules_source].
--   * Fresh installs get the column from 0001_initial.sql, whose
--     INLINE `DEFAULT 'manual'` produces a SYSTEM-generated name
--     (e.g. DF__validatio__sourc__3B40CD36) — so a literal-name drop
--     silently no-ops and the DROP COLUMN below fails with error 5074
--     ("The object ... is dependent on column 'source'"). Proven on
--     real SQL Server 2022 during the full down-chain verification
--     (2026-08-21). Look the actual name up and drop whichever
--     constraint is bound to the column.
DECLARE @df sysname, @sql nvarchar(400);
SELECT @df = dc.name
FROM sys.default_constraints dc
JOIN sys.columns c
  ON c.object_id = dc.parent_object_id
 AND c.column_id = dc.parent_column_id
WHERE dc.parent_object_id = OBJECT_ID('validation_rules')
  AND c.name = 'source';
IF @df IS NOT NULL
BEGIN
  SET @sql = N'ALTER TABLE [validation_rules] DROP CONSTRAINT ' + QUOTENAME(@df) + N';';
  EXEC sp_executesql @sql;
END
GO

IF COL_LENGTH('validation_rules', 'source') IS NOT NULL
BEGIN
  ALTER TABLE [validation_rules] DROP COLUMN [source];
END
GO
