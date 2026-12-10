-- 0009 — Task #469: durable per-mapping state for Fabric data movement.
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
--     an INSERT, and exactly one writer wins it BEFORE any Fabric call
--     is made (claim-then-create, with a compensating release on Fabric
--     failure).
--   * state NULL = claim-in-progress. A crashed create leaves the
--     placeholder behind; takeover after a lease window is a conditional
--     UPDATE gated on version, so exactly one writer inherits it.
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
CREATE TABLE fabric_movement_items (
  mapping_id TEXT PRIMARY KEY NOT NULL REFERENCES qvd_source_registry(id) ON DELETE CASCADE,
  state TEXT CHECK (state IS NULL OR json_valid(state)=1),
  version INTEGER NOT NULL DEFAULT 0,
  claimed_at TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_by TEXT
);
