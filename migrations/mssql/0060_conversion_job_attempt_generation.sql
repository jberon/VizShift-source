-- 0060 — Fence worker writes to a specific claimed attempt.
ALTER TABLE [conversion_jobs]
  ADD [attempt_generation] BIGINT NOT NULL
    CONSTRAINT [conversion_jobs_attempt_generation_df] DEFAULT 0;
GO