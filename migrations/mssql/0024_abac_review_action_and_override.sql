-- Migration 0024 — Task #77 review-cycle hardening.
--
-- Two follow-on changes the validator surfaced after 0023 landed:
--
--   1. Add `conversion_reviewed` to `audit_logs_action_chk` so the
--      submitted → reviewed transition can carry forensic weight on
--      the SHA-256-chained audit log (was previously only persisted
--      in `conversion_approvals` history; the validator flagged the
--      missing audit row as a HIPAA accountability gap).
--
--   2. Add `users.scope_overridden` (BIT, default 0) so a manual
--      admin scope edit becomes a *durable* override that survives
--      the next SSO sign-in, instead of being silently overwritten
--      by `provisionUserFromOidc`. Set to 1 by the admin PATCH
--      handler; checked by both OIDC + SAML strategies; admins clear
--      the flag to re-enable SSO sync. Companion columns capture
--      who/when set the override for forensic reconstruction.
--
-- Idempotent (every ALTER is wrapped in an existence guard).
SET XACT_ABORT ON;
SET NOCOUNT ON;

-- 1. Drop + recreate the audit_logs check constraint with conversion_reviewed.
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
     'abac_scope_denied','user_scope_updated'));
GO

-- 2. users.scope_overridden + scope_override_set_at + scope_override_set_by.
IF COL_LENGTH('users', 'scope_overridden') IS NULL
BEGIN
  ALTER TABLE [users] ADD [scope_overridden] BIT NOT NULL CONSTRAINT [DF_users_scope_overridden] DEFAULT (0);
END
GO

IF COL_LENGTH('users', 'scope_override_set_at') IS NULL
BEGIN
  ALTER TABLE [users] ADD [scope_override_set_at] DATETIME2 NULL;
END
GO

IF COL_LENGTH('users', 'scope_override_set_by') IS NULL
BEGIN
  ALTER TABLE [users] ADD [scope_override_set_by] NVARCHAR(255) NULL;
END
GO
