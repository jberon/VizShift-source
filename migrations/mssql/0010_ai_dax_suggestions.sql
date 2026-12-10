-- =====================================================================
-- Migration 0010 — AI-suggested DAX for flagged expressions (Task #55)
-- =====================================================================
-- Adds `ai_dax_suggestions` plus three new audit-log actions:
--   ai_suggestion_proposed | ai_suggestion_accepted | ai_suggestion_rejected
--
-- After every conversion that produces flagged expressions
-- (`expressionFidelity.flagged > 0`), the worker calls
-- `aiExpressionFixer.generateSuggestionsForJob(jobId)` (best-effort).
-- The fixer batches flagged expressions, sends them to the customer's
-- OpenAI tenant via `getOpenAi()`, validates the proposed DAX locally,
-- and persists one row per (job, expression) here in `proposed` state.
--
-- Analysts review on the new "AI suggestions" tab of the conversion
-- report dialog and one-click Accept/Reject. Accept patches the live
-- `conversion_report.expressionConversions` entry, re-stamps fidelity
-- counts, and audits `ai_suggestion_accepted`. Reject just updates
-- status + audits — no PBIX mutation.
--
-- Rationale for a dedicated table (vs. extending `expressions`):
--   * Audit trail per AI proposal needs its own decided_at/decided_by
--     and confidence/reasoning columns; the existing `expressions`
--     table is mined for translator output and would conflate the
--     two histories.
--   * Soft-delete-friendly: rejected suggestions stay in the table
--     so we can fine-tune prompts later by walking
--     `WHERE status='rejected'`.
--
-- Idempotent — safe to re-run.
-- =====================================================================

IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'ai_dax_suggestions')
BEGIN
  CREATE TABLE [ai_dax_suggestions] (
    [id]                 UNIQUEIDENTIFIER NOT NULL CONSTRAINT [df_aids_id] DEFAULT (NEWID()),
    [job_id]             UNIQUEIDENTIFIER NOT NULL,
    -- Stable name from the translator; pairs with the entry in
    -- `conversion_report.expressionConversions[].original`/measure name.
    [expression_name]    NVARCHAR(255)    NOT NULL,
    [qlik_expression]    NVARCHAR(MAX)    NOT NULL,
    [proposed_dax]       NVARCHAR(MAX)    NOT NULL,
    -- 'high'|'medium'|'low' — model's self-reported confidence,
    -- normalized to the same enum the translator uses.
    [confidence]         NVARCHAR(10)     NOT NULL CONSTRAINT [df_aids_conf] DEFAULT ('medium'),
    [reasoning]          NVARCHAR(MAX)    NULL,
    -- JSON snapshot of the context the AI saw (field names, peer
    -- measures, table list) — kept so analysts can audit "what did the
    -- model know?" without re-reading the source job.
    [context_snapshot]   NVARCHAR(MAX)    NULL,
    -- 'proposed' on insert; 'accepted'|'rejected' once an analyst acts.
    [status]             NVARCHAR(16)     NOT NULL CONSTRAINT [df_aids_status] DEFAULT ('proposed'),
    [decided_by]         NVARCHAR(255)    NULL,
    [decided_at]         DATETIME2(3)     NULL,
    -- OpenAI model id for forensic / cost attribution.
    [model]              NVARCHAR(64)     NULL,
    [created_at]         DATETIME2(3)     NOT NULL CONSTRAINT [df_aids_created] DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT [pk_ai_dax_suggestions] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [chk_aids_conf] CHECK ([confidence] IN ('high','medium','low')),
    CONSTRAINT [chk_aids_status] CHECK ([status] IN ('proposed','accepted','rejected')),
    CONSTRAINT [fk_aids_job] FOREIGN KEY ([job_id])
      REFERENCES [conversion_jobs]([id]) ON DELETE CASCADE
  );

  -- One proposed suggestion per (job, expression_name). Re-running the
  -- AI fixer for a job whose suggestions are already proposed/accepted
  -- skips the duplicates rather than spamming the analyst.
  CREATE UNIQUE INDEX [ux_aids_job_expr] ON [ai_dax_suggestions]([job_id], [expression_name]);
  CREATE INDEX [ix_aids_status_created] ON [ai_dax_suggestions]([status], [created_at] DESC);
END
GO

-- ─── Extend audit_logs.action with the three new AI actions ─────────────
-- Mirrors the idempotent recreate pattern from migrations 0003/0004/0005/
-- 0007. Full enum list MUST stay in sync with the union in
-- `shared/schema.mssql.ts` (`AuditLogsTable.action`) and the array in
-- `shared/schema.ts` (`auditActionValues`).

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
     'ai_suggestion_proposed','ai_suggestion_accepted','ai_suggestion_rejected'));
GO
