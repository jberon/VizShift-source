-- Task #291 — least-privilege RBAC + audit trail for governance routes.
--
-- Extends the audit_logs CHECK constraint with three new machine-readable
-- actions covering every governance/analysis-record mutation in
-- server/routes/analysis.ts and server/routes/dataSources.ts:
--   governance_record_created / governance_record_updated /
--   governance_record_deleted
-- The record type (validation_rule, section_access_rule, rls_mapping,
-- load_script, data_source, ...) travels in the details JSON, keeping the
-- action vocabulary bounded while every mutation still lands in the
-- tamper-evident chain.
--
-- Idempotent under re-run.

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
     'user_invited','user_invite_accepted','user_invite_revoked',
     'governance_record_created','governance_record_updated','governance_record_deleted'));
GO
