-- 0010 — Task: PHI-aware movement gate.
--
-- One acknowledgment row per registry mapping. An acknowledgment binds to
-- the SIGNATURE of the PHI findings it covered (a sha256 over the exact
-- surfaces examined + what was found). If the mapping's fields, producer
-- script, or source metadata change, the classification signature changes
-- and the stored acknowledgment no longer satisfies the gate — the same
-- edit-invalidates-dismissal precedent as QVD collision dismissals.
--
-- `triggers` stores the per-surface class counts that were on screen when
-- the operator acknowledged (counts only — the PHI classifier NEVER
-- persists matched text, because the matched text would itself be PHI).
--
-- FK CASCADE from qvd_source_registry: an acknowledgment for a deleted
-- mapping is meaningless. Single cascade path — no manual-cleanup entry
-- needed (Task #253 contract).
CREATE TABLE movement_phi_acks (
  mapping_id TEXT PRIMARY KEY NOT NULL REFERENCES qvd_source_registry(id) ON DELETE CASCADE,
  signature TEXT NOT NULL,
  acknowledged_by TEXT,
  acknowledged_by_user_id TEXT,
  acknowledged_at TEXT NOT NULL,
  triggers TEXT NOT NULL CHECK (json_valid(triggers)=1),
  note TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
