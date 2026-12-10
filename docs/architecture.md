# Architecture

> **Database providers.** VizShift ships two DB providers. Embedded
> **SQLite** is the **default** (`DB_PROVIDER` unset): it auto-creates and
> auto-migrates at boot, needs no connection string, and runs the inline
> worker — the zero-config local/single-analyst shape. **SQL Server 2016+**
> is the **explicit enterprise opt-in** (`DB_PROVIDER=mssql`). Postgres is
> **not** a provider. Much of this page describes the enterprise SQL Server
> topology (external worker pool, TDS polling, connect-mssql-v2 sessions);
> where a claim is enterprise-only, it is labelled as such and the local
> SQLite behaviour is noted alongside.

> Looking for a different angle?
> - **Schema map** → [data-model.md](./data-model.md)
> - **How conversion actually works** → [conversion-engine.md](./conversion-engine.md)
> - **HTTP surface** → [api-reference.md](./api-reference.md)
> - **Reading the code** → [developer-guide.md](./developer-guide.md)
> - **Term lookup** → [glossary.md](./glossary.md)

## At a glance

VizShift is a **two-tier web application** plus a **horizontally scalable
worker pool**. In the enterprise (`DB_PROVIDER=mssql`) topology drawn below,
everything is stateless except SQL Server and the file storage volume — SQL
Server is the shared system of record and queue. The default local install
(embedded SQLite, inline worker) collapses this to a single process whose
state is the SQLite file under the data directory plus the storage volume.

```
                          ┌─────────────────────────┐
        Users  ─── HTTPS ─►   Reverse proxy / WAF   │
                          │  (NGINX / F5 / Traefik) │
                          └────────────┬────────────┘
                                       │ HTTP :5000
                          ┌────────────▼────────────┐
                          │       app (Node.js)     │  ◄── /metrics  ──┐
                          │  Express + Vite SSR     │                  │
                          │  Inline worker (opt.)   │                  │
                          └──┬──────────┬───────────┘                  │
                             │          │                              │
            tedious / TDS    │          │ FS / S3 PUT/GET              │
                             │          │                              │
                  ┌──────────▼──┐    ┌──▼──────────────┐    ┌──────────▼──┐
                  │ SQL Server  │    │ /data/storage   │    │ Prometheus  │
                  │ 2016+ (data,│    │ (NFS / local /  │    │ + Grafana   │
                  │  jobs,      │    │  S3-compatible) │    │ + AlertMgr  │
                  │  audit,     │    └─────────────────┘    └─────────────┘
                  │  sessions)  │
                  └──────┬──────┘
                         │  POLL every POLL_INTERVAL_MS (default 1s)
                         │  WITH (UPDLOCK, READPAST, ROWLOCK) + OUTPUT inserted.*
                         ▼
              ┌──────────────────────┐
              │   worker pool (0..N) │  ◄── docker compose --profile worker
              │   node dist/worker   │       --scale worker=N
              └──────────────────────┘
```

## Components

### `app` container — web tier

- Express 4 + TypeScript, served from a single Node process.
- Vite produces the React frontend at build time; the runtime serves the
  compiled bundle as static assets.
- Owns: HTTP routing, RBAC, CSRF, file upload signing, audit log writes,
  the operator console UI, `/api/health`, `/metrics`.
- **Inline worker mode** (`WORKER_MODE=inline`, default): the same process
  also claims and runs conversion jobs. Simplest for ≤ a few hundred jobs/day.
- **External worker mode** (`WORKER_MODE=external`): the web tier only
  enqueues; conversion runs in dedicated `worker` containers (next section).

### `worker` container — conversion tier (optional)

- Same image as `app`, different entrypoint (`node dist/worker.cjs`).
- Polling loop (default `POLL_INTERVAL_MS=1000`) — SQL Server has no
  `LISTEN/NOTIFY`, so a 1-second poll is the pickup signal. At our throughput
  this is well below the noise floor of TDS round-trips and avoids Service
  Broker's operational overhead.
- Job claiming uses `WITH (UPDLOCK, READPAST, ROWLOCK)` + `OUTPUT inserted.*`
  — any number of worker replicas can run safely against the same database
  with no leader election service needed. `READPAST` is the SQL Server
  analogue of Postgres' `FOR UPDATE SKIP LOCKED`.
