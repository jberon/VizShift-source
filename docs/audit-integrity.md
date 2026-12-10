# Audit Log Integrity (Tamper-Evident Hash Chain)

VizShift's `audit_logs` table is an **append-only hash chain**. Every row
carries a SHA-256 `row_hash` over its canonical payload **plus** the
`row_hash` of the immediately preceding row. Any silent mutation, deletion,
or out-of-band insert breaks the chain at that point and is detectable by
walking the table from the genesis row forward.

This document describes how the chain works, how to verify it, how to
anchor it to external WORM storage for stronger guarantees, and what the
chain does — and does not — protect against.

---

## Properties at a glance

| Property | Value |
|---|---|
| Hash function | SHA-256 |
| Canonical payload | sorted-key JSON of `{id, jobId, action, details, ipAddress, userAgent, userId, username, createdAt}` |
| Genesis row | `prev_hash = NULL`, hashes prev as the literal string `GENESIS\n` |
| Concurrency control | `EXEC sp_getapplock @Resource='audit_chain', @LockMode='Exclusive', @LockOwner='Transaction'` per insert (see `server/audit/chain.ts`) |
| Verification cost | O(N) row scans + O(N) SHA-256 updates; ~0.5 ms / row on commodity hardware |
| Storage overhead | Two `text` columns per row (~130 bytes) |

---

## What it protects against

| Attack | Detection |
|---|---|
| DBA modifies the `details` JSON of a historical row | `row_hash` recomputes to a different value → break flagged at that ID |
| DBA deletes an incriminating row | The next row's `prev_hash` no longer matches the new neighbor's `row_hash` → break flagged at the surviving neighbor |
| DBA inserts a fake row out-of-band | The forged row almost certainly has no valid `prev_hash`/`row_hash` pair → break flagged at the forgery, **and** at every legitimate row after it |
| DBA shifts a row's `created_at` to reorder | Canonical payload includes the timestamp → recomputes to a different `row_hash` → break flagged |

## What it does NOT protect against

The chain is detective, not preventive. An attacker with **read+write**
access to the database AND the ability to silently restart the chain from
a chosen point can rewrite the past, then recompute every downstream
`row_hash` from the alteration forward. They produce a chain that
verifies internally but no longer matches the chain you'd captured
externally.

To close this gap, anchor the latest `row_hash` to an **external,
operator-out-of-band, write-once-read-many (WORM)** sink on a regular
cadence. Recommended options, in increasing strength:

1. **Daily**: append the current tail `row_hash` + timestamp to a file
   on an S3 bucket with **Object Lock** in compliance mode (or NetApp
   StorageGRID with retention).
2. **Hourly**: as above + co-sign with an HSM-backed key.
3. **Real-time**: stream every new `row_hash` to an external append-only
   log (Kafka with immutable retention, AWS QLDB, blockchain notary).

A clean weekly cadence covers a HIPAA audit posture with
minimal operational overhead.

---

## Algorithm

Pseudo-code for a single insert (the real implementation lives in
`server/audit/chain.ts → appendAuditLog`):

```
BEGIN TRANSACTION;
EXEC sp_getapplock                                -- serialize chain writes
  @Resource='audit_chain',
  @LockMode='Exclusive',
  @LockOwner='Transaction',
  @LockTimeout=10000;
SELECT TOP 1 row_hash FROM audit_logs             -- find current tail
  ORDER BY created_at DESC, id DESC;
prev_hash := tail.row_hash OR NULL                -- NULL on genesis row

id        := lowercase(randomUUID())              -- generated in JS so it
created_at:= nextChainTimestamp(tail.created_at)  -- can be mixed into the hash
                                                  -- (now-UTC, clamped to
                                                  --  tail + 1 ms if the clock
                                                  --  hasn't advanced)
payload   := canonical_json({id, jobId, action, details,
                             ipAddress, userAgent,
                             userId, username, createdAt})
row_hash  := SHA-256(prev_hash OR 'GENESIS' || '\n' || payload)

INSERT INTO audit_logs (...payload..., prev_hash, row_hash);
  -- created_at is inserted as CAST('<iso-8601>' AS DATETIME2(3)) so the
  -- stored value is bit-identical to the hashed value (see "Round-trip
  -- contract" below)
COMMIT TRANSACTION;                               -- releases the applock
```

### Why an applock?

