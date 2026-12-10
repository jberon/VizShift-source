-- Task #77 — ABAC, departmental scoping & approval workflow.
-- Closes assessment gap G9.
--
-- 1. Extend `conversion_jobs` with `data_class`, `workspace_target`,
--    `approval_state`. Backfilled idempotently to (`phi`, NULL, `draft`)
--    so the migration is non-breaking for the ~thousands of in-flight rows.
-- 2. Extend `users` with two JSON allowlists (`department_allowlist`,
--    `data_class_allowlist`). NULL = no restriction (admin-equivalent
--    scope). Populated from SSO claims on each sign-in.
-- 3. New `conversion_approvals` history table — one row per state
--    transition, carrying the named approver + free-text reason.
-- 4. Extend `audit_logs_action_chk` with `conversion_submitted`,
--    `conversion_approved`, `conversion_rejected`, `abac_scope_denied`,
--    `user_scope_updated`.

-- -- 1. conversion_jobs columns ------------------------------------------------
IF COL_LENGTH('conversion_jobs', 'data_class') IS NULL
BEGIN
  ALTER TABLE [conversion_jobs]
    ADD [data_class] NVARCHAR(32) NOT NULL
        CONSTRAINT [DF_conversion_jobs_data_class] DEFAULT 'phi'
        CONSTRAINT [CK_conversion_jobs_data_class]
          CHECK ([data_class] IN ('deidentified','limited_dataset','phi'));
END
GO

IF COL_LENGTH('conversion_jobs', 'workspace_target') IS NULL
BEGIN
  ALTER TABLE [conversion_jobs]
    ADD [workspace_target] NVARCHAR(256) NULL;
END
GO

IF COL_LENGTH('conversion_jobs', 'approval_state') IS NULL
BEGIN
  ALTER TABLE [conversion_jobs]
    ADD [approval_state] NVARCHAR(32) NOT NULL
        CONSTRAINT [DF_conversion_jobs_approval_state] DEFAULT 'draft'
        CONSTRAINT [CK_conversion_jobs_approval_state]
          CHECK ([approval_state] IN ('draft','submitted','reviewed','approved','rejected'));
END
GO

-- Backfill existing rows (DEFAULTs only fire on INSERT, not on ALTER for
-- pre-existing rows — be explicit so the column is fully populated).
UPDATE [conversion_jobs] SET [data_class] = 'phi'
  WHERE [data_class] IS NULL OR LTRIM(RTRIM([data_class])) = '';
UPDATE [conversion_jobs] SET [approval_state] = 'draft'
  WHERE [approval_state] IS NULL OR LTRIM(RTRIM([approval_state])) = '';
GO

-- -- 2. users allowlist columns ------------------------------------------------
IF COL_LENGTH('users', 'department_allowlist') IS NULL
BEGIN
  ALTER TABLE [users] ADD [department_allowlist] NVARCHAR(MAX) NULL;
END
GO

IF COL_LENGTH('users', 'data_class_allowlist') IS NULL
BEGIN
  ALTER TABLE [users] ADD [data_class_allowlist] NVARCHAR(MAX) NULL;
END
GO

-- -- 3. conversion_approvals --------------------------------------------------
IF OBJECT_ID('conversion_approvals', 'U') IS NULL
BEGIN
  CREATE TABLE [conversion_approvals] (
    -- id / job_id / actor_user_id are UNIQUEIDENTIFIER to match the PKs they
    -- reference (conversion_jobs.id, users.id) — the referenced columns are
    -- UNIQUEIDENTIFIER, so an NVARCHAR FK column is rejected as a type mismatch.
    [id]              UNIQUEIDENTIFIER NOT NULL
                        CONSTRAINT [DF_conversion_approvals_id] DEFAULT (NEWID())
                        CONSTRAINT [PK_conversion_approvals] PRIMARY KEY,
    [job_id]          UNIQUEIDENTIFIER NOT NULL,
    [from_state]      NVARCHAR(32) NOT NULL,
    [to_state]        NVARCHAR(32) NOT NULL,
    [actor_user_id]   UNIQUEIDENTIFIER NULL,
    [actor_username]  NVARCHAR(256) NULL,
    [reason]          NVARCHAR(MAX) NULL,
    [created_at]      DATETIME2 NOT NULL CONSTRAINT [DF_conversion_approvals_created_at] DEFAULT SYSUTCDATETIME(),
    CONSTRAINT [FK_conversion_approvals_job_id]
      FOREIGN KEY ([job_id]) REFERENCES [conversion_jobs]([id]) ON DELETE CASCADE,
    -- NO ACTION on the actor FK because SQL Server refuses multiple cascade
    -- paths (`users` already cascades into other tables). The actor row is
    -- preserved as a historical audit pointer; if the underlying user is
    -- deleted, deletion is blocked until the operator NULLs the column out.
    CONSTRAINT [FK_conversion_approvals_actor_user_id]
      FOREIGN KEY ([actor_user_id]) REFERENCES [users]([id]),
    CONSTRAINT [CK_conversion_approvals_from_state]
      CHECK ([from_state] IN ('draft','submitted','reviewed','approved','rejected')),
    CONSTRAINT [CK_conversion_approvals_to_state]
      CHECK ([to_state] IN ('draft','submitted','reviewed','approved','rejected'))
  );

  CREATE INDEX [IX_conversion_approvals_job_id]
    ON [conversion_approvals]([job_id], [created_at] DESC);
END
GO

-- -- 4. extend audit_logs_action_chk -------------------------------------------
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
     'conversion_submitted','conversion_approved','conversion_rejected',
     'abac_scope_denied','user_scope_updated'));
GO
