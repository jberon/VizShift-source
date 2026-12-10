-- 0049 down — drop the job_qvd_index lookup table.
--
-- Safe: the table is a derived index over conversion_report JSON. Dropping it
-- loses no source data; re-applying 0049 plus the boot-time backfill
-- (server/storage/jobQvdIndexSync.ts) reconstructs every row.
IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'job_qvd_index')
BEGIN
  DROP TABLE [job_qvd_index];
END
GO
