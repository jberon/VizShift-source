-- =====================================================================
-- Migration 0009 — Per-row probe history for the QVD source registry
-- =====================================================================
-- Task #44 (drift history per registry mapping). The Mappings tab only
-- showed the latest probe outcome (persisted on `qvd_source_registry`
-- by Task #37). That collapses a flapping share into the same UI cell
-- as a permanent breakage: an admin can't tell "intermittent unreachable
-- for the last six probes" from "rock-solid for two weeks then dead".
--
-- This migration adds a separate, append-only history table written by
-- both the manual `/validate` button and the nightly scheduler. Decision:
-- one row per probe (NOT per status-change). Rationale documented in
-- `server/services/qvdRegistryDriftDetector.ts` next to the call site:
-- a status-change-only stream hides flap frequency, which is the whole
-- point of having history. Retention is bounded by trimming each
-- registry_id to the most recent N rows after every insert batch (N=30
-- by default — ~30 days at the default nightly cadence + manual probes).
--
-- ON DELETE CASCADE: deleting a registry mapping removes its history
-- (no orphan rows, no FK violation). This is a single-FK edge so the
-- multiple-cascade-paths rule (see replit.md "FK cascade discipline")
-- doesn't apply.
--
-- Idempotent — safe to re-run.
-- =====================================================================

IF NOT EXISTS (
  SELECT 1 FROM sys.tables WHERE name = 'qvd_registry_probe_history'
)
BEGIN
  CREATE TABLE [qvd_registry_probe_history] (
    [id]            UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID(),
    [registry_id]   UNIQUEIDENTIFIER NOT NULL,
    [status]        NVARCHAR(32)     NOT NULL,
    [message]       NVARCHAR(MAX)    NULL,
    [duration_ms]   INT              NOT NULL DEFAULT 0,
    [checked_at]    DATETIME2(3)     NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT [pk_qvd_registry_probe_history] PRIMARY KEY ([id]),
    CONSTRAINT [fk_qvd_registry_probe_history_registry]
      FOREIGN KEY ([registry_id])
      REFERENCES [qvd_source_registry]([id])
      ON DELETE CASCADE
  );
END
GO

-- Lookup pattern is "give me the last N probes for a single registry_id
-- ordered by checked_at DESC", so a covering composite index keyed on
-- (registry_id, checked_at DESC) is the right shape. The PK on `id`
-- already covers point lookups for trim deletes.
IF NOT EXISTS (
  SELECT 1 FROM sys.indexes
  WHERE name = 'ix_qvd_registry_probe_history_registry_checked'
    AND object_id = OBJECT_ID('qvd_registry_probe_history')
)
BEGIN
  CREATE INDEX [ix_qvd_registry_probe_history_registry_checked]
    ON [qvd_registry_probe_history] ([registry_id], [checked_at] DESC);
END
GO
