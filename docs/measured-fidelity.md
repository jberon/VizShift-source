# Measured measure-fidelity

> **What this is.** The *measured* data-fidelity subsystem compares the
> **actual numeric value** of every migrated measure between the live Qlik
> source and the generated Power BI model, and reports a real
> `matched / (matched + mismatched)` percentage per conversion. It is the
> data-side complement to the *visual* fidelity pass (pixelmatch + SSIM,
> `docs/translation-fidelity.md`) and is distinct from the converter's own
> structural **coverage** self-assessment (`fidelityReport-pure.ts` /
> `MFidelityPanel.tsx`).
>
> **Honesty first (see [`./honesty-policy.md`](./honesty-policy.md)).** A
> conversion's fidelity badge reads **"Measured: X% data" only when a real
> Qlik-vs-Power BI comparison actually ran**. Whenever the comparator is off,
> unconfigured, or errored, the badge degrades to **"Heuristic estimate"** — it
> never presents an estimate as a measurement.

## Status

**Live as of Task #128.** Both evaluators are production code, wired into the
worker and surfaced in the UI. `MockMeasureEvaluator`
(`server/services/measureEvaluator.ts`) is a **test/seed shim only** and is
never used on the production path. The only deferred piece is per-tuple
drilldown sampling (see [§Roadmap](#roadmap)).

## Architecture

```
conversion completes
        │  (worker, fire-and-forget)
        ▼
runMeasureFidelity(jobId)                      server/services/measureFidelityRunner.ts
        │  gates: off | no_xmla_endpoint | no_qlik_app | no_measures
        ▼
compareMeasures(measures × dim-tuples)         server/services/measureComparator.ts
        ├── Qlik side  → QlikSenseClient.evaluateMeasure
        │                  └── QlikEngineClient (WebSocket JSON-RPC)   qlikEngineClient.ts
        └── PBIX side  → XmlaEvaluator (HTTP EVALUATE ROW)            xmlaMeasureEvaluator.ts
        │  classifyPair → matched | mismatched | qlik_error | pbix_error
        ▼
measure_fidelity_samples (chunked insert)      server/storage/measureFidelity.ts
        │  getMeasureFidelityAggregate(jobId)
        ▼
GET /api/visual-fidelity/jobs/by-conversion/:id → measureFidelity     server/routes/visualFidelity.ts
        │  (null unless aggregate.total > 0)
        ▼
deriveFidelityBadge()                          client/src/components/VisualDiffPanel.tsx
        └── "Measured: X% data"  |  "Heuristic estimate"
```

### Qlik side (WebSocket Engine API)

`QlikSenseClient.evaluateMeasure` delegates to `QlikEngineClient`
(`server/services/qlikEngineClient.ts`), a hand-rolled `ws`-based JSON-RPC
client implementing the documented flow:

```
OpenDoc(appId) → CreateSessionObject({ qHyperCubeDef }) → GetHyperCubeData → DestroySessionObject
```

The dim tuple is injected into the supplied measure expression as a Qlik Set
Analysis filter (`{<[Field]={'value'}>}`) so each comparator round is a single
hypercube fetch. The Engine URL is derived from the REST baseline base URL by
rewriting the scheme to `ws://` / `wss://`. On a non-Qlik install the config
resolves to `null` and the evaluator returns `not_configured` — the runner then
records a typed skip rather than inventing a value.

### Power BI side (XMLA)

`XmlaEvaluator` (`server/services/xmlaMeasureEvaluator.ts`) POSTs a DAX query of
the form:

```dax
EVALUATE ROW("Value", CALCULATE([Measure], KEEPFILTERS(TREATAS(...))))
```

to a configurable HTTP gateway — the Power BI `/executeQueries` REST surface, a
Fabric XMLA proxy, or the on-prem postprocess sidecar listener. The result
parser handles `[Value]` / `Value` column variants and BLANK rows, and an
identifier-safety guard rejects unsafe DAX names before any network call.

### Classification & aggregate

`compareMeasures()` runs both evaluators over the (measure × dim-tuple)
cross-product and classifies each row via `classifyPair`:

| Class | Meaning |
|---|---|
| `matched` | Both sides returned a value within tolerance. |
| `mismatched` | Both sides returned a value; they differ beyond tolerance. |
| `qlik_error` | The Qlik side could not be evaluated. |
| `pbix_error` | The Power BI side could not be evaluated. |

The reported `dataMatchPct` is `matched / (matched + mismatched)` — error rows
are excluded from the denominator so a transport failure never inflates or
deflates the measured score.

## Operator config

Measured fidelity activates only when **both** a Power BI evaluator and a Qlik
Engine endpoint resolve. The Power BI evaluator can be the generated-PBIX
Windows sidecar (preferred for end-to-end conversion proof) or a published
XMLA/executeQueries target. Configure XMLA via the admin UI at **`/admin/measure-fidelity`**
(preferred — tokens are stored AES-256-GCM encrypted and never echoed back to
the browser) or via environment variables. Admin-UI settings take precedence
over env vars.

### Qlik Engine (baseline source)

| Env / setting | Purpose |
|---|---|
| `QLIK_BASELINE_BASE_URL` *(or `QLIK_ENGINE_WS_URL`)* | Qlik Sense root; rewritten `http→ws` / `https→wss` for the Engine API. |
| `QLIK_BASELINE_TOKEN` *(or `QLIK_ENGINE_TOKEN`)* | Bearer token for the Engine WebSocket. |
| `QLIK_ENGINE_TIMEOUT_MS` | Optional per-call timeout. |
| `app_settings[measureFidelity.qlikEngine.appId]` | Fallback Qlik app ID (admin UI). |

### Power BI (XMLA target)

| Env / setting | Purpose |
|---|---|
| `XMLA_ENDPOINT` | HTTP gateway for `EVALUATE` queries (Power BI `/executeQueries`, Fabric XMLA proxy, or sidecar). |
| `XMLA_DATASET_ID` | Target dataset / model. |
| `XMLA_TOKEN` | Bearer token (admin-UI stored value is encrypted at rest). |
| `XMLA_TIMEOUT_MS` | Optional per-call timeout. |

### Power BI (generated PBIX sidecar)

| Env | Purpose |
|---|---|
| `PBIX_MEASURE_EVALUATOR_ENDPOINT` | HTTPS URL of `pbix-measure-listener.ps1` (HTTP is accepted only on loopback). When set with a valid postprocess token, this takes precedence over XMLA and evaluates the immutable PBIX bytes persisted by the conversion worker. |
| `POSTPROCESS_SERVICE_TOKEN` | Shared bearer token used by the listener and generated-PBIX download route; minimum 32 characters. |
| `MEASURE_FIDELITY_CONCURRENCY` | Maximum concurrent post-conversion comparison runs; default `1`. |
| `MEASURE_FIDELITY_QUEUE_LIMIT` | Maximum active plus queued comparison runs in one worker process; default `100`. |

### Sampling density

`measureFidelity.samplingDensity` (admin UI; default `medium`) maps to the
per-conversion sample budget `N`:

| Density | N | Approx. cost / conversion |
|---|---|---|
| `off` | 0 | comparator disabled (enqueue skipped entirely) |
| `low` | 200 | ~45s |
| `medium` | 1000 | ~3min |
| `high` | 10000 | ~25min |

`off` disables the runner outright; the badge then reads "Heuristic estimate".

## Honesty semantics

- The API sets `measureFidelity = null` unless the stored aggregate has
  `total > 0` (`server/routes/visualFidelity.ts`).
- `deriveFidelityBadge()` (Task #86 UI honesty pass,
  `client/src/components/VisualDiffPanel.tsx`) only emits a `measured_*` badge
  kind when a real comparison ran; every non-terminal, errored, or unconfigured
  state falls back to **"Heuristic estimate"** (optionally annotated, e.g.
  "no baseline", "no pages diffed").
- The runner never throws — it returns a typed outcome
  (`off` / `no_xmla_endpoint` / `no_qlik_app` / `no_measures` / a run summary)
  that the worker audit-logs as `measure_fidelity_run`, so a missing endpoint
  degrades gracefully instead of wedging the conversion.

## Operator self-test & on-demand run (go-live proof)

Because the comparator normally runs fire-and-forget from the worker and
degrades silently to "Heuristic estimate", an operator wiring up the Qlik +
XMLA endpoints for the first time needs a way to (a) confirm the config
resolves and (b) get the real evaluated numbers on a representative dashboard
**before** trusting the badges at go-live. The operator CLI provides both:

```bash
# 1. Confirm resolved config + whether the comparator would run.
#    Exit 0 = ready; exit 1 = a blocker remains. Prints the resolved
#    endpoints, token presence, sampling density, and any blockers/warnings.
#    Never fabricates — reports "Not ready" honestly when unconfigured.
npx tsx server/cli.ts measure-fidelity status          # (local / evaluation)
node dist/cli.cjs measure-fidelity status              # (built / docker)

# 2. Run the measured comparison for ONE representative migrated dashboard
#    and print the evaluated data-match %. This is the go-live proof run:
#    it exercises the live Qlik Engine + XMLA round-trip against that job's
#    real measures and prints matched/mismatched/error counts + the badge
#    verdict. Exit 0 only when measured numbers were produced.
npx tsx server/cli.ts measure-fidelity run --job <conversionJobId>

# Add --json to either command to capture machine-readable evidence for the
# go/no-go sign-off record.
npx tsx server/cli.ts measure-fidelity run --job <id> --json
```

The `run` command reuses the exact worker path (`runMeasureFidelity`) and the
same aggregate → badge derivation the UI uses, so a "Measured: X% data" verdict
from the CLI is identical to what analysts will see on that conversion. Repeat
`run` across several representative dashboards, record the data % + any
mismatches, and triage systematic mismatches before sign-off. Until both
endpoints resolve, `status` reports the blockers and `run` returns a typed
skip — the badge stays "Heuristic estimate".

## Manual sample upload

When live endpoints are unavailable, analysts can populate
`measure_fidelity_samples` by hand (or via the postprocess sidecar), mirroring
the `MockMeasureEvaluator` result shape. The same aggregate → badge path then
reports a measured percentage from those rows.

## Per-dimension-tuple sampling

The comparator no longer samples only the **grand-total** tuple. In addition to
`__total__` (empty dim tuple) per measure, the runner now samples per-cell
**single-field slices** — one tuple per (dimension field × real value) — so
analysts see *which* slice diverged, not just the dashboard total.

The mechanics:

1. **Field resolver** (`server/services/measureFidelityFieldResolver.ts`). A
   Qlik-field → DAX `'Table'[Column]` map. The canonical source is the IR's
   `model.tablesByField` (`buildTablesByField`, populated in
   `buildIrForGeneratePbix`); the fire-and-forget runner cannot cheaply rebuild
   the full IR, so it reconstructs an equivalent map from the persisted
   `data_mappings` (`buildTablesByFieldFromMappings`). Both key by the Qlik
   SOURCE field name AND the DAX target column. **Honesty policy:**
   `resolveDaxColumn` returns `null` for an unmapped field, and the XMLA
   evaluator adapter records that cell as a `pbix_error` rather than fabricating
   a `table=field` guess (which would silently return the grand total, not the
   slice).
2. **Real value enumeration** (`QlikSenseClient.listFieldValues` →
   `QlikEngineClient.listFieldValues`). A one-dimension, zero-measure hypercube
   enumerates the top-`N` distinct values per candidate dimension field from the
   live Qlik app. Values are **never fabricated** — a field whose enumeration
   fails or returns empty simply contributes no slices, degrading that field
   toward grand-total-only.
3. **Tuple budget** (`buildDimensionTuples`). Always emits `__total__` first,
   then adds single-field slices until `measureCount × tupleCount` would exceed
   the sampling budget (`sampleCount`, driven by `samplingDensity`). Bounded by
   `MAX_DIM_FIELDS` (3 fields) and `MAX_VALUES_PER_FIELD` (20 values) in the
   runner.

Per-tuple mismatches (and per-cell Qlik/PBI evaluation errors) surface on the
visual-fidelity by-conversion API (`measureFidelitySamples`, capped at 100 rows)
and render as the **"Per-value measure fidelity"** table in `VisualDiffPanel`.
The table is only shown when the comparator actually produced samples — no
fabricated rows.

## Roadmap

- **Multi-field cross-product tuples.** v1 samples single-field slices (each
  tuple filters on exactly one dimension). Full co-occurring multi-field tuples
  would require enumerating real combinations from a Qlik hypercube rather than
  independent per-field value lists.
- **Accuracy/cost model** for larger `N` (cross-product sampling) is detailed in
  [`translation-fidelity.md`](./translation-fidelity.md) §"Sampling strategy".

## See also

- [`translation-fidelity.md`](./translation-fidelity.md) — visual fidelity + the
  live-evaluator narrative.
- [`readiness-assessment.md`](./readiness-assessment.md)
  §4.1 — measured comparator in the readiness scoring.
- [`sidecars.md`](./sidecars.md) — postprocess / visual-fidelity sidecar runbook.
