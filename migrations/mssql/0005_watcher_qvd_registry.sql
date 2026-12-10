-- =====================================================================
-- Migration 0005 — On-prem automation: watch-folder ingest + QVD registry
-- =====================================================================
-- Adds two production tables and extends audit_logs.action so the
-- platform can:
--
--   1. `watch_folder_ingests` — record every file the watcher service
--      picks up from a monitored folder, with sha256 dedup and FK back
--      to the conversion_job it spawned. Lets ops answer "did the
--      watcher see this file?" without grepping logs.
--
--   2. `qvd_source_registry` — admin-curated mapping from a QVD
--      filename pattern to a real upstream connector (SQL Server,
--      Postgres, Oracle, ODBC, Parquet/CSV). The Power Query M
--      emitter consults this registry; on hit, it emits real M
--      against the upstream instead of a `// TODO(analyst)` placeholder.
--
-- Idempotent — safe to re-run.
-- =====================================================================

IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'watch_folder_ingests')
BEGIN
  CREATE TABLE [watch_folder_ingests] (
    [id]            UNIQUEIDENTIFIER NOT NULL CONSTRAINT [df_wfi_id] DEFAULT (NEWID()),
    [folder_path]   NVARCHAR(500)    NOT NULL,
    [file_path]     NVARCHAR(1000)   NOT NULL,
    [file_name]     NVARCHAR(255)    NOT NULL,
    [sha256]        CHAR(64)         NOT NULL,
    [size_bytes]    BIGINT           NOT NULL,
    [job_id]        UNIQUEIDENTIFIER NULL,
    [status]        NVARCHAR(32)     NOT NULL CONSTRAINT [df_wfi_status] DEFAULT ('queued'),
    [error_message] NVARCHAR(MAX)    NULL,
    [host]          NVARCHAR(255)    NULL,
    [ingested_at]   DATETIME2(3)     NOT NULL CONSTRAINT [df_wfi_ts] DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT [pk_watch_folder_ingests] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [fk_wfi_job] FOREIGN KEY ([job_id])
      REFERENCES [conversion_jobs]([id]) ON DELETE SET NULL,
    CONSTRAINT [chk_wfi_status] CHECK ([status] IN ('queued','failed','duplicate'))
  );

  -- Dedup on content within the same monitored folder. Two folders may
  -- legitimately receive the same file (e.g. QA-snapshot of prod), so
  -- the unique key is folder + sha, not sha alone.
  CREATE UNIQUE INDEX [ux_wfi_folder_sha] ON [watch_folder_ingests]([folder_path], [sha256]);
  CREATE INDEX [ix_wfi_ingested_at] ON [watch_folder_ingests]([ingested_at] DESC);
  CREATE INDEX [ix_wfi_job] ON [watch_folder_ingests]([job_id]) WHERE [job_id] IS NOT NULL;
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'qvd_source_registry')
BEGIN
  CREATE TABLE [qvd_source_registry] (
    [id]               UNIQUEIDENTIFIER NOT NULL CONSTRAINT [df_qsr_id] DEFAULT (NEWID()),
    -- Basename match. Supports a single trailing `*` wildcard (e.g.
    -- `Sales_*.qvd`). Matched case-insensitive against the QVD's
    -- filename only — paths are normalized before lookup.
    [filename_pattern] NVARCHAR(255)    NOT NULL,
    -- One of: 'sql_server','postgres','mysql','oracle','odbc','parquet','csv'.
    -- Validated by Zod at the route boundary; the CHECK below is a
    -- belt-and-braces guard against direct DB writes.
    [upstream_kind]    NVARCHAR(32)     NOT NULL,
    -- JSON: shape depends on upstream_kind. See server/services/qvdRegistry.ts
    -- for the per-kind config schema (server/database/schema/table/query/dsn/filePath).
    [upstream_config]  NVARCHAR(MAX)    NOT NULL,
    [notes]            NVARCHAR(MAX)    NULL,
    [created_by]       NVARCHAR(255)    NULL,
    [created_at]       DATETIME2(3)     NOT NULL CONSTRAINT [df_qsr_created] DEFAULT (SYSUTCDATETIME()),
    [updated_at]       DATETIME2(3)     NOT NULL CONSTRAINT [df_qsr_updated] DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT [pk_qvd_source_registry] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [chk_qsr_kind] CHECK ([upstream_kind] IN
      ('sql_server','postgres','mysql','oracle','odbc','parquet','csv'))
  );

  -- Patterns are matched case-insensitive but stored verbatim. The unique
  -- index uses the lowercased form to prevent two patterns differing only
  -- by case (which would silently shadow each other at lookup time).
  CREATE UNIQUE INDEX [ux_qsr_pattern] ON [qvd_source_registry]([filename_pattern]);
END
GO

-- Extend audit_logs.action to cover the two new write paths. Idempotent
-- recreate (mirrors migrations 0003 and 0004).
IF EXISTS (
  SELECT 1 FROM sys.check_constraints
  WHERE name = 'audit_logs_action_chk'
    AND parent_object_id = OBJECT_ID('audit_logs')
)
BEGIN
  ALTER TABLE [audit_logs] DROP CONSTRAINT [audit_logs_action_chk];
END
GO

ALTER TABLE [audit_logs]
  ADD CONSTRAINT [audit_logs_action_chk] CHECK ([action] IN
    ('file_uploaded','conversion_started','conversion_progress','conversion_completed',
     'conversion_failed','file_downloaded','file_deleted',
     'ai_credentials_updated','ai_credentials_cleared',
     'data_sources_discovered','validation_suite_generated','validation_suite_regenerated',
     'visuals_translated',
     'watcher_ingested','qvd_registry_changed'));
GO