A naive `SELECT TOP 1 ... ORDER BY created_at DESC` followed by an
INSERT is racy under concurrent writers — two transactions can read the
same tail and both insert, producing a fork. SQL Server's
`sp_getapplock` with `@LockOwner='Transaction'` is the analogue of
Postgres' `pg_advisory_xact_lock`: it serializes only chain-write
transactions, leaves all reads unaffected, and releases automatically
at COMMIT/ROLLBACK so a crashed writer can't wedge the queue. Audit
volume is low (one row per user-visible action) so contention is
negligible.

### Canonicalization

JSON object key order is implementation-defined, so we explicitly sort
keys at every nesting level before hashing. Dates are emitted as
ISO-8601 UTC strings. Undefined values are dropped. See
`server/audit/chain.ts → canonicalize` for the exact rules and unit
tests in `server/audit/chain.test.ts`.

### Round-trip contract (write must equal read-back)

Verification recomputes each `row_hash` from the **persisted** row, so
every hashed field must survive the SQL Server round-trip bit-identically.
Three SQL Server behaviors would silently break that if left unhandled
(they did — every pre-2026-07-07 dev row was broken; see the changelog):

1. **Timestamps — legacy `DATETIME` precision loss.** Binding a JS
   `Date` parameter makes tedious send legacy `DATETIME` (1/300 s ticks),
   so a hashed `….175Z` could be stored as `….177`. The writer therefore
   inserts `created_at` as `CAST('<iso-8601>' AS DATETIME2(3))` — string
   literal in, millisecond-exact out. Helper: `toSqlDatetime2()`.
2. **GUID casing.** `randomUUID()` is lowercase but `UNIQUEIDENTIFIER`
   reads back UPPERCASE. The contract is **lowercase everywhere**: the
   writer lowercases `id` / `jobId` / `userId` before hashing and the
   verifier normalizes read-back GUIDs to lowercase before recomputing
   (`normalizeGuid()`).
3. **Same-millisecond ordering.** Verification replays rows in
   `(created_at, id)` order. Two rows in the same millisecond could
   replay in a different order than they were chained, so the writer
   clamps each new `created_at` to at least `tail.created_at + 1 ms`
   (`nextChainTimestamp()`), making the replay order provably identical
   to the write order.

Any change to these rules is a chain-format change: existing rows will
stop verifying, so treat it like a hash-algorithm migration (dual-verify
window + documented cutover), never a silent edit.

### Chain rows outlive job deletion

`audit_logs.job_id` deliberately has **no foreign key** (migration
`0040_audit_chain_survives_job_delete.sql`). The original
`ON DELETE CASCADE` FK meant deleting a job also deleted its audit rows —
punching holes mid-chain and permanently breaking verification.
`ON DELETE SET NULL` would be just as destructive because `job_id` is part
of the hashed payload. Audit rows must record history verbatim and outlive
the entities they reference: a dangling `job_id` simply means "that job has
since been deleted" and pairs with the corresponding `file_deleted` row.
This FK drop is a recorded, intentional migration-contract break
(baseline re-captured as `migration-contracts/v0.2.0.json`).

---

## Verifying the chain

### From the API (admin only)

```bash
# Verify the entire chain
curl -s -b cookies.txt https://vizshift.example/api/admin/audit/verify | jq

# Verify a date-bounded slice (recommended for installations with >1M rows)
curl -s -b cookies.txt \
  "https://vizshift.example/api/admin/audit/verify?since=2026-04-01T00:00:00Z&until=2026-05-01T00:00:00Z" \
  | jq
```

Response shape:

```json
{
  "ok": true,
  "totalRows": 14823,
  "brokenRowIds": []
}
```

If `ok` is `false`, the response includes `firstBreak` with the row ID
and the expected vs. actual hashes — start the forensic investigation
there.

### From SQL (read-only, off-host)

For occasional ad-hoc verification from a bastion host without going
through the app, replicate the canonicalization in a small script — see
`server/audit/chain.ts` for the algorithm. The hash function is plain
SHA-256, so any language works; the only subtlety is the canonical JSON.

### Capturing the latest tail (WORM anchoring)

#### Quick one-liner (ad-hoc, manual)

```bash
curl -s -b cookies.txt \
  https://vizshift.example/api/admin/audit/tail?limit=1 \
  | jq '.rows[0].rowHash' \
  | aws s3 cp - "s3://compliance-anchors/vizshift/$(date -Iseconds).txt" \
      --object-lock-mode COMPLIANCE \
      --object-lock-retain-until-date "$(date -d '+7 years' -Iseconds)"
```

