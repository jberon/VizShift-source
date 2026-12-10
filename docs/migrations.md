# Migrations Lifecycle

> **Code-only close — no operator action required.** Closes
> assessment gap **G2** (no apply-tracking, blind re-runs, no drift
> detection, no rollback) by code: every apply writes a ledger row,
> drift detector runs on boot, rollback procedure is documented and
> exercised by the contract-test suite tracked under project task
> #138. See [`docs/honesty-policy.md`](./honesty-policy.md).

This document is the operator runbook for every interaction with the
schema.

> **Provider scope.** Embedded **SQLite** is the default provider
> (`DB_PROVIDER` unset). Its migrations live in `migrations/sqlite/` and
> **auto-apply at boot** — the boot path re-uses the same ledger the CLI
> uses (applied-by `boot-auto-migrate`, see `server/db/sqliteBoot.ts`), so
> `npm run dev` or a packaged install comes up cold with no DBA steps and
> no `db:push`. Everything below — `db:push`, `db:rollback`, the
> `__schema_migrations` drift/back-date guards, the contract harness —
> is the **enterprise SQL Server path** (`DB_PROVIDER=mssql`), whose DDL
> lives in `migrations/mssql/`.

## TL;DR (enterprise SQL Server, `DB_PROVIDER=mssql`)

```bash
# Apply pending migrations (idempotent; safe to re-run)
MSSQL_CONNECTION_STRING="..." npm run db:push

# Preview what an apply would do without touching the DB
MSSQL_CONNECTION_STRING="..." npx tsx scripts/mssql-migrate.ts --dry-run

# Roll back to a target prefix (e.g. keep 0015 as the new head, undo 0016+)
MSSQL_CONNECTION_STRING="..." npm run db:rollback -- --to=0015 --dry-run
MSSQL_CONNECTION_STRING="..." npm run db:rollback -- --to=0015

# CI / preflight harness — no DB touch
npx tsx scripts/migration-dry-run.ts
```

## Architecture

### Ledger

Migration `0018_schema_migrations.sql` creates `__schema_migrations`:

| column      | type            | notes                                  |
| ----------- | --------------- | -------------------------------------- |
| filename    | NVARCHAR(255)   | primary key, e.g. `0017_*.sql`         |
| sha256      | CHAR(64)        | SHA-256 hex of file bytes at apply     |
| applied_at  | DATETIME2(3)    | UTC, default `SYSUTCDATETIME()`        |
| applied_by  | NVARCHAR(255)   | default `SUSER_SNAME()`                |

The runner self-bootstraps the table on first run, then writes its own
ledger row inside the same transaction as each subsequent apply.

### Drift detection

Before apply, `scripts/mssql-migrate.ts` re-hashes every on-disk
migration and compares against the stored `sha256`. A mismatch means
the file has been edited *after* it was applied — historically the
fastest way to silently corrupt an environment. The runner refuses to
proceed and prints both hashes.

Remediation:
- If the edit was unintentional, restore the original content (use
  `git show <commit>:migrations/mssql/<file>` — the previous SHA is in
  the ledger).
- If the edit was intentional, the right answer is a NEW forward
  migration that applies the additional change. Editing an already-
  applied migration is never the right move in production.

### Back-dated migration guard

If a new migration is added with a lex-name that sorts BEFORE the
newest already-applied migration, the runner refuses with exit code 3.
This protects against the "I added 0014b after 0015 shipped" footgun.
Rename your migration to sort after the head.

### Rollback

`scripts/mssql-rollback.ts` walks the ledger in reverse from the head
down to (but not including) the `--to=` prefix. Each `.down.sql`
executes inside the same transaction as the matching ledger DELETE.
Missing `.down.sql` files block the operation unless they are listed
in `MIGRATIONS_POLICY.md` as forward-only — see that file for policy.

### Pre-ledger backfill

Installs that ran `mssql-migrate.ts` *before* the ledger existed (any
deployment older than 2026-05-09) auto-detect on first post-ledger run:
the runner sees `audit_logs` exists, infers `0001_initial.sql` was
applied, and writes a `backfill:pre-ledger` row. Subsequent migrations
need no backfill because the runner has been writing rows continuously
since 2026-05-09 onward.

### Preflight check

`scripts/preflight.ts` includes a `migration-ledger-status` check that
asserts the ledger matches the on-disk set. Outcomes:

