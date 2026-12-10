-- A completed purge permanently seals every conversion field that could
-- resurrect work or introduce a new blob reference. Unrelated metadata may
-- still change, and OLD.blobs_purged_at IS NULL leaves finalization untouched.
CREATE TRIGGER retention_guard_purged_conversion_update
BEFORE UPDATE ON conversion_jobs
WHEN OLD.blobs_purged_at IS NOT NULL
 AND (
   NEW.status IS NOT OLD.status
   OR NEW.source_file_path IS NOT OLD.source_file_path
   OR (NEW.output_file_path IS NOT NULL AND NEW.output_file_path IS NOT OLD.output_file_path)
   OR NEW.blobs_purged_at IS NOT OLD.blobs_purged_at
   OR (NEW.envelope_kek_provider IS NOT NULL AND NEW.envelope_kek_provider IS NOT OLD.envelope_kek_provider)
   OR (NEW.envelope_kek_version IS NOT NULL AND NEW.envelope_kek_version IS NOT OLD.envelope_kek_version)
   OR (NEW.envelope_iv IS NOT NULL AND NEW.envelope_iv IS NOT OLD.envelope_iv)
   OR (NEW.envelope_auth_tag IS NOT NULL AND NEW.envelope_auth_tag IS NOT OLD.envelope_auth_tag)
   OR (NEW.envelope_wrapped_dek IS NOT NULL AND NEW.envelope_wrapped_dek IS NOT OLD.envelope_wrapped_dek)
   OR (NEW.envelope_plain_size_bytes IS NOT NULL AND NEW.envelope_plain_size_bytes IS NOT OLD.envelope_plain_size_bytes)
 )
BEGIN
  SELECT RAISE(ABORT, 'Purged conversion blob state is immutable');
END;