This is fine for spot checks but does **not** verify the chain before
anchoring — if the chain is already broken you would be granting the
tampered tail forensic legitimacy. For production use the script below.

#### Production: `scripts/anchor-audit-chain.ts` + systemd timer

The repository ships an opinionated anchor script that:

1. Calls `/api/admin/audit/verify` first — exits non-zero **before**
   writing anything if the chain is broken. The systemd unit's
   `ExecStart=` chains the upload with `&&` so a verify failure also
   skips the upload (the right call: never anchor a tampered state).
2. Calls `/api/admin/audit/tail?limit=1` for the current tail row.
3. Writes a small JSON anchor document
   (`vizshift-anchor-<ISO8601>.json`) containing the source hostname,
   verify result, tail row id/timestamp, and `rowHash`/`prevHash`.
4. Prints the anchor's local path on **stdout** (and only that) so the
   upload step can capture it as `$ANCHOR`. All informational and
   error messages go to **stderr**.
5. On a greenfield install where the chain is empty, exits 0 with
   **empty stdout** so the systemd unit's `[[ -n "$ANCHOR" ]]` guard
   skips the upload cleanly without paging. On a broken chain, exits
   non-zero before writing anything (you must not anchor a tampered
   state).

Operate it via the example unit pair in `deploy/systemd/`:

- `vizshift-audit-anchor.service` — one-shot that runs the script and
  uploads the anchor (example uses `aws s3 cp` with Object Lock COMPLIANCE
  mode and a 7-year retain-until date matching HIPAA audit retention).
  Hardened with `NoNewPrivileges`, `ProtectSystem=strict`, `PrivateTmp`,
  and a tight `ReadWritePaths=` allowlist.
- `vizshift-audit-anchor.timer` — nightly at 02:15 local with
  `RandomizedDelaySec=15min` (fleet de-jitter) and `Persistent=true`
  (catch up on next boot if the host was offline during the slot).

Install on the application host:

```bash
sudo cp deploy/systemd/vizshift-audit-anchor.{service,timer} /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now vizshift-audit-anchor.timer
systemctl list-timers vizshift-audit-anchor.timer
```

Provision a dedicated service account (e.g. `audit-anchor@example.org`,
role `admin`), capture its session cookie to `/etc/vizshift/anchor.cookie`
with `chmod 0400 owner=vizshift`, and rotate it on the same cadence as
your other service-account credentials. Do **not** reuse a human admin
account.

For non-AWS WORM stores, replace the `aws s3 cp` line with:

| Store | Command |
|---|---|
| Azure Blob (immutability policy) | `az storage blob upload --account-name … --container-name compliance-anchors --auth-mode login --file "$ANCHOR" --name "$(basename "$ANCHOR")"` |
| MinIO (retention) | `mc cp --retention-mode COMPLIANCE --retention-duration 2557d "$ANCHOR" alias/compliance-anchors/vizshift/` |
| NetApp SnapLock | Drop the file into a SnapLock-Compliance volume mount; the WORM clock starts on close. |

Health check: `systemctl is-failed vizshift-audit-anchor.service` — page
on any value other than `inactive`.

---

## Operations

### Verification cadence

| Cadence | Run from | Why |
|---|---|---|
| Hourly | Prometheus blackbox or a synthetic curl | Detect tamper within an hour |
| Nightly | Backup pipeline (after `BACKUP DATABASE`) | Confirm the snapshot you took is consistent |
| On-demand | After any unexpected DB outage, role change, or restore | Confirm restore left the chain intact |
| Quarterly | Restore drill from `docs/backup-restore.md` | Prove backups verify against an externally anchored hash |

### What to do when verification fails

1. **Do not panic-write to `audit_logs`.** New inserts will continue to
   chain off the current (broken) tail and obscure the forensic trail.
2. Capture the response from `GET /api/admin/audit/verify` — `firstBreak`
   names the exact row ID where the chain diverges.
3. Compare against your most recent **externally anchored** tail hash.
   If the anchored hash does not match the current chain, you have proof
   of tampering and a precise time bound (between the anchor's timestamp
   and now).
4. Restore from the most recent verified-good backup and replay any
   confirmed-legitimate activity since.
5. Open an incident per `docs/troubleshooting.md`.

---

