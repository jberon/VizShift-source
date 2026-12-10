-- 0013 — Fence worker writes to a specific claimed attempt.
ALTER TABLE conversion_jobs
  ADD COLUMN attempt_generation INTEGER NOT NULL DEFAULT 0;