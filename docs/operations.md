# Operations runbook

Day-to-day procedures for running VizShift in production. Each section is
self-contained and copy-pasteable. Where commands change state they include
the rollback step.

## CI/CD pipeline

Every PR and push to `main` is gated by `.github/workflows/ci.yml`
(type-check, vitest, build, preflight, `npm audit --omit=dev`, Semgrep,
Trivy filesystem + container scans). Tagged releases (`v*.*.*`) publish a
cosign-signed image with an attached Syft SBOM via
`.github/workflows/release.yml`.

Operator runbook (failure debugging, false-positive process, signature
verification, SBOM consumption) lives in [`./ci-cd.md`](./ci-cd.md). The
CI platform choice is recorded in
[`./architecture/adr-001-ci-platform.md`](./architecture/adr-001-ci-platform.md).

Mirror the gates locally before pushing:

```bash
./scripts/ci-local.sh
```

## Daily checks (5 min)

```bash
# 1. Containers healthy?
docker compose ps
# Expect: app + sqlserver (or external SQL Server reachable) "healthy"; worker (if profile enabled) "running"

# 2. Quick app health
curl -fsS http://localhost:5000/api/health | jq .

# 3. Any stalled or terminally failed jobs since yesterday?
curl -fsS http://localhost:5000/metrics \
  | grep -E '^vizshift_jobs_(stalled|failed_terminal_total|reaped_failed_total)'
```

If any number is non-zero, open the **Worker Health** page (`/workers`) in the
UI for human-readable per-worker breakdown, then jump to
[troubleshooting.md](./troubleshooting.md).

## Start / stop / restart

```bash
# Start everything (web + db; worker only if profile enabled)
docker compose up -d

# Stop just the app, leave SQL Server + storage volume intact
docker compose stop app

# Full stop, no data loss (volumes preserved)
docker compose down

# Hard reset (DESTROYS DB + uploads — never run in production)
docker compose down -v   # ← guarded behind two-person review
```

### Graceful drain (zero-job-loss restart)

When you need to restart workers without losing in-flight conversions:

```bash
# 1. Tell the cluster to stop claiming new jobs (set MAX_CLAIM_ATTEMPTS=0
#    is not the right knob — instead, scale workers to 0 so no new claims occur):
docker compose --profile worker scale worker=0

# 2. Wait for in-flight to finish (or hit STALE_MS and get reaped):
watch -n 5 'curl -s localhost:5000/metrics | grep vizshift_jobs_in_flight'

# 3. When in_flight=0, recycle the app and bring workers back:
docker compose up -d --build app
docker compose --profile worker up -d --scale worker=3
```

## Scaling out

### More conversion throughput

```bash
# in .env: WORKER_MODE=external
docker compose --profile worker up -d --scale worker=N
```

Each worker adds one conversion at a time. Sizing rule of thumb:
**1 worker per 2 vCPU on the worker host**. Going past that pegs CPU and
slows everyone down.

