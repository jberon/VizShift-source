-- 0002 — Task #390: job_qvd_index — indexed QVD facts per conversion job.
-- SQLite twin of migrations/mssql/0049_job_qvd_index.sql (see that file for
-- the full design rationale). Idempotent: IF NOT EXISTS everywhere so a
-- future regenerated baseline that already contains the table no-ops here.
CREATE TABLE IF NOT EXISTS job_qvd_index (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  job_id TEXT NOT NULL REFERENCES conversion_jobs(id) ON DELETE CASCADE,
  relation TEXT NOT NULL CHECK (relation IN ('store','ref')),
  basename TEXT NOT NULL,
  basename_lower TEXT NOT NULL,
  ord INTEGER NOT NULL DEFAULT 0,
  placeholder_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (job_id, relation, basename_lower)
);

CREATE INDEX IF NOT EXISTS job_qvd_index_lookup_idx ON job_qvd_index (relation, basename_lower);
CREATE INDEX IF NOT EXISTS job_qvd_index_job_idx ON job_qvd_index (job_id);
