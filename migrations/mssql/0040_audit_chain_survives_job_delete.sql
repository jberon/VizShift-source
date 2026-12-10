-- Audit chain must survive job deletion (G5 — tamper-evident audit log).
--
-- `audit_logs_job_fk` was ON DELETE CASCADE, so DELETE /api/jobs/:id
-- cascade-deleted that job's audit rows — punching holes mid-chain and
-- permanently breaking hash-chain verification. `job_id` participates in
-- the row hash, so ON DELETE SET NULL would break the chain just as badly
-- (it mutates a hashed field), and NO ACTION would 547-block every job
-- delete (every job has at least a `file_uploaded` row).
--
-- The only chain-compatible design is for audit rows to outlive the jobs
-- they reference verbatim: drop the FK entirely. `job_id` stays as an
-- attribution column (with its index) — a dangling job_id simply means
-- "this job has since been deleted", which is itself forensically
-- meaningful and matched by the corresponding file_deleted audit row.
--
-- This is a deliberate, documented contract break against the v0.1.0
-- migration-contract baseline (fk_dropped on audit_logs_job_fk); the
-- baseline is re-captured in the same change. See docs/audit-integrity.md.
--
-- Idempotent under re-run.

IF EXISTS (
  SELECT 1 FROM sys.foreign_keys
  WHERE name = 'audit_logs_job_fk'
    AND parent_object_id = OBJECT_ID('audit_logs')
)
BEGIN
  ALTER TABLE [audit_logs] DROP CONSTRAINT [audit_logs_job_fk];
END
GO
