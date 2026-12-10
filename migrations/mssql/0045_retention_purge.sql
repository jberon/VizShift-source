-- Task #293 — PHI retention/purge policy.
--
-- 1. Adds conversion_jobs.blobs_purged_at (DATETIME2(3) NULL) — the
--    authoritative "blobs gone" marker set by the worker retention sweep
--    after it deletes the job's source/output blobs, envelope sidecars,
--    and child PHI artifacts (validated PBIX, visual-fidelity images)
--    from object storage. source_file_path is NOT NULL by design and is
--    a non-PHI UUID path, so it is retained; output_file_path and the
--    envelope_* mirror columns are nulled by the sweep instead.
--
-- 2. Extends the audit_logs CHECK constraint with one new machine-readable
--    action: retention_purged. Written once per purge batch by the worker
--    retention sweep (userId NULL, ip 'worker'); the purged job ids, blob
--    counts, failures and the active retention config travel in the
--    details JSON. Audit rows themselves are NEVER purged (7-year HIPAA
--    retention).
--
-- Idempotent under re-run.

IF NOT EXISTS (
  SELECT 1 FROM sys.columns
  WHERE object_id = OBJECT_ID('conversion_jobs') AND name = 'blobs_purged_at'
)
BEGIN
  ALTER TABLE [conversion_jobs] ADD [blobs_purged_at] DATETIME2(3) NULL;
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
     'user_invited','user_invite_accepted','user_invite_revoked',
     'governance_record_created','governance_record_updated','governance_record_deleted',
     'auth_settings_changed',
     'retention_purged'));
GO
