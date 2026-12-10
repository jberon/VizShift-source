# Migrations Policy

This file is the authoritative list of **forward-only** migrations and
the rules that govern how new migrations are added, reviewed, and
rolled back. It is consulted by:

- `scripts/migration-dry-run.ts` — refuses to greenlight any forward
  migration that lacks a `.down.sql` AND is not listed below.
- `scripts/mssql-rollback.ts` — refuses to roll back past a
  forward-only migration without a manual remediation plan.
- The customer Change Advisory Board (CAB) — every entry in the
  forward-only list requires a named approver attached to the PR that
  introduced it AND a corresponding `audit_log` row of action
  `migration_forward_only_approved` written by `scripts/mssql-migrate.ts`
  immediately after the apply commits. The runner refuses to apply a
  forward-only migration without `MIGRATION_FORWARD_ONLY_APPROVER`
  being set; the approver name + filename + sha256 land in the
  tamper-evident audit chain (G5).

Recovery metadata is a separate, complete-inventory control. The strict,
hash-pinned `migrations/recovery-requirements.json` manifest must classify
every MSSQL and SQLite forward migration. Being listed there does not by
itself make a migration forward-only or satisfy the named-approver rule in
this section.

## Rules

1. **Default is reversible.** Every new forward migration MUST ship
   with a paired `NNNN_*.down.sql`. The dry-run harness is wired to
   block CI if it does not.
2. **Forward-only is rare.** A migration may be tagged forward-only
   only when the inverse is destructive in a way no DBA would sanction
   (e.g. dropping the entire schema would drop user data). Adding new
   tables, adding columns, extending a CHECK enum, and creating an
   index are ALL reversible — no exception.
3. **Named approver.** A forward-only entry below MUST include the
   approver's name and the date. PRs without this metadata are
   blocked at code review.
4. **Production is additive-only.** The customer CAB additionally
   requires that no production migration drops a column or table
   without a separate change ticket, regardless of whether the
   migration has a `.down.sql` for development.
5. **Fresh-install exemption.** The approver requirement exists
   because forward-only migrations cannot be rolled back — it protects
   *existing* data. On a **fresh database** (zero `__schema_migrations`
   rows AND no application tables — the runner probes for
   `audit_logs`, the same canary its legacy-backfill path uses) there
   is nothing to lose, so `scripts/mssql-migrate.ts` waives
   `MIGRATION_FORWARD_ONLY_APPROVER` for the initial apply and records
   `applied_by='fresh-install'` in the ledger. Any non-empty database
   (an upgrade) keeps the approver gate unchanged. This is what lets
   `install.sh` / `setup.ps1` / `npm run db:push` stand up an
   evaluation instance without a CAB ticket.

## Forward-only migrations

- `0001_initial.sql` — Brian R., 2026-04-22 — initial schema (66
  tables). Inverse would be a full DROP SCHEMA which is identical
  to deleting the database. Operators who need a clean slate are
  directed to create a fresh database and re-apply from scratch
  instead. Documented in `docs/migrations.md` § "Resetting".
- `0058_chat_owner_required.sql` — Joshua Beron (project owner),
  2026-08-24, Task #534 — DELETEs ownerless (NULL `user_id`) legacy
  chat conversations under the chat retention decision
  (`docs/changelog.md` 2026-08-24), cascading through messages, share
  links and wizard state, before adding the owner-required CHECK. No
  down file can restore deleted healthcare chat content — restore is
  from a pre-upgrade backup only, so this ships **without**
  `.down.sql` and rollback hard-floors here. Capture
  `scripts/report-ownerless-chats.ts` output before applying.
- `0011_chat_owner_required.sql` — Joshua Beron (project owner),
  2026-08-24, Task #534 — the **sqlite** twin of 0058 (same delete +
  trigger-pair guard; sqlite migrations have no down files at all).
  Listed here so the sqlite boot auto-migrate path demands the same
  `MIGRATION_FORWARD_ONLY_APPROVER` on upgrades — an upgraded local
  install refuses to boot-migrate past this deletion without a named
  approver, while fresh installs keep the standard exemption.

### Implicit rollback floor (not policy-tagged, structural)

