-- Task #571 — durable, leased PHI retention purge ledger.
CREATE TABLE [retention_purge_jobs] (
  [id] UNIQUEIDENTIFIER NOT NULL CONSTRAINT [retention_purge_jobs_id_df] DEFAULT NEWID()
    CONSTRAINT [retention_purge_jobs_pk] PRIMARY KEY,
  [conversion_job_id] UNIQUEIDENTIFIER NOT NULL,
  [job_name] NVARCHAR(512) NOT NULL,
  [eligible_at] DATETIME2 NOT NULL,
  [state] NVARCHAR(32) NOT NULL CONSTRAINT [retention_purge_jobs_state_df] DEFAULT 'pending',
  [attempt_count] INT NOT NULL CONSTRAINT [retention_purge_jobs_attempt_df] DEFAULT 0,
  [lease_owner] NVARCHAR(255) NULL,
  [lease_generation] BIGINT NOT NULL CONSTRAINT [retention_purge_jobs_generation_df] DEFAULT 0,
  [lease_expires_at] DATETIME2 NULL,
  [next_attempt_at] DATETIME2 NULL,
  [last_error] NVARCHAR(2048) NULL,
  [reconciliation_state] NVARCHAR(32) NOT NULL CONSTRAINT [retention_purge_jobs_reconcile_df] DEFAULT 'unchecked',
  [reconciled_at] DATETIME2 NULL,
  [created_at] DATETIME2 NOT NULL CONSTRAINT [retention_purge_jobs_created_df] DEFAULT SYSUTCDATETIME(),
  [updated_at] DATETIME2 NOT NULL CONSTRAINT [retention_purge_jobs_updated_df] DEFAULT SYSUTCDATETIME(),
  [completed_at] DATETIME2 NULL,
  CONSTRAINT [retention_purge_jobs_conversion_uq] UNIQUE ([conversion_job_id]),
  CONSTRAINT [retention_purge_jobs_state_ck] CHECK ([state] IN
    ('pending','running','succeeded','retryable_failed','terminal_failed')),
  CONSTRAINT [retention_purge_jobs_reconcile_ck] CHECK ([reconciliation_state] IN
    ('unchecked','confirmed_absent','drift_present','unknown'))
);
GO

CREATE TABLE [retention_purge_objects] (
  [id] UNIQUEIDENTIFIER NOT NULL CONSTRAINT [retention_purge_objects_id_df] DEFAULT NEWID()
    CONSTRAINT [retention_purge_objects_pk] PRIMARY KEY,
  [purge_job_id] UNIQUEIDENTIFIER NOT NULL,
  [object_key] NVARCHAR(2048) NOT NULL,
  [object_key_hash] AS CONVERT(BINARY(32), HASHBYTES('SHA2_256', [object_key])) PERSISTED,
  [object_kind] NVARCHAR(64) NOT NULL,
  [state] NVARCHAR(32) NOT NULL CONSTRAINT [retention_purge_objects_state_df] DEFAULT 'pending',
  [attempt_count] INT NOT NULL CONSTRAINT [retention_purge_objects_attempt_df] DEFAULT 0,
  [lease_owner] NVARCHAR(255) NULL,
  [lease_generation] BIGINT NOT NULL CONSTRAINT [retention_purge_objects_generation_df] DEFAULT 0,
  [lease_expires_at] DATETIME2 NULL,
  [next_attempt_at] DATETIME2 NULL,
  [last_error] NVARCHAR(2048) NULL,
  [succeeded_at] DATETIME2 NULL,
  [last_attempt_at] DATETIME2 NULL,
  [reconciliation_state] NVARCHAR(32) NOT NULL CONSTRAINT [retention_purge_objects_reconcile_df] DEFAULT 'unchecked',
  [reconciled_at] DATETIME2 NULL,
  [reconciliation_error] NVARCHAR(2048) NULL,
  [created_at] DATETIME2 NOT NULL CONSTRAINT [retention_purge_objects_created_df] DEFAULT SYSUTCDATETIME(),
  [updated_at] DATETIME2 NOT NULL CONSTRAINT [retention_purge_objects_updated_df] DEFAULT SYSUTCDATETIME(),
  [completed_at] DATETIME2 NULL,
  CONSTRAINT [retention_purge_objects_job_fk] FOREIGN KEY ([purge_job_id])
    REFERENCES [retention_purge_jobs]([id]) ON DELETE CASCADE,
  -- Full keys remain immutable in object_key. The fixed-width digest keeps
  -- SQL Server's unique index below its byte limit; discovery also performs
  -- exact string de-duplication before insert.
  CONSTRAINT [retention_purge_objects_key_hash_uq] UNIQUE ([purge_job_id], [object_key_hash]),
  CONSTRAINT [retention_purge_objects_state_ck] CHECK ([state] IN
    ('pending','running','succeeded','retryable_failed','terminal_failed')),
  CONSTRAINT [retention_purge_objects_reconcile_ck] CHECK ([reconciliation_state] IN
    ('unchecked','confirmed_absent','drift_present','unknown'))
);
GO

