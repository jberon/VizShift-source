-- Migration 0028 (Task #86): measured-fidelity scaffolding.
-- Adds `measure_fidelity_samples` so the future per-measure data-sample
-- comparator (Qlik hypercube vs PBIX XMLA) has a place to land. The
-- comparator itself soft-depends on the IR rewrite (`Task #ce-pbix-rewrite`)
-- per task-86.md; this table ships now so schema lands ahead of the
-- comparator and analysts can begin manually populating samples for
-- spot-check audits in the meantime.
--
-- Per-app capture allowlist is recorded in the existing `app_settings`
-- table under the `qlik_baseline_app_allowlist` key (comma-separated
-- Qlik app IDs; empty/missing = all apps captured). No schema change
-- needed for that.

CREATE TABLE [measure_fidelity_samples] (
  [id] UNIQUEIDENTIFIER NOT NULL CONSTRAINT [df_mfs_id] DEFAULT (NEWID()),
  [job_id] UNIQUEIDENTIFIER NOT NULL,
  [measure_name] NVARCHAR(256) NOT NULL,
  [dimension_signature] NVARCHAR(1024) NOT NULL,
  [qlik_value] FLOAT NULL,
  [pbix_value] FLOAT NULL,
  [match_pct] FLOAT NULL,
  [status] NVARCHAR(32) NOT NULL CONSTRAINT [df_mfs_status] DEFAULT (N'pending'),
  [error_message] NVARCHAR(2048) NULL,
  [captured_at] DATETIME2(3) NOT NULL CONSTRAINT [df_mfs_captured_at] DEFAULT (SYSUTCDATETIME()),
  CONSTRAINT [pk_measure_fidelity_samples] PRIMARY KEY ([id]),
  CONSTRAINT [fk_mfs_job] FOREIGN KEY ([job_id])
    REFERENCES [conversion_jobs]([id]) ON DELETE CASCADE,
  CONSTRAINT [chk_mfs_status] CHECK ([status] IN
    (N'pending', N'matched', N'mismatched', N'qlik_error', N'pbix_error', N'manual'))
);
GO

CREATE INDEX [ix_mfs_job_id] ON [measure_fidelity_samples] ([job_id]);
GO
CREATE INDEX [ix_mfs_status] ON [measure_fidelity_samples] ([status]);
GO
