-- 0004 — Task #412: QVD name-collision signals.
--
-- Every rollup over job_qvd_index keys on basename_lower, which silently
-- merges two DIFFERENT files that happen to share a name. These columns keep
-- the evidence that tells them apart, WITHOUT changing row cardinality (all
-- existing rollups are untouched):
--
--   dir_paths      — JSON array of distinct directory parts this basename was
--                    referenced from in the job's load script. NULL when every
--                    reference was bare or the row predates the column.
--   content_sha256 — sha256 of the uploaded file's bytes, stamped ONLY on the
--                    scriptless standalone-.qvd fallback row (there the source
--                    hash IS the QVD's content; a QVW/QVF job's hash is the
--                    app file, so script rows stay NULL).
--   qvd_table_name — QVD header table name, same fallback-row-only rule; two
--                    same-named uploads with different hashes but the SAME
--                    table name read as a data refresh, not a collision.
--
-- qvd_collision_dismissals — one row per basename whose collision warning an
-- admin dismissed. `signature` fingerprints the dismissed evidence set; when
-- new evidence changes the signature, the warning resurfaces.
--
-- Rows stamped before this migration hold NULLs until the
-- JOB_QVD_INDEX_BACKFILL_MARKER_KEY bump to _v3 re-indexes history on next
-- boot (directory evidence is recovered from stored load scripts; content
-- hashes exist only on reports written after the worker began stamping
-- sourceSha256 — older uploads honestly stay NULL).
ALTER TABLE job_qvd_index ADD COLUMN dir_paths TEXT CHECK (dir_paths IS NULL OR json_valid(dir_paths)=1);
ALTER TABLE job_qvd_index ADD COLUMN content_sha256 TEXT;
ALTER TABLE job_qvd_index ADD COLUMN qvd_table_name TEXT;

CREATE TABLE qvd_collision_dismissals (
  basename_lower TEXT PRIMARY KEY NOT NULL,
  signature TEXT NOT NULL,
  dismissed_by TEXT,
  note TEXT,
  dismissed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
