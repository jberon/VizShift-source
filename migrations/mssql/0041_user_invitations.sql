-- Task #279 — admin-managed one-time invite links + invite audit actions.
--
-- Two things land in this migration:
--   1. user_invitations — one row per invite link. Only the SHA-256 hash of
--      the raw token is stored (token_hash); the raw token is shown exactly
--      once to the creating admin. Status (pending/accepted/expired/revoked)
--      is derived at read time from the timestamp columns — never persisted.
--   2. audit_logs CHECK constraint — extended with `user_invited`,
--      `user_invite_accepted`, `user_invite_revoked` so the invite lifecycle
--      lands in the tamper-evident chain.
--
-- Idempotent under re-run.

IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'user_invitations')
BEGIN
  CREATE TABLE [user_invitations] (
    [id]                  UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
    -- SHA-256 hex of the raw invite token. Unique so a hash collision insert
    -- fails loudly instead of silently aliasing two invites.
    [token_hash]          CHAR(64)         NOT NULL
                          CONSTRAINT [user_invitations_token_hash_uq] UNIQUE,
    [role]                NVARCHAR(20)     NOT NULL
                          CONSTRAINT [user_invitations_role_chk] CHECK ([role] IN
                            ('admin','analyst','viewer')),
    [email]               NVARCHAR(255)    NULL,
    [department]          NVARCHAR(100)    NULL,
    -- ON DELETE NO ACTION + snapshot username: the invite record must
    -- survive the inviting admin's later deletion for HIPAA accountability.
    [invited_by_user_id]  UNIQUEIDENTIFIER NULL,
    [invited_by_username] NVARCHAR(255)    NULL,
    [created_at]          DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
    [expires_at]          DATETIME2(3)     NOT NULL,
    [accepted_at]         DATETIME2(3)     NULL,
    [accepted_by_user_id] UNIQUEIDENTIFIER NULL,
    [revoked_at]          DATETIME2(3)     NULL
  );
  CREATE INDEX [user_invitations_created_idx]
    ON [user_invitations]([created_at] DESC);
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
     'lineage_emitted','lineage_dispatch_failed',
     'measure_fidelity_settings_updated','measure_fidelity_run',
     'conversion_completed_unverified',
     'bucket_encryption_audit',
     'incremental_refresh_defaults_updated','incremental_refresh_defaults_cleared',
     'storage_mode_decisions_updated',
     'quota_exceeded','quota_set','quota_cleared','chargeback_emitted',
     'group_role_mapping_changed',
     'admin_created',
     'autopilot_advanced','autopilot_config_changed',
     'user_invited','user_invite_accepted','user_invite_revoked'));
GO
