-- 0056 — Task #469: durable per-mapping state for Fabric data movement.
--
-- Movement state previously lived in ONE app_settings JSON blob, which
-- made every update a read-modify-write guarded only by in-process
-- promise chains. The helm deployment runs two or more web pods, so two
-- simultaneous Create clicks landing on different pods could both pass
-- the "already exists" check and create DUPLICATE Copy job items in the
-- customer's workspace, and two concurrent status polls could append
-- duplicate movement_run_status_changed audit rows.
--
-- One row per registry mapping; the DATABASE now enforces what promise
-- chains cannot:
--   * PRIMARY KEY (mapping_id) — the create guard. Claiming a mapping is
--     an INSERT, and exactly one replica wins it BEFORE any Fabric call
--     is made (claim-then-create, with a compensating release on Fabric
--     failure).
--   * state NULL = claim-in-progress. A crashed create leaves the
--     placeholder behind; takeover after a lease window is a conditional
--     UPDATE gated on version, so exactly one replica inherits it.
--   * version — optimistic-CAS token. Every state write is
--     UPDATE ... WHERE version = <version read>, so concurrent run/poll
--     updates can lose the race but never silently clobber each other,
--     and a run-status transition is persisted (and therefore audited)
--     exactly once across replicas.
--
-- FK CASCADE from qvd_source_registry: movement state for a deleted
-- mapping is meaningless (the Copy job item itself is customer-owned and
-- survives in the Fabric workspace). Single cascade path — no
-- manual-cleanup entry needed (Task #253 contract).
IF OBJECT_ID('fabric_movement_items', 'U') IS NULL
BEGIN
  CREATE TABLE [fabric_movement_items] (
    [mapping_id] UNIQUEIDENTIFIER NOT NULL CONSTRAINT [pk_fabric_movement_items] PRIMARY KEY,
    [state] NVARCHAR(MAX) NULL,
    [version] INT NOT NULL CONSTRAINT [df_fmi_version] DEFAULT (0),
    [claimed_at] DATETIME2 NULL,
    [updated_at] DATETIME2 NOT NULL CONSTRAINT [df_fmi_updated_at] DEFAULT SYSUTCDATETIME(),
    [updated_by] NVARCHAR(255) NULL,
    CONSTRAINT [fabric_movement_items_mapping_fk] FOREIGN KEY ([mapping_id])
      REFERENCES [qvd_source_registry]([id]) ON DELETE CASCADE,
    CONSTRAINT [fabric_movement_items_state_json_chk]
      CHECK ([state] IS NULL OR ISJSON([state]) = 1)
  );
END
GO