> **An out-of-process worker is mandatory in production (Task #124).**
> The app refuses to boot when `NODE_ENV=production` and `WORKER_MODE`
> is anything other than `supervised` (the app spawns and supervises its
> own worker child — single-host installs, set by `npm run go-live`) or
> `external` (operator-run worker deployments, as below) —
> `validateProductionSecrets()` in
> `server/services/secrets/provider.ts` enforces it and the boot exits
> with a fatal log line pointing at this section. Rationale: at
> enterprise scale (200–500 dashboards, multi-thousand-job bursts) the
> inline worker saturates the web tier and starves API requests. The
> Helm chart at `deploy/helm/vizshift/values.yaml` already pins this
> on both `web` and `worker` pods; `values-prod-ha.yaml` re-pins it
> defensively in case an overlay (or a stray `--set web.env.X=Y`)
> clobbers the env block. The `PORTAL_ONLY=true` Replit
> download-portal shape is exempt because it has no DB and no worker
> process at all.

### Web tier behind a load balancer

Scale-out is an **enterprise (`DB_PROVIDER=mssql`) concern** — local/sqlite
installs are single-node by design (the embedded database is a local file).
Under mssql the app is stateless (sessions live in SQL Server via
`connect-mssql-v2`; locally they live in the embedded SQLite file via
`SqliteSessionStore`). Two options:

1. **Single host, multiple containers**: not recommended — adds complexity,
   negligible throughput gain (web tier is rarely the bottleneck).
2. **Multiple hosts**: run an `app` container on each, point them at the same
   `MSSQL_CONNECTION_STRING` and the same shared `LOCAL_STORAGE_DIR` (NFS
   mount), put a load balancer in front with **sticky sessions disabled**
   (sessions are in the DB, so any node can serve any request).

### Kubernetes / OpenShift

Out of scope for this guide. The Docker image is OCI-compliant and runs as a
non-root user, so a Helm chart is straightforward to author. Use one
`Deployment` for the web tier and a separate `Deployment` for workers; both
should use the same image and the same `Secret` for `.env`. Set a
`PodDisruptionBudget` of 1 on workers so you don't drain the entire pool at
once during a node update.

## User & role management

VizShift uses three roles with monotone privileges:
`viewer < analyst < admin`. RBAC is enforced server-side via
`requireMinRole(...)` middleware on every protected route.

> **Enterprise installs (`DB_PROVIDER=mssql`) only.** RBAC, user
> management, and the bootstrap admin below apply to enterprise mode.
> Local/sqlite installs (the default) run with auth disabled — a
> synthetic local admin, no sign-in, and no RBAC enforcement — so there
> is no bootstrap admin to create.

```bash
# Create the bootstrap admin (one-time, on a fresh install).
# Built / docker install:
docker compose exec app node dist/cli.cjs create-admin \
  --username "<corp-username>" \
  --email    "<corp-email>"
# Local / evaluation install (no build) — run from the project folder:
npx tsx server/cli.ts create-admin \
  --username "<corp-username>" \
  --email    "<corp-email>"

# The password is prompted (hidden) when omitted. After that, all user
# management happens in the UI under /admin/users (admin role required).
```

Recommended: create one local admin for break-glass access, then add the rest
of the team. With SSO configured (see [`./sso.md`](./sso.md)) the local
accounts become break-glass only.

## Audit log

Every mutating action writes a row to `audit_log` with `user_id`, IP, UA,
action name, and a `details` JSON blob.

```sql
-- Last 24h of admin actions — enterprise (SQL Server) syntax
SELECT created_at, user_id, action, details
FROM audit_logs
WHERE created_at > DATEADD(hour, -24, SYSUTCDATETIME())
  AND action IN ('force_requeue_job','force_fail_job','user_role_changed','user_deleted')
ORDER BY created_at DESC;

-- Local/sqlite equivalent
SELECT created_at, user_id, action, details
FROM audit_logs
WHERE created_at > datetime('now','-1 day')
  AND action IN ('force_requeue_job','force_fail_job','user_role_changed','user_deleted')
ORDER BY created_at DESC;
```

**Retention policy:** healthcare data typically lives under a 7-year
retention requirement. The default deployment **never deletes audit rows**
— archive them off-DB on a schedule:

```bash
# Monthly export, run from cron on the DB host
sqlcmd -S <sql-host>,1433 -d vizshift -U <user> -P '<password>' -h -1 -s "," -W \
  -Q "SELECT * FROM audit_logs
      WHERE created_at < DATEFROMPARTS(YEAR(SYSUTCDATETIME()), MONTH(SYSUTCDATETIME()), 1)" \
  | gzip > /backups/audit_$(date +%Y-%m).csv.gz
```

Pair with [the backup procedure](./backup-restore.md) and store on
WORM-capable storage if your compliance team requires immutability.

## Force-actions for stuck jobs (admin only)

When a job is stuck (worker died and the reaper hasn't fired yet, or the
job is poisonous and burning through retries), an admin can intervene from
the **Conversion Queue** page or via API:

```bash
# Force-requeue (clears lease + backoff + terminalReason + resets attemptCount=0)
curl -X POST -H 'Content-Type: application/json' \
  -b cookie.txt -H "X-CSRF-Token: $(jq -r .csrfToken csrf.json)" \
  http://localhost:5000/api/jobs/<jobId>/force-requeue

# Force-fail (sets terminalReason='cancelled', releases lease, audit-logs reason)
curl -X POST -H 'Content-Type: application/json' \
  -b cookie.txt -H "X-CSRF-Token: $(jq -r .csrfToken csrf.json)" \
  -d '{"reason":"Source file unparseable; user re-uploading"}' \
  http://localhost:5000/api/jobs/<jobId>/force-fail
```

Both actions are RBAC-gated to `admin` and audit-logged.

## Load testing

Before promising throughput SLOs, drive the queue with the bundled harness:

```bash
# Enqueue 500 synthetic jobs at normal priority, wait for terminal, report
# throughput + P50/P95/P99 pickup latency, then clean up.
docker compose exec app npx tsx scripts/load-test-queue.ts 500 normal
```

Run external workers separately (`docker compose --profile worker up -d
--scale worker=N`) to actually drive throughput. The harness only enqueues
and measures — it does not run conversions itself.

## Known feature gaps

These are deliberate omissions today; capture in your backlog if your
compliance posture requires them:

1. **No native LDAP.** Native **OIDC** and **SAML 2.0** SSO both ship today
   (see [`./sso.md`](./sso.md)) and cover Entra ID, ADFS, Okta, Keycloak,
   etc. For pure-LDAP IdPs, front the app with an identity-aware proxy
   (NGINX + `auth_request` / oauth2-proxy / F5 APM).
2. **No HTTPS in the container.** TLS termination is delegated to the
   reverse proxy.
3. **No automated SQL Server backup script in-image.** Use [the documented procedure](./backup-restore.md)
   (`BACKUP DATABASE` via `sqlcmd`) from a SQL Agent job or cron on the DB host.
4. **Prometheus `/metrics` is unauthenticated.** Firewall to the scraper
   subnet — see [operations.md](./operations.md#hardening-the-metrics-endpoint).
5. **No multi-tenant isolation.** One VizShift instance == one tenant. For
   multiple business units run separate instances against
   separate SQL Server databases.

Secret management (HashiCorp Vault, CyberArk) and application-layer
envelope encryption for PHI blobs both ship today via the SecretsProvider
and KekProvider abstractions; see [`./secrets.md`](./secrets.md) and
[`./encryption.md`](./encryption.md) for configuration.

## S3-compatible storage backend

VizShift supports S3-compatible object storage (MinIO, NetApp StorageGRID,
AWS S3) via `STORAGE_DRIVER=s3`. See [`./configuration.md`](./configuration.md#file-storage)
for the env-var contract. The adapter only calls these S3 actions — scope
the bucket policy attached to the service account accordingly:

| Action            | Used for                                   |
| ----------------- | ------------------------------------------ |
| `s3:HeadBucket`   | `/api/health` storage probe                |
| `s3:GetObject`    | reads (worker, downloads, sidecar fetch)   |
| `s3:PutObject`    | writes + presigned PUT URLs                |
| `s3:HeadObject`   | existence check before serving downloads   |
| `s3:DeleteObject` | cleanup of failed multi-step writes        |
| `s3:AbortMultipartUpload`        | streaming `writeUpload` cleanup on error |
| `s3:ListMultipartUploadParts`    | streaming `writeUpload` resume / completion (some S3 backends) |

The last two only apply when the worker runs in external mode (PBIX
sidecar streaming uploads via `@aws-sdk/lib-storage`). MinIO and AWS S3
require them for any multipart write; NetApp StorageGRID enforces them
when its bucket-policy strict mode is enabled.

Minimal IAM policy (substitute `<bucket>`):

```json
{
  "Version": "2012-10-17",
  "Statement": [
    { "Effect": "Allow",
      "Action": ["s3:HeadBucket"],
      "Resource": "arn:aws:s3:::<bucket>" },
    { "Effect": "Allow",
      "Action": [
        "s3:GetObject","s3:PutObject","s3:HeadObject","s3:DeleteObject",
        "s3:AbortMultipartUpload","s3:ListMultipartUploadParts"
      ],
      "Resource": "arn:aws:s3:::<bucket>/uploads/*" }
  ]
}
```

Smoke-test against your endpoint before go-live:

```bash
S3_SMOKE_ENDPOINT=https://minio.internal \
S3_SMOKE_BUCKET=vizshift \
S3_SMOKE_ACCESS_KEY_ID=... \
S3_SMOKE_SECRET_ACCESS_KEY=... \
npx tsx scripts/s3-smoke.ts
# Add S3_SMOKE_ENVELOPE=true to also exercise the envelope-encrypt path.
```

---

# Observability


VizShift exposes Prometheus-format metrics, structured stdout logs, and a
dedicated **Worker Health** page in the UI. This document wires those into
a typical enterprise stack: Prometheus scraper → AlertManager → Grafana.

## Endpoints

| Path                      | Auth                                    | Purpose                                      |
| ------------------------- | --------------------------------------- | -------------------------------------------- |
| `GET /api/health`         | none                                    | Readiness probe; returns 200 + `{status, checks: {db, storage}}` when both DB pool and storage adapter ping pass, 503 + `degraded` when either is down (Sprint #12/#13). |
| `GET /api/config`         | session                                 | Worker tuning constants for the UI badges    |
| `GET /api/workers/health` | RBAC `analyst`                          | Per-worker leases + cluster job stats        |
| `GET /metrics`            | **none** (firewall to scraper subnet)   | Prometheus text exposition                   |

## Metrics catalog

All metric names are prefixed `vizshift_`. Counters monotonically increase
and reset only on process restart; gauges are sampled at scrape time from
the app database (embedded SQLite locally, SQL Server under
`DB_PROVIDER=mssql`) so they reflect cluster-wide state.

### Counters (per-process, sum across instances at the scraper)

| Metric                                  | Incremented when                                                |
| --------------------------------------- | --------------------------------------------------------------- |
| `vizshift_jobs_claimed_total`          | A worker successfully claims a pending job                       |
| `vizshift_jobs_completed_total`        | A job transitions to `completed`                                 |
| `vizshift_jobs_failed_terminal_total`  | A job transitions to `failed` (any `terminal_reason`)            |
| `vizshift_jobs_reaped_requeued_total`  | The reaper requeued a stalled job (lease lost, retry budget OK)  |
| `vizshift_jobs_reaped_failed_total`    | The reaper terminal-failed (`terminal_reason ∈ {crashed,exhausted}`) |
| `vizshift_jobs_force_requeued_total`   | Admin used the force-requeue action                              |
| `vizshift_jobs_force_failed_total`     | Admin used the force-fail action                                 |

### Gauges (sampled from DB on every scrape)

| Metric                          | Source                                                          |
| ------------------------------- | --------------------------------------------------------------- |
| `vizshift_jobs_pending`        | Rows in `status='pending'`                                       |
| `vizshift_jobs_in_flight`      | Rows in active statuses with non-null `worker_id`                |
| `vizshift_jobs_completed`      | Rows in `status='completed'`                                     |
| `vizshift_jobs_failed`         | Rows in `status='failed'`                                        |
| `vizshift_jobs_stalled`        | Active rows with `claimed_at < now - STALE_MS`                   |
| `vizshift_workers_active`      | Distinct `worker_id` currently holding a lease                   |

## Prometheus scrape config

A starter scrape configuration ships at
[`deploy/prometheus/prometheus.yml.example`](../deploy/prometheus/prometheus.yml.example).
Copy it into your Prometheus install and adjust the `targets:` to match your
hosts.

```yaml
scrape_configs:
  - job_name: vizshift
    metrics_path: /metrics
    scrape_interval: 15s
    static_configs:
      - targets:
          - 'vizshift-app-1.internal:5000'
          - 'vizshift-worker-1.internal:5000'
          - 'vizshift-worker-2.internal:5000'
          - 'vizshift-worker-3.internal:5000'
        labels:
          env: prod
          tenant: example
```

Because Prometheus sums counter samples across labeled instances, scaling
workers does not require config changes beyond adding new `targets`. Use a
service-discovery source (Consul, file_sd) if your worker count changes
dynamically.

## Alert rules

Production-ready alerts ship at
[`deploy/prometheus/alerts.yml`](../deploy/prometheus/alerts.yml). Highlights:

| Alert                        | Trigger                                                                          | Severity |
| ---------------------------- | -------------------------------------------------------------------------------- | -------- |
| `VizShiftAppDown`           | `up{job="vizshift"}==0` for 2m                                                   | page     |
| `VizShiftNoActiveWorkers`   | `vizshift_workers_active==0` AND `vizshift_jobs_pending>0` for 5m              | page     |
| `VizShiftStalledJobs`       | `vizshift_jobs_stalled>0` for 10m                                                | warn     |
| `VizShiftHighFailureRate`   | `rate(vizshift_jobs_failed_terminal_total[15m]) > 5*rate(vizshift_jobs_completed_total[15m])` | warn |
| `VizShiftQueueBacklog`      | `vizshift_jobs_pending > 1000` for 30m                                          | warn     |
| `VizShiftReaperBurst`       | `increase(vizshift_jobs_reaped_failed_total[10m]) > 10`                          | warn     |
| `VizShiftAdminForceFail`    | `increase(vizshift_jobs_force_failed_total[5m]) > 0`                             | info     |

The `info`-level rule on admin force-fails is intentional: those actions are
rare and should produce a paper trail in the on-call channel for governance.

## Grafana dashboard

Import [`deploy/grafana/vizshift-dashboard.json`](../deploy/grafana/vizshift-dashboard.json)
into Grafana (Dashboards → Import → Upload JSON). Panels:

1. **Throughput** — `rate(vizshift_jobs_completed_total[5m])`
2. **Failure rate** — completed vs failed_terminal stacked
3. **Backlog** — `vizshift_jobs_pending` line + `vizshift_jobs_stalled` overlay
4. **Active workers** — `vizshift_workers_active`
5. **Reaper activity** — counters as bar chart (requeued vs failed)
6. **Admin interventions** — both force_* counters

## Logging

VizShift logs to stdout in line-prefixed format (`[<timestamp>] <message>`).
Docker captures it; ship to your enterprise log aggregator with the standard
Docker log driver:

```yaml
# docker-compose.yml override
services:
  app:
    logging:
      driver: syslog
      options:
        syslog-address: "tcp://logs.<your-domain>:514"
        tag: "vizshift/{{.Name}}"
```

Sensitive values (passwords, API keys, SESSION_SECRET) are never logged.
Audit trails are written to the app database (embedded SQLite locally, SQL
Server under `DB_PROVIDER=mssql`), not stdout — see
[operations.md §Audit log](./operations.md#audit-log).

## Hardening the metrics endpoint

`/metrics` is unauthenticated by design — most Prometheus scrapers don't
support session auth, and on-prem the standard mitigation is network-layer.
Recommended:

1. Bind the app's listening port to the loopback only and have the reverse
   proxy decide who sees `/metrics`. NGINX example:

   ```nginx
   location = /metrics {
     allow 10.20.30.0/24;   # Prometheus subnet
     deny  all;
     proxy_pass http://127.0.0.1:5000;
   }
   ```

2. If you must expose `/metrics` on the same VHost as the UI, gate it at the
   reverse proxy with mTLS or HTTP basic auth.

Do **not** comment out the route — the WorkerHealth page does not depend on
it but external dashboards do.

---

# Per-org metering, quotas, and chargeback


> **Persistence: the app database** — embedded SQLite by default, SQL
> Server 2016+ under `DB_PROVIDER=mssql`. All metering state lives in
> `metering_events` and `metering_quotas` (migration 0035). Quota
> refusals are tamper-evident-audited as `quota_exceeded`.

## What "org" means

The platform doesn't model "organization" as a first-class entity — we
re-use the `department` field that already exists on every conversion
job and on the `users` table. `NULL` department is normalized to the
sentinel string `"unassigned"` so every metering row carries a non-null
org label. Cardinality is operator-controlled via the upload form's
**Department** input.

## Six metering kinds

| Kind                     | Source                                             | Unit             |
| ------------------------ | -------------------------------------------------- | ---------------- |
| `ai_tokens_in`           | OpenAI prompt tokens (chokepoint)                  | tokens           |
| `ai_tokens_out`          | OpenAI completion tokens (chokepoint)              | tokens           |
| `ai_request`             | Per OpenAI call (chokepoint)                       | request          |
| `conversion_minutes`     | Worker terminal-state — wall-clock claimed→done    | minutes          |
| `storage_bytes_written`  | Source upload + (future) output PBIX bytes         | bytes            |
| `sidecar_minutes`        | QVD-Parquet sidecar `materialize` wall-clock       | minutes          |

Streaming AI requests record the request count and an input-token
estimate (`ceil(chars/4)`); accurate completion-token recording for
streaming is a follow-up — it requires `stream_options:
include_usage` plus an end-of-stream aggregator. Non-streaming AI
records the actual token counts from `resp.usage`.

## Recording is best-effort

Every `recordMeteringEvent()` call is fire-and-forget — a metering
INSERT failure is logged but never propagated. We deliberately
sacrifice a small amount of accuracy for the guarantee that a meter
outage cannot break a conversion or an AI call.

## Admin endpoints

All admin-only, behind `requireMinRole("admin")`:

| Method | Path                                                                | Purpose                                |
| ------ | ------------------------------------------------------------------- | -------------------------------------- |
| GET    | `/api/admin/metering`                                               | All orgs, current-or-specified period  |
| GET    | `/api/admin/metering/:orgId`                                        | Single org + 12-month trend + quotas   |
| GET    | `/api/admin/metering/quotas`                                        | All quotas                             |
| PUT    | `/api/admin/metering/quotas/:orgId/:kind`                           | Set or update a per-month cap          |
| DELETE | `/api/admin/metering/quotas/:orgId/:kind`                           | Clear a cap (back to unlimited)        |
| GET    | `/api/admin/metering/chargeback/:orgId/:periodYm.csv`               | Chargeback CSV                         |
| GET    | `/api/admin/metering/chargeback/:orgId/:periodYm.pdf`               | Chargeback PDF (hand-rolled, no deps)  |

Quota mutations write a `quota_exceeded` audit row with `op:
quota_set` / `op: quota_cleared` so the forensic trail captures who
changed the cap and when.

## Quota enforcement

`enforceQuotaOrAudit({orgId, kind, amount, ...})` is called at every
egress chokepoint **before** the upstream call. When a quota row
exists for `(orgId, kind)` and `usedThisMonth + amount > cap`, the
function:

1. Audits `quota_exceeded` (best-effort) with `op: <caller>`,
   `used`, `amount`, `cap`, `period`.
2. Throws `QuotaExceededError` (code `QUOTA_EXCEEDED`).

Absent quota row → unlimited → always pass. The opt-in posture is
deliberate: the platform never refuses a request unless an operator
has explicitly capped it.

### Minute-cap semantics — lower-bound enforcement

`conversion_minutes` and `sidecar_minutes` are enforced with a
**1-minute pre-flight lower-bound estimate**: at the chokepoint we
charge `amount = 1` and check `used + 1 > cap`. The actual minutes
consumed are recorded post-run from the wall-clock between
`claimedAt → terminalState` (worker) or sidecar invocation start →
end. This is a deliberate trade-off:

- ✅ A long-running conversion or sidecar materialization that starts
  while still under cap will **complete** even if it runs past the
  cap — it is never killed mid-flight (no torn-state PBIX, no
  half-written Parquet).
- ⚠️  This means strict-cap operators may observe **post-run overrun**
  of up to one job's worth of minutes per kind per month before the
  next pre-flight check refuses subsequent jobs.
- The next pre-flight check (start of the *next* conversion or
  sidecar call) WILL refuse with `QUOTA_EXCEEDED` once the recorded
  total exceeds the cap, audited as `quota_exceeded`.

Operators requiring strict hard-stop behavior should set the cap
below the desired ceiling by the expected per-job minute budget
(e.g., cap at 9000 if each conversion can consume up to 1000 minutes
and the desired ceiling is 10000). A future enhancement could add
mid-flight cancellation, but it would require torn-state cleanup
semantics that are out of scope for #136.

Token, request, and byte counters are **not** subject to this caveat
— they are charged with the full `amount` at pre-flight (token count
estimated for streaming; exact for non-streaming).

## Prometheus

`GET /metrics` adds one gauge per (org, kind) for the current month:

```
vizshift_org_usage{org_id="Cardiology",kind="ai_tokens_in",period="2026-05"} 200000
```

A metering query failure produces an empty per-org block; the rest of
the scrape is unaffected.

## Monthly chargeback scheduler

`startChargebackScheduler()` polls every hour. On the 1st of each
month at 02:00 UTC it generates a CSV + PDF for every org that produced
events in the prior month and writes them to
`STORAGE_DIR/chargeback/YYYY-MM/{orgId}.{csv,pdf}`. Idempotent via a
`.emitted` marker file. Opt out with `CHARGEBACK_SCHEDULER=off`.

## Pricing

Defaults live in `chargebackReport.ts:DEFAULT_UNIT_PRICES`. A per-org
override slot is reserved (`app_settings.metering.unitPrices`) but
not wired in v1 — operators wanting non-default pricing should fork
the constant or post-process the CSV. Cross-currency is explicitly
out of scope.

## Out of scope

- Real-time end-user billing UI.
- Cross-currency conversion (a single `currency` string on the report).
- Auto-emitting completion-token counts for streaming AI calls (see
  estimate note above).
- Per-table sibling-storage attribution beyond the primary upload.
