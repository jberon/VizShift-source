# Glossary

Three vocabularies meet in VizShift: **Qlik**, **Power BI / Microsoft
Fabric**, and **VizShift's own internal terms**. This page defines each one
once.

If you find a term used in the code or UI that's not here, please add it.

---

## Qlik terms

**App** (`.qvf`) — A complete Qlik Sense application: load script, data
model, and sheets/visuals. The richest of the three Qlik file formats.

**AGGR** — Qlik function that performs an aggregation over a grouping
dimension *inside* an outer aggregation. The Qlik analog of DAX's
`SUMMARIZE`. Notoriously hard to translate cleanly; we have a dedicated
pattern category for it.

**Alternate state** — A named context (`[Sales 2023]`) that holds its own
selection state, used for comparison views. Power BI has no native
equivalent; VizShift flags it for manual review.

**Direct Discovery** — Qlik's "live query against the source" mode (vs. the
default in-memory associative model). Maps loosely to Power BI DirectQuery.

**GeoAnalytics** — Qlik's mapping/spatial extension. Power BI has native
maps + ArcGIS visuals; conversion is per-pattern.

**Inter-record functions** — Qlik functions that reference other rows in the
result set (`Above`, `Below`, `Peek`, `Previous`, `RowNo`, `RangeSum`).
Translated to DAX `EARLIER` / `OFFSET` / window patterns.

**Load script** — The Qlik program that pulls data into the in-memory model.
Typically a sequence of `LOAD … FROM …` statements with optional joins,
mappings, and resident transforms. Gets translated to Power Query M (or, for
large stores, a Fabric Lakehouse dataflow).

**NPrinting** — Qlik's pixel-perfect reporting + distribution server. Maps
to Power BI Paginated Reports + Subscriptions.

**P() / E()** — Qlik "possible values" and "excluded values" functions.
Semantics differ enough from DAX that VizShift refuses to auto-translate
them — they always land in `manual_required`.

**QMC** — Qlik Management Console: the admin UI for QlikView/Qlik Sense
Enterprise. Schedules, security rules, and reload tasks live here.

**QVD** (`.qvd`) — Qlik Data file. Compact binary format for loaded data
(rows + a small header). The most common artifact in a typical Qlik
deployment — many QVDs feed each app.

**QVW** (`.qvw`) — QlikView (the older product) document. Like a `.qvf` but
for QlikView. Less common in greenfield deployments but plentiful at
long-running shops.

**RangeSum / RangeAvg / etc.** — Inter-record range aggregations. Translated
case-by-case based on the window pattern.

**Section Access** — Qlik's row-level security mechanism: a special
`SECTION ACCESS / SECTION APPLICATION` block in the load script joins a
users/groups/fields table into the data model. Translated to Power BI
**Row-Level Security (RLS)** roles + DAX filters by VizShift.

**Set Analysis** — Qlik's filter syntax inside an aggregation
(`Sum({<Year={2024}>} Sales)`). The single most-converted construct in any
Qlik → Power BI migration. Maps to DAX `CALCULATE` with filter expressions.
~80 of VizShift's 200+ patterns are Set Analysis variants.

**Variable** — A named expression or scalar (`SET vYear = 2024`). Translated
to DAX `MEASURE` or to a Power Query parameter depending on context.

---

## Power BI / Fabric terms

**DAX** — Data Analysis Expressions: the Power BI / Tabular formula
language. The output of expression conversion.

**DirectQuery** — Live query mode against the source DB. Closest analog to
Qlik Direct Discovery.

**Fabric Lakehouse** — Microsoft Fabric's data lake + warehouse hybrid.
VizShift can target Lakehouse for large QVD stores instead of importing
into a Power BI dataset.

**M** / **Power Query M** — The query language behind Power BI / Fabric data
ingestion. Translation target for Qlik load scripts.

**OneLake** — Microsoft Fabric's unified storage (Delta Parquet under the
hood). Sibling of Lakehouse.

**Paginated reports** — Power BI's pixel-perfect reporting (formerly SSRS).
Conversion target for Qlik NPrinting.

