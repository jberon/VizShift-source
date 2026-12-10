-- =====================================================================
-- Migration 0003 — Task #14: extend audit_logs.action enum
-- =====================================================================
-- Adds two action values that the worker + admin regenerate endpoint
-- now write inside `completeConversionJobWithSuite`'s transaction:
--
--   'validation_suite_generated'   (worker, on completion)
--   'validation_suite_regenerated' (admin, manual re-run)
--
-- Fresh installs already get these values from `0001_initial.sql`'s
-- `audit_logs_action_chk`. This migration is the upgrade path for any
-- environment that was provisioned BEFORE the values were added: it
-- drops the existing constraint (if present, regardless of whether it
-- enumerates the new values) and recreates it with the full set.
--
-- Without this, an upgraded install would CHECK-violation on the very
-- first conversion completion, rolling back the entire atomic
-- completion transaction (status flip + auto rules + completion audit).
--
-- Idempotent: safe to re-run.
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
     'data_sources_discovered','validation_suite_generated','validation_suite_regenerated'));
GO
