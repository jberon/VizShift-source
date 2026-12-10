-- 0007 — Task #449: confirmed QVD inventories for variable/loop scripts.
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
--                   confirmed. When a re-conversion changes the script the
--                   stored hash no longer matches, the confirmation goes
--                   stale, and the "QVD inventory unconfirmed" flag
--                   resurfaces automatically (same signature-binding idea
--                   as qvd_collision_dismissals).
--   added_refs    — JSON array of {basename, dirPaths} the reviewer added
--                   by hand. Merged into job_qvd_index through the SAME
--                   row builder the automatic scan uses, inside the same
--                   write transactions (only while the confirmation is
--                   fresh), so registry impact and supply-chain rollups
--                   see them like any scanned reference.
--
-- One row per job (re-confirmation replaces it); the who/when history
-- lives in the audit chain (qvd_registry_changed + details.op
-- inventory_confirmed / inventory_confirmation_revoked).
--
-- FK note (Task #253 contract): single ON DELETE CASCADE path from
-- conversion_jobs — no manual-cleanup entry needed in deleteConversionJobs.
CREATE TABLE qvd_inventory_reviews (
  job_id TEXT PRIMARY KEY NOT NULL REFERENCES conversion_jobs(id) ON DELETE CASCADE,
  script_sha256 TEXT NOT NULL,
  added_refs TEXT CHECK (added_refs IS NULL OR json_valid(added_refs)=1),
  note TEXT,
  confirmed_by TEXT,
  confirmed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
