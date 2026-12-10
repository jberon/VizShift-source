-- =====================================================================
-- Migration 0015 — Windows PBIX postprocess sidecar (Task #61)
-- =====================================================================
-- Adds the `pbix_postprocess_jobs` queue table consumed by the
-- standalone Windows sidecar (Tabular Editor + pbi-tools) that opens
-- each generated PBIX in Power BI Desktop, runs a refresh against the
-- configured test source, and validates measures compile. Result is
-- streamed back via the postprocess HTTPS API and surfaced as a badge
-- on the conversion report.
--
-- Best-effort: a sidecar outage MUST NOT wedge the conversion
-- pipeline. Worker enqueue is wrapped in try/catch and falls through
-- to a warn log. Sidecar polls; nothing pushes.
--
-- Status enum (string column with CHECK constraint, mirrors the
-- pattern used by `conversion_jobs.status` and matches
-- `PbixPostprocessStatus` in shared/schema.ts):
--
--   pending                  -- queued by worker, waiting for sidecar
--   running                  -- claimed by sidecar, in flight
--   passed                   -- opened, refreshed, measures compiled
--   refresh_failed           -- Desktop opened but refresh threw
--   measure_compile_failed   -- Desktop opened but a measure won't compile
--   desktop_open_failed      -- Desktop refused to open the PBIX
--   sidecar_error            -- agent-side infra failure (network, etc.)
--
-- Idempotent — safe to re-run.
-- =====================================================================

IF NOT EXISTS (
  SELECT 1 FROM sys.tables WHERE name = 'pbix_postprocess_jobs'
)
BEGIN
  CREATE TABLE [pbix_postprocess_jobs] (
    [id]                 UNIQUEIDENTIFIER NOT NULL CONSTRAINT [df_ppj_id]         DEFAULT NEWID() PRIMARY KEY,
    [job_id]             UNIQUEIDENTIFIER NOT NULL,
    [status]             NVARCHAR(40)     NOT NULL CONSTRAINT [df_ppj_status]     DEFAULT 'pending',
    [output_file_path]   NVARCHAR(1024)   NOT NULL,
    [output_file_name]   NVARCHAR(512)    NOT NULL,
    [worker_id]          NVARCHAR(255)    NULL,
    [claimed_at]         DATETIME2        NULL,
    [completed_at]       DATETIME2        NULL,
    [error_message]      NVARCHAR(MAX)    NULL,
    [validated_pbix_path] NVARCHAR(1024)  NULL,
    [postprocess_log]    NVARCHAR(MAX)    NULL,
    [details]            NVARCHAR(MAX)    NULL,  -- JSON: refresh duration, measure counts, etc.
    [attempts]           INT              NOT NULL CONSTRAINT [df_ppj_attempts]   DEFAULT 0,
    [created_at]         DATETIME2        NOT NULL CONSTRAINT [df_ppj_created_at] DEFAULT SYSUTCDATETIME(),
    CONSTRAINT [fk_ppj_job_id] FOREIGN KEY ([job_id])
      REFERENCES [conversion_jobs]([id]) ON DELETE CASCADE,
    CONSTRAINT [pbix_postprocess_jobs_status_chk] CHECK ([status] IN
      ('pending','running','passed','refresh_failed',
       'measure_compile_failed','desktop_open_failed','sidecar_error'))
  );
  -- One postprocess row per conversion job. Re-runs (`enqueuePbixPostprocessJob`)
  -- mutate the existing row back to `pending` instead of inserting a
  -- second one — see server/storage/pbixPostprocess.ts. This unique
  -- constraint is the backstop that prevents two concurrent enqueues
  -- (e.g. worker double-fire) from racing duplicate rows past the
  -- `SELECT … existing` short-circuit.
  CREATE UNIQUE INDEX [ux_ppj_job_id] ON [pbix_postprocess_jobs] ([job_id]);
  CREATE INDEX [ix_ppj_status]   ON [pbix_postprocess_jobs] ([status]);
  -- Claim path: cheap "next pending" lookup ordered by created_at.
  CREATE INDEX [ix_ppj_pending]  ON [pbix_postprocess_jobs] ([status], [created_at])
    WHERE [status] = 'pending';
END
GO

-- Extend audit_logs.action with the four new sidecar actions. Keep the
-- full enum list in sync with `auditActionValues` in shared/schema.ts
-- and the union in shared/schema.mssql.ts.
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