| status            | exit | detail                                          |
| ----------------- | ---- | ----------------------------------------------- |
| `PASS`            | 0    | ledger and disk agree, no pending applies       |
| `DRIFT`           | 2    | one or more applied migrations have been edited |
| `MISSING_APPLY`   | 3    | one or more on-disk migrations not yet applied  |
| `LEDGER_MISSING`  | 4    | `__schema_migrations` does not exist            |

Running `npx tsx scripts/preflight.ts --only=migration-ledger-status`
focuses the gate.

### Recovery gate for destructive migrations

`migrations/recovery-requirements.json` is the hash-pinned complete inventory
of every MSSQL and SQLite forward migration, not merely a list of destructive
scanner hits. Every file—including additive and zero-signal migrations and
fresh-install baselines—must declare its exact provider, filename, on-disk
SHA-256, and ordered operations classification. A `recoveryRequired: false`
entry requires reviewed proof and rationale. The scanner is defense-in-depth;
its silence does not establish safety, and omission from the manifest never
means safe. Static validation and runtime migration startup both enforce exact
forward-file/manifest inventory correspondence.

For recovery-required entries, the gate binds one recovery request to the
durable database identity and the exact ordered filename/hash set; an
attestation for another database, backup, or migration plan cannot be reused.

1. Run the target release's migration command with
   `MIGRATION_RECOVERY_REQUEST_OUT=/secure/request.json`. The runner establishes
   the durable identity when necessary, writes the request, and intentionally
   fails before destructive SQL. “Fresh” does not mean an empty ledger: the
   database must have begun genuinely empty. SQLite persists a provisioning-wave
   marker until that initial on-disk set is complete. Only entries explicitly
   marked `freshInstallExempt` receive this exemption.
2. Create a fresh provider-native encrypted backup:
   ```bash
   # MSSQL: the named certificate must already exist in SQL Server and its
   # certificate/private-key backup must be recoverable by the DBA.
   VIZSHIFT_MSSQL_BACKUP_ENCRYPTION_CERTIFICATE=vizshift_backup_certificate \
   VIZSHIFT_REQUIRE_ENCRYPTED_BACKUP=true \
     bash scripts/backup-db.sh

   # SQLite: create a 32-byte key file outside the repository, VizShift data
   # directory, and backup tree; restrict it to the operator before this command.
   chmod 0600 /operator-secrets/sqlite-recovery.key
   npm run db:backup -- /secure/recovery-backups \
     --encryption-key-file /operator-secrets/sqlite-recovery.key \
     --encryption-key-reference recovery-key-label
   ```
   A recovery-capable MSSQL backup publishes two files that must remain
   adjacent and travel through copying, off-host storage, custody transfer, and
   the restore drill together:
   `/secure/db_<date>.bak` and
   `/secure/db_<date>.bak.recovery.json`. The source sidecar has no credentials,
   but it shares the unsigned evidence's operator/filesystem-custody
   authenticity boundary. Missing or tampered sidecars cannot generate
   evidence.

   The SQLite key file is secret: store it in an operator secret system and
   never place its bytes in JSON, environment variables, source control, logs,
   tickets, or chat. `keyReference` is only a non-secret label. The final
   encrypted backup set contains only `vizshift.db.enc`, not its plaintext
   snapshot. The online backup and decrypt operations necessarily use randomly
   named private mode-`0700` staging on disk. Caught failures clean it and the
   next operation removes stale owned staging, but abrupt process/host death can
   leave private residue that the operator must remove.
3. Restore the exact artifact and emit evidence:
   ```bash
   # MSSQL: keep /secure/db_<date>.bak.recovery.json adjacent to the .bak.
   npx tsx scripts/restore-drill.ts --dump /secure/db_<date>.bak \
     --recovery-request /secure/request.json --evidence-out /secure/evidence.json \
     --verifier change-operator --restore-environment isolated-restore-host

    # SQLite: always name a new disposable target explicitly. Ambient
    # SQLITE_DB_PATH/VIZSHIFT_DATA_DIR values are never used as this target.
    npm run db:restore:sqlite -- --from /secure/recovery-backups/<set>/vizshift.db.enc \
      --target /tmp/vizshift-recovery-proof/restored.db --yes \
     --recovery-request /secure/request.json --evidence-out /secure/evidence.json \
     --verifier change-operator --restore-environment disposable-local-directory \
     --encryption-key-file /operator-secrets/sqlite-recovery.key \
     --encryption-key-reference recovery-key-label
   ```
   SQLite authenticates and decrypts the AES-256-GCM envelope before its staged
   and final integrity checks. A plaintext SQLite backup cannot produce recovery
   evidence. Evidence mode requires `--target` to name a new disposable file:
   ambient `SQLITE_DB_PATH` and `VIZSHIFT_DATA_DIR` never select it, and an
   existing path, the live database, or any alias of the live database is
   rejected.
