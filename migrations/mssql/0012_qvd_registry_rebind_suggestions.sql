-- =====================================================================
-- Migration 0012 — QVD registry rebind suggestions (Task #58)
-- =====================================================================
-- When the drift detector marks a registry row `table_missing`, we
-- query the upstream's information schema for similarly-named tables
-- on the same server/schema and propose them as one-click rebinds.
--
-- One row per (registry_id, candidate). The unique index dedups so the
-- same suggestion isn't proposed twice when the next nightly probe
-- still sees the row broken. Cascade-delete with the registry entry so
-- a row admins remove doesn't leave orphan suggestions behind.
--
-- Idempotent — safe to re-run.
-- =====================================================================

IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'qvd_registry_rebind_suggestions')
BEGIN
  CREATE TABLE [qvd_registry_rebind_suggestions] (
    [id]                UNIQUEIDENTIFIER NOT NULL CONSTRAINT [df_qrrs_id] DEFAULT (NEWID()),
    [registry_id]       UNIQUEIDENTIFIER NOT NULL,
    -- Candidate upstream identifier we'd swap into upstream_config.table.
    [candidate_schema]  NVARCHAR(255)    NULL,
    [candidate_table]   NVARCHAR(255)    NOT NULL,
    -- Heuristic confidence — see server/services/rebindSuggester.ts
    -- for the score → confidence mapping.
    [confidence]        NVARCHAR(10)     NOT NULL CONSTRAINT [df_qrrs_conf] DEFAULT ('medium'),
    -- 0-100 raw similarity score (Levenshtein + rename-pattern bonus).
    [score]             INT              NOT NULL,
    -- Short human-readable reason: 'rename_pattern_v2', 'levenshtein',
    -- 'year_suffix', etc. Surfaced verbatim in the rebind dialog.
    [reason]            NVARCHAR(255)    NULL,
    -- sha256(`${registry_id}:${schema}:${table}`) — used by the unique
    -- index to keep one suggestion per candidate per registry row.
    [signature]         CHAR(64)         NOT NULL,
    [status]            NVARCHAR(16)     NOT NULL CONSTRAINT [df_qrrs_status] DEFAULT ('pending'),
    [reviewed_by]       NVARCHAR(255)    NULL,
    [reviewed_at]       DATETIME2(3)     NULL,
    [created_at]        DATETIME2(3)     NOT NULL CONSTRAINT [df_qrrs_created] DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT [pk_qvd_registry_rebind_suggestions] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [chk_qrrs_conf] CHECK ([confidence] IN ('high','medium','low')),
    CONSTRAINT [chk_qrrs_status] CHECK ([status] IN ('pending','accepted','dismissed')),
    CONSTRAINT [fk_qrrs_registry] FOREIGN KEY ([registry_id])
      REFERENCES [qvd_source_registry]([id]) ON DELETE CASCADE
  );

  CREATE UNIQUE INDEX [ux_qrrs_signature] ON [qvd_registry_rebind_suggestions]([signature]);
  CREATE INDEX [ix_qrrs_registry_status] ON [qvd_registry_rebind_suggestions]([registry_id], [status]);
  CREATE INDEX [ix_qrrs_status_created] ON [qvd_registry_rebind_suggestions]([status], [created_at] DESC);
END
GO
