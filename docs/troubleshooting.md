# Troubleshooting

Symptom-first index of the most common failure modes. Each entry lists what
to check, where to look, and the fix.

> **Provider scope.** Sections that reference `MSSQL_CONNECTION_STRING`,
> SQL Server connectivity, SQL-Server SQL syntax, or the bootstrap admin
> apply to **enterprise installs (`DB_PROVIDER=mssql`)**. The default
> local/sqlite install needs no `.env`, does not connect to any external
> database, and has auth disabled (no accounts) — where a cheap sqlite
> equivalent exists it is shown alongside the SQL Server one.

## App container won't start

### Symptom: container exits with `EADDRINUSE`

Another process is bound to port 5000.

```bash
sudo ss -ltnp 'sport = :5000'
# Kill the other process or set APP_PORT=5001 in .env and restart
```

### Symptom: container exits with `SESSION_SECRET is required`

**Enterprise / production only.** In production the boot guard requires a
`SESSION_SECRET` (≥ 32 chars). `.env` missing or `SESSION_SECRET=` empty —
generate and set:

```bash
echo "SESSION_SECRET=$(openssl rand -hex 32)" >> .env
docker compose up -d --build app
```

Local/sqlite installs need nothing here: `SESSION_SECRET` is auto-minted and
persisted under the data directory on first boot.

### Symptom: "MSSQL_CONNECTION_STRING is not set" or SQL Server connection refused

**Enterprise (`DB_PROVIDER=mssql`) only** — the default sqlite provider does
not connect to any external database, so it cannot produce this. The app
couldn't reach SQL Server.

```bash
# 1. Confirm the env var is set inside the running process (never echo the value)
node -e "console.log(!!process.env.MSSQL_CONNECTION_STRING)"
# Expect: true

# 2. Reachability — replace <host>/<port> with the values from your conn string
nc -zv <sql-server-host> 1433

# 3. Authenticate end-to-end with sqlcmd
sqlcmd -S <host>,1433 -d <database> -U <user> -P '<password>' -Q "SELECT @@VERSION"
```

Common causes: TLS settings (`Encrypt=true;TrustServerCertificate=false` requires a CA your host trusts), firewall between app host and DB host, or the SQL login lacks `db_datareader` + `db_datawriter` on the target database.

## Conversions stuck in `pending`

### Check 1: are there any active workers?

```bash
curl -fsS localhost:5000/metrics | grep vizshift_workers_active
```

If `0`:

- **Inline mode**: the web container is the worker. Check `docker compose
  ps` — the `app` container should be `healthy`.
- **External mode**: bring up the worker profile.

  ```bash
  docker compose --profile worker up -d --scale worker=3
  ```

### Check 2: backlog vs throughput

```bash
curl -fsS localhost:5000/metrics | grep -E '^vizshift_jobs_(pending|in_flight)'
```

- `pending` growing, `in_flight` < worker count → workers are blocked
  (usually a stuck job; see next section).
- `pending` flat, `in_flight` at worker capacity → workers are healthy,
  just slow. Scale out.

### Check 3: `available_at` in the future (backoff)

Reaper-requeued jobs get an exponential backoff. Look at the queue:

```sql
-- Enterprise (SQL Server 2016+) syntax.
SELECT TOP 20 id, status, attempt_count, available_at
FROM conversion_jobs
WHERE status = 'pending' AND available_at > SYSUTCDATETIME()
ORDER BY available_at;

-- Local/sqlite equivalent
SELECT id, status, attempt_count, available_at
FROM conversion_jobs
WHERE status = 'pending' AND available_at > datetime('now')
ORDER BY available_at
LIMIT 20;
```

This is normal recovery; if everything is in this state your input may be
poisonous (see next section).

## A specific job is stuck or terminally failed

### Find the job

In the UI go to the **Conversion Queue** page; the job's badges tell the
story:

- `Stalled` — `claimed_at` older than `STALE_MS`. Reaper will pick it up
  within `REAP_INTERVAL_MS`. If you can't wait, admin → Force Requeue.
- `Attempt N/M` — close to the retry budget. One more failure terminal-fails.
- `terminal_reason: error` — processor caught an exception. The
  `errorMessage` column has the message. Likely a parsing bug; capture the
  source file and file an issue.
  - If the `errorMessage` starts with `Conversion watchdog:` the job's
    post-admission phases exceeded `JOB_WATCHDOG_MS` (default 30 min)
    while its heartbeat stayed alive — a hung phase, not a crash, and the
    reaper by design never fires for it. The worker kept claiming other
    jobs. Raise the budget for legitimately huge sources, or capture the
    source file and file an issue.
  - If the `errorMessage` mentions `Memory-admission ceiling` the job
    waited longer than `ADMISSION_WAIT_CEILING_MS` (default 45 min) for a
    parse-memory grant that never freed up — a starved queue, not a hung
    phase; jobs queued behind it were released past it. Look for a job
    hogging the budget (or one larger than `WORKER_MEMORY_BUDGET_BYTES`
    can ever admit), then raise the budget or the ceiling. The failure is
    deliberately permanent: force-requeue only after freeing capacity.
- `terminal_reason: crashed` — reaper failed it because the worker died.
  Check the worker container logs for OOM / segfault.
- `terminal_reason: exhausted` — burned through `MAX_CLAIM_ATTEMPTS`.
  Either fix the input or admin → Force Requeue (which resets the counter).