4. Verify the exact request, evidence, current manifest, and backup artifact:
   ```bash
   npm run db:migration-preflight -- \
     --request /secure/request.json --evidence /secure/evidence.json \
     --backup /secure/<exact-artifact>
   ```
5. Apply to the stopped real target. Every non-fresh recovery-required
   migration requires `MIGRATION_DESTRUCTIVE_APPROVER`, independently of the
   evidence and backup. `MIGRATION_FORWARD_ONLY_APPROVER` is a separate policy
   approval; a migration in both classes requires both:
   ```bash
   MIGRATION_RECOVERY_EVIDENCE=/secure/evidence.json \
   MIGRATION_RECOVERY_BACKUP=/secure/<exact-artifact> \
   MIGRATION_DESTRUCTIVE_APPROVER=approved-destructive-change-record \
   MIGRATION_FORWARD_ONLY_APPROVER=approved-change-record \
     npm run db:push
   ```
   Use `npm run db:push:sqlite` for SQLite.

These variables record who approved execution; they do not replace the
customer's CAB, ticketing, separation-of-duties, or other change-control
process. MSSQL writes distinct destructive-approval and forward-only-approval
audit-chain events. SQLite records runner-owned approval metadata for the same
separate decisions.

Evidence v3 proves the exact artifact's integrity, provider-verified encryption,
target/set binding, and a successful measured restore. MSSQL compares host and
SQL-Server-staged SHA-256/size before and after restore, and runs `HEADERONLY`
against those staged bytes. Its `sqlcmd` invocation routes informational
messages to stderr and uses machine-wide, unwrapped output. On every supported
SQL Server release (2016, 2017, 2019, and 2022), compatibility comes from the
source `.bak.recovery.json` sidecar captured from `msdb.dbo.backupset`;
`HEADERONLY` still supplies the backup IDs and local start/finish timestamps.
The drill cross-checks the exact artifact hash/size, family and backup-set
GUIDs, source version, media position, full-backup type, local timestamps, and
source msdb timezone metadata. Unknown timezone value `127`, a missing/tampered
sidecar, or any disagreement fails closed. There is no self-attested timezone
offset. The verified local wall clock and msdb offset are normalized to UTC
before applying the 24-hour freshness limit. Operators must not strip,
hand-edit, truncate, or manually reformat this metadata. SQLite hashes the exact
opened encrypted-envelope
descriptor, while shared evidence creation rechecks its path. Immediately
before migration, the runner revalidates the artifact while holding the
migration lock.

The 24-hour backup-freshness clock uses provider-authenticated snapshot
metadata: MSSQL source-msdb-verified `BackupFinishDate`, or SQLite envelope
`containerCreatedAt` authenticated by AES-256-GCM. Filesystem mtime is only
part of exact artifact binding. Copying or touching an old artifact never
refreshes its recovery eligibility; copying the MSSQL backup also requires
copying its adjacent source sidecar. The JSON and source sidecar are not signed:
operator/filesystem access control remains its authenticity boundary. Protect
request, evidence, backup, and SQLite key separately; never put credentials or
key material in labels. Manifest entries set the maximum backup and restore
ages, and preflight enforces the strictest applicable limits.

The runner writes each bounded prestate report v2 immediately before apply. It
includes the ordered full expected migration filenames and SHA-256 values,
their set digest, the current migration, and the evidence digest, in addition
to bounded probe results. A report is pre-apply and may survive a transaction
rollback or later SQL abort; the ledger and provider audit/approval records,
not report presence, establish the apply outcome. Preserve reports with the
change record for recovery comparison.

For each recovery-required MSSQL migration, the manifest pins the exact `GO`
batch count, capture-boundary batch index, and SHA-256 of every reviewed,
replay-safe guarded-additive setup batch before that boundary. Setup batches
commit independently and may remain present if pre-state capture or a later
batch fails. This is intentional: the setup is additive and safe to replay.
The `0023_abac_approvals.sql` and
`0047_conversion_jobs_is_sample_data.sql` probes run only after their required
columns have been added by that pinned setup.