CREATE INDEX [retention_purge_jobs_claim_ix]
  ON [retention_purge_jobs] ([state], [next_attempt_at], [lease_expires_at], [eligible_at], [id]);
CREATE INDEX [retention_purge_objects_work_ix]
  ON [retention_purge_objects] ([purge_job_id], [state], [next_attempt_at], [id]);
CREATE INDEX [retention_purge_objects_reconcile_ix]
  ON [retention_purge_objects] ([reconciliation_state], [reconciled_at], [id]);
GO

CREATE TABLE [retention_purge_sweeps] (
  [id] UNIQUEIDENTIFIER NOT NULL CONSTRAINT [retention_purge_sweeps_id_df] DEFAULT NEWID()
    CONSTRAINT [retention_purge_sweeps_pk] PRIMARY KEY,
  [worker_id] NVARCHAR(255) NOT NULL,
  [started_at] DATETIME2 NOT NULL,
  [completed_at] DATETIME2 NULL,
  [status] NVARCHAR(16) NOT NULL CONSTRAINT [retention_purge_sweeps_status_df] DEFAULT 'running',
  [discovered_jobs] INT NOT NULL CONSTRAINT [retention_purge_sweeps_discovered_df] DEFAULT 0,
  [claimed_jobs] INT NOT NULL CONSTRAINT [retention_purge_sweeps_claimed_df] DEFAULT 0,
  [deleted_objects] INT NOT NULL CONSTRAINT [retention_purge_sweeps_deleted_df] DEFAULT 0,
  [retryable_failures] INT NOT NULL CONSTRAINT [retention_purge_sweeps_retryable_df] DEFAULT 0,
  [terminal_failures] INT NOT NULL CONSTRAINT [retention_purge_sweeps_terminal_df] DEFAULT 0,
  [reconciliation_drift] INT NOT NULL CONSTRAINT [retention_purge_sweeps_drift_df] DEFAULT 0,
  [reconciliation_unknown] INT NOT NULL CONSTRAINT [retention_purge_sweeps_unknown_df] DEFAULT 0,
  [last_error] NVARCHAR(2048) NULL,
  CONSTRAINT [retention_purge_sweeps_status_ck] CHECK ([status] IN ('running','succeeded','failed'))
);
CREATE INDEX [retention_purge_sweeps_latest_ix]
  ON [retention_purge_sweeps] ([started_at] DESC, [id]);
GO

