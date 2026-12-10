-- 0052 — Task #413: persist HOW MUCH each registry probe actually proved.
--
-- ProbeResult.verification (signed_in / file_accessible / reachability_only /
-- none, Task #399) existed only in-memory: the persisted snapshot and history
-- collapsed a proven sign-in and a bare TCP connect into the same "ok", so
-- every surface reading persisted rows rendered an ambiguous green. These two
-- nullable columns carry the structured verification level alongside status.
--
-- NULL means "recorded before this column existed" — consumers classify NULL
-- as unverified (an "ok" row with NULL verification displays as "Reachable
-- only", never "Signed in"), so legacy rows can only UNDER-claim.
IF COL_LENGTH('qvd_source_registry', 'last_verification') IS NULL
BEGIN
  ALTER TABLE [qvd_source_registry] ADD [last_verification] NVARCHAR(32) NULL;
END
GO

IF COL_LENGTH('qvd_registry_probe_history', 'verification') IS NULL
BEGIN
  ALTER TABLE [qvd_registry_probe_history] ADD [verification] NVARCHAR(32) NULL;
END
GO
