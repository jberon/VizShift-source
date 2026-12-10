-- Task #571 — durable, leased PHI retention purge ledger.
CREATE TABLE retention_purge_jobs (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',abs(random()) % 4 + 1,1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  conversion_job_id TEXT NOT NULL UNIQUE REFERENCES conversion_jobs(id) ON DELETE CASCADE,
  eligible_at TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','running','succeeded','retryable_failed','terminal_failed')),
  attempt_count INTEGER NOT NULL DEFAULT 0,
  lease_owner TEXT,
  lease_generation INTEGER NOT NULL DEFAULT 0,
  lease_expires_at TEXT,
  next_attempt_at TEXT,
  last_error TEXT,
  reconciliation_state TEXT NOT NULL DEFAULT 'unchecked' CHECK (reconciliation_state IN ('unchecked','confirmed_absent','drift_present','unknown')),
  reconciled_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  completed_at TEXT
);

CREATE TABLE retention_purge_objects (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',abs(random()) % 4 + 1,1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  purge_job_id TEXT NOT NULL REFERENCES retention_purge_jobs(id) ON DELETE CASCADE,
  object_key TEXT NOT NULL,
  object_kind TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','running','succeeded','retryable_failed','terminal_failed')),
  attempt_count INTEGER NOT NULL DEFAULT 0,
  lease_owner TEXT,
  lease_generation INTEGER NOT NULL DEFAULT 0,
  lease_expires_at TEXT,
  next_attempt_at TEXT,
  last_error TEXT,
  succeeded_at TEXT,
  last_attempt_at TEXT,
  reconciliation_state TEXT NOT NULL DEFAULT 'unchecked' CHECK (reconciliation_state IN ('unchecked','confirmed_absent','drift_present','unknown')),
  reconciled_at TEXT,
  reconciliation_error TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  completed_at TEXT,
  UNIQUE (purge_job_id, object_key)
);

CREATE INDEX retention_purge_jobs_claim_ix
  ON retention_purge_jobs(state, next_attempt_at, lease_expires_at, eligible_at, id);
CREATE INDEX retention_purge_objects_work_ix
  ON retention_purge_objects(purge_job_id, state, next_attempt_at, id);
CREATE INDEX retention_purge_objects_reconcile_ix
  ON retention_purge_objects(reconciliation_state, reconciled_at, id);