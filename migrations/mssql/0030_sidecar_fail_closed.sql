-- Task #129 — sidecar fail-closed.
--
-- 1. Extend conversion_jobs_status_chk to allow `completed_unverified`,
--    the terminal status the worker stamps when a conversion finished
--    structurally but at least one configured sidecar fleet was DOWN
--    at completion time and the deployment is in fail-closed mode
--    (`SIDECAR_FAIL_CLOSED=true`, default in production).
--
-- 2. Extend audit_logs_action_chk with `conversion_completed_unverified`
--    so the worker can audit the fail-closed completion alongside the
--    normal `conversion_completed` row.
--
-- Idempotent under re-run; mirrors every prior CHECK-extension migration.

IF EXISTS (
  SELECT 1 FROM sys.check_constraints
  WHERE name = 'conversion_jobs_status_chk'
    AND parent_object_id = OBJECT_ID('conversion_jobs')
)
BEGIN
  ALTER TABLE [conversion_jobs] DROP CONSTRAINT [conversion_jobs_status_chk];
END
GO

ALTER TABLE [conversion_jobs]
  ADD CONSTRAINT [conversion_jobs_status_chk] CHECK ([status] IN
    ('pending','claimed','parsing','converting','generating',
     'completed','completed_unverified','failed'));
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
     'conversion_completed_unverified'));
GO
