-- 0008: add 'rest' to the QVD registry upstream-kind CHECK constraints
-- (qvd_source_registry + qvd_registry_suggestions). SQLite counterpart of
-- mssql/0055_qvd_rest_kind.sql — both must stay in lock-step. Task #468.
--
-- SQLite cannot ALTER a CHECK constraint, so each table is rebuilt:
-- create-new -> copy -> drop-old -> rename-new. The runner wraps this
-- whole file in one transaction, so a failure rolls back cleanly.
--
-- CASCADE TRAP (the reason for the snapshot tables below): the connection
-- runs with PRAGMA foreign_keys=ON, and DROP TABLE performs an implicit
-- DELETE of the dropped table's rows first. qvd_registry_probe_history and
-- qvd_registry_rebind_suggestions both reference qvd_source_registry with
-- ON DELETE CASCADE, so dropping the old registry table silently wipes
-- their rows. They are snapshotted first and restored after the rename
-- (their FK clauses name 'qvd_source_registry' and resolve against the
-- renamed table — DROP does not rewrite referencing FK text, only RENAME
-- of the referenced table would, and we never rename the OLD table).

-- ── snapshot the cascade-vulnerable children ──────────────────────────────
CREATE TABLE _mig0008_probe_history AS SELECT * FROM qvd_registry_probe_history;
CREATE TABLE _mig0008_rebind AS SELECT * FROM qvd_registry_rebind_suggestions;

-- ── qvd_source_registry: rebuild with the nine-kind CHECK ─────────────────
CREATE TABLE qvd_source_registry_new (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  filename_pattern TEXT NOT NULL,
  upstream_kind TEXT NOT NULL,
  upstream_config TEXT NOT NULL,
  notes TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_status TEXT,
  last_message TEXT,
  last_checked_at TEXT,
  last_duration_ms INTEGER,
  last_verification TEXT,
  source_dir_path TEXT,
  content_sha256 TEXT,
  CONSTRAINT chk_qsr_kind CHECK (upstream_kind='csv' OR upstream_kind='parquet' OR upstream_kind='odbc' OR upstream_kind='oracle' OR upstream_kind='mysql' OR upstream_kind='postgres' OR upstream_kind='fabric_warehouse' OR upstream_kind='sql_server' OR upstream_kind='rest')
);

INSERT INTO qvd_source_registry_new (
  id, filename_pattern, upstream_kind, upstream_config, notes, created_by,
  created_at, updated_at, last_status, last_message, last_checked_at,
  last_duration_ms, last_verification, source_dir_path, content_sha256
)
SELECT
  id, filename_pattern, upstream_kind, upstream_config, notes, created_by,
  created_at, updated_at, last_status, last_message, last_checked_at,
  last_duration_ms, last_verification, source_dir_path, content_sha256
FROM qvd_source_registry;

DROP TABLE qvd_source_registry;
ALTER TABLE qvd_source_registry_new RENAME TO qvd_source_registry;

CREATE UNIQUE INDEX ux_qsr_identity ON qvd_source_registry (
  filename_pattern,
  COALESCE(source_dir_path, ''),
  COALESCE(content_sha256, '')
);

-- ── restore the cascade-wiped children ────────────────────────────────────
INSERT INTO qvd_registry_probe_history (
  id, registry_id, status, message, duration_ms, checked_at, verification
)
SELECT id, registry_id, status, message, duration_ms, checked_at, verification
FROM _mig0008_probe_history;

INSERT INTO qvd_registry_rebind_suggestions (
  id, registry_id, candidate_schema, candidate_table, confidence, score,
  reason, signature, status, reviewed_by, reviewed_at, created_at
)
SELECT
  id, registry_id, candidate_schema, candidate_table, confidence, score,
  reason, signature, status, reviewed_by, reviewed_at, created_at
FROM _mig0008_rebind;

DROP TABLE _mig0008_probe_history;
DROP TABLE _mig0008_rebind;

-- ── qvd_registry_suggestions: rebuild with the nine-kind CHECK ────────────
-- (no children reference this table; its own outbound FK to conversion_jobs
-- is restated verbatim)
CREATE TABLE qvd_registry_suggestions_new (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  filename_pattern TEXT NOT NULL,
  upstream_kind TEXT NOT NULL,
  upstream_config TEXT NOT NULL,
  source_job_id TEXT,
  source_line INTEGER,
  confidence TEXT NOT NULL DEFAULT 'medium',
  signature TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  reviewed_by TEXT,
  reviewed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  source_dir_path TEXT,
  CONSTRAINT chk_qrs_conf CHECK (confidence='low' OR confidence='medium' OR confidence='high'),
  CONSTRAINT chk_qrs_kind CHECK (upstream_kind='csv' OR upstream_kind='parquet' OR upstream_kind='odbc' OR upstream_kind='oracle' OR upstream_kind='mysql' OR upstream_kind='postgres' OR upstream_kind='fabric_warehouse' OR upstream_kind='sql_server' OR upstream_kind='rest'),
  CONSTRAINT chk_qrs_status CHECK (status='dismissed' OR status='accepted' OR status='pending'),
  CONSTRAINT fk_qrs_job FOREIGN KEY (source_job_id) REFERENCES conversion_jobs (id) ON DELETE SET NULL
);

INSERT INTO qvd_registry_suggestions_new (
  id, filename_pattern, upstream_kind, upstream_config, source_job_id,
  source_line, confidence, signature, status, reviewed_by, reviewed_at,
  created_at, source_dir_path
)
SELECT
  id, filename_pattern, upstream_kind, upstream_config, source_job_id,
  source_line, confidence, signature, status, reviewed_by, reviewed_at,
  created_at, source_dir_path
FROM qvd_registry_suggestions;

DROP TABLE qvd_registry_suggestions;
ALTER TABLE qvd_registry_suggestions_new RENAME TO qvd_registry_suggestions;

CREATE INDEX ix_qrs_status_created ON qvd_registry_suggestions (status, created_at DESC);
CREATE UNIQUE INDEX ux_qrs_signature ON qvd_registry_suggestions (signature);
