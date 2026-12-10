-- =====================================================================
-- Migration 0004 — Task #24: extend audit_logs.action enum
-- =====================================================================
-- Adds the action value the worker now writes inside the visual
-- translation pipeline:
--
--   'visuals_translated'   (worker, after translateVisuals + persist)
--
-- Without this constraint update, an upgraded install would CHECK-
-- violation on the first conversion that emits a visual translation
-- audit row. The current write path swallows the error in a try/catch
-- so the conversion still succeeds, but the audit trail loses the
-- "visuals translated" event — which is observability-critical for
-- the OhioHealth analyst review workflow.
--
-- Idempotent: safe to re-run. Drops the existing constraint (if any)
-- and recreates it with the full superset including the prior 0003
-- additions.
-- =====================================================================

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
     'visuals_translated'));
GO