-- Mixed-version deployment boundary: old sweepers may still perform
-- idempotent object deletes, but only the durable ledger can claim database
-- completion. New workers recover any parent left unfinished.
IF EXISTS (
  SELECT 1 FROM conversion_jobs
  WHERE blobs_purged_at IS NOT NULL
    AND (status NOT IN ('completed','completed_unverified','failed')
      OR output_file_path IS NOT NULL OR envelope_kek_provider IS NOT NULL
      OR envelope_kek_version IS NOT NULL OR envelope_iv IS NOT NULL
      OR envelope_auth_tag IS NOT NULL OR envelope_wrapped_dek IS NOT NULL
      OR envelope_plain_size_bytes IS NOT NULL)
)
  THROW 51075, 'Legacy retention marker is inconsistent', 1;
GO

IF EXISTS (
  SELECT 1 FROM pbix_postprocess_jobs p JOIN conversion_jobs c ON c.id = p.job_id
  WHERE c.blobs_purged_at IS NOT NULL AND p.validated_pbix_path IS NOT NULL
)
OR EXISTS (
  SELECT 1 FROM visual_fidelity_pages p JOIN conversion_jobs c ON c.id = p.job_id
  WHERE c.blobs_purged_at IS NOT NULL
    AND (p.render_object_key IS NOT NULL OR p.baseline_object_key IS NOT NULL OR p.heatmap_object_key IS NOT NULL)
)
  THROW 51076, 'Legacy retention sidecar state is inconsistent', 1;
GO

INSERT INTO retention_purge_jobs
  (conversion_job_id, job_name, eligible_at, state, completed_at)
SELECT c.id, c.name, c.blobs_purged_at, 'succeeded', c.blobs_purged_at
FROM conversion_jobs c
WHERE c.blobs_purged_at IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM retention_purge_jobs p WHERE p.conversion_job_id = c.id);

;WITH recoverable AS (
  SELECT c.id conversion_job_id, c.source_file_path object_key, 'source' object_kind,
    c.blobs_purged_at, 1 kind_order
  FROM conversion_jobs c WHERE c.blobs_purged_at IS NOT NULL
  UNION ALL
  SELECT c.id, pp.output_file_path, 'pbix_output', c.blobs_purged_at, 2
  FROM conversion_jobs c JOIN pbix_postprocess_jobs pp ON pp.job_id=c.id
  WHERE c.blobs_purged_at IS NOT NULL AND pp.output_file_path IS NOT NULL
  UNION ALL
  SELECT c.id, vf.output_file_path, 'visual_fidelity_output', c.blobs_purged_at, 3
  FROM conversion_jobs c JOIN visual_fidelity_jobs vf ON vf.job_id=c.id
  WHERE c.blobs_purged_at IS NOT NULL AND vf.output_file_path IS NOT NULL
  UNION ALL
  SELECT c.id, vb.image_object_key, 'visual_baseline', c.blobs_purged_at, 4
  FROM conversion_jobs c JOIN visual_baselines vb ON vb.job_id=c.id
  WHERE c.blobs_purged_at IS NOT NULL AND vb.image_object_key IS NOT NULL
), exact_deduplicated AS (
  SELECT *, ROW_NUMBER() OVER (
    PARTITION BY conversion_job_id, object_key ORDER BY kind_order
  ) exact_rank
  FROM recoverable WHERE object_key IS NOT NULL
)
INSERT INTO retention_purge_objects
  (purge_job_id, object_key, object_kind, state, succeeded_at, completed_at)
SELECT p.id, r.object_key, r.object_kind, 'succeeded', r.blobs_purged_at, r.blobs_purged_at
FROM exact_deduplicated r
JOIN retention_purge_jobs p ON p.conversion_job_id=r.conversion_job_id
WHERE r.exact_rank=1 AND NOT EXISTS (
  SELECT 1 FROM retention_purge_objects o
  WHERE o.purge_job_id=p.id AND o.object_key=r.object_key
);
GO
UPDATE o SET state = 'succeeded', succeeded_at = c.blobs_purged_at,
  completed_at = c.blobs_purged_at, lease_owner = NULL, lease_expires_at = NULL