The recovery lock remains held throughout. At the boundary, the runner
revalidates the ledger, evidence, and exact backup artifact under the lock.
That revalidation, pre-state capture, every remaining `GO` batch, and the
ledger insert are one transaction; any failure rolls the entire atomic suffix
back together. The pre-state JSON file can still remain as a record of the
attempt even when its database transaction rolls back, as described above.

## Adding a new migration

1. Pick the next free `NNNN_` prefix.
2. Write the forward script. Use idempotent `IF NOT EXISTS` /
   `IF COL_LENGTH IS NULL` guards so partial applies remain safe.
3. Write the paired `NNNN_*.down.sql`. Mirror `IF EXISTS` guards so
   rolling back twice is harmless.
4. Add the forward file to `migrations/recovery-requirements.json` with its
   exact provider, filename, on-disk SHA-256, and ordered operations
   classification. Do this for additive/zero-signal files and fresh-install
   baselines too. A `recoveryRequired: false` entry must include reviewed proof
   and rationale; scanner silence is not proof.
5. Run `npx tsx scripts/migration-dry-run.ts` — it must report OK. This static
   check and runtime migration startup both reject any mismatch or omission in
   the complete forward-file inventory.
6. Open a PR. CI runs the dry-run + tsc + vitest gates.
7. Merge. The next `npm run db:push` in any enterprise (mssql) environment
   picks it up. (For the default SQLite provider, add the paired migration
   under `migrations/sqlite/` — it is applied automatically on the next boot.)

## Rolling back

```bash
# 1. Confirm what will run
MSSQL_CONNECTION_STRING="..." npm run db:rollback -- --to=0015 --dry-run

# Output:
#   Rollback plan (2 migrations):
#     0017_conversion_requeued.sql → 0017_conversion_requeued.down.sql
#     0016_visual_fidelity.sql → 0016_visual_fidelity.down.sql

# 2. Execute
MSSQL_CONNECTION_STRING="..." npm run db:rollback -- --to=0015
```

If a `.down.sql` is missing, the runner refuses with exit code 4 and
points at the missing file. Either write the down script and re-run,
OR consult `MIGRATIONS_POLICY.md` if the migration is genuinely
forward-only and a manual remediation is required.

### Forward-only migrations

`0001_initial.sql` is forward-only — its inverse would drop the entire
schema, which is operationally indistinguishable from `DROP DATABASE`.
The policy file documents the named approver and the rationale.

## Resetting (development only)

To wipe and re-apply from scratch on a dev DB:

```bash
sqlcmd -S host,1433 -U sa -P ... -d master -Q "DROP DATABASE vizshift_dev"
sqlcmd -S host,1433 -U sa -P ... -d master -Q "CREATE DATABASE vizshift_dev"
MSSQL_CONNECTION_STRING="..." npm run db:push
```

Production must NEVER use this path. A change advisory board requires a backup
+ restore-drill verified rollback for production schema reversals.

## Drift-detection alarm response

When `preflight.ts` returns DRIFT in production:

1. **Do not deploy.** The new release expects a schema state the DB
   does not have.
2. Identify which migration drifted from the preflight JSON output.
3. `git log -p migrations/mssql/<file>` to find the unauthorized edit.
4. Open an incident ticket. The remediation is **always** a new
   forward migration that brings the schema to the intended state —
   never edit the in-flight file back.
5. Once the new forward migration is merged + applied, re-run
   preflight; it should return PASS.

## Cutover-safe migrations (forward-only contract)

