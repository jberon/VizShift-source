-- Down migration: re-add audit_logs_job_fk.
--
-- Must be WITH NOCHECK: once any job has been deleted, orphaned audit
-- rows (dangling job_id) legitimately exist — validating existing rows
-- would fail. NOCHECK re-establishes the constraint for future rows only.
--
-- Re-added as ON DELETE CASCADE to restore the exact 0001 pre-state,
-- even though that pre-state is what 0040 fixed (a down migration
-- restores history, it does not editorialize).

IF NOT EXISTS (
  SELECT 1 FROM sys.foreign_keys
  WHERE name = 'audit_logs_job_fk'
    AND parent_object_id = OBJECT_ID('audit_logs')
)
BEGIN
  ALTER TABLE [audit_logs] WITH NOCHECK
    ADD CONSTRAINT [audit_logs_job_fk] FOREIGN KEY ([job_id])
    REFERENCES [conversion_jobs]([id]) ON DELETE CASCADE;
END
GO
