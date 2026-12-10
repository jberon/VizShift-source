-- =====================================================================
-- Migration 0002 — Task #14: validation_rules.source discriminator
-- =====================================================================
-- Forward migration for any environment that was provisioned BEFORE the
-- `source` column landed in 0001_initial.sql. Fresh installs run 0001
-- first (which already creates the column + check + index) and this file
-- becomes a no-op via the IF-COL_LENGTH guard. Existing installs that
-- were stamped from the pre-source 0001 get the column, the CHECK
-- constraint, and the (job_id, source) index added in this single file.
--
-- All operations are idempotent. Safe to re-run.
-- =====================================================================

IF COL_LENGTH('validation_rules', 'source') IS NULL
BEGIN
  ALTER TABLE [validation_rules]
    ADD [source] NVARCHAR(20) NOT NULL
        CONSTRAINT [DF_validation_rules_source] DEFAULT 'manual';
END
GO

-- Add the CHECK constraint only if it isn't already there (0001 names it
-- `validation_rules_source_chk` — same name reused so this is a no-op
-- on fresh installs).
IF NOT EXISTS (
  SELECT 1
  FROM sys.check_constraints
  WHERE name = 'validation_rules_source_chk'
    AND parent_object_id = OBJECT_ID('validation_rules')
)
BEGIN
  ALTER TABLE [validation_rules]
    ADD CONSTRAINT [validation_rules_source_chk]
        CHECK ([source] IN ('auto','manual'));
END
GO

-- (job_id, source) covers the regenerate-by-source DELETE + the
-- aggregate stats SUM/COUNT in `getValidationSuiteAggregate`.
IF NOT EXISTS (
  SELECT 1 FROM sys.indexes
  WHERE name = 'validation_rules_job_source_idx'
    AND object_id = OBJECT_ID('validation_rules')
)
BEGIN
  CREATE INDEX [validation_rules_job_source_idx]
    ON [validation_rules]([job_id], [source]);
END
GO