> **Closes the canary-too-late gap.** The ledger (Task #72) tells you
> WHAT migrations have been applied. The contract harness (Task #138)
> tells you whether a forward-only migration would break the
> **previous** release's read paths during a rolling deploy — when
> old pods are still serving traffic against the new schema.

### How it works

1. At every release we snapshot the SHAPE of the schema the previous
   release reads from (table → column → coarse type class →
   nullability) into `migration-contracts/<release-tag>.json`.
2. CI runs `scripts/migration-contract.ts verify` immediately after
   `npm run db:push` against the post-migration schema.
3. The diff fails the build if a baseline column went missing, a
   type class changed (e.g. `text` → `int`), or a `NOT NULL` was
   widened to `NULL`. **Width changes are tolerated** (NVARCHAR(255)
   → NVARCHAR(MAX) is not a read break) — the contract is
   intentionally coarse so it doesn't false-positive on harmless
   schema clean-up.
3a. **Foreign-key contract.** The baseline also captures every FK
   constraint per table (constraint name, child column, referenced
   table+column, `ON DELETE`, `ON UPDATE`). The verifier fails on
   three FK-class breaks: `fk_dropped` (constraint missing),
   `fk_retargeted` (refTable / refColumn changed), and `fk_demoted`
   (any change to either referential action — most commonly
   `CASCADE` → `NO_ACTION`, which silently breaks any
   previous-release DELETE that relied on cascading cleanup). Tables
   without `foreignKeys` in the baseline skip the FK check — old
   baselines remain compatible.
4. On a break, **STDERR** carries the offending table/column AND a
   best-guess offending migration filename (string-grepped for
   `DROP COLUMN`, `DROP TABLE`, `ALTER COLUMN` against
   `migrations/mssql/*.sql`).

### Snapshotting a new baseline at release time

```bash
# Against a representative MSSQL instance (CI image is fine):
MSSQL_CONNECTION_STRING="..." \
  npx tsx scripts/migration-contract.ts snapshot --release=v1.4.0
```

This writes `migration-contracts/v1.4.0.json`. Commit the file in the
release PR. The verifier always loads the lex-greatest baseline file,
so the new file becomes authoritative on merge.

### What to do when the contract fails

The CI failure block names the offending column and the suspected
migration. Three response paths:

1. **The break is unintentional.** Revert the offending migration,
   write a forward migration that preserves the column, re-snapshot.
2. **The break is intentional but the OLD pods are about to be
   replaced.** Stage the rollout: ship a release that writes BOTH
   the old and new column, drain the old pods, ship the next
   release that drops the old column. Update the baseline AFTER the
   first stage and the contract again passes.
3. **The break is intentional and the column is genuinely unused.**
   Update the baseline JSON in the same PR as the migration — the
   contract becomes the new normal.

The contract harness intentionally has no "ignore this break" knob.
Suppression is a baseline edit, which is reviewed in code review.

### Out of scope

- **Data-shape contracts** (e.g. enum value `'foo'` is still produced
  by the writer). The contract is schema-only — value-level
  invariants belong in unit tests.
- **Cross-version test execution** (running the previous release's
  Vitest suite against the new schema). Considered and rejected: the
  previous release's tests have their own dependency tree and fixture
  drift, which makes the harness more fragile than the schema-shape
  contract here. Promote to a follow-up if a value-level break ever
  slips past.

## Disaster scenarios

| symptom                                | likely cause                          | response                                                                                |
| -------------------------------------- | ------------------------------------- | --------------------------------------------------------------------------------------- |
| `LEDGER_MISSING`                       | fresh DB never ran `db:push`          | run `npm run db:push`                                                                   |
| `MISSING_APPLY` after deploy           | release shipped a new migration       | run `npm run db:push` (CD pipeline should do this for you)                              |
| `DRIFT` after deploy                   | someone hand-edited an applied file   | restore file from git history; if intentional, write a new forward migration            |
| Apply fails halfway through a file     | DDL conflict / FK violation           | ordinary files commit per batch; recovery-required MSSQL files may retain only the pinned additive setup, while the boundary-through-ledger suffix rolls back atomically; fix and re-run |
| Rollback fails                         | data exists that the DROP would lose  | take a backup, manually delete the offending data, re-run rollback                      |

## Why not Flyway / Liquibase / Knex?

Considered and rejected for this codebase:
- **Flyway** — Java runtime is an additional install on the on-prem
  Linux box; platform teams explicitly do not want
  another JVM in the operate-able surface.
- **Liquibase** — same JVM concern + the changelog XML/YAML format
  adds a translation layer that obscures what SQL actually runs.
- **Knex / drizzle-kit** — drizzle was removed during the SQL Server
  re-platform; pulling it back in for migrations only would re-introduce
  the entire dependency tree.

The runner here is ~250 lines of TypeScript with zero new dependencies
beyond what's already in the tree (kysely + tedious). Trade-off:
no GUI / no auto-generated migrations from schema diffs. We accept
that — every migration in this codebase is hand-reviewed for the
multi-cascade-path rule and idempotent guards anyway.
