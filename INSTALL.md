# VizShift — On-Prem Installation Guide

VizShift installs in one of two shapes:

- **Local (default)** — embedded database (SQLite), one analyst on one
  machine. **Zero configuration**: no `.env`, no database server, no
  migration commands, no sign-in. See *Quick start* below — it's one command.
- **Enterprise / shared** — multi-user installs against your SQL Server
  2016+ cluster (chosen explicitly with `DB_PROVIDER=mssql`). The rest of
  this guide covers that shape.

## Windows desktop package (one-click, conditional availability)

The supported one-click target is Windows 10/11 **x64 only**. A self-contained
ZIP containing an unsigned native `VizShift.exe` is produced by
`packaging/windows/package.ps1`, but packaging and smoke verification have not
yet been run on Windows in this repository. Do not describe the package as
available or verified unless the supplied `manifest.json` has matching ZIP
hash/platform/size fields and its verification evidence says
`status: "passed"`.

When IT supplies that evidence, extract the ZIP and double-click
`VizShift.exe`. It starts the bundled pinned Node.js 22.23.2 runtime and opens
the browser only after the loopback server is ready. No Node, npm, Bash, or
first-launch setup command is needed. The package is unsigned: follow your
organization's Windows policy and contact IT for SmartScreen or execution
decisions; never bypass OS policy.

This is separate from the source bundle below. Windows source installation
requires installed Node/npm, dependency downloads, and native prerequisites;
the supplied cmd/PowerShell path does not require Bash. Unix npm lifecycle
commands still require Bash. It is not one-click.
See [`docs/windows-desktop.md`](docs/windows-desktop.md) for build,
verification, distribution, data paths, and troubleshooting.

## Quick start — local install (one command)

```bash
npm start          # or: npm run dev (evaluation dev server)
```

That's the whole install — dependencies install themselves and the
production bundle builds automatically on first run; the embedded database
creates and migrates itself, and a session secret is minted into the resolved
local data directory.
Open `http://localhost:5000` and you're in: local installs run in
single-user mode with **no sign-in and no account setup**. Source development
uses its `.data` database and current-working-directory `data/storage`;
production resolves the database per user/configuration while the current
working directory's `data/storage` remains in use unless explicit paths are
set. Use the backup controls documented in
[`docs/backup-restore.md`](docs/backup-restore.md), rather than assuming one
single `./data` directory contains everything.

Windows source installs: follow `LOCAL_SETUP.md` in the downloaded source zip.
The supplied Setup/Start cmd files use direct PowerShell/Node commands and do
not require Bash; execution-policy blocks go to IT, with no bypass. This
remains a Node/npm source install and is not the one-click desktop package.

---

# Enterprise / shared installation (SQL Server)

This part walks an enterprise IT team through deploying VizShift on internal
infrastructure (e.g., a hospital Linux VM behind the corporate firewall).

> **Database target: SQL Server 2016+** for enterprise installs, chosen
> explicitly via `DB_PROVIDER=mssql` (never inferred from a connection
> string). Local installs use the embedded database instead; there is no
> Postgres dependency in either shape.

**The fastest path is `./install.sh`** — one command that asks local vs
enterprise, and for enterprise generates `.env` with strong secrets, sets up
SQL Server (Docker or an existing server you point it at), installs
dependencies, and applies the full schema. The enterprise `install.sh` path
requires a Unix shell or compatible Git-for-Windows Bash; Windows source
operators using the supplied cmd/PowerShell files should instead follow the
generated setup instructions inside the downloaded source zip (see
`LOCAL_SETUP.md` in the zip). Neither path creates the one-click package.

For production scale (HA, HSM, Vault, external workers), skip
this guide and use the Helm chart at `deploy/helm/vizshift/` per
`docs/operator-handoff.md`.

---

## 1. Prerequisites

| Component  | Minimum                | Recommended                     |
| ---------- | ---------------------- | ------------------------------- |
| OS         | RHEL 8+ / Ubuntu 22.04 | RHEL 9 / Ubuntu 24.04           |
| CPU        | 4 vCPU                 | 8 vCPU                          |
| RAM        | 8 GB                   | 16 GB                           |
| Disk       | 50 GB                  | 200 GB (SSD)                    |
| Node.js    | 20 LTS                 | 20 LTS                          |
| Docker     | 24.0+ (optional)       | latest (for bundled SQL Server) |
| SQL Server | 2016+ (external)       | 2019+/2022 (or bundled Docker)  |
| Network    | Outbound HTTPS         | TLS terminator in front        |

