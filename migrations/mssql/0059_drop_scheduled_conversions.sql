-- 0059 — Task #550 (consolidating #430): drop `scheduled_conversions`.
-- MSSQL counterpart of sqlite/0012_drop_scheduled_conversions.sql — both
-- must stay in lock-step.
--
-- WHY: the table backed a dead surface. No client page ever called the
-- /api/scheduled-conversions routes, and no executor ever consumed schedule
-- rows (a schedule could be created and listed, but nothing fired it). Its
-- `source_file_path` arrived VERBATIM in an authenticated-only JSON body,
-- which made every row poisoned evidence for the GET /objects/* download
-- entitlement — `listObjectPathSubmitters` had to special-case the table
-- away (see threat_model.md, "Object download entitlement"). Removing the
-- surface removes the trap: the entitlement's "server-derived paths only"
-- rule now holds by construction.
--
-- Any rows are dropped with the table deliberately: they could only have
-- been minted by direct API calls, never had any effect, and (per the
-- entitlement rules above) were never trustworthy evidence of anything.
DROP TABLE [scheduled_conversions];
GO