- Heartbeats own lease every `HEARTBEAT_INTERVAL_MS`; the **reaper** thread
  inside each worker requeues jobs whose lease is older than `STALE_MS`.
- The reaper only catches **dead** workers — a hung-but-alive phase keeps
  its heartbeat fresh forever. The in-process **watchdog**
  (`JOB_WATCHDOG_MS`, 30 min default, `0` disables) races the
  post-admission phases (source load → parse → convert → generate) and
  terminal-fails the job loudly on timeout, so one stuck conversion can't
  stall the worker's claim loop. Admission-queue wait doesn't count
  against the budget, and the watchdog's error message is deliberately
  never classified transient (no auto-retry into the same hang).

### `mssql` — system of record (enterprise; `DB_PROVIDER=mssql`)

> This section is the **enterprise** system of record. The default install
> uses embedded SQLite instead (`DB_PROVIDER` unset): the same logical tables
> live in one auto-migrated file at `resolveDataDir()/vizshift.db` (override
> `SQLITE_DB_PATH`), typed by [`shared/schema.mssql.ts`](../shared/schema.mssql.ts)
> and applied from [`migrations/sqlite/`](../migrations/sqlite/) at boot.

- **SQL Server 2016 or later** (Standard, Enterprise, or Express edition).
  For dev / evaluation a `mcr.microsoft.com/mssql/server:2022-latest` container
  is fine; production points at the enterprise managed SQL Server (set
  `MSSQL_CONNECTION_STRING`).
- Stores: jobs, audit log, sessions, user accounts, dashboards, mappings,
  conversion reports, governance approvals — **everything except uploaded
  source files and generated PBIX outputs**.
- Typed schema lives in
  [`shared/schema.mssql.ts`](../shared/schema.mssql.ts) (Kysely interface);
  DDL lives in [`migrations/mssql/`](../migrations/mssql/) and is applied by
  `scripts/mssql-migrate.ts` (which `npm run db:push` calls). Full
  table-by-table walkthrough — including the FK-cascade demotions SQL Server
  forces on a few of the converging-cascade joins — in
  [data-model.md](./data-model.md).

### File storage

Source uploads (QVD/QVW/QVF) and generated outputs live outside SQL Server,
on either:

- **Local volume / NFS mount** at `/data/storage` (default; recommended for
  on-prem). Backed by `STORAGE_DRIVER=local` + `LOCAL_STORAGE_DIR`.