- `0018_schema_migrations.sql` — the ledger-bootstrap. `runRollback`
  treats this as an automatic forward-only floor at rollback time
  (apply is unrestricted — that's how the ledger comes into being).
  Rolling it back would DROP the `__schema_migrations` table itself,
  leaving applied schema with no ledger and breaking every future
  drift check. Tearing it down is a manual procedure documented in
  `docs/migrations.md` § "Resetting".

## Adding a new migration

1. Pick the next free `NNNN_` prefix (currently the next is `0020_`).
2. Write the forward `NNNN_short_description.sql`.
3. Write the inverse `NNNN_short_description.down.sql` immediately
   alongside it. Ship them in the same commit.
4. Run `npx tsx scripts/migration-dry-run.ts` locally. It must report
   OK before you push.
5. Add the forward file to `migrations/recovery-requirements.json` with its
   exact provider, filename, on-disk SHA-256, and ordered operations
   classification. This applies even to additive or zero-signal files and
   fresh-install baselines. If `recoveryRequired` is false, include the
   reviewed proof and rationale that justify that classification.
6. CI re-runs the dry-run as part of the `quality` job. PR cannot
   merge with a failing dry-run.
7. If you genuinely cannot write a `.down.sql`, edit this file in the
   same PR adding the entry to the **Forward-only migrations** list
   above with your name, the date, and a one-line justification. Code
   review will involve the on-call DBA.

## Destructive recovery gate

The recovery manifest is a complete inventory, not a list populated only by
scanner hits. Every MSSQL and SQLite forward migration must have its exact
provider, filename, on-disk SHA-256, and ordered operations classification,
including additive migrations, zero-signal files, and fresh-install
baselines. Every `recoveryRequired: false` classification must carry reviewed
proof and rationale. Omission never means safe and is always an error.

The static dry-run scanner still examines forward files for executable
`DELETE FROM`, `TRUNCATE TABLE`, `DROP TABLE`, `DROP COLUMN`, and `UPDATE`
statements after removing comments and quoted literals; unreviewable dynamic
SQL execution is also a tripwire. This scanner is defense-in-depth only and
cannot establish safety by silence. Both static validation and runtime
migration startup enforce exact correspondence between the complete forward
file inventory and the manifest, including provider, filename, SHA-256, and
ordered operations.

Recovery is currently required for:

- MSSQL `0023_abac_approvals.sql` (irreversible null/blank authorization
  defaults) and `0047_conversion_jobs_is_sample_data.sql` (irreversible
  provenance inference).
- MSSQL `0058_chat_owner_required.sql` and SQLite
  `0011_chat_owner_required.sql` (conversation deletion and child cascades).
- MSSQL `0059_drop_scheduled_conversions.sql` and SQLite
  `0012_drop_scheduled_conversions.sql` (table-row removal).

Every recovery-required MSSQL manifest entry pins the exact `GO` batch count,
the capture-boundary batch index, and the SHA-256 of each reviewed
`guarded-additive-column` setup batch before that boundary. Only guarded,
replay-safe additive setup is permitted in this prefix. It commits
independently so required columns exist before capture and may remain present
if a later probe or suffix batch fails.

The runner holds the recovery lock across setup and suffix. At the pinned
boundary it revalidates the ledger and recovery artifacts under that lock,
then performs pre-state capture, every remaining `GO` batch, and the migration
ledger insert in one transaction. Any failure in that atomic suffix rolls all
of those steps back together. In particular, the probes for MSSQL
`0023_abac_approvals.sql` and `0047_conversion_jobs_is_sample_data.sql` run
only after their hash-reviewed setup batches have added the columns the probes
read.

On an upgrade, the required proof binds the exact ordered pending migration
filenames and hashes to the target database, a recent encrypted backup
artifact whose bytes and SHA-256 are independently checked, and a recent,
unexpired successful restore drill. The most restrictive age limits among
the pending entries apply. Pre-state probes record full affected-row counts
and bounded canonical checksums over non-PHI identifiers and relationship or
status metadata; reports never contain raw rows. A migration's
`freshInstallExempt` flag permits omission only when the runner has
independently established a genuinely empty initial installation.

Operators control access to evidence and backup artifacts. Hashes provide
integrity and exact-plan binding, not writer authenticity; filesystem and
operator access remain the trust boundary.

## Rolling back

The runbook is in `docs/migrations.md` § "Rolling back". Short version:

```
MSSQL_CONNECTION_STRING="..." npm run db:rollback -- --to=NNNN --dry-run
MSSQL_CONNECTION_STRING="..." npm run db:rollback -- --to=NNNN
```

`--to=NNNN` is the prefix of the migration you want to KEEP as the new
head. `--to=0000` rolls everything back (subject to forward-only
guards).