Docker is only needed if you want the bundled SQL Server 2022 container
(Developer edition, free for non-production). If your DBA team provides a
SQL Server instance, Docker is optional entirely — `install.sh` will prompt
for a connection string instead.

---

## 2. First-time setup (one command)

```bash
git clone <internal-mirror-of-this-repo> vizshift   # or unzip the source bundle
cd vizshift

./install.sh
```

The installer:

1. Verifies node 20+, npm, openssl (and detects Docker).
2. Creates `.env` with generated `SESSION_SECRET`, `SHARED_GATE_PASSWORD`,
   and `MSSQL_SA_PASSWORD` (printed once — record them).
3. Asks how to run SQL Server:
   - **Docker** — starts SQL Server 2022 via `docker compose`, creates the
     `vizshift` database.
   - **External** — you paste an ADO-style or `sqlserver://` connection
     string; the installer validates it with friendly errors
     (`scripts/setup-db.ts`) and creates the database if missing.
4. Runs `npm install`.
5. Applies **all** schema migrations (`scripts/mssql-migrate.ts`). A fresh
   (empty) database needs no approver env var — the migration ledger records
   `applied_by='fresh-install'`. Upgrades of non-empty databases keep the
   `MIGRATION_FORWARD_ONLY_APPROVER` gate per `MIGRATIONS_POLICY.md`.
6. Prints start commands.

Then start it:

```bash
npm run dev                        # evaluation (dev server on port 5000)
# or the full container stack:
docker compose up -d --build       # app + SQL Server (+ optional worker profile)
```

Browse to `http://<host>:5000`. Because the database is empty, VizShift
shows a **one-time setup screen in the browser** that creates your
administrator account — no terminal step. (Headless installs:
`npx tsx server/cli.ts create-admin` or `node dist/cli.cjs create-admin`.)
There is no open self-registration; additional users come from admin invite
links (`/admin/users`) or SSO just-in-time provisioning.

For TLS, place an enterprise reverse proxy (NGINX, F5, IIS ARR, Traefik) in
front and forward to port 5000. **HTTPS is required in production** — the
session cookie is `Secure` when `NODE_ENV=production`.

When you're ready to leave evaluation mode, one command makes `.env`
production-shaped — it generates any missing secrets, sets
`WORKER_MODE=supervised` (the app runs its own worker child; nothing extra
to manage), flips `NODE_ENV=production`, and prints exactly what remains
manual (typically just the HTTPS proxy):

```bash
npm run go-live
npm start
```

---

## 3. Storage backends

VizShift supports two storage modes for uploaded QVD/QVW/QVF files:

### Local filesystem (default)

```
STORAGE_DRIVER=local
LOCAL_STORAGE_DIR=/data/storage
```

Under Docker the directory is the `storage-data` volume. For NFS-backed
storage, replace the volume definition in `docker-compose.yml`:

```yaml
volumes:
  storage-data:
    driver: local
    driver_opts:
      type: nfs
      o: addr=<nfs-server>,rw
      device: ":/exports/vizshift"
```

### S3-compatible (MinIO, NetApp StorageGRID, AWS S3)

The S3 driver ships built-in (`server/storage-adapter/s3.ts`). Set in `.env`:

```
STORAGE_DRIVER=s3
S3_ENDPOINT=https://minio.<your-domain>
S3_BUCKET=vizshift
S3_ACCESS_KEY_ID=...
S3_SECRET_ACCESS_KEY=...
S3_REGION=us-east-1
```

In production, `STORAGE_DRIVER=s3` additionally requires an `UPLOAD_MODE`
choice and (for the SSE-KMS variant) `S3_SSE_KMS_KEY_ID` — the boot guard
explains what's missing. See `.env.example` for all knobs.

---

## 4. Worker topology (production requirement)