- **S3-compatible** (MinIO, NetApp StorageGRID). Requires implementing the
  adapter — see [`/INSTALL.md` §3](../INSTALL.md#3-storage-backends).

Both backends sit behind a common interface in
`server/storage-adapter/index.ts` so callers (`worker/processor.ts`,
`routes/uploads.ts`, `routes/jobs.ts`) are agnostic to which is configured.

### Observability stack (operator-supplied)

- Prometheus scrapes `:5000/metrics` from each app + worker container.
- Grafana dashboard JSON ships in `deploy/grafana/vizshift-dashboard.json`.
- AlertManager rules ship in `deploy/prometheus/alerts.yml`.

See [operations.md](./operations.md).

---

## Request lifecycle (web tier)

Every HTTP request that hits an `app` container traverses the same chain:

```
HTTP request
   │
   ▼
1. Express body parser     (json, ≤ JSON_BODY_LIMIT; multipart for upload routes)
   │
2. Per-IP rate limiter     (3 buckets: global / auth / admin; see configuration.md)
   │
3. Session middleware      (loads session from the "sessions" table; SqliteSessionStore locally, connect-mssql-v2 under DB_PROVIDER=mssql)
   │
4. Passport deserializeUser (loads user row by id; attaches to req.user)
   │
5. CSRF middleware         (double-submit; rejects mutations w/o X-Requested-With)
   │
6. Route handler           (server/routes/*.ts)
       │
       ├── requireAuth / requireMinRole guard
       │       │ if not allowed → 401 / 403
       │       ▼
       ├── validate(zodSchema)   if body invalid → 400 { issues }
       │       ▼
       ├── storage.<method>(...)  ← Kysely queries (parameterized)
       │       ▼
       └── storage.createAuditLog (on every mutation)
   │
7. errorHandler            (global; converts thrown errors to JSON responses)
```

The path through guards is **deny-by-default for mutations**: every
`POST/PATCH/DELETE` route declares `requireAuth` (or higher) explicitly. A
route without a guard defaults to public, which is intentional for catalog
reads (so the demo mode works without an account) but is reviewed in PR.

---

## RBAC enforcement

Three roles, ordered by privilege:

```
viewer  <  analyst  <  admin
```

Three guard helpers in `server/middleware/auth.ts`:

| Helper | Behavior |
| --- | --- |
| `requireAuth` | Any authenticated user; rejects with 401 if no session |
| `requireMinRole("analyst")` | Authenticated **and** role ≥ analyst; rejects with 403 |
| `requireMinRole("admin")` | Authenticated **and** role = admin |

Routes declare the guard inline, so the auth contract is visible at the call
site:

```ts
app.delete("/api/jobs/:id",
  requireMinRole("analyst"),     // ← visible policy
  asyncHandler(async (req, res) => { /* ... */ })
);
```

The full role-by-route map is in
[api-reference.md](./api-reference.md).

The frontend mirrors role checks for **display only** (hiding buttons a user
can't action) — but the server is the source of truth. Even with a tampered
client, a viewer cannot trigger an analyst-only mutation because the route
itself enforces the guard.

SSO-provisioned users inherit the role from a configurable mapping (OIDC
claim → role, or SAML attribute → role); see [sso.md](./sso.md).

---

## Data flow: a typical conversion

1. **Upload.** User drops a `.qvd` in the browser. Frontend calls
   `POST /api/uploads/request-url`, gets a signed local upload token (15 min
   TTL), then `PUT`s the bytes to `/api/local-uploads/<token>`. The app writes
   the file to the storage adapter and creates a `conversion_jobs` row in
   `pending` status.
2. **Pickup.** No NOTIFY exists on SQL Server, so each idle worker polls
   `conversion_jobs` every `POLL_INTERVAL_MS` (default 1s) for newly-`pending`
   rows. New jobs are picked up within a second under normal load.
3. **Claim.** Worker runs the claim CTE (atomic update returning the row) —
   `status='claimed'`, `worker_id=<thisWorker>`, `claimed_at=SYSUTCDATETIME()`,
   `attempt_count++`. The `READPAST` table hint guarantees only one worker
   wins.
4. **Process.** The worker phases through `parsing → converting → generating`,
   refreshing `claimed_at` on each transition (the heartbeat does the same
   inside long phases). Every phase write is **ownership-guarded** — if an
   admin force-requeued or the reaper requeued the job mid-flight, the
   processor's update returns no rows and it aborts cleanly.
5. **Finalize.** Output PBIX written to storage; row moves to `completed` or
   `failed` (with `terminal_reason ∈ {error|crashed|exhausted|cancelled}`).
   `audit_log` gets a `conversion_completed` / `conversion_failed` entry.
6. **Reaper.** Every `REAP_INTERVAL_MS`, each worker scans for active jobs
   whose `claimed_at < now - STALE_MS` and either requeues them (with
   exponential-backoff `available_at`) or, if `attempt_count >=
   MAX_CLAIM_ATTEMPTS`, terminal-fails them with `terminal_reason='exhausted'`.

For the engine internals (pattern library, confidence scoring, type
mapping), see [conversion-engine.md](./conversion-engine.md).

---

## The claim CTE — why no Redis is needed

The single most important SQL statement in the system. Since Task #8 the
production path is the **batch** form (`claimNextPendingJobs(workerId, N)`
in `server/storage/jobs.ts`); the singular form is just `batch=1`:

```sql
WITH next_jobs AS (
  SELECT TOP (@batch) id
    FROM conversion_jobs WITH (UPDLOCK, READPAST, ROWLOCK)
   WHERE status = 'pending'
     AND (available_at IS NULL OR available_at <= SYSUTCDATETIME())
   ORDER BY
     CASE priority
       WHEN 'critical' THEN 0
       WHEN 'high'     THEN 1
       WHEN 'normal'   THEN 2
       WHEN 'low'      THEN 3
     END,
     created_at
)
UPDATE cj
   SET status         = 'claimed',
       worker_id      = @worker,
       claimed_at     = SYSUTCDATETIME(),
       attempt_count  = ISNULL(cj.attempt_count, 0) + 1,
       available_at   = NULL,
       updated_at     = SYSUTCDATETIME()
OUTPUT inserted.*
  FROM conversion_jobs cj
  INNER JOIN next_jobs nj ON nj.id = cj.id;
```

Why this works:

- **`READPAST`** tells SQL Server to skip rows currently locked by another
  transaction (i.e. another worker's in-flight claim) instead of blocking on
  them — it is the SQL Server analogue of Postgres' `FOR UPDATE SKIP
  LOCKED`. So if 10 workers fire the same statement at the same instant,
  they each get a different row (or no row if the queue is empty).
- **`UPDLOCK`** promotes the row lock to an update lock so the subsequent
  UPDATE doesn't have to re-acquire it (avoiding upgrade deadlocks).
  **`ROWLOCK`** keeps the lock granularity at the row level so neighbouring
  rows stay readable.
- **`OUTPUT inserted.*`** returns the claimed row in one round-trip — the
  SQL Server analogue of Postgres' `RETURNING *`.
- The whole thing is a single statement, so it's **atomic** — the row is
  either claimed by exactly one worker, or not claimed at all.
- The priority `CASE` + `created_at` sort gives us the queue discipline
  (SQL Server doesn't give a useful natural ordering to a string enum).
- `available_at` filter implements **backoff with jitter** for retries.

The result: any number of worker replicas can run safely against the same
database without a leader-election service, without Redis, without a
message broker. It is the single design decision that lets us ship this on
"SQL Server + a Node container."

The implementation lives in
[`server/storage/jobs.ts`](../server/storage/jobs.ts) →
`claimNextPendingJobs(workerId, batchSize)` (built on top of
`server/db.mssql.ts`'s Kysely client). The singular legacy
`claimNextPendingJob()` is preserved as a thin `batch=1` wrapper for
back-compat.

### Task #8 — batch claim & bounded concurrency

For thousands-of-dashboards backlogs, claiming one job per TDS round-trip
is the bottleneck — not conversion CPU. Task #8 added a **batch-claim**
form that pulls up to `WORKER_BATCH_SIZE` jobs (default **8**) per tick
and fans them out concurrently inside the worker process up to
`WORKER_MAX_CONCURRENCY` (default = batch size).

| Knob | Env var | Default | Why you'd change it |
| --- | --- | --- | --- |
| Batch size | `WORKER_BATCH_SIZE` | `8` | Raise for batch-night drains; set to `1` for legacy single-job semantics |
| In-process concurrency | `WORKER_MAX_CONCURRENCY` | = batch size | Lower if individual conversions are CPU/RAM heavy |

**Lease-freshness clamp.** The loop computes
`effectiveBatchSize = Math.min(batchSize, maxConcurrency)` and uses that
for the CTE call — never claiming more rows than it can start running
this tick. The reason: the CTE leases every returned row immediately
(`status='claimed', claimed_at=SYSUTCDATETIME()`), but only
`maxConcurrency` jobs actually enter `runConversion` (which is what
emits the heartbeat). If we claimed `batchSize > maxConcurrency` rows
the surplus would sit in the in-memory fan-out queue while their lease
counter ticked toward `staleMs`, and the reaper could then requeue
them — triggering double-claim attempts (the ownership guard still
prevents final state corruption, but you'd burn extra `attempt_count`
and audit-log noise). The production default has the two values equal,
so this clamp is a no-op for the recommended configuration; it only
kicks in if an operator misconfigures `WORKER_MAX_CONCURRENCY` below
`WORKER_BATCH_SIZE`. Regression-guarded by
`server/worker/loop.test.ts:"clamps effective batch size to maxConcurrency"`.

**Throughput math (synthetic, full-backlog steady state).** Per-tick TDS
round-trips drop from `1 per job` to `1 per batchSize` jobs. With a
median ~2 ms TDS RTT against a same-VLAN MSSQL endpoint and ~250 ms
median per-job conversion CPU, a single worker at `batchSize=1` tops out
at ~4 jobs/s — bounded by the **serial per-job CPU latency** (each
1-job tick costs `~2 ms claim + ~250 ms convert`, so 1 / 0.252 s ≈ 4
jobs/s). At `batchSize=8` with `maxConcurrency=8` the same worker runs
all 8 conversions concurrently, so the bound becomes the per-job CPU
divided by the in-process concurrency: `1 / (0.250 / 8) = 32` jobs/s —
an ~8× speedup on backlog drain, asymptotically the ratio of
`maxConcurrency` to `1` until per-job CPU saturates the host. Two
worker replicas with `batchSize=8` each give ~64 jobs/s — a
1000-dashboard backlog drains in ~16 s of wall time once the workers
are warm. Real numbers depend on artifact size and pattern complexity;
benchmark before tuning.

**Safety unchanged.** Each row in the returned batch carries the same
`worker_id` and lease the singular path set, so the per-job
ownership-guard pattern (next section) and the reaper's lease-expiry
recovery work bit-identically. The `READPAST` hint applies to the batch
selection, so two concurrent workers each calling
`claimNextPendingJobs(_, 8)` get **disjoint** subsets of the queue.
Verified at two layers:

1. **Algorithmic invariants** — `server/worker/loop.batch-concurrency.test.ts`
   runs two simulated workers against an in-process store that models
   the `WITH (UPDLOCK, READPAST, ROWLOCK)` semantics with an async
   mutex. Asserts: every job in a 100-row backlog is claimed exactly
   once, no cross-tier priority inversions (no `normal`/`low` job is
   ever claimed before the last `critical` job; no `low` before the
   last `high`), and a killed worker's leased rows are recovered by
   the reaper and finished by the survivor.
2. **End-to-end against MSSQL** — `server/storage/jobs.integration.test.ts`
   carries the matching acceptance stubs (currently `describe.skip`)
   that will exercise the same invariants against a real MSSQL CTE
   once the MSSQL container is wired into CI.

**Empirical results** (synthetic, see [`scripts/bench-batch-claim.ts`](../scripts/bench-batch-claim.ts);
`TDS_RTT=2ms`, per-job CPU scaled to 25ms so the bench finishes in
seconds — ratios are preserved):

| Configuration | Workers | batchSize | Elapsed | Throughput | Speedup vs baseline |
| --- | ---: | ---: | ---: | ---: | ---: |
| baseline (single-claim path) | 1 | 1 | 27,379 ms | 36.52 jobs/s | 1.0× |
| Task #8 single worker | 1 | 8 | 3,420 ms | **292.40 jobs/s** | **8.0×** |
| Task #8 two workers | 2 | 8 | 1,717 ms | 582.41 jobs/s | 15.9× |
| Task #8 single worker, batch=16 | 1 | 16 | 1,730 ms | 578.03 jobs/s | 15.8× |

The 1×/batch=1 vs 1×/batch=8 ratio measured at exactly **8.0×** matches
the analytical model above: per-tick TDS RTT collapses from one round-trip
per job to one round-trip per `batchSize` jobs, and per-job CPU runs in
parallel up to `maxConcurrency`. Reproduce on a developer host with
`npx tsx scripts/bench-batch-claim.ts`; absolute jobs/s will vary with
host CPU but the **ratio between batchSize=1 and batchSize=8 is the figure
of merit** and should hold to ±10%.

---

## The ownership-guard pattern

Closely related to the claim CTE: how does the worker safely write phase
updates while admins might be force-requeueing or force-failing the same
job?

Every phase update is gated:

```sql
UPDATE conversion_jobs
   SET status = @newStatus, claimed_at = SYSUTCDATETIME(), ...
OUTPUT inserted.*
 WHERE id = @jobId
   AND worker_id = @myWorkerId        -- ← the guard
```

If `worker_id` no longer matches (because admin force-requeue cleared it,
or the reaper cleared it, or another worker picked it up after a requeue),
**the UPDATE returns 0 rows**. The processor sees this, logs *"lost
ownership"*, and aborts cleanly without overwriting whoever now owns the
job's state.

This is what makes admin Force Requeue / Force Fail safe to invoke even
mid-conversion — they cannot be silently overwritten by a still-running
worker.

Implementation: `phaseUpdate(jobId, workerId, updates)` in
`server/worker/processor.ts`.

---

## Audit chain — write-side

Every mutating route ends with:

```ts
await storage.createAuditLog({
  jobId,
  action: "conversion_completed",     // one of 7 audit_action enum values
  details: { ... },
  userId, username, ipAddress, userAgent,
});
```

`createAuditLog` runs inside a transaction that:

1. Acquires a transaction-scoped SQL Server applock with
   `EXEC sp_getapplock @Resource='audit_chain', @LockMode='Exclusive', @LockOwner='Transaction', @LockTimeout=10000`.
   The applock serializes chain-extending writes across all app/worker
   replicas without blocking any other table activity. `@LockOwner='Transaction'`
   means SQL Server releases the lock automatically on COMMIT or ROLLBACK —
   the same fail-safe semantics as the prior Postgres advisory-xact-lock.
   The 10-second `@LockTimeout` matches the Postgres fail-fast posture (a
   stuck writer surfaces as an error rather than queueing forever).
2. Reads the current chain head
   (`SELECT TOP 1 row_hash FROM audit_logs ORDER BY created_at DESC, id DESC`).
3. Computes `row_hash = sha256(prev_hash || canonical_json(payload))`.
4. Inserts the new row.

The SHA-256 hash chain algorithm is bit-identical to the prior Postgres
implementation — only the serialization primitive changed — so existing
verification tooling (`scripts/anchor-audit-chain.ts`, the preflight
`audit-chain-verify` check, `/api/audit/verify`) is unchanged.

The hash chain is what gives you forensic durability — see
[audit-integrity.md](./audit-integrity.md) for the read-side
(`/api/audit/verify`), the WORM anchoring story, and the weekly automated
restore drill that proves the chain survives a backup roundtrip.

---

## Sample data (loaded on demand — no auto-seed)

There is **no auto-seed on boot** and **no `DEMO_MODE` / `SEED_DEMO_DATA`
env var**. A fresh database — SQLite or SQL Server — starts **empty**. The app
does not inspect `conversion_jobs` at startup and never populates sample rows
on its own.

Sample data is loaded **only when explicitly requested**:

- an admin `POST /api/seed`, or
- the in-app sample-data loader (see [pilot-walkthrough.md](./pilot-walkthrough.md)).

In enterprise (`DB_PROVIDER=mssql`) installs, mutating actions remain RBAC +
CSRF guarded, and many catalog GET endpoints are unauthenticated by design so
the loaded sample data is browsable for a new evaluator. In the default local
SQLite install, auth is disabled (a synthetic local admin, no sign-in, no
RBAC enforcement), so the same reads are available without an account. The
full role-by-route map is in [api-reference.md](./api-reference.md).

---

## Security posture (one-page summary)

The AuthN / AuthZ / Sessions rows below describe the **enterprise**
(`DB_PROVIDER=mssql`) posture. The default local SQLite install disables auth
entirely (synthetic local admin, no sign-in, no RBAC enforcement) — it is the
single-analyst-on-one-machine shape, not a multi-user server.

| Layer            | Control                                                              |
| ---------------- | -------------------------------------------------------------------- |
| Transport        | TLS terminated at the reverse proxy; app speaks HTTP on the loopback |
| AuthN            | Passport.js local strategy + optional OIDC (Sprint #9) and SAML 2.0 (Sprint #11) SSO peers; `scrypt` for local passwords |
| AuthZ            | RBAC: `viewer` < `analyst` < `admin`; enforced per route             |
| CSRF             | Double-submit cookie on all mutating routes                          |
| Sessions         | Stored in the app database (`sessions` table) — SqliteSessionStore locally, SQL Server via connect-mssql-v2 under `DB_PROVIDER=mssql`; `SESSION_SECRET` signed |
| Audit            | Every mutation writes to `audit_log` with `user_id`, IP, UA          |
| File upload      | Signed token w/ 15 min TTL, content-type allowlist, size cap         |
| Container        | Runs as non-root UID 1001                                            |
| Secrets          | `.env` (operator-managed); no secrets baked into the image           |
| Metrics endpoint | `/metrics` is unauthenticated by design — firewall to scraper subnet |

Deeper detail in [security.md](./security.md).

---

## What's *not* in this build

- No Redis, no message broker, no Kafka — SQL Server is the queue.
- No leader election service (DB-level row locks make it unnecessary).
- No built-in TLS — use the corporate reverse proxy.
- No native LDAP — for directory integration use OIDC or SAML (both shipped, see [`./sso.md`](./sso.md)).
- No background scheduler service (cron / Quartz). Scheduled conversions
  are driven by an in-process timer in the web tier; for OS-level scheduling
  use `cron` + `curl` against the API.
