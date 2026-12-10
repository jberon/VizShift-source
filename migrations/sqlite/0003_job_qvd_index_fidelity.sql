-- 0003 — Task #400: per-basename fidelity counts on job_qvd_index.
-- SQLite twin of migrations/mssql/0050_job_qvd_index_fidelity.sql (see that
-- file for the full rationale). `placeholder_count` is the whole report's
-- total (job-level requeue gate, Task #390) — these three columns attribute
-- fidelity to THIS basename so the supply-chain rollup can count what a
-- mapping actually unlocks without double-counting.
--
-- Existing rows get 0s here; the JOB_QVD_INDEX_BACKFILL_MARKER_KEY bump to
-- _v2 (server/storage/jobQvdIndexSync.ts) forces a full re-index on next
-- boot, which stamps real values. NOTE for a future regenerated baseline:
-- fold these columns into the CREATE TABLE and drop this file — sqlite has
-- no "ADD COLUMN IF NOT EXISTS", so re-running this against a baseline that
-- already carries the columns would fail (the schema_migrations ledger
-- prevents that today).
ALTER TABLE job_qvd_index ADD COLUMN qvd_table_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE job_qvd_index ADD COLUMN qvd_real_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE job_qvd_index ADD COLUMN qvd_placeholder_count INTEGER NOT NULL DEFAULT 0;
