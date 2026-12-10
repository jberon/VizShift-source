-- Additive hardening for the originally deployed retention ledger.
-- SQLite cannot remove the original conversion_jobs ON DELETE CASCADE
-- without rebuilding the table, so a delete guard preserves durable evidence.
ALTER TABLE retention_purge_jobs ADD COLUMN job_name TEXT;
UPDATE retention_purge_jobs
SET job_name = COALESCE(
  (SELECT c.name FROM conversion_jobs c WHERE c.id = retention_purge_jobs.conversion_job_id),
  'Deleted conversion job'
)
WHERE job_name IS NULL;

CREATE TABLE retention_purge_sweeps (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',abs(random()) % 4 + 1,1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6)))),
  worker_id TEXT NOT NULL,
  started_at TEXT NOT NULL,
  completed_at TEXT,
  status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running','succeeded','failed')),
  discovered_jobs INTEGER NOT NULL DEFAULT 0,
  claimed_jobs INTEGER NOT NULL DEFAULT 0,
  deleted_objects INTEGER NOT NULL DEFAULT 0,
  retryable_failures INTEGER NOT NULL DEFAULT 0,
  terminal_failures INTEGER NOT NULL DEFAULT 0,
  reconciliation_drift INTEGER NOT NULL DEFAULT 0,
  reconciliation_unknown INTEGER NOT NULL DEFAULT 0,
  last_error TEXT
);
CREATE INDEX retention_purge_sweeps_latest_ix
  ON retention_purge_sweeps(started_at DESC, id);

CREATE TRIGGER retention_preserve_ledger_on_conversion_delete
BEFORE DELETE ON conversion_jobs
WHEN EXISTS (SELECT 1 FROM retention_purge_jobs p WHERE p.conversion_job_id = OLD.id)
BEGIN
  SELECT RAISE(ABORT, 'Conversion job has durable retention evidence');
END;

-- Sidecar references cannot be created or changed after completion.
CREATE TRIGGER retention_guard_pbix_paths_insert
BEFORE INSERT ON pbix_postprocess_jobs
WHEN EXISTS (SELECT 1 FROM conversion_jobs c WHERE c.id = NEW.job_id AND c.blobs_purged_at IS NOT NULL)
BEGIN
  SELECT RAISE(ABORT, 'Blob references cannot be added or changed after retention purge');
END;
CREATE TRIGGER retention_guard_pbix_paths_update
BEFORE UPDATE OF output_file_path, validated_pbix_path ON pbix_postprocess_jobs
WHEN EXISTS (SELECT 1 FROM conversion_jobs c WHERE c.id = NEW.job_id AND c.blobs_purged_at IS NOT NULL)
 AND ((NEW.output_file_path IS NOT NULL AND NEW.output_file_path IS NOT OLD.output_file_path)
   OR (NEW.validated_pbix_path IS NOT NULL AND NEW.validated_pbix_path IS NOT OLD.validated_pbix_path))
BEGIN
  SELECT RAISE(ABORT, 'Blob references cannot be added or changed after retention purge');
END;

CREATE TRIGGER retention_guard_fidelity_job_paths_insert
BEFORE INSERT ON visual_fidelity_jobs
WHEN EXISTS (SELECT 1 FROM conversion_jobs c WHERE c.id = NEW.job_id AND c.blobs_purged_at IS NOT NULL)
BEGIN
  SELECT RAISE(ABORT, 'Blob references cannot be added or changed after retention purge');
END;
CREATE TRIGGER retention_guard_fidelity_job_paths_update
BEFORE UPDATE OF output_file_path ON visual_fidelity_jobs
WHEN EXISTS (SELECT 1 FROM conversion_jobs c WHERE c.id = NEW.job_id AND c.blobs_purged_at IS NOT NULL)
 AND NEW.output_file_path IS NOT OLD.output_file_path
BEGIN
  SELECT RAISE(ABORT, 'Blob references cannot be added or changed after retention purge');
END;

CREATE TRIGGER retention_guard_visual_baseline_paths_insert
BEFORE INSERT ON visual_baselines
WHEN EXISTS (SELECT 1 FROM conversion_jobs c WHERE c.id = NEW.job_id AND c.blobs_purged_at IS NOT NULL)
BEGIN
  SELECT RAISE(ABORT, 'Blob references cannot be added or changed after retention purge');
END;
CREATE TRIGGER retention_guard_visual_baseline_paths_update
BEFORE UPDATE OF image_object_key ON visual_baselines
WHEN EXISTS (SELECT 1 FROM conversion_jobs c WHERE c.id = NEW.job_id AND c.blobs_purged_at IS NOT NULL)
 AND NEW.image_object_key IS NOT OLD.image_object_key
BEGIN
  SELECT RAISE(ABORT, 'Blob references cannot be added or changed after retention purge');
END;

CREATE TRIGGER retention_guard_fidelity_page_paths_insert
BEFORE INSERT ON visual_fidelity_pages
WHEN EXISTS (SELECT 1 FROM conversion_jobs c WHERE c.id = NEW.job_id AND c.blobs_purged_at IS NOT NULL)
 AND (NEW.render_object_key IS NOT NULL OR NEW.baseline_object_key IS NOT NULL OR NEW.heatmap_object_key IS NOT NULL)
BEGIN
  SELECT RAISE(ABORT, 'Blob references cannot be added or changed after retention purge');
END;
CREATE TRIGGER retention_guard_fidelity_page_paths_update
BEFORE UPDATE OF render_object_key, baseline_object_key, heatmap_object_key ON visual_fidelity_pages
WHEN EXISTS (SELECT 1 FROM conversion_jobs c WHERE c.id = NEW.job_id AND c.blobs_purged_at IS NOT NULL)
 AND ((NEW.render_object_key IS NOT NULL AND NEW.render_object_key IS NOT OLD.render_object_key)
   OR (NEW.baseline_object_key IS NOT NULL AND NEW.baseline_object_key IS NOT OLD.baseline_object_key)
   OR (NEW.heatmap_object_key IS NOT NULL AND NEW.heatmap_object_key IS NOT OLD.heatmap_object_key))
BEGIN
  SELECT RAISE(ABORT, 'Blob references cannot be added or changed after retention purge');
END;

-- Mixed-version boundary: only an all-succeeded durable ledger may claim
-- completion. Old sweepers can delete idempotently; new workers recover.
CREATE TRIGGER retention_guard_conversion_marker_update
BEFORE UPDATE OF blobs_purged_at ON conversion_jobs
WHEN OLD.blobs_purged_at IS NULL AND NEW.blobs_purged_at IS NOT NULL
 AND (
   NOT EXISTS (
     SELECT 1 FROM retention_purge_jobs p WHERE p.conversion_job_id = NEW.id
   )
   OR EXISTS (
     SELECT 1 FROM retention_purge_jobs p
     JOIN retention_purge_objects o ON o.purge_job_id = p.id
     WHERE p.conversion_job_id = NEW.id AND o.state <> 'succeeded'
   )
 )
BEGIN
  SELECT RAISE(ABORT, 'Retention completion requires a fully succeeded durable ledger');
END;