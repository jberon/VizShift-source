-- 0057 — Task: PHI-aware movement gate.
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
IF OBJECT_ID('movement_phi_acks', 'U') IS NULL
BEGIN
  CREATE TABLE [movement_phi_acks] (
    [mapping_id] UNIQUEIDENTIFIER NOT NULL CONSTRAINT [pk_movement_phi_acks] PRIMARY KEY,
    [signature] NVARCHAR(128) NOT NULL,
    [acknowledged_by] NVARCHAR(255) NULL,
    [acknowledged_by_user_id] NVARCHAR(255) NULL,
    [acknowledged_at] DATETIME2 NOT NULL,
    [triggers] NVARCHAR(MAX) NOT NULL,
    [note] NVARCHAR(500) NULL,
    [updated_at] DATETIME2 NOT NULL CONSTRAINT [df_mpa_updated_at] DEFAULT SYSUTCDATETIME(),
    CONSTRAINT [movement_phi_acks_mapping_fk] FOREIGN KEY ([mapping_id])
      REFERENCES [qvd_source_registry]([id]) ON DELETE CASCADE,
    CONSTRAINT [movement_phi_acks_triggers_json_chk] CHECK (ISJSON([triggers]) = 1)
  );
END
GO