## Backfilling pre-Sprint-9 rows

Audit rows written before Sprint #9 have empty `row_hash` and `prev_hash`
columns (the schema default). They are **not** part of the verifiable
chain — they're history. The verification walk treats the genesis of the
chain as the first row with a non-empty `row_hash`. To re-anchor, run a
one-time SQL to delete legacy rows or rewrite them from a clean baseline;
contact the maintainers for a migration script tuned to your data shape.

For greenfield installations there is nothing to do — every row written
from day one is part of the chain.

---

## Audit action catalog

The `action` column is constrained to the exact values in
`auditActionValues` (`shared/schema.ts`) — the same list baked into the
MSSQL migration and the immovable sqlite baseline CHECK. **Never add a new
action casually**: a new value is a 4-place lockstep change, so prefer a
`details.op` variant under an existing action.

This catalog is **machine-verified** by `server/audit/auditCatalog.test.ts`:

- every action listed here must exist in `auditActionValues`, and every
  value in `auditActionValues` must appear here (set equality), and
- every `action: "…"` string literal in non-test `server/` + `scripts/`
  source must be a constraint value — this is the guard that catches the
  historical `readiness_ack` bug class, where an out-of-constraint action
  (hidden behind `as any`) made every write blow up at the DB layer.

### Job lifecycle

| Action | Emitter | Trigger |
| --- | --- | --- |
| `file_uploaded` | `server/routes/jobs.ts`, `server/routes/migration.ts` | Source file accepted for conversion |
| `conversion_started` | `server/routes/jobs.ts`, `server/routes/workers.ts` | Job begins processing (inline or worker claim) |
| `conversion_progress` | — | Legacy rows only; no active emitter (kept for historical data) |
| `conversion_completed` | `server/worker/processor.ts` | Conversion finished with verified output |
| `conversion_completed_unverified` | `server/worker/processor.ts` | Conversion finished but verification could not run |
| `conversion_failed` | `server/worker/processor.ts`, `server/routes/workers.ts` | Conversion errored out |
| `conversion_requeued` | `server/routes/qvdRegistry.ts`, `server/storage/jobsRequeue.ts`, `server/worker/processor.ts` | Job re-enqueued (registry retarget, stale-claim reap, manual) |
| `conversion_requeue_evaluated` | `server/routes/qvdRegistry.ts` | Requeue candidate evaluated (decision recorded either way) |
| `file_downloaded` | `server/routes/jobs.ts`, `admin.ts`, `audit.ts`, `download.ts`, `translationReport.ts`, `fidelityReport.ts`, `landingRequirements.ts`, `metering.ts`, `punchList.ts`, `connectionReadiness.ts`, `qvdRegistry.ts`, `analysis.ts`, `diagnostics.ts`, `aiChat.ts` | Any export leaves the app — see details.op variants below. Also hosts the admin cross-user chat disclosure ops (`chat_admin_read` / `chat_admin_list` / `chat_admin_share_created`). `auditCatalog.test.ts` enforces a per-file `Content-Disposition` inventory: a new attachment route fails CI until it gets an audit decision |
| `file_deleted` | `server/routes/jobs.ts`, `aiChat.ts` | Job/file deletion; admin deletion of another user's chat conversation (op `chat_admin_delete`) or revocation of another user's share link (op `chat_admin_share_revoked`) |

### Conversion approval workflow

| Action | Emitter | Trigger |
| --- | --- | --- |
| `conversion_submitted` | `server/services/conversionApproval.ts` | Approval state machine: draft → submitted |
| `conversion_reviewed` | `server/services/conversionApproval.ts` | Approval state machine: submitted → reviewed |
| `conversion_approved` | `server/services/conversionApproval.ts` | Approval state machine: reviewed → approved (human-only) |
| `conversion_rejected` | `server/services/conversionApproval.ts` | Approval state machine: rejection at any stage |

### Access control & identity

