-- Sample-data provenance column (Settings → Sample data).
--
-- The demo-data loader previously identified its jobs by a compound
-- predicate: tag 'sample-data' AND submittedBy 'Sample Data Loader'.
-- Both halves are client-suppliable at CREATE time (POST /api/jobs
-- accepts submittedBy from the upload form), so a deliberately crafted
-- customer upload could match the predicate and be deleted by
-- "Remove sample data". This column is the unforgeable replacement:
-- written only by the server-side loader, never accepted from any API
-- input path (upload/PATCH build their column sets explicitly).
--
-- Backfill: rows carrying BOTH legacy markers are flagged. Only installs
-- that seeded demo data before this migration have such rows; the loader
-- and this column ship in the same release, so in practice that means
-- development boxes, not customer sites.
--
-- Idempotent under re-run.

IF NOT EXISTS (
  SELECT 1 FROM sys.columns
  WHERE object_id = OBJECT_ID('conversion_jobs') AND name = 'is_sample_data'
)
BEGIN
  ALTER TABLE [conversion_jobs]
    ADD [is_sample_data] BIT NOT NULL
    CONSTRAINT [DF_conversion_jobs_is_sample_data] DEFAULT 0;
END
GO

UPDATE [conversion_jobs]
SET [is_sample_data] = 1
WHERE [submitted_by] = 'Sample Data Loader'
  AND [tags] LIKE '%"sample-data"%'
  AND [is_sample_data] = 0;
GO
