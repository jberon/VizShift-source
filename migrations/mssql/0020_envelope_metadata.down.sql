-- Reverse of 0020 — drop envelope columns and restore the prior
-- audit_logs_action_chk enum (the 0019 set).

IF COL_LENGTH('conversion_jobs', 'envelope_kek_provider') IS NOT NULL
  ALTER TABLE [conversion_jobs] DROP COLUMN [envelope_kek_provider];
GO

IF COL_LENGTH('conversion_jobs', 'envelope_kek_version') IS NOT NULL
  ALTER TABLE [conversion_jobs] DROP COLUMN [envelope_kek_version];
GO

IF COL_LENGTH('conversion_jobs', 'envelope_iv') IS NOT NULL
  ALTER TABLE [conversion_jobs] DROP COLUMN [envelope_iv];
GO

IF COL_LENGTH('conversion_jobs', 'envelope_auth_tag') IS NOT NULL
  ALTER TABLE [conversion_jobs] DROP COLUMN [envelope_auth_tag];
GO

IF COL_LENGTH('conversion_jobs', 'envelope_wrapped_dek') IS NOT NULL
  ALTER TABLE [conversion_jobs] DROP COLUMN [envelope_wrapped_dek];
GO

IF COL_LENGTH('conversion_jobs', 'envelope_plain_size_bytes') IS NOT NULL
  ALTER TABLE [conversion_jobs] DROP COLUMN [envelope_plain_size_bytes];
GO

IF OBJECT_ID('visual_baselines', 'U') IS NOT NULL
  AND COL_LENGTH('visual_baselines', 'envelope_kek_provider') IS NOT NULL
  ALTER TABLE [visual_baselines] DROP COLUMN [envelope_kek_provider];
GO

IF OBJECT_ID('visual_baselines', 'U') IS NOT NULL
  AND COL_LENGTH('visual_baselines', 'envelope_kek_version') IS NOT NULL
  ALTER TABLE [visual_baselines] DROP COLUMN [envelope_kek_version];
GO

IF OBJECT_ID('visual_baselines', 'U') IS NOT NULL
  AND COL_LENGTH('visual_baselines', 'envelope_wrapped_dek') IS NOT NULL
  ALTER TABLE [visual_baselines] DROP COLUMN [envelope_wrapped_dek];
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
     'migration_forward_only_approved'));
GO
