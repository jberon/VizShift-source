# Upgrades

VizShift versions ship as Git tags (`vMAJOR.MINOR.PATCH`). Each tag is a
self-contained release: code, schema migrations, image build instructions.
This procedure assumes you mirror the upstream repository internally and
deploy from that mirror.

## Release cadence and SemVer

| Bump      | Means                                                              | Operator action               |
| --------- | ------------------------------------------------------------------ | ----------------------------- |
| `PATCH`   | Bug fixes, dep bumps, no schema change, no behavior change         | Standard upgrade              |
| `MINOR`   | New features, additive schema (new tables/columns), backwards-compat | Standard upgrade + read CHANGELOG |
| `MAJOR`   | Breaking changes: removed env vars, removed columns, role rename   | Read migration guide first    |

Schema changes ship as numbered SQL files under `migrations/mssql/` (each
split into batches by `GO` separators). They are applied with
`npm run db:push`, which walks the directory and executes each file via
`scripts/mssql-migrate.ts`. Files are append-only and idempotent — the
runner records applied filenames in a metadata table so re-runs are safe.

## Standard upgrade procedure (PATCH / MINOR)

For the Windows desktop ZIP, retained baseline backup hashes and integrity
checks are distinct from a tested restore. The current release gate also
restores the historical package's online backup into separate disposable
workspaces with the candidate (plain and candidate-encrypted derivative using
the *same* original backup bytes), recovers objects from a separate frozen
storage snapshot, and checks candidate APIs and offline continuity. The
encrypted derivative does not imply the historical binary created encrypted
backups. The backed-up `session-secret` decrypts saved settings; private keys
and restored data stay on the runner. Previously checked-in upgrade evidence
predates this requirement and must not be relabeled as a passed restore.

