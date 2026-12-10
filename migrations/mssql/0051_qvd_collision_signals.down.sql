-- Down for 0051 — Task #412 QVD name-collision signals.
IF OBJECT_ID('qvd_collision_dismissals', 'U') IS NOT NULL
BEGIN
  DROP TABLE [qvd_collision_dismissals];
END
GO

IF EXISTS (
  SELECT 1 FROM sys.check_constraints WHERE name = 'job_qvd_index_dir_paths_json_chk'
)
BEGIN
  ALTER TABLE [job_qvd_index] DROP CONSTRAINT [job_qvd_index_dir_paths_json_chk];
END
GO

IF COL_LENGTH('job_qvd_index', 'dir_paths') IS NOT NULL
BEGIN
  ALTER TABLE [job_qvd_index] DROP COLUMN [dir_paths];
END
GO

IF COL_LENGTH('job_qvd_index', 'content_sha256') IS NOT NULL
BEGIN
  ALTER TABLE [job_qvd_index] DROP COLUMN [content_sha256];
END
GO

IF COL_LENGTH('job_qvd_index', 'qvd_table_name') IS NOT NULL
BEGIN
  ALTER TABLE [job_qvd_index] DROP COLUMN [qvd_table_name];
END
GO
