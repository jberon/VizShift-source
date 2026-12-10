-- 0053 — Task #417: composite QVD identity (path + fingerprint) with
-- filename fallback.
--
-- A basename is not an identity: finance/Sales.qvd and marketing/Sales.qvd
-- are different files. Registry mappings (and mined suggestions) gain
-- optional pins so lookups can match with precedence
-- path+fingerprint → path → basename:
--
--   source_dir_path — the folder the QVD lives in (literal path, no glob).
--                     NVARCHAR(512) matches the extractor's
--                     MAX_CAPTURED_DIR_LENGTH cap.
--   content_sha256  — sha256 hex of the exact file bytes (uploads only; we
--                     never fabricate hashes for files we never received).
--
-- NULL = not pinned. Legacy rows stay NULL and keep matching by name only —
-- consumers label those matches "matched by name only".
IF COL_LENGTH('qvd_source_registry', 'source_dir_path') IS NULL
BEGIN
  ALTER TABLE [qvd_source_registry] ADD [source_dir_path] NVARCHAR(512) NULL;
END
GO

IF COL_LENGTH('qvd_source_registry', 'content_sha256') IS NULL
BEGIN
  ALTER TABLE [qvd_source_registry] ADD [content_sha256] NVARCHAR(64) NULL;
END
GO

IF COL_LENGTH('qvd_registry_suggestions', 'source_dir_path') IS NULL
BEGIN
  ALTER TABLE [qvd_registry_suggestions] ADD [source_dir_path] NVARCHAR(512) NULL;
END
GO

-- The old UNIQUE(filename_pattern) forbade the exact rows composite
-- identity exists for: the same pattern pinned to two different origins.
-- Replace it with uniqueness over the full identity triple. SQL Server
-- treats NULLs as equal for unique-index purposes, so two unpinned rows
-- with the same pattern still collide — the old duplicate-mapping
-- protection is preserved without COALESCE tricks. Key size: 255+512+64
-- NVARCHAR chars = 1662 bytes, under the 1700-byte nonclustered cap.
IF EXISTS (
  SELECT 1 FROM sys.indexes
  WHERE name = 'ux_qsr_pattern' AND object_id = OBJECT_ID('qvd_source_registry')
)
BEGIN
  DROP INDEX [ux_qsr_pattern] ON [qvd_source_registry];
END
GO

IF NOT EXISTS (
  SELECT 1 FROM sys.indexes
  WHERE name = 'ux_qsr_identity' AND object_id = OBJECT_ID('qvd_source_registry')
)
BEGIN
  CREATE UNIQUE INDEX [ux_qsr_identity] ON [qvd_source_registry]
    ([filename_pattern], [source_dir_path], [content_sha256]);
END
GO
