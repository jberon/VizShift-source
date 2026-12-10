-- Down-migration for 0047: drop the sample-data provenance column.
-- The demo loader's remove/status predicate falls back to nothing —
-- remove sample data BEFORE downgrading, or reseed after re-upgrading.

IF EXISTS (
  SELECT 1 FROM sys.columns
  WHERE object_id = OBJECT_ID('conversion_jobs') AND name = 'is_sample_data'
)
BEGIN
  IF EXISTS (
    SELECT 1 FROM sys.default_constraints
    WHERE name = 'DF_conversion_jobs_is_sample_data'
      AND parent_object_id = OBJECT_ID('conversion_jobs')
  )
  BEGIN
    ALTER TABLE [conversion_jobs] DROP CONSTRAINT [DF_conversion_jobs_is_sample_data];
  END
  ALTER TABLE [conversion_jobs] DROP COLUMN [is_sample_data];
END
GO