FROM retention_purge_objects o
JOIN retention_purge_jobs p ON p.id = o.purge_job_id
JOIN conversion_jobs c ON c.id = p.conversion_job_id
WHERE c.blobs_purged_at IS NOT NULL;
UPDATE p SET state = 'succeeded', completed_at = c.blobs_purged_at,
  lease_owner = NULL, lease_expires_at = NULL
FROM retention_purge_jobs p JOIN conversion_jobs c ON c.id = p.conversion_job_id
WHERE c.blobs_purged_at IS NOT NULL;
GO

CREATE TRIGGER trg_retention_guard_pbix_paths ON pbix_postprocess_jobs AFTER INSERT, UPDATE AS
BEGIN
  SET NOCOUNT ON;
  IF EXISTS (
    SELECT 1 FROM inserted i LEFT JOIN deleted d ON d.id=i.id
    LEFT JOIN conversion_jobs ci ON ci.id=i.job_id
    LEFT JOIN conversion_jobs cd ON cd.id=d.job_id
    WHERE (ci.blobs_purged_at IS NOT NULL OR cd.blobs_purged_at IS NOT NULL)
      AND ((d.id IS NULL AND (i.output_file_path IS NOT NULL OR i.validated_pbix_path IS NOT NULL))
        OR (d.id IS NOT NULL AND (EXISTS(SELECT i.job_id,i.output_file_path,i.validated_pbix_path EXCEPT SELECT d.job_id,d.output_file_path,d.validated_pbix_path))))
  ) THROW 51071, 'Blob references cannot be added or changed after retention purge', 1;
END;
GO
CREATE TRIGGER trg_retention_guard_fidelity_job_paths ON visual_fidelity_jobs AFTER INSERT, UPDATE AS
BEGIN
  SET NOCOUNT ON;
  IF EXISTS (
    SELECT 1 FROM inserted i LEFT JOIN deleted d ON d.id=i.id
    LEFT JOIN conversion_jobs ci ON ci.id=i.job_id
    LEFT JOIN conversion_jobs cd ON cd.id=d.job_id
    WHERE (ci.blobs_purged_at IS NOT NULL OR cd.blobs_purged_at IS NOT NULL)
      AND ((d.id IS NULL AND i.output_file_path IS NOT NULL)
        OR (d.id IS NOT NULL AND EXISTS(SELECT i.job_id,i.output_file_path EXCEPT SELECT d.job_id,d.output_file_path)))
  ) THROW 51072, 'Blob references cannot be added or changed after retention purge', 1;
END;
GO
CREATE TRIGGER trg_retention_guard_visual_baseline_paths ON visual_baselines AFTER INSERT, UPDATE AS
BEGIN
  SET NOCOUNT ON;
  IF EXISTS (
    SELECT 1 FROM inserted i LEFT JOIN deleted d ON d.id=i.id
    LEFT JOIN conversion_jobs ci ON ci.id=i.job_id
    LEFT JOIN conversion_jobs cd ON cd.id=d.job_id
    WHERE (ci.blobs_purged_at IS NOT NULL OR cd.blobs_purged_at IS NOT NULL)
      AND ((d.id IS NULL AND i.image_object_key IS NOT NULL)
        OR (d.id IS NOT NULL AND EXISTS(SELECT i.job_id,i.image_object_key EXCEPT SELECT d.job_id,d.image_object_key)))
  ) THROW 51073, 'Blob references cannot be added or changed after retention purge', 1;
END;
GO
CREATE TRIGGER trg_retention_guard_fidelity_page_paths ON visual_fidelity_pages AFTER INSERT, UPDATE AS
BEGIN
  SET NOCOUNT ON;
  IF EXISTS (
    SELECT 1 FROM inserted i LEFT JOIN deleted d ON d.id=i.id
    LEFT JOIN conversion_jobs ci ON ci.id=i.job_id
    LEFT JOIN conversion_jobs cd ON cd.id=d.job_id
    WHERE (ci.blobs_purged_at IS NOT NULL OR cd.blobs_purged_at IS NOT NULL)
      AND ((d.id IS NULL AND (i.render_object_key IS NOT NULL OR i.baseline_object_key IS NOT NULL OR i.heatmap_object_key IS NOT NULL))
        OR (d.id IS NOT NULL AND EXISTS(SELECT i.job_id,i.render_object_key,i.baseline_object_key,i.heatmap_object_key EXCEPT SELECT d.job_id,d.render_object_key,d.baseline_object_key,d.heatmap_object_key)))
  ) THROW 51074, 'Blob references cannot be added or changed after retention purge', 1;
