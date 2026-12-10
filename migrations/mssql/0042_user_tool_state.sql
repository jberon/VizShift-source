-- Task #286 — per-user persisted tool state (planners / calculators / wizards).
--
-- One row per (user_key, tool_key). `state` is an opaque JSON document owned
-- by the client tool; the server validates only shape (JSON) and size.
--
-- `user_key` is NVARCHAR, NOT a UNIQUEIDENTIFIER FK to users, for two reasons:
--   1. Under the AUTH_DISABLED/PORTAL_ONLY bypass the synthetic user id is the
--      string "anonymous" — not a GUID — and dev-mode saves must not 500
--      (same problem class the guidOrNull() route helper solves elsewhere).
--   2. Tool state is a per-user scratchpad, not audited business data: no FK
--      means user deletion never cascades here and adds no new cascade path
--      (SQL Server multiple-cascade-path discipline).
--
-- Idempotent under re-run.

IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'user_tool_state')
BEGIN
  CREATE TABLE [user_tool_state] (
    [id]         UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID() PRIMARY KEY,
    -- Raw session user id string: a lowercase GUID for real accounts, or
    -- "anonymous" under the auth bypass. Always derived server-side from the
    -- session — never from client input.
    [user_key]   NVARCHAR(64)     NOT NULL,
    -- Stable per-tool identifier, e.g. 'deployment-pipeline-planner'.
    [tool_key]   NVARCHAR(64)     NOT NULL,
    -- JSON document (validated + size-capped at the route layer).
    [state]      NVARCHAR(MAX)    NOT NULL,
    [updated_at] DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT [user_tool_state_user_tool_uq] UNIQUE ([user_key], [tool_key])
  );
END
GO
