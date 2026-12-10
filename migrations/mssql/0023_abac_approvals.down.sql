-- Reverse of 0023_abac_approvals.sql.
-- Restores the 0022 audit-action set, drops the conversion_approvals table,
-- and drops the new columns from conversion_jobs / users.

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
     'phi_outbound_policy_changed'));
GO

IF OBJECT_ID('conversion_approvals', 'U') IS NOT NULL
BEGIN
  DROP TABLE [conversion_approvals];
END
GO

IF COL_LENGTH('conversion_jobs', 'approval_state') IS NOT NULL
BEGIN
  ALTER TABLE [conversion_jobs] DROP CONSTRAINT [CK_conversion_jobs_approval_state];
  ALTER TABLE [conversion_jobs] DROP CONSTRAINT [DF_conversion_jobs_approval_state];
  ALTER TABLE [conversion_jobs] DROP COLUMN [approval_state];
END
GO

IF COL_LENGTH('conversion_jobs', 'workspace_target') IS NOT NULL
BEGIN
  ALTER TABLE [conversion_jobs] DROP COLUMN [workspace_target];
END
GO

IF COL_LENGTH('conversion_jobs', 'data_class') IS NOT NULL
BEGIN
  ALTER TABLE [conversion_jobs] DROP CONSTRAINT [CK_conversion_jobs_data_class];
  ALTER TABLE [conversion_jobs] DROP CONSTRAINT [DF_conversion_jobs_data_class];
  ALTER TABLE [conversion_jobs] DROP COLUMN [data_class];
END
GO

IF COL_LENGTH('users', 'data_class_allowlist') IS NOT NULL
BEGIN
  ALTER TABLE [users] DROP COLUMN [data_class_allowlist];
END
GO

IF COL_LENGTH('users', 'department_allowlist') IS NOT NULL
BEGIN
  ALTER TABLE [users] DROP COLUMN [department_allowlist];
END
GO