**PBIX** (`.pbix`) — Power BI Desktop file. The output of a successful
VizShift conversion. Contains the data model, queries, measures, and
visuals.

**Premium Gen2** — Power BI's tier with dedicated capacity, larger model
size, and XMLA endpoints. Required for many enterprise migrations.

**RLS** — Row-Level Security: Power BI roles with DAX filter expressions
that restrict which rows each user sees. Conversion target for Qlik Section
Access.

**Workspace** — Power BI's deployment unit (folders that contain reports,
datasets, dataflows). Targeted by `deployments` rows.

**XMLA endpoint** — Power BI Premium's open protocol for read/write access
to a dataset. Used by enterprise tooling for ALM and bulk publish.

---

## VizShift terms (internal)

**Anchor cookie** — A small file containing the current head of the audit
hash chain, written periodically and ideally committed to a separate WORM
store (S3 object lock, Git, vault). Defends against full-DB tampering. See
[audit-integrity.md](./audit-integrity.md).

**Anchor out dir** — Filesystem path where the periodic anchor snapshots
land before being shipped to WORM. Configured via `ANCHOR_OUT_DIR`.

**Audit chain** — The hash-chained `audit_logs` table.
`row_hash = sha256(prev_hash || canonical_json(row))`. Verification walks
in order; any mismatch proves a row was inserted, deleted, or modified
out-of-band.

**Claim CTE** — The single SQL statement that atomically picks the next
pending job and marks it claimed by this worker. Uses `WITH (UPDLOCK,
READPAST, ROWLOCK)` + `OUTPUT inserted.*` so any number of workers can run
safely. (`READPAST` is SQL Server's analogue of Postgres' `FOR UPDATE
SKIP LOCKED`.) See [architecture.md](./architecture.md).

**Command Center** — The unified dashboard at `/command-center` that
overlays the 7-stage migration workflow on real job/expression/deployment
data.

**Confidence score** — A number between 0.0 and 1.0 the conversion engine
attaches to every translation. Bucketed into `high` / `medium` / `low` /
`manual`. See [conversion-engine.md](./conversion-engine.md).

**Conversion report** — The JSONB blob written into
`conversion_jobs.conversion_report` on completion. Contains summary counts,
QVD metadata, expression translations, and per-field type mappings.

**Demo mode** — On-demand, clearly-labeled sample data — **not** a first-run
state and **not** auto-seeded. There is no auto-seed on boot; sample data is
loaded only when requested (admin `POST /api/seed`, or the in-app sample-data
loader). In enterprise (`DB_PROVIDER=mssql`) installs, mutating actions remain
RBAC + CSRF guarded while GET endpoints stay public so the sample data is
browsable for evaluation.

**External worker mode** — `WORKER_MODE=external` — the web tier only
enqueues; conversion runs in dedicated `worker` containers
(`node dist/worker.cjs`). The path used at scale.

**Force-fail** — Admin action that marks a job `failed` with
`terminal_reason='cancelled'`. Cannot be silently overwritten by a
late-arriving worker phase update (ownership guard).

**Force-requeue** — Admin action that resets `attempt_count`, clears the
lease, and pushes the job back to `pending`. Used to recover from transient
worker issues.

**Heartbeat** — The periodic `claimed_at = NOW()` update the worker emits
during long-running phases (default every 30s). Stops the reaper from
treating a healthy slow conversion as a crashed worker.

**Inline worker mode** — `WORKER_MODE=inline` (default). Same Node process
serves HTTP and runs conversions. Fine for ≤ a few hundred jobs/day; simpler
to operate.

**Lease** — A worker's exclusive claim on a job. Tracked by
(`worker_id`, `claimed_at`). Refreshed by the heartbeat. Reaped after
`STALE_MS` of silence.

**Job notifier (in-process)** — Lightweight in-process wakeup mechanism in
`server/worker/notifier.ts`. When a job is enqueued in the same Node
process as a worker, idle waiters wake within milliseconds. Cross-process
pickup happens via the polling fallback (SQL Server has no `LISTEN/NOTIFY`;
polling at 1 s is sufficient at our throughput and avoids Service Broker
operational overhead).

