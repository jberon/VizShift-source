-- 0050 — Task #400: per-basename fidelity counts on job_qvd_index.
--
-- `placeholder_count` (0049) denormalizes the OWNING REPORT's total
-- mFidelity.counts.placeholder — identical on every row of a job. That is
-- the right gate for the registry-impact requeue scan, but it cannot say
-- how many placeholder tables load THIS basename: summing it per file
-- would double-count jobs that placeholder several different QVDs.
--
-- These columns attribute mFidelity table rows to the basename itself
-- (matched on the qvdBasename each table row carries, which flows through
-- the same basenameOf as the indexed basenames):
--
--   qvd_table_count       — qvd-kind tables loading this basename (any fidelity)
--   qvd_real_count        — subset bound to a real source
--   qvd_placeholder_count — subset stamped placeholder ("what mapping unlocks")
--
-- Existing rows get the 0 default; the JOB_QVD_INDEX_BACKFILL_MARKER_KEY
-- bump to _v2 (server/storage/jobQvdIndexSync.ts) re-indexes every install's
-- history on next boot, stamping real values. Computed in
-- server/services/jobQvdIndex.ts (single source of truth, lockstep-guarded).
IF COL_LENGTH('job_qvd_index', 'qvd_table_count') IS NULL
BEGIN
  ALTER TABLE [job_qvd_index]
    ADD [qvd_table_count] INT NOT NULL CONSTRAINT [job_qvd_index_qtc_df] DEFAULT 0;
END
GO

IF COL_LENGTH('job_qvd_index', 'qvd_real_count') IS NULL
BEGIN
  ALTER TABLE [job_qvd_index]
    ADD [qvd_real_count] INT NOT NULL CONSTRAINT [job_qvd_index_qrc_df] DEFAULT 0;
END
GO

IF COL_LENGTH('job_qvd_index', 'qvd_placeholder_count') IS NULL
BEGIN
  ALTER TABLE [job_qvd_index]
    ADD [qvd_placeholder_count] INT NOT NULL CONSTRAINT [job_qvd_index_qpc_df] DEFAULT 0;
END
GO
