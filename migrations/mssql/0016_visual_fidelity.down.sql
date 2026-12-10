-- Rollback for 0016. Drops the three visual-fidelity tables (children
-- first to avoid FK violations) and rolls audit_logs back to the 0015
-- set.
IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'visual_fidelity_pages')
BEGIN
  DROP TABLE [visual_fidelity_pages];
END
GO

IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'visual_fidelity_jobs')
BEGIN
  DROP TABLE [visual_fidelity_jobs];
END
GO

IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'visual_baselines')
BEGIN
  DROP TABLE [visual_baselines];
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
     'pbix_postprocess_completed','pbix_postprocess_failed'));
GO
