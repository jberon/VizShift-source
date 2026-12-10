ALTER TABLE [conversion_jobs]
  DROP CONSTRAINT [conversion_jobs_attempt_generation_df];
GO
ALTER TABLE [conversion_jobs]
  DROP COLUMN [attempt_generation];
GO