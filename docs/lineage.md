# OpenLineage Exporter (Task #78, gap G11)

> **Conditional close — operator action required.** This doc closes
> assessment gap **G11** _only after_ the operator picks a
> `LINEAGE_PROVIDER` (`purview` / `collibra` / `marquez`), provisions
> the corresponding catalog credentials, and confirms emitted events
> arrive end-to-end in the catalog of record (operator prerequisite:
> see [operator-handoff §2 first-90-days](./operator-handoff.md#2-first-90-days-operational-tasks)
> — a dedicated row for catalog wiring is being added under project
> task #136). Default `LINEAGE_PROVIDER=none`
> means the exporter does not emit. Until commissioned the gap is
> **mitigated** (exporter ships, emits on demand, every emit/failure
> is audit-chained) but **not closed** for compliance evidence —
> catalog ingestion is the operator's infrastructure. See
> [`./honesty-policy.md`](./honesty-policy.md).

> **TL;DR for data governance teams.** Every successful (or
> failed) VizShift conversion now emits an OpenLineage `RunEvent`
> with the QVD/upstream-table inputs and the Power BI workspace +
> PBIX output. Three pluggable adapters ship: **Microsoft Purview**
> (Atlas REST + AAD), **Collibra** (DGC OpenLineage harvester), and
> **Marquez** (generic OpenLineage HTTP). Adapter is chosen via
> `LINEAGE_PROVIDER` (default `none` — opt-in). Every emit + failure
> is SHA-256-chained on the audit log. Re-emission is safe.

## Why this exists

The platform internally tracks lineage in `data_lineage` /
`dependencies` / `data_sources`, but governance teams typically
require lineage in their **catalog of record** (Purview in
Azure-heavy estates, Collibra in others). Without this exporter,
analysts editing converted Power BI assets can't trace back to the
source QVD and DBAs can't see which upstream tables a Power BI
dataset depends on. Closes assessment gap **G11** (see top-of-doc
banner for the conditional-close prerequisite).

## Architecture

```
runConversion (best-effort, after completion)
        │
        ▼
  emitConversionLineage(jobId)
        │
        ├─► buildRunEventForJob(jobId)
        │     ├─ storage.getConversionJob
        │     ├─ storage.getDependenciesByJob
        │     └─ storage.getDataSource (per dep)
        │
        ├─► insertOutboxRow                ◄─ lineage_dispatch_outbox
        │
        ├─► provider.emit(event) (retry × N with exponential backoff)
        │
        ├─► markDispatched | markFailed
        │
        └─► appendAuditLog (lineage_emitted | lineage_dispatch_failed)
```

The dispatcher is **fire-and-forget from the worker** — the worker
calls `void emitConversionLineage(...).catch(...)` so a slow Purview
round-trip cannot extend the conversion lease.

## Provider configuration

Choose one with `LINEAGE_PROVIDER`. Default is `none` (no emission).

### Purview

```
LINEAGE_PROVIDER=purview
PURVIEW_ACCOUNT_URL=https://<account>.purview.azure.com
AZURE_TENANT_ID=...
AZURE_CLIENT_ID=...
AZURE_CLIENT_SECRET=...        # (or wire managed identity in code)
```

We hit `{accountUrl}/catalog/api/atlas/v2/entity/bulk` with one
`Process` entity (the conversion job) plus one `DataSet` per input
and output. The `Process.qualifiedName` is keyed on the VizShift run
id (`vizshift://<namespace>/<job>/<runId>`) so re-emission upserts
cleanly.

### Collibra

```
LINEAGE_PROVIDER=collibra
COLLIBRA_BASE_URL=https://<tenant>.collibra.com
COLLIBRA_TOKEN=<DGC API token>
```

We POST the OpenLineage RunEvent verbatim to the harvester inbox at
`/rest/2.0/lineage/openLineage`. Operators wire that endpoint to the
appropriate domain mapping inside Collibra.

### Marquez (generic OpenLineage)

```
LINEAGE_PROVIDER=marquez
MARQUEZ_URL=http://marquez.internal:5000
MARQUEZ_TOKEN=<optional bearer>
```

Posts to `{MARQUEZ_URL}/api/v1/lineage`. Use this for live Marquez
deployments AND as a "JSON-of-record" sink for offline catalogs that
consume the OpenLineage payload natively.

## Namespace & dataset-naming convention

Reconciliation in the catalog depends on namespace consistency.
VizShift composes namespaces from `data_sources.type`, `host`, and
`database`:

| VizShift `data_sources.type` | OpenLineage namespace prefix |
|---|---|
| `sql_server` | `sqlserver://<host>/<database>` |
| `postgresql` | `postgresql://<host>/<database>` |
| `oracle` | `oracle://<host>/<database>` |
| `mysql` | `mysql://<host>/<database>` |
| `qvd_file` | `qvd://<host>` (host = file share) |
| `rest_api` | `https://<host>` |
| `excel` | `file://<host or "unknown">` |
| `sharepoint` | `sharepoint://<host>` |
| `(other)` | `other://<host or "unknown">` |

Output is always `powerbi://workspace/<workspaceTarget>` (or
`powerbi://workspace/unknown` if the job pre-dates Task #77's
`workspace_target` column). Dataset name is `dependencies.table_name`
when set, else `data_sources.name`. **Pre-register matching
namespaces in Purview/Collibra before turning the exporter on** so
your existing entries reconcile instead of forking.

## Facets

We emit job-level facets only (field-level lineage is out of scope
for v1):

- **`run.nominalTime`** — `nominalStartTime` (job `created_at`) +
  `nominalEndTime` (`completed_at`).
- **`job.documentation`** — link back to
  `${PUBLIC_BASE_URL}/jobs/<jobId>` (omitted if `PUBLIC_BASE_URL`
  unset).
- **`inputs[].schema`** — per-field name + type when the dependency
  carries a field list (currently only QVD parses populate this; SQL
  upstreams will once we add column-introspection).
- **`inputs[].sql`** — upstream M / SQL query when present on
  `dependencies.query_text`.

## Outbox & retry

Every dispatch goes through `lineage_dispatch_outbox` (migration
0025) so failures are recoverable and replayable:

- `status='pending'` → mid-flight
- `status='dispatched'` → success (also marks `dispatched_at`)
- `status='failed'` → max attempts exhausted (`last_error` populated)

Default retry: 3 attempts with exponential backoff starting at 500ms.
**5xx + 408 + 429 are classified retriable; other 4xx are
permanent.** Transport errors (DNS, ECONNREFUSED, timeout) are
treated as retriable.

## Audit actions

| Action | When |
|---|---|
| `lineage_emitted` | Successful dispatch (after retries) |
| `lineage_dispatch_failed` | Max attempts exhausted |

Both carry `provider`, `runId`, `attempts`, `outboxId`, plus the
truncated error message on failure. Audit row writes are best-effort
(wrapped in `void … .catch(...)`) so an audit-chain blip never
wedges the lineage path.

## Backfill

`scripts/lineage-backfill.ts` walks every `completed` conversion job
newest-first and emits. Idempotent via `alreadyDispatched(runId,
provider)` — re-running on the same provider only sends what's still
missing.

```sh
LINEAGE_PROVIDER=marquez MARQUEZ_URL=http://localhost:5000 \
  npx tsx scripts/lineage-backfill.ts --limit 1000
```

`--dry-run` lists the candidates without emitting. The script exits
non-zero if `LINEAGE_PROVIDER=none` so a misconfigured cron run is
loud, not silent.

## Out of scope (v1)

- **Reverse sync** (catalog → us). One-way push only.
- **Field-level lineage inside transformations** — job-level only.
  Adding field-level requires the DAX↔M↔SQL trace which the existing
  translator doesn't yet emit. Tracked as a Task #78 follow-up.
- **START events.** All three target catalogs upsert cleanly from a
  single terminal event; emitting START would double the per-job
  round-trip count for no governance benefit.

## Operational runbook

**Switch providers without losing history.** Just change
`LINEAGE_PROVIDER` and re-run the backfill — the outbox is keyed on
`(run_id, provider)` so the new provider gets a clean replay while
the old provider's `dispatched` rows stay intact.

**Replay failures.** SQL: `UPDATE lineage_dispatch_outbox SET
status='pending', attempts=0 WHERE status='failed';` then re-run the
backfill (it walks `conversion_jobs`, not the outbox — so failed
rows get re-attempted automatically because `alreadyDispatched`
returns false until a `dispatched` row exists for that run+provider).

**Disable in an emergency.** `LINEAGE_PROVIDER=none` (the default)
short-circuits `emitConversionLineage` to a no-op. No restart needed
— the env var is read on every emit.

---

# QVD lineage discovery + materialization


> **Audience.** Platform team + analysts who own the QVD
> registry. Read after `docs/conversion-engine.md` § "QVD source registry".

## Why

The QVD registry (Task #51) maps a QVD basename to its upstream RDBMS
table so the Power Query emitter can rewrite a `LOAD * FROM lib://qvd/sales_fact.qvd`
into a real `Sql.Database(...)` query. It works one hop at a time. In
practice a real-world corpus has multi-hop pipelines:

```
db.dbo.SALES  ──►  staging_sales.qvd  ──►  enriched_sales.qvd  ──►  fact_sales.qvd
```

Until Task #135 the analyst had to register `fact_sales.qvd` →
`db.dbo.SALES` by hand. The lineage walker now does this automatically,
and adds a second escape hatch (materialize-as-Parquet) for QVDs that
don't have a clean upstream RDBMS source.

## Components

### 1. Lineage walker — `server/services/qvdLineageWalker.ts`

Pure function. No I/O. Given a list of `{jobId, loadScript}` tuples it:

1. Builds a **producer map** (basename → list of `{jobId, parsed
   STORE statement, upstream LOAD statements}`). One QVD can have
   multiple producers — the walker keeps them all and emits a
   suggestion per distinct upstream. The producer ordering is
   deterministic (sorted by jobId).
2. Walks each known QVD basename to its terminal source: SQL Server /
   Oracle / ODBC / CSV / Parquet leaf, OR a `no_producer` /
   `cycle_detected` / `max_depth_exceeded` / `unparseable` stop.
3. Emits **registry suggestions** mapping the LEAF QVD basename to
   the leaf RDBMS source. Cycles never produce suggestions —
   `terminalReason: "cycle_detected"` is surfaced for operator
   review only.

Thresholds: `MAX_DEPTH = 16` hops; cycle detection uses a per-walk
visited set keyed by lowercased basename.

### 2. NPrinting bulk import — `server/services/qlikNprintingClient.ts`

Some load scripts only live on the Qlik NPrinting server (not in any
QVF the analyst uploaded). The client pulls every app's load script
via `GET /api/v1/apps` + `GET /api/v1/apps/:id/script`, dedupes by
app id, and feeds the result back through the same lineage walker.
Per-app failures are skipped (logged, not thrown) so one broken app
doesn't sink the whole import.

Credentials are stored AES-256-GCM-encrypted in
`app_settings.qlikNprinting.credentials`.

### 3. QVD-to-Parquet sidecar — `server/services/qvdParquetSidecar.ts`

Thin HTTP client for the .NET 8 sidecar described in
`tools/qvd-parquet-sidecar/README.md`. Contract-only on this side —
no actual conversion happens in the VizShift Node process.

Encrypted QVDs return `error: "encrypted_qvd_unsupported"` verbatim;
the route surfaces this as HTTP 422 so the admin UI can render an
actionable message.

### 4. Materialized-Parquet registry — `server/services/qvdMaterializedRegistry.ts`

Two app-settings keys:

- `qvd.materializeAsParquet` (boolean) — admin opt-in. When `false`
  the emitter ignores the materialized map entirely.
- `qvd.materialized` (encrypted JSON) — `{ [qvdBasename]: { parquetPath,
  sha256, materializedAt, sourceJobId, rowCount?, sizeBytes? } }`.

`buildMaterializedQvdLookup()` returns a synchronous closure
`(basename) => QvdMaterializedHit | null` that the emitter calls
without awaiting. The closure is in-process-cached for 30 s to
amortize the encrypted-blob decrypt; tests call `clearMaterializedCache()`
to reset.

### 5. Power Query emitter wiring — `server/services/powerQueryEmitter.ts`

`emitQvdContents` now consults three sources in priority order:

1. **Registry hit** (`qvdLookup`) — rewrite to `Sql.Database(...)` /
   `Oracle.Database(...)`. `fidelity: "real"`.
2. **Materialized hit** (`materializedLookup`) — rewrite to
   `Parquet.Document(File.Contents("<path>"))`.
   `fidelity: "real"`, `reason: "qvd_materialized_parquet"`.
3. **Placeholder** — existing fallback (unchanged).

Both lookups are optional. When neither is configured the emitter
behaves exactly as before.

## Admin endpoints (`/api/admin/qvd-registry/*`)

All admin-only, all audited under `qvd_registry_changed` with an
`op:` tag in the audit details.

| Endpoint                          | Verb     | Op tag                              |
| --------------------------------- | -------- | ----------------------------------- |
| `/discover-lineage?confirm=true`  | POST     | `lineage_discovery_committed`       |
| `/nprinting-credentials`          | PUT/DEL  | `nprinting_credentials_{updated,cleared}` |
| `/import-from-nprinting?confirm=true` | POST | `bulk_import_nprinting`             |
| `/materialize-opt-in`             | GET/PUT  | `materialize_opt_in_updated`        |
| `/materialized`                   | GET/PUT  | `materialized_upserted`             |
| `/materialized/:qvdBasename`      | DELETE   | `materialized_deleted`              |
| `/parquet-sidecar-config`         | GET/PUT/DEL | `parquet_sidecar_config_{updated,cleared}` |
| `/materialize/:qvdBasename`       | POST     | `materialize_{succeeded,failed}`    |

Dry-run is the default for both `discover-lineage` and
`import-from-nprinting`; pass `?confirm=true` to commit the
suggestions.

## Out of scope

- **Encrypted QVDs.** Section Access at the QVD layer is not
  reverse-engineered. The sidecar refuses such files with
  `encrypted_qvd_unsupported` and the registry never carries an
  entry for them.
- **Real-time / streaming materialization.** Materialization is
  on-demand only. A nightly/weekly cadence is the operator's choice
  via cron + the `POST /materialize/:qvdBasename` endpoint.
- **Encrypted-QVD reverse engineering** is excluded by design — both
  for legal reasons and because the Qlik COM API refuses to read
  them without the original Section Access master key.
