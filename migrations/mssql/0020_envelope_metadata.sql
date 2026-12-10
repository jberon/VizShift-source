-- Task #73 — Application-layer envelope encryption for PHI blobs.
--
-- Adds envelope-encryption metadata columns to `conversion_jobs` and
-- `visual_baselines`. The sidecar `.env.json` next to the on-disk
-- ciphertext is the operational source of truth for decrypt; these
-- columns are mirror copies for audit / visibility / rotation
-- reporting (so an admin can SELECT count(*) ... GROUP BY kek_version).
--
-- Also extends `audit_logs_action_chk` with the new envelope actions.

-- conversion_jobs ---------------------------------------------------------

IF COL_LENGTH('conversion_jobs', 'envelope_kek_provider') IS NULL
BEGIN
  ALTER TABLE [conversion_jobs] ADD [envelope_kek_provider] NVARCHAR(32) NULL;
END
GO

IF COL_LENGTH('conversion_jobs', 'envelope_kek_version') IS NULL
BEGIN
  ALTER TABLE [conversion_jobs] ADD [envelope_kek_version] NVARCHAR(64) NULL;
END
GO

IF COL_LENGTH('conversion_jobs', 'envelope_iv') IS NULL
BEGIN
  ALTER TABLE [conversion_jobs] ADD [envelope_iv] NVARCHAR(32) NULL;
END
GO

IF COL_LENGTH('conversion_jobs', 'envelope_auth_tag') IS NULL
BEGIN
  ALTER TABLE [conversion_jobs] ADD [envelope_auth_tag] NVARCHAR(32) NULL;
END
GO

IF COL_LENGTH('conversion_jobs', 'envelope_wrapped_dek') IS NULL
BEGIN
  -- Base64 of the wrapped DEK. For LocalKekProvider this is ~76 chars
  -- (12-byte iv + 16-byte tag + 32-byte ciphertext). For Azure RSA-OAEP
  -- wrapping it can be ~360 chars. NVARCHAR(1024) leaves headroom.
  ALTER TABLE [conversion_jobs] ADD [envelope_wrapped_dek] NVARCHAR(1024) NULL;
END
GO

IF COL_LENGTH('conversion_jobs', 'envelope_plain_size_bytes') IS NULL
BEGIN
  ALTER TABLE [conversion_jobs] ADD [envelope_plain_size_bytes] BIGINT NULL;
END
GO

-- visual_baselines (PNG baseline images may also contain PHI when the
-- Qlik chart renders patient identifiers). Same envelope columns.

IF OBJECT_ID('visual_baselines', 'U') IS NOT NULL
BEGIN
  IF COL_LENGTH('visual_baselines', 'envelope_kek_provider') IS NULL
    ALTER TABLE [visual_baselines] ADD [envelope_kek_provider] NVARCHAR(32) NULL;
END
GO

IF OBJECT_ID('visual_baselines', 'U') IS NOT NULL
BEGIN
  IF COL_LENGTH('visual_baselines', 'envelope_kek_version') IS NULL
    ALTER TABLE [visual_baselines] ADD [envelope_kek_version] NVARCHAR(64) NULL;
END
GO

IF OBJECT_ID('visual_baselines', 'U') IS NOT NULL
BEGIN
  IF COL_LENGTH('visual_baselines', 'envelope_wrapped_dek') IS NULL
    ALTER TABLE [visual_baselines] ADD [envelope_wrapped_dek] NVARCHAR(1024) NULL;
END
GO

-- Audit-log enum extension --------------------------------------------------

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
     'kek_rotation_failed'));
GO
