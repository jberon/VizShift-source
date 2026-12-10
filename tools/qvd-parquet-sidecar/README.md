# QVD-to-Parquet Sidecar (contract reference)

> **Status: contract-only.** This directory documents the HTTP contract
> the VizShift production worker speaks to when the admin opt-in
> `qvd.materializeAsParquet` is on. The actual sidecar implementation is
> a separately-deployed .NET 8 service that ships outside this repo (it
> depends on the QlikView/Sense COM API and only runs on Windows). The
> client side of the contract lives in
> `server/services/qvdParquetSidecar.ts`.

## Why a sidecar at all?

Power Query has no `Qvd.Document` connector — Microsoft has never
shipped a first-party reader for the proprietary Qlik QVD column-store
format. To honor a real DirectQuery / Import on a QVD-backed fact
table we have two choices:

1. **Placeholder** — emit `Table.FromRows` with a "rebuild this in
   Power BI" note (the default path; see `powerQueryEmitter.ts`).
2. **Materialize once, read forever** — convert each QVD into a
   Parquet file (Power Query *does* speak Parquet via
   `Parquet.Document`), record the materialization in
   `app_settings.qvd.materialized`, and rewrite the partition's M to
   read the Parquet file instead.

The sidecar is the worker for path 2.

## Endpoints

### `POST /materialize`

**Request body** (`application/json`):

```json
{
  "qvdUrl":            "<adapter-signed URL or local path the sidecar can read>",
  "parquetTargetUrl":  "<adapter-signed URL or local path the sidecar can write>",
  "qvdBasename":       "sales_fact.qvd",
  "jobId":             "<conversion-job UUID, optional>"
}
```

**Success response** (`200 OK`):

```json
{
  "ok":         true,
  "parquetUrl": "<canonical URL the worker stores in app_settings>",
  "sha256":     "<hex digest of the materialized Parquet file>",
  "rowCount":   123456,
  "sizeBytes":  9876543
}
```

**Failure response** (`200 OK`, `ok: false`):

```json
{
  "ok":    false,
  "error": "<short_snake_case_code>",
  "detail": "<human-readable detail (optional)>"
}
```

The well-known error code is `encrypted_qvd_unsupported` — encrypted
QVDs (Section Access on the QVD itself) are explicitly out of scope
for this task; the worker propagates this code unchanged so the admin
UI can render an actionable message.

### `GET /health`

Returns `200 OK` with `{ "ok": true }` when the sidecar is reachable
and the QVD reader DLL is loaded.

## Authentication

Bearer token in the `Authorization: Bearer <token>` header. The token
is the value of the VizShift app-setting `qvdParquetSidecar.config`
field `apiKey`, set via
`PUT /api/admin/qvd-registry/parquet-sidecar-config`.

## Implementation notes (.NET 8)

- Use the QlikView Personal Edition / Qlik Sense COM API to open the
  QVD; iterate rows; emit Parquet via `Parquet.Net` (Apache 2.0).
- Refuse encrypted QVDs at open time and return
  `error: "encrypted_qvd_unsupported"`.
- Stream rows in batches of 50k to bound memory.
- Write Parquet with Snappy compression and a single row group per
  100k rows (matches Power Query's preferred read pattern).
- Compute SHA-256 of the final Parquet file on disk before returning;
  the worker compares this against subsequent re-materializations to
  detect drift.

## Out of scope (deferred)

- Encrypted QVDs (Section Access at the QVD layer).
- Real-time / streaming materialization. Operators trigger
  materialization on demand via
  `POST /api/admin/qvd-registry/materialize/:qvdBasename`.
- Incremental updates to existing Parquet files. Each call rewrites
  the whole file; partial-update semantics would require a manifest
  format the sidecar doesn't ship today.
