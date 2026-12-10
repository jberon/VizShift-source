-- Task #417 — composite QVD identity (path + fingerprint) with filename
-- fallback.
--
-- A basename is not an identity: finance/Sales.qvd and marketing/Sales.qvd
-- are different files. Registry mappings (and mined suggestions) gain
-- optional pins so lookups can match with precedence
-- path+fingerprint → path → basename:
--   * source_dir_path — the folder the QVD lives in (literal path, no glob)
--   * content_sha256  — sha256 of the exact file bytes (uploads only; we
--                       never fabricate hashes for files we never received)
-- NULL = not pinned. Legacy rows stay NULL and keep matching by name only —
-- consumers label those matches "matched by name only".
ALTER TABLE qvd_source_registry ADD COLUMN source_dir_path TEXT;
ALTER TABLE qvd_source_registry ADD COLUMN content_sha256 TEXT;
ALTER TABLE qvd_registry_suggestions ADD COLUMN source_dir_path TEXT;

-- The old UNIQUE(filename_pattern) forbade the exact rows composite
-- identity exists for: the same pattern pinned to two different origins.
-- Replace it with uniqueness over the full identity. COALESCE folds NULL
-- pins to '' so two unpinned rows with the same pattern still collide
-- (sqlite treats bare NULLs as distinct in unique indexes, which would
-- have silently re-allowed the duplicate-mapping bug the old index
-- prevented).
DROP INDEX IF EXISTS ux_qsr_pattern;
CREATE UNIQUE INDEX ux_qsr_identity ON qvd_source_registry (
  filename_pattern,
  COALESCE(source_dir_path, ''),
  COALESCE(content_sha256, '')
);
