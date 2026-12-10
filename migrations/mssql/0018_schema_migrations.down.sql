-- Rollback for migration 0018. Drops the ledger itself. The rollback
-- runner removes the row from `__schema_migrations` as part of the
-- same transaction that runs this script, so by the time control
-- returns the table is gone and the row is gone with it.
IF EXISTS (SELECT 1 FROM sys.tables WHERE name = '__schema_migrations')
BEGIN
  DROP TABLE [__schema_migrations];
END
GO
