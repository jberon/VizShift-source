-- 0050 down — drop the per-basename fidelity columns.
--
-- Safe: derived values recomputed from conversion_report JSON by the
-- boot-time backfill after re-applying 0050 (marker _v2).
IF COL_LENGTH('job_qvd_index', 'qvd_table_count') IS NOT NULL
BEGIN
  ALTER TABLE [job_qvd_index] DROP CONSTRAINT [job_qvd_index_qtc_df];
  ALTER TABLE [job_qvd_index] DROP COLUMN [qvd_table_count];
END
GO

IF COL_LENGTH('job_qvd_index', 'qvd_real_count') IS NOT NULL
BEGIN
  ALTER TABLE [job_qvd_index] DROP CONSTRAINT [job_qvd_index_qrc_df];
  ALTER TABLE [job_qvd_index] DROP COLUMN [qvd_real_count];
END
GO

IF COL_LENGTH('job_qvd_index', 'qvd_placeholder_count') IS NOT NULL
BEGIN
  ALTER TABLE [job_qvd_index] DROP CONSTRAINT [job_qvd_index_qpc_df];
  ALTER TABLE [job_qvd_index] DROP COLUMN [qvd_placeholder_count];
END
GO