By default, conversion jobs run inside the web process (`WORKER_MODE=inline`)
— fine for evaluation, refused by the production boot guard (Task #124).
Production has two shapes:

- **`WORKER_MODE=supervised` — single host, plug and play.** The app spawns
  and supervises its own worker child process (restarts it on crash, drains
  it on shutdown). Same isolation as `external` with nothing extra to run —
  `npm run go-live` sets this for you.
- **`WORKER_MODE=external` — scale-out.** Dedicated worker processes or
  containers:

```bash
# in .env
WORKER_MODE=external

# bring up workers (scale to taste)
docker compose --profile worker up -d
docker compose --profile worker up -d --scale worker=3
```

Job claiming uses a `WITH (UPDLOCK, READPAST, ROWLOCK)` claim query, so any
number of worker containers can run concurrently against the same database
without double-processing a job. Workers batch-claim up to
`WORKER_BATCH_SIZE` jobs per round-trip.

To scale back down: `docker compose --profile worker down` (the web app and
database keep running).

---

## 5. Upgrades

```bash
git pull
npm install
npm run db:push        # applies only missing migrations (ledger-tracked)
```

If the release includes a migration tagged **forward-only** in
`MIGRATIONS_POLICY.md`, the runner requires
`MIGRATION_FORWARD_ONLY_APPROVER='<approver-name> <CAB-ticket>'` on a
non-empty database — this is deliberate CAB governance, not a bug.

Under Docker: `docker compose up -d --build`, then run migrations from the
host. In docker mode the installer does **not** write `MSSQL_CONNECTION_STRING`
into `.env` (the compose file builds it from `MSSQL_SA_PASSWORD` at runtime),
so construct it in-shell the same way `install.sh` does:

```bash
SA_PW="$(grep -E '^MSSQL_SA_PASSWORD=' .env | head -1 | cut -d= -f2-)"
MSSQL_CONNECTION_STRING="Server=localhost,1433;Database=vizshift;User Id=sa;Password=${SA_PW};TrustServerCertificate=true;Encrypt=true" npm run db:push
```

(External-mode installs have `MSSQL_CONNECTION_STRING` in `.env`, so plain
`npm run db:push` works — the runner reads `.env`.)

Sessions persist across restarts because they live in SQL Server. Uploaded
files persist in the storage directory / volume.

---

## 6. Backups

| Data           | Where                               | How to back up                        |
| -------------- | ----------------------------------- | ------------------------------------- |
| Database       | SQL Server (`mssql-data` volume)    | `BACKUP DATABASE` (nightly via sqlcmd)|
| Uploaded files | `storage-data` volume / `/data/...` | `tar` / rsync / snapshot the dir      |
| Configuration  | `.env`                              | Store in your secrets manager         |

A nightly `BACKUP DATABASE` + filesystem snapshot covers full recovery. The
DR runbook (`docs/dr-runbook.md`) includes weekly restore drills that verify
audit-chain integrity after restore.

**Local single-user installs (embedded sqlite)** have a one-command story
instead: `npm run db:backup:sqlite` takes an integrity-checked online
snapshot (safe while the app is running) into `<data dir>/backups/`, and
`npm run db:restore:sqlite -- --from <backup.db> --yes` restores it (stop
the app first; a pre-restore safety snapshot is taken automatically). See
`docs/backup-restore.md` for details.

---

## 7. Troubleshooting

- **Start here — run the doctor**: `npx tsx scripts/doctor.ts` checks
  everything in one pass (Node version, dependencies, `.env` completeness,
  SQL Server reachability, database existence, pending migrations, storage
  directory) and prints a green/red checklist with a fix for each failure.
- **`MSSQL_CONNECTION_STRING is not set`**: the `.env` file is missing or the
  variable isn't in it. `server/loadEnv.ts` reads `.env` from the working
  directory — run commands from the project root.
- **Connection/TLS errors at setup**: run `npx tsx scripts/setup-db.ts` — it
  prints actionable guidance (bad credentials vs. unreachable host vs.
  self-signed cert needing `TrustServerCertificate=true`).
- **Migration exits with code 7 (approver required)**: you're upgrading a
  non-empty database past a forward-only migration. Set
  `MIGRATION_FORWARD_ONLY_APPROVER` per `MIGRATIONS_POLICY.md`. Fresh
  (empty) databases never need this.
- **App won't start, `EADDRINUSE`**: another process is on port 5000. Set
  `APP_PORT=5001` in `.env` (Docker) or `PORT=5001` (npm run dev).
- **`SESSION_SECRET` warning at startup**: generate one with
  `openssl rand -hex 32`.
- **Uploads return 401 from `/api/local-uploads/...`**: the upload token
  expired (15 min TTL). The client should re-request `/api/uploads/request-url`.
- **Verify an install**: `npx tsx scripts/preflight.ts` (includes
  audit-chain-verify) and `npm audit --omit=dev` (expected: 0 critical/high).