If the target contains recovery-required migrations, use the exact recovery
gate workflow in [migrations.md](./migrations.md#recovery-gate-for-destructive-migrations)
instead of applying directly: first run with
`MIGRATION_RECOVERY_REQUEST_OUT` and allow the proof-required failure, then
take a fresh provider-verified encrypted backup (MSSQL native certificate with
the strict encryption switch and its adjacent `.bak.recovery.json` source
sidecar, or SQLite AES-256-GCM `.enc` envelope), restore
it in a disposable environment to produce v3 evidence, run
`npm run db:migration-preflight`, and finally apply with
`MIGRATION_RECOVERY_EVIDENCE`, `MIGRATION_RECOVERY_BACKUP`, and
`MIGRATION_DESTRUCTIVE_APPROVER`. If the migration is also forward-only,
`MIGRATION_FORWARD_ONLY_APPROVER` is independently required; neither approval
nor evidence replaces customer CAB/change control. Never restore the proof over the live SQLite
data directory or expose its key file. The first live disaster-recovery
exercise is a separate operational milestone; passing this per-upgrade restore
proof does not replace it.

The 24-hour freshness limit is based on provider-authenticated snapshot time
(MSSQL source-msdb-verified `BackupFinishDate` or SQLite envelope
`containerCreatedAt`), not filesystem mtime; copying or touching an old backup
does not refresh eligibility. MSSQL operators must copy and retain the
credential-free but custody-sensitive sidecar beside the exact `.bak`; without
it, the restore drill cannot generate evidence on SQL Server 2016–2022.

Pre-flight (always):

```bash
# 1. Backup. No exceptions. See backup-restore.md.
sudo /etc/cron.daily/vizshift-backup

# 2. Read the release notes for breaking changes
git fetch --tags
git log --oneline v<current>..v<target>
cat CHANGELOG.md  # if present at the target tag
```

Upgrade:

```bash
# 3. Drain workers (zero job-loss restart)
docker compose --profile worker scale worker=0
# Wait for in_flight to hit 0:
watch -n 5 'curl -s localhost:5000/metrics | grep vizshift_jobs_in_flight'

# 4. Pull the new tag
git fetch --tags && git checkout v<target>

# 5. Rebuild and start
docker compose up -d --build app
docker compose exec app npm run db:push   # if schema changed; harmless if not

# 6. Smoke test
curl -fsS http://localhost:5000/api/health
# UI: log in, open /workers and /queue, confirm prior jobs still visible

# 7. Bring workers back
docker compose --profile worker up -d --scale worker=3
```

Post-flight:

- Watch `/metrics` for 30 minutes. `vizshift_jobs_failed_terminal_total`
  should not jump.
- Verify a representative test conversion end-to-end (an existing job
  re-run, or a small known-good upload).

## Upgrading across the 2026-08-20 rename (QlikShift → VizShift)

The product was renamed while nothing was in production, so the rename
shipped with **one deliberate exception** to the no-legacy-compat rule: a
boot-time carry-over that moves a pre-rename local install's data to its new
home exactly once.

**Local (embedded SQLite) installs** — carried forward automatically. On the
first post-upgrade boot:

- If the per-OS legacy directory (`…/QlikShift` | `…/qlikshift`) exists and
  the new one does not, the app **moves** it to the new name and renames
  `qlikshift.db*` → `vizshift.db*` inside, printing exactly what it did on
  the console. The `session-secret` file and `backups/` move with the
  directory.
- The new location always wins: if both directories (or both database
  files) exist, the legacy one is left untouched and a console notice says
  so — merge or delete it by hand to silence the notice.
- `QLIKSHIFT_DATA_DIR` is still honored as a **deprecated fallback** (with a
  boot warning); set `VIZSHIFT_DATA_DIR` to the same path when convenient.
  A directory it points at gets the file-level `qlikshift.db*` rename too.
- A pinned `SQLITE_DB_PATH` is never touched — that variable predates the
  rename unchanged.

If the automatic move cannot run (permissions, unusual layouts — the boot
console will say why), do the equivalent by hand with the app stopped:

```bash
# Linux
mv "${XDG_DATA_HOME:-$HOME/.local/share}/qlikshift" "${XDG_DATA_HOME:-$HOME/.local/share}/vizshift"
cd "${XDG_DATA_HOME:-$HOME/.local/share}/vizshift"
for f in qlikshift.db qlikshift.db-wal qlikshift.db-shm; do [ -f "$f" ] && mv "$f" "${f/qlikshift/vizshift}"; done
# macOS: same, with "~/Library/Application Support/QlikShift" → ".../VizShift"
# Windows: ren "%APPDATA%\QlikShift" VizShift, then rename qlikshift.db* → vizshift.db* inside
```

**Enterprise installs** — your SQL Server database keeps whatever name your
connection string says (the rename does not touch it). What did change:

- Prometheus metric prefix `qlikshift_*` → `vizshift_*` (a one-time exception
  to the metric-stability promise below, taken pre-1.0). The alert rules and
  scrape config under `deploy/prometheus/` were updated in lockstep; re-import
  any copies you customized, and update external Grafana dashboards.
- systemd units are now `vizshift-*.service`/`.timer` — `disable` the old
  names, install + `enable` the new ones.
- The Helm chart is now `deploy/helm/vizshift/` (chart name `vizshift`); a
  fresh release name is cleaner than upgrading in place.
- The shared-gate *default* password changed in lockstep. This only matters if
  you never set `SHARED_GATE_PASSWORD` — which production refuses anyway.

**Browser state:** favorites, notification history, recently-viewed, tour
progress, and dismissed banners live under renamed localStorage keys. Each
browser imports its pre-rename values once, on the first page load after the
upgrade — validated before adoption, never overwriting state already written
under the new keys, and the old keys are removed afterwards.

## Major upgrade procedure

A MAJOR release ships with `docs/migrations/v<N>.md` describing exactly what
changes. The shape is always:

1. Pre-upgrade (compatible with both versions).
2. Backup + drain.
3. Upgrade.
4. Post-upgrade (cleanups that require the new version to be live).

Do **not** skip MAJORs (e.g. v3 → v5). Step through each one.

## Rollback

If the new version misbehaves:

```bash
# 1. Stop the new version
docker compose --profile worker scale worker=0
docker compose stop app

# 2. Roll the code back
git checkout v<previous>
docker compose up -d --build app

# 3. If the schema was migrated forward, restore the DB from the pre-upgrade backup
#    (this is why the pre-flight backup is non-negotiable)
sqlcmd -S <sql-host>,1433 -d master -U <admin-user> -P '<password>' \
  -Q "RESTORE DATABASE vizshift FROM DISK = N'/backups/vizshift/db_<DATE>.bak' WITH REPLACE, RECOVERY"

# 4. Bring workers back
docker compose --profile worker up -d --scale worker=3
```

Rollback within a PATCH or MINOR usually does not require a DB restore
(additive schema is forward-compatible). Rollback across a MAJOR almost
always does.

## Image pinning

Don't use `:latest`. Pin to the digest of the image you actually tested:

```yaml
# docker-compose.yml
app:
  image: vizshift:v1.4.2@sha256:<digest>
worker:
  image: vizshift:v1.4.2@sha256:<digest>
```

Bump the pin in the same PR as the `git checkout v<target>` step so the
deployment is reproducible.

## DB schema migration without downtime

Today, `npm run db:push` applies the migration files in `migrations/mssql/`
sequentially; each `GO`-separated batch runs in its own implicit
transaction and may briefly lock affected tables. For the expected
dataset sizes (jobs in the millions, audit log in the tens of
millions) this typically completes in seconds.

Recovery-required MSSQL files are the explicit exception to the per-batch
rule. Their manifest pins the `GO` batch count, capture boundary, and reviewed
replay-safe additive setup hashes. Setup before the boundary commits
independently and may persist after failure. With the recovery lock held, the
runner revalidates at the boundary and executes pre-state capture, all
remaining batches, and the ledger insert in one transaction, so that complete
suffix rolls back together. The `0023` and `0047` probes run only after their
required columns exist.

If you hit a schema change that requires a long index build, do it manually
with `ONLINE = ON` ahead of the upgrade (Enterprise/Developer edition only —
Standard edition rebuilds offline):

```sql
-- Apply the new index out of band on Enterprise/Developer
CREATE INDEX idx_<name> ON <table> (<cols>) WITH (ONLINE = ON);
-- Then add a no-op marker migration so db:push records the change
```

## What never changes between versions

- The container's port (`5000`).
- The storage layout under `/data/storage` (`<jobId>/<filename>`).
- The metric names (`vizshift_*`). Removals are MAJOR-bump events with at
  least one MINOR of dual-emit.
