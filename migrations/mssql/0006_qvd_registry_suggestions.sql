-- =====================================================================
-- Migration 0006 — QVD registry auto-suggestions
-- =====================================================================
-- Adds the `qvd_registry_suggestions` table which the worker populates
-- after every conversion. Each row is a *candidate* registry mapping
-- mined from the parsed Qlik load script (a STORE statement paired
-- with the LOAD/SQL SELECT that produced its data). Admins review
-- pending suggestions in the new "Suggestions" tab on
-- `/admin/qvd-registry` and either Accept (promotes into
-- `qvd_source_registry`), Edit (opens the existing form pre-filled),
-- or Dismiss (suppresses the same signature forever).
--
-- Idempotent — safe to re-run.
-- =====================================================================

IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'qvd_registry_suggestions')
BEGIN
  CREATE TABLE [qvd_registry_suggestions] (
    [id]               UNIQUEIDENTIFIER NOT NULL CONSTRAINT [df_qrs_id] DEFAULT (NEWID()),
    -- Candidate basename pattern (e.g. `Sales_*.qvd` or `Sales_2024.qvd`).
    [filename_pattern] NVARCHAR(255)    NOT NULL,
    -- Same enum as qvd_source_registry; CHECK below mirrors it.
    [upstream_kind]    NVARCHAR(32)     NOT NULL,
    -- JSON: shape depends on upstream_kind (server/database/schema/table/...).
    [upstream_config]  NVARCHAR(MAX)    NOT NULL,
    -- The conversion_job whose script produced this candidate. Set NULL
    -- on job delete so suggestion history survives job purges.
    [source_job_id]    UNIQUEIDENTIFIER NULL,
    -- 1-based line number of the STORE statement inside the load script.
    [source_line]      INT              NULL,
    -- 'high' | 'medium' | 'low' — see qvdSuggestionMiner.scoreCandidate.
    [confidence]       NVARCHAR(10)     NOT NULL CONSTRAINT [df_qrs_conf] DEFAULT ('medium'),
    -- sha256 hex of normalized (pattern + kind + sorted key cfg fields).
    -- Used for dedup against existing registry rows AND prior suggestions.
    [signature]        CHAR(64)         NOT NULL,
    -- 'pending' on insert; 'accepted' or 'dismissed' once an admin acts.
    [status]           NVARCHAR(16)     NOT NULL CONSTRAINT [df_qrs_status] DEFAULT ('pending'),
    [reviewed_by]      NVARCHAR(255)    NULL,
    [reviewed_at]      DATETIME2(3)     NULL,
    [created_at]       DATETIME2(3)     NOT NULL CONSTRAINT [df_qrs_created] DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT [pk_qvd_registry_suggestions] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [chk_qrs_kind] CHECK ([upstream_kind] IN
      ('sql_server','postgres','mysql','oracle','odbc','parquet','csv')),
    CONSTRAINT [chk_qrs_conf] CHECK ([confidence] IN ('high','medium','low')),
    CONSTRAINT [chk_qrs_status] CHECK ([status] IN ('pending','accepted','dismissed')),
    CONSTRAINT [fk_qrs_job] FOREIGN KEY ([source_job_id])
      REFERENCES [conversion_jobs]([id]) ON DELETE SET NULL
  );

  -- One row per signature regardless of state. The miner consults this
  -- index to skip candidates whose signature is already pending,
  -- accepted, or dismissed — preventing the inbox from filling up with
  -- duplicates as the same script gets re-converted.
  CREATE UNIQUE INDEX [ux_qrs_signature] ON [qvd_registry_suggestions]([signature]);
  CREATE INDEX [ix_qrs_status_created] ON [qvd_registry_suggestions]([status], [created_at] DESC);
END
GO