- `terminal_reason: cancelled` — an admin force-failed it. Read the audit
  log for the reason.

### Root-cause investigation

```sql
-- Job + last 20 audit rows for it — enterprise (SQL Server 2016+) syntax.
SELECT * FROM conversion_jobs WHERE id = '<jobId>';
SELECT TOP 20 * FROM audit_log WHERE job_id = '<jobId>' ORDER BY created_at DESC;

-- Local/sqlite equivalent
SELECT * FROM conversion_jobs WHERE id = '<jobId>';
SELECT * FROM audit_log WHERE job_id = '<jobId>' ORDER BY created_at DESC LIMIT 20;
```

If the job repeatedly crashes the same way, get the source file from the
storage volume and reproduce locally:

```bash
docker compose exec app ls /data/storage/<jobId>/
# Copy out and reproduce against a dev instance
```

## Worker pool keeps reaping (cluster instability)

```bash
curl -fsS localhost:5000/metrics | grep vizshift_jobs_reaped
```

If `vizshift_jobs_reaped_failed_total` is climbing, workers are dying mid-job.

Most common causes:

1. **OOM kill.** Check `dmesg | tail` on the worker host for `Out of memory`
   referencing a Node process. Raise the worker container's memory limit:

   ```yaml
   worker:
     deploy:
       resources:
         limits:
           memory: 4g
   ```

2. **`STALE_MS` set too low for actual conversion duration.** A conversion
   exceeds `STALE_MS` → reaper requeues it → another worker starts → also
   exceeds → repeat. Check the timing:

   ```sql
   -- Enterprise (SQL Server 2016+) syntax (DATEDIFF returns whole milliseconds).
   SELECT TOP 10 id, status, claimed_at,
          DATEDIFF(millisecond, claimed_at, SYSUTCDATETIME()) AS age_ms
   FROM conversion_jobs
   WHERE status IN ('parsing','converting','generating')
   ORDER BY claimed_at;

   -- Local/sqlite equivalent (age in ms via Julian-day difference)
   SELECT id, status, claimed_at,
          CAST((julianday('now') - julianday(claimed_at)) * 86400000 AS INTEGER) AS age_ms
   FROM conversion_jobs
   WHERE status IN ('parsing','converting','generating')
   ORDER BY claimed_at
   LIMIT 10;
   ```

   If `age` regularly approaches `STALE_MS`, raise `STALE_MS` (and possibly
   `HEARTBEAT_INTERVAL_MS` so the heartbeat keeps firing inside long phases).

3. **Database under load** (enterprise `DB_PROVIDER=mssql`). If SQL Server
   can't keep up with claim+heartbeat queries, leases lapse spuriously. Look
   at `sys.dm_exec_requests` and `sys.dm_os_waiting_tasks` for blocked
   sessions; consider raising the `tarn` pool `max` (in `server/db.mssql.ts`)
   or scaling up the SQL Server instance. (Local/sqlite installs are single
   embedded-file, single-node — this failure mode doesn't apply.)

## "Worker health unavailable" on the `/workers` page

Either:

- You're not logged in (or your session expired) — log in again.
- Your account is `viewer` — the page requires `analyst` or `admin`. Have
  an admin promote your role under `/admin/users`.

## Upload returns 401 from `/api/local-uploads/...`

The signed upload token expired (15 min TTL). The frontend re-requests via
`POST /api/uploads/request-url`. If that fails too, the user's session has
expired — they should log in again.

## Upload succeeds but file is missing

Check that the storage volume is actually mounted in *both* the app and
worker containers:

```bash
docker compose exec app  ls /data/storage/<jobId>/
docker compose exec worker ls /data/storage/<jobId>/
```

If only one sees it, your `docker-compose.yml` is missing the `storage-data`
volume on one of the services. Add it.

## CSRF errors after a long idle

The CSRF token is rotated when the session is recreated. The frontend
handles this automatically; if you're using the API directly, fetch a fresh
token via `GET /api/csrf-token` before the next mutating request.

## Can't generate the bootstrap admin

**Enterprise (`DB_PROVIDER=mssql`) only.** Local/sqlite installs have no
accounts (auth is disabled, synthetic local admin), so there is no bootstrap
admin to generate or recover.

```bash
# Built / docker install:
docker compose exec app node dist/cli.cjs create-admin --username ... --email ...
# Local / evaluation install (no build):
npx tsx server/cli.ts create-admin --username ... --email ...
# Errors with "A user named ... already exists"
```

That means a row with that username exists already. Find it:

```sql
SELECT id, username, email FROM users WHERE role = 'admin';
```

If you've truly lost access, reset the password directly in the DB (last
resort, audit it):

```sql
-- generate a new scrypt hash via the CLI tool, then:
UPDATE users SET password = '<new-scrypt-hash>' WHERE id = '<admin-id>';
```

## Where to escalate

If none of the above resolves it:

1. Capture container logs for the last hour: `docker compose logs --since=1h > vizshift-logs.txt`
2. Capture metrics: `curl -s localhost:5000/metrics > vizshift-metrics.txt`
3. Capture the failing job's row + audit trail from SQL Server (`SELECT * FROM conversion_jobs WHERE id = '<id>';` and the matching `audit_logs` rows).
4. File against the VizShift product team with the three artifacts attached.