| Action | Emitter | Trigger |
| --- | --- | --- |
| `admin_created` | `server/routes/auth.ts` | First-run bootstrap admin created |
| `abac_scope_denied` | `server/middleware/scope.ts`, `server/routes/uploads.ts`, `aiChat.ts`, others | Scope/entitlement denial (incl. `op: object_access_denied` for object fetches and `op: chat_admin_write_denied` for refused admin writes inside another user's chat) |
| `user_scope_updated` | `server/routes/userScope.ts` | Per-user ABAC scope changed |
| `group_role_mapping_changed` | `server/routes/groupRoleMapping.ts` | AD/SSO group→role mapping changed |
| `user_invited` | `server/routes/invitations.ts` | Invitation issued |
| `user_invite_accepted` | `server/routes/invitations.ts` | Invitation redeemed |
| `user_invite_revoked` | `server/routes/invitations.ts` | Invitation revoked |
| `auth_settings_changed` | `server/routes/authSettings.ts` | Auth provider/idle-timeout settings changed |

### AI governance

| Action | Emitter | Trigger |
| --- | --- | --- |
| `ai_credentials_updated` | `server/routes/aiSettings.ts` | AI provider credentials stored/replaced |
| `ai_credentials_cleared` | `server/routes/aiSettings.ts` | AI provider credentials removed |
| `ai_outbound_blocked` | `server/services/openaiClient.ts` | Outbound AI call blocked by PHI policy |
| `ai_outbound_redacted` | `server/services/openaiClient.ts` | Outbound AI payload redacted before send |
| `ai_outbound_consented` | `server/services/openaiClient.ts` | Outbound AI call allowed under recorded consent |
| `phi_outbound_policy_changed` | `server/routes/aiGovernance.ts` | PHI outbound policy changed |
| `ai_suggestion_proposed` | `server/routes/aiSuggestions.ts`, `server/worker/processor.ts` | AI mapping suggestion generated |
| `ai_suggestion_accepted` | `server/routes/aiSuggestions.ts` | Suggestion accepted by a human |
| `ai_suggestion_rejected` | `server/routes/aiSuggestions.ts` | Suggestion rejected by a human |

### QVD registry & data sources

| Action | Emitter | Trigger |
| --- | --- | --- |
| `qvd_registry_changed` | `server/routes/qvdRegistry.ts`, `qvdCollisions.ts`, `qvdLineage.ts`, `qvdInventory.ts`, `fabricMovement.ts` | Any registry mutation, registry-evidence review, or Fabric data-movement action — see details.op variants below |
| `qvd_registry_validated` | `server/services/qvdRegistryDriftDetector.ts` | Registry entry validated against upstream |
| `qvd_registry_drift_detected` | `server/services/qvdRegistryDriftDetector.ts` | Upstream drift detected |
| `watcher_ingested` | `server/routes/watcherIngest.ts` | Directory-watcher sidecar delivered a file |
| `data_sources_discovered` | `server/worker/processor.ts`, `server/services/reportGuidanceBackfill.ts` | Source-system inventory extracted from a script |

### Artifacts, fidelity & validation

| Action | Emitter | Trigger |
| --- | --- | --- |
| `validation_suite_generated` | `server/worker/processor.ts` | Validation suite produced for a job |
| `validation_suite_regenerated` | `server/routes/admin.ts` | Validation suite regenerated on demand |
| `visuals_translated` | `server/worker/processor.ts` | Visual layer translated |
| `section_access_translated` | `server/worker/processor.ts` | Section-access rules translated to RLS |
| `pbix_postprocess_enqueued` | `server/worker/processor.ts` | PBIX post-process job queued |
| `pbix_postprocess_claimed` | `server/routes/postprocess.ts` | Sidecar claimed a post-process job |
| `pbix_postprocess_completed` | `server/routes/postprocess.ts` | Sidecar returned a validated PBIX |
| `pbix_postprocess_failed` | `server/routes/postprocess.ts` | Post-process failed |
| `visual_baseline_uploaded` | `server/routes/visualFidelity.ts` | Baseline screenshot stored |
| `visual_baseline_cleared` | `server/routes/visualFidelity.ts` | Baseline screenshot removed |
| `visual_fidelity_enqueued` | `server/worker/processor.ts` | Visual-fidelity render job queued |
| `visual_fidelity_claimed` | `server/routes/visualFidelity.ts` | Sidecar claimed a render job |
| `visual_fidelity_completed` | `server/routes/visualFidelity.ts` | Render/compare finished |
| `visual_fidelity_failed` | `server/routes/visualFidelity.ts` | Render/compare failed |
| `visual_fidelity_threshold_updated` | `server/routes/visualFidelity.ts` | Pass/fail threshold changed |
| `measure_fidelity_settings_updated` | `server/routes/measureFidelitySettings.ts` | Comparator config changed |
| `measure_fidelity_run` | `server/routes/readiness.ts`, `server/worker/processor.ts` | Measured-fidelity comparison executed |

### Encryption & secrets

| Action | Emitter | Trigger |
| --- | --- | --- |
| `blob_encrypted` | `server/routes/jobs.ts`, `postprocess.ts`, `visualFidelity.ts` | Object encrypted at rest on write |
| `blob_decrypt_failed` | — | Reserved; no active emitter (kept for historical data) |
| `blob_backfill_encrypted` | `scripts/encrypt-existing-blobs.ts` | Backfill pass encrypted a pre-existing object |
| `kek_rotation_started` | `scripts/rotate-kek.ts` | KEK rotation began |
| `kek_rotation_progress` | `scripts/rotate-kek.ts` | KEK rotation checkpoint |
| `kek_rotation_completed` | `scripts/rotate-kek.ts` | KEK rotation finished |
| `kek_rotation_failed` | `scripts/rotate-kek.ts` | KEK rotation aborted |
| `secret_rotated` | `server/services/secrets/provider.ts`, `scripts/rotate-app-secret.ts` | Managed secret written / `SESSION_SECRET` re-wrap (see details.op) |
| `bucket_encryption_audit` | `scripts/audit-bucket-encryption.ts` | Bucket-wide encryption posture scan |

### Governance records & platform ops

| Action | Emitter | Trigger |
| --- | --- | --- |
| `governance_record_created` | `server/routes/governance.ts`, `analysis.ts`, `dataSources.ts`, others via `auditedGovernanceMutation` (Task #550: the mutation and its chain row commit in ONE transaction — `storage.runAuditedMutation` — so a failed append rolls the state change back) | Governance record created |
| `governance_record_updated` | same emitters | Governance record updated — incl. `recordType: readiness_check_ack` with `op: readiness_ack` / `readiness_unack` |
| `governance_record_deleted` | same emitters — written ONLY when a row was actually removed: audited delete storage methods return row-affected booleans, the entry builder returns `null` for a no-op (missing/already-deleted id → 404, no chain row) | Governance record deleted |
| `migration_forward_only_approved` | `scripts/mssql-migrate.ts` | Operator approved a forward-only migration |
| `lineage_emitted` | `server/services/lineage/index.ts` | OpenLineage event dispatched |
| `lineage_dispatch_failed` | `server/services/lineage/index.ts` | OpenLineage dispatch failed |
| `incremental_refresh_defaults_updated` | `server/routes/incrementalRefresh.ts` | Incremental-refresh defaults changed |
| `incremental_refresh_defaults_cleared` | `server/routes/incrementalRefresh.ts` | Incremental-refresh defaults reset |
| `storage_mode_decisions_updated` | `server/routes/storageMode.ts` | Import/DirectQuery decisions changed |
| `quota_exceeded` | `server/services/metering.ts` | Department quota breached |
| `quota_set` | `server/routes/metering.ts` | Quota configured |
| `quota_cleared` | `server/routes/metering.ts` | Quota removed |
| `chargeback_emitted` | `server/worker/chargebackScheduler.ts` | Chargeback report emitted |
| `autopilot_advanced` | `server/services/autopilot.ts` | Auto-pilot advanced an approval (≤ reviewed) |
| `autopilot_config_changed` | `server/routes/autopilot.ts` | Auto-pilot config changed |
| `branding_theme_updated` | `server/routes/branding.ts` | Org theme stored |
| `branding_theme_cleared` | `server/routes/branding.ts` | Org theme removed |
| `measure_naming_updated` | `server/routes/measureNaming.ts` | Measure-naming convention changed |
| `measure_naming_cleared` | `server/routes/measureNaming.ts` | Measure-naming convention reset |
| `ad_domain_updated` | `server/routes/adDomain.ts` | AD domain mapping changed |
| `ad_domain_cleared` | `server/routes/adDomain.ts` | AD domain mapping removed |
| `retention_purged` | `server/worker/retention.ts` | Retention sweep purged rows/objects |
| `demo_data_seeded` | `server/demo/demoData.ts` | Demo fixtures seeded |
| `demo_data_removed` | `server/demo/demoData.ts` | Demo fixtures removed |

### `details.op` variants worth knowing

| Action | `details.op` | Surface |
| --- | --- | --- |
| `file_downloaded` | *(none)* | Single PBIX download (`/api/download/:id`) |
| `file_downloaded` | `bulk_download` | Bulk PBIX zip (`/api/jobs/bulk-download`) |
| `file_downloaded` | `bulk_reports` | Bulk conversion-report export |
| `file_downloaded` | `translation_report_csv` | Translation report CSV export |
| `file_downloaded` | `fidelity_report_csv` | Per-dashboard fidelity CSV export |
| `file_downloaded` | `fidelity_estate_csv` | Estate fidelity CSV export |
| `file_downloaded` | `landing_requirements_csv` / `landing_requirements_xlsx` | Cloud-landing requirements export (CSV / Excel workbook; the JSON branch is a page read, unaudited) |
| `file_downloaded` | `export_history_download` | Export-history file pull (`/api/exports/:id/download`) |
| `file_downloaded` | `source_zip` | Source-code zip (best-effort audit; see below) |
| `file_downloaded` | `job_readme` | Per-job README.md download (`/api/jobs/:id/readme`) |
| `file_downloaded` | `punch_list_csv` / `punch_list_md` | "Finish in Power BI" punch-list export (CSV / Markdown; the JSON branch is a page read, unaudited) |
| `file_downloaded` | `pilot_plan_csv` / `pilot_plan_md` | Pilot coverage plan export (CSV / Markdown; the JSON coverage view is a page read, unaudited) |
| `file_downloaded` | `metering_chargeback_csv` / `metering_chargeback_pdf` | Chargeback report export per org+period |
| `file_downloaded` | `connection_evidence_csv` / `connection_evidence_pdf` | Connection-readiness evidence pack |
| `file_downloaded` | `registry_csv_template` | QVD-registry bulk-import CSV template (static template; audited for uniformity) |
| `file_downloaded` | `theme_json` | Power BI theme JSON export (`/api/themes/:id/export`) |
| `file_downloaded` | `diagnostics_bundle` | Admin diagnostics bundle (`/api/admin/diagnostics`) |
| `file_downloaded` | `windows_package` | Verified Windows x64 package (`/api/download/windows`); auth + shared download gate, version and archive SHA-256 recorded; best-effort portal-availability contract |
| `governance_record_updated` | `windows_security_recheck_requested` | Admin-only Windows advisory recheck request; recorded before starting, fail-closed if the audit write fails. The outcome is stored separately in the ZIP/lock/inventory-bound advisory receipt, not as a governance approval. |
| `file_downloaded` | `movement_definitions_json` | Fabric movement-definition bundle export (`/api/admin/fabric-movement/export`) |
| `file_downloaded` | `movement_evidence_pack` | Fabric movement evidence pack (CSV / PDF branches of one audited route; `details.format` records which) |
| `file_downloaded` | `chat_admin_read` | **Not a download** — admin read of *another user's* chat conversation, its messages, a chat wizard, or the conversation's share-link inventory (`server/routes/aiChat.ts`); reuses the disclosure action, `details.surface` records which endpoint (`conversation_get` / `messages_get` / `wizard_get`, the wizard read with `wizardId` — Task #533 / `shares_list` — Task #532). Owner reads are unaudited (Task #246) |
| `file_downloaded` | `chat_admin_list` | **Not a download** — admin listing another user's conversations or chat wizards via explicit `?userId=` (param-less lists return the admin's own records only); wizard lists carry `surface: wizard_list` (Task #533) |
| `file_downloaded` | `chat_admin_share_created` | Admin minted a share link for another user's conversation (support path); the insert and the chain row commit in ONE transaction (a failed append rolls the capability back); details carry pointers + expiry, never the bearer token |
| `file_deleted` | `chat_admin_delete` | Admin deleted another user's conversation (moderation); the delete and the chain row commit in ONE transaction — the chain can neither miss the delete nor record one that rolled back |
| `file_deleted` | `chat_admin_share_revoked` | Admin revoked another user's chat share link (moderation, Task #532); the share-row delete and the chain row commit in ONE transaction, and no row is written when nothing was deleted. Details carry pointers (share id, conversation id, owner, sharer, visibility) — never the bearer token. Sharer/owner self-revocation is deliberately unaudited, like other owner actions |
| `abac_scope_denied` | `chat_admin_write_denied` | Admin attempt to WRITE inside another user's conversation or chat wizard (`details.surface`: `message_post` / `feedback_edit` / `conversation_update` / `wizard_update`, the last with `wizardId` — Task #533) — refused with 403, and the refusal itself is chained |
| `file_downloaded` | `audit_chain_verify` | **Not a download** — chain verification reuses this action (`server/routes/audit.ts`); a dedicated action is deferred to avoid a constraint change |
| `qvd_registry_changed` | `probe_credentials_tested` | Stored probe sign-in tested against upstream |
| `qvd_registry_changed` | `movement_config_updated` | Fabric movement workspace/lakehouse config saved (Task #469) |
| `qvd_registry_changed` | `movement_credential_stored` / `movement_credential_deleted` | Entra service principal for the Fabric API stored / removed (metadata only — never secret material) |
| `qvd_registry_changed` | `movement_item_created` | Copy job item created in the customer workspace (minimal documented definition; source bound later in Fabric UI) |
| `qvd_registry_changed` | `movement_run_started` | Copy job run accepted by Fabric — row carries the job-instance id |
| `qvd_registry_changed` | `movement_run_status_changed` | Polled run status transitioned (e.g. InProgress→Completed / Failed with Fabric's failureReason); the Completed row + job-instance id is the "data moved" evidence |
| `qvd_registry_changed` | `movement_access_checked` | Read-only pre-create workspace-access check: the movement SP lists workspace items; details carry outcome `ok`/`failed` + failure classification (auth / tenant_setting / permissions / unreachable / unknown) and the verbatim detail (Task #484) |
| `qvd_registry_changed` | `movement_verification_recorded` | Arrival-verification verdict recorded (verified / mismatch / not_verifiable), keyed to the exact job-instance id it checked (Task #491) |
| `qvd_registry_changed` | `movement_bulk_create_completed` | Bulk "create all ready" pass finished — counts only (created / adopted / refused / failed / remaining); every item created in the pass also has its own `movement_item_created` row with `bulk: true` (Task #492) |
| `qvd_registry_changed` | `movement_bulk_run_completed` | Bulk "run all created" pass finished — counts only; a stale-scoped pass (Task #500) adds `staleOnly: true`; every run accepted in the pass also has its own `movement_run_started` row with `bulk: true` (Task #492) |
| `qvd_registry_changed` | `movement_follower_stalled` | The server-side run follower gave up on one run after repeated consecutive poll failures and stamped the visible stall marker on the mapping's state (Task #492) |
| `qvd_registry_changed` | `inventory_confirmed` | Reviewer confirmed a flagged app's QVD list (Task #449; sha-bound, may add missed refs) |
| `qvd_registry_changed` | `inventory_confirmation_revoked` | Reviewer revoked a QVD-inventory confirmation — app returns to "unconfirmed" |
| `secret_rotated` | `app_settings_rewrap` | `scripts/rotate-app-secret.ts` re-wrapped `app_settings` ciphertext |
| `governance_record_updated` | `readiness_ack` / `readiness_unack` | Go-live readiness check acknowledged / unacknowledged |
| `abac_scope_denied` | `object_access_denied` | Non-owner blocked from fetching a stored object |

### Deliberately unaudited surfaces

- **`GET /api/download/env`** — public `.env` template; contains no
  instance data.
- **JSON report reads** (translation/fidelity/estate without `?format=csv`,
  and the punch-list JSON branch) — page-view reads that back the UI;
  auditing them would flood the chain with rows proportional to page views.
  The CSV/Markdown attachment branches ARE audited.
- **Sidecar artifact fetches** (`visualFidelity.ts`, `postprocess.ts`
  service-token downloads) — machine-to-machine transfers inside one job's
  pipeline, already bracketed by `*_claimed` / `*_completed` rows.
- **`GET /api/download/source` and `GET /api/download/windows`** are audited
  **best-effort only**: the PORTAL_ONLY public portal must keep serving
  authenticated, gate-unlocked downloads when the DB is down, so an
  audit failure logs a sanitized warning instead of blocking the download.
- **Health/readiness probes** — no state change, no data egress.

Every entry above is enforced, not aspirational: the export-surface
inventory in `server/audit/auditCatalog.test.ts` counts
`Content-Disposition` sites per routes file and fails when a new
attachment route appears without an explicit audited/exception decision.

## Related docs

- `docs/security.md` — overall threat model, where this fits
- `docs/operations.md` — daily operational checks, audit archive procedure
- `docs/backup-restore.md` — restore drill that should include chain verify
- `docs/operations.md` — how to expose a `audit_chain_ok` gauge to Prometheus
