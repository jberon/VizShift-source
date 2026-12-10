-- Task #136 — per-org metering, quotas, and chargeback.
--
-- Three things land in this migration:
--   1. metering_events  — append-only counter rows (one per chokepoint
--      emission). org_id is the user/job's `department` field
--      normalized via `normalizeOrgId()` ("unassigned" when NULL on
--      the source row); period_ym is a precomputed 'YYYY-MM' string
--      so monthly rollups don't pay a CONVERT() cost on every scrape.
--   2. metering_quotas  — per-org per-kind monthly cap; PK
--      (org_id, event_kind). NULL = no quota; presence = enforced.
--   3. audit_logs CHECK constraint — extended with `quota_exceeded`
--      so the chokepoint enforcer can audit refusals through the
--      tamper-evident chain.
--
-- Idempotent under re-run.

IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'metering_events')
BEGIN
  CREATE TABLE [metering_events] (
    [id]            UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
    [org_id]        NVARCHAR(255)    NOT NULL,
    [event_kind]    NVARCHAR(40)     NOT NULL
                    CONSTRAINT [metering_events_kind_chk] CHECK ([event_kind] IN
                      ('ai_tokens_in','ai_tokens_out','ai_request',
                       'conversion_minutes','storage_bytes_written',
                       'sidecar_minutes')),
    [amount]        BIGINT           NOT NULL,
    [job_id]        UNIQUEIDENTIFIER NULL,
    [period_ym]     CHAR(7)          NOT NULL, -- 'YYYY-MM'
    [occurred_at]   DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
    [created_at]    DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME()
  );
  CREATE INDEX [metering_events_period_org_idx]
    ON [metering_events]([period_ym], [org_id], [event_kind]);
  CREATE INDEX [metering_events_org_occurred_idx]
    ON [metering_events]([org_id], [occurred_at] DESC);
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'metering_quotas')
BEGIN
  CREATE TABLE [metering_quotas] (
    [org_id]         NVARCHAR(255) NOT NULL,
    [event_kind]     NVARCHAR(40)  NOT NULL
                     CONSTRAINT [metering_quotas_kind_chk] CHECK ([event_kind] IN
                       ('ai_tokens_in','ai_tokens_out','ai_request',
                        'conversion_minutes','storage_bytes_written',
                        'sidecar_minutes')),
    [cap_per_month]  BIGINT        NOT NULL CHECK ([cap_per_month] >= 0),
    [updated_at]     DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    [updated_by]     NVARCHAR(255) NULL,
    CONSTRAINT [metering_quotas_pk] PRIMARY KEY ([org_id], [event_kind])
  );
END
GO

-- Extend audit_logs_action_chk with the new chokepoint action.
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
     'lineage_emitted','lineage_dispatch_failed',
     'measure_fidelity_settings_updated','measure_fidelity_run',
     'conversion_completed_unverified',
     'bucket_encryption_audit',
     'incremental_refresh_defaults_updated','incremental_refresh_defaults_cleared',
     'storage_mode_decisions_updated',
     'quota_exceeded'));
GO
