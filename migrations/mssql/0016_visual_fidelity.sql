-- =====================================================================
-- Migration 0016 — Visual fidelity smoke test (Task #62)
-- =====================================================================
-- Adds three queue-pattern tables that capture per-page visual diffs
-- between the original Qlik dashboard and the generated Power BI PBIX:
--
--   visual_baselines        — one row per Qlik sheet/page screenshot
--                             (captured on upload via REST best-effort
--                             OR uploaded manually by the analyst).
--   visual_fidelity_jobs    — outer queue, mirrors pbix_postprocess.
--                             Polled by the Windows render sidecar.
--   visual_fidelity_pages   — per-page render + diff result. One row
--                             per Power BI page produced by the
--                             sidecar; SSIM + pixel-block scores.
--
-- Best-effort throughout — sidecar/render/diff failures degrade
-- gracefully and never wedge the conversion.
-- =====================================================================

-- 1) Per-Qlik-sheet baseline screenshots ------------------------------
IF NOT EXISTS (
  SELECT 1 FROM sys.tables WHERE name = 'visual_baselines'
)
BEGIN
  CREATE TABLE [visual_baselines] (
    [id]              UNIQUEIDENTIFIER NOT NULL CONSTRAINT [df_vb_id]         DEFAULT NEWID() PRIMARY KEY,
    [job_id]          UNIQUEIDENTIFIER NOT NULL,
    [sheet_id]        NVARCHAR(255)    NOT NULL,
    [sheet_name]      NVARCHAR(512)    NOT NULL,
    [image_object_key] NVARCHAR(1024)  NOT NULL,
    [width]           INT              NULL,
    [height]          INT              NULL,
    [source]          NVARCHAR(40)     NOT NULL CONSTRAINT [df_vb_source]    DEFAULT 'manual',
    [captured_at]     DATETIME2        NOT NULL CONSTRAINT [df_vb_captured]  DEFAULT SYSUTCDATETIME(),
    CONSTRAINT [fk_vb_job_id] FOREIGN KEY ([job_id])
      REFERENCES [conversion_jobs]([id]) ON DELETE CASCADE,
    CONSTRAINT [visual_baselines_source_chk] CHECK ([source] IN
      ('qlik_rest','manual','unavailable'))
  );
  -- One baseline row per (job, sheet). Re-uploading replaces by
  -- DELETE-then-INSERT inside the storage layer; the unique index is
  -- the backstop against accidental duplicates from concurrent uploads.
  CREATE UNIQUE INDEX [ux_vb_job_sheet] ON [visual_baselines] ([job_id], [sheet_id]);
END
GO

-- 2) Outer queue ------------------------------------------------------
IF NOT EXISTS (
  SELECT 1 FROM sys.tables WHERE name = 'visual_fidelity_jobs'
)
BEGIN
  CREATE TABLE [visual_fidelity_jobs] (
    [id]               UNIQUEIDENTIFIER NOT NULL CONSTRAINT [df_vfj_id]        DEFAULT NEWID() PRIMARY KEY,
    [job_id]           UNIQUEIDENTIFIER NOT NULL,
    [status]           NVARCHAR(40)     NOT NULL CONSTRAINT [df_vfj_status]    DEFAULT 'pending',
    [output_file_path] NVARCHAR(1024)   NOT NULL,
    [output_file_name] NVARCHAR(512)    NOT NULL,
    [worker_id]        NVARCHAR(255)    NULL,
    [claimed_at]       DATETIME2        NULL,
    [completed_at]     DATETIME2        NULL,
    [error_message]    NVARCHAR(MAX)    NULL,
    [pages_total]      INT              NULL,
    [pages_passed]     INT              NULL,
    [pages_review]     INT              NULL,
    [render_log]       NVARCHAR(MAX)    NULL,
    [details]          NVARCHAR(MAX)    NULL,  -- JSON: render duration, threshold, etc.
    [attempts]         INT              NOT NULL CONSTRAINT [df_vfj_attempts]  DEFAULT 0,
    [created_at]       DATETIME2        NOT NULL CONSTRAINT [df_vfj_created_at] DEFAULT SYSUTCDATETIME(),
    CONSTRAINT [fk_vfj_job_id] FOREIGN KEY ([job_id])
      REFERENCES [conversion_jobs]([id]) ON DELETE CASCADE,
    CONSTRAINT [visual_fidelity_jobs_status_chk] CHECK ([status] IN
      ('pending','running','passed','partial','render_failed',
       'sidecar_error','no_baseline'))
  );
  -- One row per conversion job — re-runs reset back to pending in the
  -- storage layer (mirrors pbix_postprocess).
  CREATE UNIQUE INDEX [ux_vfj_job_id] ON [visual_fidelity_jobs] ([job_id]);
  CREATE INDEX [ix_vfj_status]   ON [visual_fidelity_jobs] ([status]);
  CREATE INDEX [ix_vfj_pending]  ON [visual_fidelity_jobs] ([status], [created_at])
    WHERE [status] = 'pending';
END
GO

-- 3) Per-page render + diff result -----------------------------------
IF NOT EXISTS (
  SELECT 1 FROM sys.tables WHERE name = 'visual_fidelity_pages'
)
BEGIN
  CREATE TABLE [visual_fidelity_pages] (
    [id]                 UNIQUEIDENTIFIER NOT NULL CONSTRAINT [df_vfp_id]         DEFAULT NEWID() PRIMARY KEY,
    [fidelity_job_id]    UNIQUEIDENTIFIER NOT NULL,
    [job_id]             UNIQUEIDENTIFIER NOT NULL,
    [page_name]          NVARCHAR(512)    NOT NULL,
    [matched_sheet_id]   NVARCHAR(255)    NULL,
    [render_object_key]  NVARCHAR(1024)   NULL,
    [baseline_object_key] NVARCHAR(1024)  NULL,
    [heatmap_object_key] NVARCHAR(1024)   NULL,
    [ssim_score]         FLOAT            NULL,
    [pixel_diff_score]   FLOAT            NULL,
    [combined_score]     FLOAT            NULL,
    [requires_review]    BIT              NOT NULL CONSTRAINT [df_vfp_review] DEFAULT 0,
    [diff_status]        NVARCHAR(40)     NOT NULL CONSTRAINT [df_vfp_status] DEFAULT 'pending',
    [error_message]      NVARCHAR(MAX)    NULL,
    [width]              INT              NULL,
    [height]             INT              NULL,
    [created_at]         DATETIME2        NOT NULL CONSTRAINT [df_vfp_created] DEFAULT SYSUTCDATETIME(),
    CONSTRAINT [fk_vfp_fidelity_job] FOREIGN KEY ([fidelity_job_id])
      REFERENCES [visual_fidelity_jobs]([id]) ON DELETE CASCADE,
    CONSTRAINT [visual_fidelity_pages_status_chk] CHECK ([diff_status] IN
      ('pending','passed','review','no_baseline','render_failed','diff_failed'))
  );
  CREATE INDEX [ix_vfp_fidelity_job] ON [visual_fidelity_pages] ([fidelity_job_id]);
  CREATE INDEX [ix_vfp_job_id]       ON [visual_fidelity_pages] ([job_id]);
END
GO

-- 4) Extend audit_logs.action with the new visual fidelity actions ---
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
     'visual_fidelity_threshold_updated'));
GO
