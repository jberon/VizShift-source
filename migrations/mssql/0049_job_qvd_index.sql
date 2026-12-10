-- 0049 — Task #390: job_qvd_index — indexed QVD facts per conversion job.
--
-- Producer lookups (findJobsStoringQvds) and registry-impact scans
-- (findJobsAffectedByRegistryEntry) previously loaded EVERY terminal job's
-- conversion_report JSON and re-parsed load scripts per call. This table
-- captures the parsed facts once, at conversion_report write time:
--
--   relation='store' : basenames the job's load script STOREs INTO (*.qvd)
--   relation='ref'   : every QVD basename the script touches (LOAD or STORE);
--                      for standalone .qvd uploads with no load script, the
--                      uploaded file's own basename.
--
-- Rows are replaced wholesale inside the same transaction as each
-- conversion_report write (server/storage/jobQvdIndexSync.ts), so the index
-- can never drift from the report. placeholder_count denormalizes the owning
-- report's mFidelity.counts.placeholder so the impact scan's `placeholder > 0`
-- gate needs no JSON parse. Existing jobs are backfilled by a one-time boot
-- pass (runner cannot parse load scripts in SQL).
--
-- FK note (Task #253 contract): single ON DELETE CASCADE path from
-- conversion_jobs — no manual-cleanup entry needed in deleteConversionJobs.
IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'job_qvd_index')
BEGIN
  CREATE TABLE [job_qvd_index] (
    [id] UNIQUEIDENTIFIER NOT NULL CONSTRAINT [job_qvd_index_id_df] DEFAULT NEWID(),
    [job_id] UNIQUEIDENTIFIER NOT NULL,
    [relation] NVARCHAR(8) NOT NULL,
    [basename] NVARCHAR(450) NOT NULL,
    [basename_lower] NVARCHAR(450) NOT NULL,
    [ord] INT NOT NULL CONSTRAINT [job_qvd_index_ord_df] DEFAULT 0,
    [placeholder_count] INT NOT NULL CONSTRAINT [job_qvd_index_ph_df] DEFAULT 0,
    [created_at] DATETIME2(3) NOT NULL CONSTRAINT [job_qvd_index_created_df] DEFAULT SYSUTCDATETIME(),
    CONSTRAINT [job_qvd_index_pk] PRIMARY KEY ([id]),
    CONSTRAINT [job_qvd_index_relation_chk] CHECK ([relation] IN ('store','ref')),
    CONSTRAINT [job_qvd_index_job_fk] FOREIGN KEY ([job_id])
      REFERENCES [conversion_jobs]([id]) ON DELETE CASCADE,
    CONSTRAINT [job_qvd_index_job_rel_base_uq] UNIQUE ([job_id],[relation],[basename_lower])
  );
END
GO

-- Hot path: WHERE relation = ? AND basename_lower IN (...) joined to jobs.
IF NOT EXISTS (
  SELECT 1 FROM sys.indexes
  WHERE name = 'job_qvd_index_lookup_idx' AND object_id = OBJECT_ID('job_qvd_index')
)
BEGIN
  CREATE INDEX [job_qvd_index_lookup_idx]
    ON [job_qvd_index]([relation],[basename_lower]);
END
GO

-- Replace-by-job (delete all rows for a job) + FK cascade support.
IF NOT EXISTS (
  SELECT 1 FROM sys.indexes
  WHERE name = 'job_qvd_index_job_idx' AND object_id = OBJECT_ID('job_qvd_index')
)
BEGIN
  CREATE INDEX [job_qvd_index_job_idx] ON [job_qvd_index]([job_id]);
END
GO