**Ownership guard** — The `WHERE id=$1 AND worker_id=$2` clause on every
phase update. If admin force-requeue or the reaper changed `worker_id`
mid-flight, the worker's update returns no rows and it aborts cleanly.

**Pattern library** — The 200+ named conversion patterns in
`server/services/patternLibrary.ts`. Five categories: Set Analysis, AGGR,
inter-record, script, advanced.

**Phase** — A status in the conversion state machine (`parsing`,
`converting`, `generating`) **or** a stage in the migration workflow
(Discovery, Assessment, …, Adoption). Context disambiguates. (When in doubt:
small-letter "phase" = job state machine; capitalized "Phase" = workflow.)

**Preflight** — The pre-deploy verification script (`scripts/preflight.ts`)
that probes DB, storage, env vars, audit chain integrity, and emits a
PASS/WARN/FAIL summary. The go-live gate.

**Reaper** — Background loop inside each worker that scans for active jobs
whose `claimed_at < now - STALE_MS` and either requeues them (with backoff)
or terminal-fails them after `MAX_CLAIM_ATTEMPTS`.

**Restore drill** — The weekly automated `BACKUP DATABASE` → `RESTORE
DATABASE` round-trip + audit-chain verification job. Proves the backup
is restorable; alerts on chain mismatch. Driven by
`scripts/restore-drill.ts` (sqlcmd → `RESTORE FILELISTONLY` →
`RESTORE DATABASE … WITH MOVE` into a uniquely-named temp DB → the
production `verifyChain()` against the restored audit log → drop temp
DB) and the `vizshift-restore-drill.timer` systemd unit (or the
documented k8s CronJob). Container + native sqlcmd execution
auto-detected. Exit codes 0/1/2/3 distinguish PASS / RESTORE-failed /
chain-broken / setup-error so alerting can prioritise. See
[backup-restore.md](./backup-restore.md) for install + env knobs.

**Returnto** — The `?returnTo=<path>` query param on `/login` that drives
post-login redirect. Always sanitized — rejects absolute URLs, `//`
protocol-relative, and `/login*` loops.

**RLS mapping** — A row in `rls_mappings` representing the Power BI role +
DAX filter generated from a Qlik Section Access rule.

**Sanitize** — `sanitizeReturnTo()` in `server/auth/`. Open-redirect
protection on every SSO flow.

**Section access rule** — A row in `section_access_rules` representing one
parsed line of a Qlik `SECTION ACCESS` block.

**Storage adapter** — The pluggable backend behind file storage
(`local`, `s3`, `replit`). Same interface; pick with `STORAGE_DRIVER`.

**Terminal reason** — The `terminal_reason` column on a failed job:
`error | crashed | exhausted | cancelled`. The "why" of a failure.

**Translation report** — The per-job DAX translation report served at
`GET /api/jobs/:jobId/translation-report` in JSON or CSV. See
[translation-fidelity.md](./translation-fidelity.md).

---

## Acronym index

| Acronym | Means |
| --- | --- |
| **ALM** | Application Lifecycle Management (Power BI) |
| **CTE** | Common Table Expression (SQL `WITH …`) |
| **DAX** | Data Analysis Expressions |
| **DR** | Disaster Recovery |
| **JIT** | Just-In-Time (provisioning) |
| **OIDC** | OpenID Connect |
| **PBIX** | Power BI eXchange (file extension) |
| **PHI** | Protected Health Information (HIPAA) |
| **QVD/QVW/QVF** | Qlik Data / Qlik View / Qlik sense Flow file |
| **RBAC** | Role-Based Access Control |
| **RLS** | Row-Level Security |
| **RPO/RTO** | Recovery Point / Time Objective |
| **SAML** | Security Assertion Markup Language |
| **SLO** | Service-Level Objective |
| **SSO** | Single Sign-On |
| **TCO** | Total Cost of Ownership |
| **WORM** | Write Once, Read Many (immutable storage) |
| **XMLA** | XML for Analysis (Power BI dataset protocol) |
