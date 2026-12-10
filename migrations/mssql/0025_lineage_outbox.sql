-- Migration 0025 — Task #78 OpenLineage exporter outbox.
--
-- Adds `lineage_dispatch_outbox` (one row per attempted RunEvent) and
-- extends `audit_logs_action_chk` with `lineage_emitted` +
-- `lineage_dispatch_failed` so the dispatcher's best-effort writes are
-- carried by the same SHA-256 audit chain that already covers every
-- other governance action.
--
-- Idempotent (CREATE TABLE wrapped in OBJECT_ID guard; the constraint
-- swap drops + recreates the check constraint).
SET XACT_ABORT ON;
SET NOCOUNT ON;

IF OBJECT_ID('lineage_dispatch_outbox') IS NULL
BEGIN
  CREATE TABLE [lineage_dispatch_outbox] (
    [id] UNIQUEIDENTIFIER NOT NULL CONSTRAINT [DF_lineage_dispatch_outbox_id] DEFAULT (NEWID()),
    [run_id] NVARCHAR(255) NOT NULL,
    [job_id] UNIQUEIDENTIFIER NULL,
    [provider] NVARCHAR(64) NOT NULL,
    [payload] NVARCHAR(MAX) NOT NULL,
    [status] NVARCHAR(32) NOT NULL CONSTRAINT [DF_lineage_dispatch_outbox_status] DEFAULT ('pending'),
    [attempts] INT NOT NULL CONSTRAINT [DF_lineage_dispatch_outbox_attempts] DEFAULT (0),
    [last_error] NVARCHAR(MAX) NULL,
    [created_at] DATETIME2 NOT NULL CONSTRAINT [DF_lineage_dispatch_outbox_created_at] DEFAULT (SYSUTCDATETIME()),
    [dispatched_at] DATETIME2 NULL,
    CONSTRAINT [PK_lineage_dispatch_outbox] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [lineage_dispatch_outbox_status_chk]
      CHECK ([status] IN ('pending','dispatched','failed')),
    CONSTRAINT [FK_lineage_dispatch_outbox_job_id] FOREIGN KEY ([job_id])
      REFERENCES [conversion_jobs] ([id]) ON DELETE NO ACTION
  );
  CREATE INDEX [IX_lineage_dispatch_outbox_status_created_at]
    ON [lineage_dispatch_outbox] ([status], [created_at]);
  CREATE INDEX [IX_lineage_dispatch_outbox_run_id_provider]
    ON [lineage_dispatch_outbox] ([run_id], [provider]);
END
GO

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
     'watcher_ingested','qvd_registry_changed','qvd_registry_validated',
     'qvd_registry_drift_detected',
     'ai_suggestion_proposed','ai_suggestion_accepted','ai_suggestion_rejected',
     'branding_theme_updated','branding_theme_cleared',
     'measure_naming_updated','measure_naming_cleared',
     'ad_domain_updated','ad_domain_cleared','section_access_translated',
     'pbix_postprocess_enqueued','pbix_postprocess_claimed',
     'pbix_postprocess_completed','pbix_postprocess_failed',
     'visual_baseline_uploaded','visual_baseline_cleared',
     'visual_fidelity_enqueued','visual_fidelity_claimed',
     'visual_fidelity_completed','visual_fidelity_failed',
     'visual_fidelity_threshold_updated',
     'conversion_requeued','conversion_requeue_evaluated',
     'migration_forward_only_approved',
     'blob_encrypted','blob_decrypt_failed','blob_backfill_encrypted',
     'kek_rotation_started','kek_rotation_progress','kek_rotation_completed',
     'kek_rotation_failed',
     'secret_rotated',
     'ai_outbound_blocked','ai_outbound_redacted','ai_outbound_consented',
     'phi_outbound_policy_changed',
     'conversion_submitted','conversion_reviewed','conversion_approved','conversion_rejected',
     'abac_scope_denied','user_scope_updated',
     'lineage_emitted','lineage_dispatch_failed'));
GO
