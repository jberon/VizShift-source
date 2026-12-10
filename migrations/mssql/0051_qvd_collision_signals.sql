-- 0051 — Task #412: QVD name-collision signals.
--
-- Every rollup over job_qvd_index keys on basename_lower, which silently
-- merges two DIFFERENT files that happen to share a name. These columns keep
-- the evidence that tells them apart, WITHOUT changing row cardinality (all
-- existing rollups are untouched):
--
--   dir_paths      — JSON array of distinct directory parts this basename was
--                    referenced from in the job's load script. NULL when every
--                    reference was bare or the row predates the column.
--   content_sha256 — sha256 of the uploaded file's bytes, stamped ONLY on the
--                    scriptless standalone-.qvd fallback row (there the source
--                    hash IS the QVD's content; a QVW/QVF job's hash is the
--                    app file, so script rows stay NULL).
--   qvd_table_name — QVD header table name, same fallback-row-only rule; two
--                    same-named uploads with different hashes but the SAME
--                    table name read as a data refresh, not a collision.
--
-- qvd_collision_dismissals — one row per basename whose collision warning an
-- admin dismissed. `signature` fingerprints the dismissed evidence set; when
-- new evidence changes the signature, the warning resurfaces.
--
-- Rows stamped before this migration hold NULLs until the
-- JOB_QVD_INDEX_BACKFILL_MARKER_KEY bump to _v3 (server/storage/
-- jobQvdIndexSync.ts) re-indexes history on next boot.
IF COL_LENGTH('job_qvd_index', 'dir_paths') IS NULL
BEGIN
  ALTER TABLE [job_qvd_index] ADD [dir_paths] NVARCHAR(MAX) NULL;
END
GO

IF NOT EXISTS (
  SELECT 1 FROM sys.check_constraints WHERE name = 'job_qvd_index_dir_paths_json_chk'
)
BEGIN
  ALTER TABLE [job_qvd_index] ADD CONSTRAINT [job_qvd_index_dir_paths_json_chk]
    CHECK ([dir_paths] IS NULL OR ISJSON([dir_paths]) = 1);
END
GO

IF COL_LENGTH('job_qvd_index', 'content_sha256') IS NULL
BEGIN
  ALTER TABLE [job_qvd_index] ADD [content_sha256] NVARCHAR(64) NULL;
END
GO

IF COL_LENGTH('job_qvd_index', 'qvd_table_name') IS NULL
BEGIN
  ALTER TABLE [job_qvd_index] ADD [qvd_table_name] NVARCHAR(450) NULL;
END
GO

IF OBJECT_ID('qvd_collision_dismissals', 'U') IS NULL
BEGIN
  CREATE TABLE [qvd_collision_dismissals] (
    [basename_lower] NVARCHAR(450) NOT NULL CONSTRAINT [pk_qvd_collision_dismissals] PRIMARY KEY,
    [signature] NVARCHAR(64) NOT NULL,
    [dismissed_by] UNIQUEIDENTIFIER NULL,
    [note] NVARCHAR(1000) NULL,
    [dismissed_at] DATETIME2 NOT NULL CONSTRAINT [df_qcd_dismissed_at] DEFAULT SYSUTCDATETIME()
  );
END
GO