END;
GO
CREATE TRIGGER trg_retention_guard_conversion ON conversion_jobs AFTER INSERT, UPDATE AS
BEGIN
  SET NOCOUNT ON;
  IF EXISTS (
    SELECT 1 FROM inserted i JOIN deleted d ON d.id=i.id
    WHERE d.blobs_purged_at IS NOT NULL AND EXISTS (
      SELECT i.blobs_purged_at,i.status,i.source_file_path,i.output_file_path,
             i.envelope_kek_provider,i.envelope_kek_version,i.envelope_iv,
             i.envelope_auth_tag,i.envelope_wrapped_dek,i.envelope_plain_size_bytes
      EXCEPT
      SELECT d.blobs_purged_at,d.status,d.source_file_path,d.output_file_path,
             d.envelope_kek_provider,d.envelope_kek_version,d.envelope_iv,
             d.envelope_auth_tag,d.envelope_wrapped_dek,d.envelope_plain_size_bytes
    )
  ) THROW 51075, 'Purged conversion blob state is immutable', 1;

  IF EXISTS (
    SELECT 1 FROM inserted i LEFT JOIN deleted d ON d.id=i.id
    WHERE i.blobs_purged_at IS NOT NULL AND (d.id IS NULL OR d.blobs_purged_at IS NULL)
      AND (i.status NOT IN ('completed','completed_unverified','failed')
        OR i.output_file_path IS NOT NULL OR i.envelope_kek_provider IS NOT NULL
        OR i.envelope_kek_version IS NOT NULL OR i.envelope_iv IS NOT NULL
        OR i.envelope_auth_tag IS NOT NULL OR i.envelope_wrapped_dek IS NOT NULL
        OR i.envelope_plain_size_bytes IS NOT NULL
        OR NOT EXISTS (
          SELECT 1 FROM retention_purge_jobs p
          WHERE p.conversion_job_id=i.id
            AND NOT EXISTS (SELECT 1 FROM retention_purge_objects o WHERE o.purge_job_id=p.id AND o.state<>'succeeded')
            AND NOT EXISTS (
              SELECT 1 FROM (
                SELECT i.source_file_path object_key UNION SELECT i.output_file_path
                UNION SELECT d.output_file_path
                UNION SELECT pp.output_file_path FROM pbix_postprocess_jobs pp WHERE pp.job_id=i.id
                UNION SELECT pp.validated_pbix_path FROM pbix_postprocess_jobs pp WHERE pp.job_id=i.id
                UNION SELECT vf.output_file_path FROM visual_fidelity_jobs vf WHERE vf.job_id=i.id
                UNION SELECT vb.image_object_key FROM visual_baselines vb WHERE vb.job_id=i.id
                UNION SELECT vp.render_object_key FROM visual_fidelity_pages vp WHERE vp.job_id=i.id
                UNION SELECT vp.baseline_object_key FROM visual_fidelity_pages vp WHERE vp.job_id=i.id
                UNION SELECT vp.heatmap_object_key FROM visual_fidelity_pages vp WHERE vp.job_id=i.id
              ) required
              WHERE required.object_key IS NOT NULL AND NOT EXISTS (
                SELECT 1 FROM retention_purge_objects o
                WHERE o.purge_job_id=p.id AND o.object_key=required.object_key AND o.state='succeeded'
              )
            )
        ))
  ) THROW 51076, 'Retention completion requires complete succeeded evidence', 1;
END;
GO