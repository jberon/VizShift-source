# Automation Guide — Pre-Go-Live Sweep (Task #143)

This guide ties together the four pieces that move VizShift from
"analyst clicks Confirm on every job" to **as automated as possible**
for a thousands-of-dashboards enterprise pilot.

> **Honest scope.** "Automated" here means *no analyst gate between
> upload and a downloadable PBIX*. Advanced Set Analysis (P()/E(),
> alternate-state, set algebra, wildcard-search) still ships
> `MANUAL_REWRITE_REQUIRED` placeholders by design — that's not
> automatable without producing wrong DAX (Task #125). Everything else
> below moves the line one notch toward zero analyst keystrokes.

## The four levers

### 1. Watch-folder ingestion (already built — Task #80-era)

Point a separate `node dist/watcher.cjs` process at one or more SMB /
NFS / local folders. Every new `.qvd` / `.qvw` / `.qvf` that lands gets
SHA-256'd and POSTed to `/api/uploads/from-watcher` with a service
token. Already-ingested files (matched on SHA) are skipped.

Configure via env on the watcher process:

```bash
WATCHER_FOLDERS_JSON='[
  {"path":"/mnt/qlik/exports","project":"clinical","priority":"high"},
  {"path":"/mnt/qlik/qa","project":"qa","priority":"normal"}
]'
WATCHER_API_BASE=http://localhost:5000
WATCHER_SERVICE_TOKEN=<32+ char shared secret, also in API env>
WATCHER_POLL_INTERVAL_MS=30000   # default 30s
WATCHER_MIN_AGE_MS=5000          # ignore files newer than 5s (half-written)
```

The API side rejects `/api/uploads/from-watcher` requests without a
matching `WATCHER_SERVICE_TOKEN`. The watcher process holds **no DB
credentials** — it speaks HTTP only.

Code anchors: `server/watcher.ts` (entrypoint), `server/watcher/{config,
loop,scanner,ingestClient}.ts`, `server/routes/watcherIngest.ts`,
`server/routes/watcherIngestHeaders.ts`.

### 2. Auto-confirm engine recommendations (new — Task #143)

When `AUTO_CONFIRM_RECOMMENDATIONS=true` (case-insensitive: `true|1|
yes|on`), the worker stamps the engine's storage-mode and
incremental-refresh recommendations directly onto the conversion
report. The downstream emission passes (`server/conversion.ts` lines
902 + 961) pick them up exactly as if the analyst had submitted them
through the confirm-UI route. The result is audited as
`data_sources_discovered { op: "auto_confirm_recommendations", ... }`
so analysts retain a forensic trail.

**Safety rules** (defense-in-depth — the route layer enforces the same
rules independently):

1. The auto-confirm pass **never** overrides an existing decision. If
   the analyst submitted via UI before a worker re-ran, the analyst
   wins.
2. Storage-mode recommendations of `direct_query` / `dual` against
   non-foldable sources (`reasonCode === "source_not_foldable"`) are
   skipped — emitting either against a non-foldable source produces
   an unloadable PBIX.
3. Incremental-refresh candidates without a detected date column are
   skipped — the Power Query wrap requires a `kind:"datetime"` anchor.

Code anchor: `server/services/autoConfirmRecommendations.ts`,
called from `server/worker/processor.ts` between the conversion-report
build and the PBIX round-trip gate.

### 3. QVD → Parquet sidecar (default ON — Task #143 flips Task #135)

`qvd.materializeAsParquet` now defaults to **true** for fresh installs.
The emitter consults the materialized-path map for every QVD; if a
matching parquet exists, it emits `Parquet.Document(File.Contents
(<path>))` (real fidelity) instead of the placeholder. If the sidecar
hasn't materialized anything yet, the map is empty and the emitter
silently no-ops back to the placeholder path — so flipping the default
is a strict improvement for fresh installs and a no-op for existing
ones that explicitly opted out via the admin UI.

To run the sidecar: see `tools/qvd-parquet-sidecar/README.md` (.NET 8
service, Windows-pinned because QlikView's QVD reader is a Win32 COM
component).

To opt out per org (admin UI): **Admin → QVD Materialization →
Disable**.

### 4. End-to-end smoke test (new — Task #143)

```bash
SMOKE_BASE_URL=http://localhost:5000 \
  npx tsx scripts/smoke-conversion.ts
```

What it does:

1. Probes `/api/health`.
2. Registers a fresh local-Passport user (analyst role).
3. Uploads `e2e/fixtures/tiny.qvf`.
4. Polls `/api/jobs/:id` until terminal (`completed` or
   `completed_unverified` — both prove the conversion engine itself
   ran end-to-end; `_unverified` just means a sidecar fleet was down,
   which is its own audit row).
5. Downloads the PBIX and verifies the ZIP magic (`PK\x03\x04`).

Exits 0 on success, non-zero with a clear stderr line on any failure.
Designed to gate `scripts/preflight-go-live.sh` and CI deploy
pipelines.

## Pipeline composition

```
SMB share        watcher process       API                   worker
─────────         ────────────         ────                  ──────
new file ──30s──> scan + SHA  ──POST──> jobs INSERT ──claim──> runConversion
                                                                  │
                                                                  ▼
                                                           (auto-confirm if env)
                                                                  │
                                                                  ▼
                                                          generatePBIXFile
                                                                  │
                                                                  ▼
                                                       round-trip validation
                                                                  │
                                                                  ▼
                                                               completed
                                                                  │
                                                                  ▼
                                                  postprocess + visual-fidelity
                                                            sidecars (async)
```

For a thousand dashboards: drop them all in the watch folder, set
`AUTO_CONFIRM_RECOMMENDATIONS=true` and `WORKER_BATCH_SIZE=8` (default)
+ `WORKER_MAX_CONCURRENCY=4` (tune to host), and walk away. Analysts
review the resulting reports — `Must Rewrite` queue (Task #125) and
`Should Review` queue surface the only items needing human attention.

## What still needs a human

Even with all four levers on:

* **`MANUAL_REWRITE_REQUIRED` placeholders** for advanced Set Analysis
  (P()/E(), alternate-state, set algebra, wildcard) — by design.
* **`completed_unverified` jobs** when the postprocess or
  visual-fidelity sidecar fleet is down — operator restarts the
  sidecar VM; on next sidecar reconnect the affected jobs flip back
  to `completed`.
* **PHI-blocked AI calls** — `runChatCompletion` refuses payloads
  matching the per-org PHI policy with HTTP 451 `PHI_BLOCKED`. Admin
  reviews the `ai_outbound_blocked` audit rows; no automatic
  unblocking.
* **Operator-handoff items** in `docs/operator-handoff.md` (TLS,
  HSM wiring, ESO+Vault, signed DR exercise) — these can't be
  automated by definition; they're physical/contractual operator
  work.

See also: `docs/operator-handoff.md` §1.15 (pilot charter), Task #142
in `replit.md` changelog (60-day pilot framework).
