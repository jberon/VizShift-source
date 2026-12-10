-- 0054 — Task #449: confirmed QVD inventories for variable/loop scripts.
--
-- Static analysis cannot resolve QVD paths built from Qlik variables,
-- loops, or unfetched $(Include=…) files. Such scripts carry
-- parse-completeness caveats (Task #296), and their extracted QVD list may
-- be INCOMPLETE — which silently skews registry impact scans and the
-- landing-requirements workbook while the app looks fully inventoried.
-- This table stores the human close-out: a reviewer opened the flagged
-- script, added any missed QVD references, and confirmed the list is
-- complete.
--
--   script_sha256 — sha256 of the EXACT load-script text the reviewer
--                   confirmed; a changed script makes the confirmation go
--                   stale and the flag resurface (signature binding, same
--                   idea as qvd_collision_dismissals).
--   added_refs    — JSON array of {basename, dirPaths} the reviewer added
--                   by hand, merged into job_qvd_index through the same
--                   row builder the automatic scan uses (only while the
--                   confirmation is fresh).
--
-- One row per job; who/when history lives in the audit chain
-- (qvd_registry_changed + details.op inventory_confirmed /
-- inventory_confirmation_revoked).
--
-- FK note (Task #253 contract): single ON DELETE CASCADE path from
-- conversion_jobs — no manual-cleanup entry needed in deleteConversionJobs.
IF OBJECT_ID('qvd_inventory_reviews', 'U') IS NULL
BEGIN
  CREATE TABLE [qvd_inventory_reviews] (
    [job_id] UNIQUEIDENTIFIER NOT NULL CONSTRAINT [pk_qvd_inventory_reviews] PRIMARY KEY,
    [script_sha256] NVARCHAR(64) NOT NULL,
    [added_refs] NVARCHAR(MAX) NULL,
    [note] NVARCHAR(2000) NULL,
    [confirmed_by] UNIQUEIDENTIFIER NULL,
    [confirmed_at] DATETIME2 NOT NULL CONSTRAINT [df_qir_confirmed_at] DEFAULT SYSUTCDATETIME(),
    CONSTRAINT [qvd_inventory_reviews_job_fk] FOREIGN KEY ([job_id])
      REFERENCES [conversion_jobs]([id]) ON DELETE CASCADE,
    CONSTRAINT [qvd_inventory_reviews_added_refs_json_chk]
      CHECK ([added_refs] IS NULL OR ISJSON([added_refs]) = 1)
  );
END
GO
