-- =====================================================================
-- Migration 0018 — Task #72: __schema_migrations ledger
-- =====================================================================
-- Records every applied migration filename, the SHA-256 of its file
-- contents at apply-time, when it was applied, and by whom. The runner
-- (`scripts/mssql-migrate.ts`) self-bootstraps this table on first
-- run, so installs upgrading from a pre-ledger state will see this
-- migration applied first and then the runner backfills any missing
-- rows for migrations that ran before the ledger existed.
--
-- Closes assessment gap G2 (no apply-tracking, blind re-runs, no
-- drift detection). See `docs/migrations.md` for the full lifecycle.
-- =====================================================================

IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = '__schema_migrations')
BEGIN
  CREATE TABLE [__schema_migrations] (
    [filename]   NVARCHAR(255) NOT NULL,
    [sha256]     CHAR(64)      NOT NULL,
    [applied_at] DATETIME2(3)  NOT NULL CONSTRAINT [df_smig_applied_at] DEFAULT (SYSUTCDATETIME()),
    [applied_by] NVARCHAR(255) NOT NULL CONSTRAINT [df_smig_applied_by] DEFAULT (SUSER_SNAME()),
    CONSTRAINT [pk___schema_migrations] PRIMARY KEY CLUSTERED ([filename])
  );
  CREATE INDEX [ix___schema_migrations_applied_at]
    ON [__schema_migrations]([applied_at] DESC);
END
GO
