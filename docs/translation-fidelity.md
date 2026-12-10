# Measured Fidelity

> **Task #86 (2026-05-09).** This doc describes what is *measured* vs
> *heuristic* in VizShift's fidelity reporting, and how to enable the
> sidecar pipeline that turns "94% estimate" into "94% measured".

## TL;DR for analysts

| Badge in the UI | What it means | Reliability |
|---|---|---|
| **Heuristic estimate** (gray) | Score derived from pattern weights — how many of the converter's known mappings hit, minus complexity penalties. **No actual Qlik vs Power BI comparison was run.** | Indicative only. Treat as a rough sort key, not a sign-off score. |
| **Measured: N% visual** (green) | The render sidecar opened the generated PBIX, exported each page to PNG, and pixel-diffed against the captured Qlik baseline. N = pages passing the configured threshold (default 85%). | Real measurement, but only the visual surface — not data values. |
| **Measured: N% visual (M need review)** (amber) | Same as above but at least one page fell below threshold. Open the **Visual fidelity** tab to see per-page scores + heatmap. | Real measurement; the amber pages are the ones to inspect. |
| **Measured: N% visual / M% data** (green when both 100%, amber otherwise) | *Task #106.* Both halves measured: pages diffed against the Qlik baseline AND each generated DAX measure compared against its Qlik counterpart on a sampled dimension cross-product. M = `matched / (matched + mismatched)` across all `measure_fidelity_samples` rows. | Strongest available evidence. Open the **Per-measure samples** tab to see which measures diverged. |
| **Measured: N% data** (green/amber) | Comparator ran but no visual baseline was captured (Qlik REST unreachable, or app not in `qlik_baseline_app_allowlist`). Data half is still trustworthy. | Inspect the per-measure rows. |
| **Measurement pending** (gray outline) | A fidelity job was enqueued but the sidecar hasn't reported back yet. | Wait for the job to terminate. |

## Architecture

```
┌─────────────────┐      ┌──────────────────┐      ┌─────────────────────┐
│ Qlik Sense REST │─────▶│ qlikBaseline     │─────▶│ visual_baselines    │
│ (sheet thumbs)  │      │ Capture (best-   │      │ (storage adapter +  │
│                 │      │ effort, on       │      │  metadata row)      │
└─────────────────┘      │ upload)          │      └─────────────────────┘
                         └──────────────────┘                 │
                                                              ▼
┌─────────────────┐      ┌──────────────────┐      ┌─────────────────────┐
│ Worker emits    │─────▶│ visual_fidelity_ │◀─────│ Windows render      │
│ PBIX            │      │ jobs queue       │      │ sidecar (pbi-tools) │
└─────────────────┘      └──────────────────┘      └─────────────────────┘
                                                              │
                                                              ▼
                                                    ┌─────────────────────┐
                                                    │ pixelmatch + SSIM   │
                                                    │ → per-page combined │
                                                    │ score, threshold-   │
                                                    │ flagged             │
                                                    └─────────────────────┘
```

## Operator config

Required for measured-fidelity capture:

| Env / setting | Purpose |
|---|---|
| `QLIK_BASELINE_BASE_URL` | Qlik Sense Enterprise / Cloud REST root (e.g. `https://qlik.example.local`). |
| `QLIK_BASELINE_TOKEN` | Bearer token; needs `read` scope on `apps` + `media`. |
| `QLIK_BASELINE_TIMEOUT_MS` | Optional; default 8000. |
| `app_settings[qlik_baseline_app_allowlist]` | Optional CSV of Qlik app IDs. Empty/missing = capture all apps. Use to roll out gradually or exclude high-traffic apps. |
| Visual-fidelity service token | See `docs/sidecars.md` for the sidecar deployment runbook. |

## What's measured today (Task #86)

- Visual: per-page combined score = 60% pixelmatch + 40% coarse SSIM.
- Per-app capture allowlist (admins can opt apps in/out without
  redeploying).
- Robust auth/transport classification on the Qlik Sense REST client
  (auth failure → admin alert; transport failure → silent fall-back to
  "no baseline" so the conversion never wedges).

## What landed in Task #106 (orchestrator + UI honesty)

> The live Qlik + XMLA evaluators landed shortly after in Task #128 —
> see "Live evaluators" below and [`docs/measured-fidelity.md`](./measured-fidelity.md).
> `MockMeasureEvaluator` is a test/seed shim only; it is **not** the
> production path.

- **`MeasureEvaluator` interface + `MockMeasureEvaluator`** — small
  pluggable contract (`server/services/measureEvaluator.ts`) so the
  comparator orchestrator is testable without standing up a real
  Qlik or PBIX endpoint. Manual sample uploads continue to work
  through the same shape.
- **`compareMeasures()` orchestrator**
  (`server/services/measureComparator.ts`). Runs both evaluators
  over a (measure × dim-tuple) cross-product, classifies each row
  as `matched` / `mismatched` / `qlik_error` / `pbix_error`, and
  returns the full sample batch + an aggregate
  (`matched / (matched + mismatched)`) the storage layer writes
  into `measure_fidelity_samples`.
- **Storage layer** (`server/storage/measureFidelity.ts`) — chunked
  insert (8 cols × 250 rows = 2000 params, under SQL Server's 2100
  cap), aggregate read, by-job listing, by-job purge.
- **API surface** — `/api/visual-fidelity/jobs/by-conversion/:id`
  now includes `measureFidelity` (the aggregate above) so the UI
  can render the dual-pct badge in one round-trip.
- **UI honesty extension** — `deriveFidelityBadge()` gains
  `measured_pass_data` / `measured_partial_data` variants. Label
  carries both halves: `"Measured: 92% visual / 88% data"`.

## Live evaluators (Task #128, 2026-05-10)

The comparator is now wired end-to-end. Both halves (Qlik baseline +
PBIX generated) ship as production code; the worker fires the runner
fire-and-forget after every successful conversion when sampling is
enabled.

- **Qlik Engine API client** (`server/services/qlikEngineClient.ts`).
  Hand-rolled `ws`-based JSON-RPC client implementing the documented
  `OpenDoc → CreateSessionObject({qHyperCubeDef}) → GetHyperCubeData →
  DestroySessionObject` flow against the public Qlik Sense Engine API.
  Uses Set Analysis (`{<[Field]={'value'}>}`) to inject the dim tuple
  filter into the supplied measure expression so each comparator round
  is a single hypercube fetch. Engine URL is derived from
  `QLIK_BASELINE_BASE_URL` (https→wss / http→ws rewrite); auth bearer
  token reuses `QLIK_BASELINE_TOKEN`. `QlikSenseClient.evaluateMeasure`
  delegates to it; the engine-only `timeout` reason maps to the REST
  client's `transport` slot since the latter doesn't have a dedicated
  one.
- **XMLA evaluator** (`server/services/xmlaMeasureEvaluator.ts`).
  POSTs an `EVALUATE ROW("Value", CALCULATE([m], KEEPFILTERS(TREATAS(...))))`
  body to a configurable HTTP gateway — Power BI's
  `/executeQueries` REST surface, a Fabric XMLA proxy, or an on-prem
  sidecar listener. Bearer token (admin-UI stored, AES-256-GCM
  encrypted via `secretCrypto.ts`) is sent as `Authorization`. Result
  parser handles `[Value]` / `Value` column variants and BLANK rows.
  Identifier-safety guard rejects unsafe DAX names before any network
  call.
- **Runner** (`server/services/measureFidelityRunner.ts`).
  Orchestrates one comparator pass per conversion: pulls measures
  from `expressions` (excluding `manual_required`), wires the two
  evaluator adapters into `compareMeasures()`, and replaces any prior
  `measure_fidelity_samples` rows for the job. Never throws — returns
  a typed outcome the worker audit-logs as `measure_fidelity_run`.
- **Sampling strategy.** Grand-total dim tuple (`__total__`) per
  measure PLUS per-cell single-field slices (one tuple per dimension
  field × real value), so analysts see which slice diverged, not just
  the dashboard total. The Qlik-field → DAX `'Table'[Column]` resolver
  (`measureFidelityFieldResolver.ts`) is sourced from the IR's
  `model.tablesByField` (canonical) or reconstructed from persisted
  `data_mappings` in the runner; real dim values are enumerated from
  Qlik via `listFieldValues`. Full multi-field cross-product tuples
  remain a follow-up. See [`measured-fidelity.md`](./measured-fidelity.md)
  §"Per-dimension-tuple sampling".
- **Admin UI.** `/admin/measure-fidelity` — sampling density picker
  (off/low/medium/high → N=0/200/1000/10000), XMLA endpoint + dataset
  ID + bearer token, Qlik Engine fallback app ID. Token never echoed
  to the browser; `hasToken` boolean only.

## Sampling strategy (roadmap — accuracy/cost model)

The accuracy/cost tradeoff: sampling N rows of a (D1 × D2 × ... × Dk)
dimension cross-product is O(N · measure_count) Qlik hypercube
fetches + O(N · measure_count) DAX queries. For a typical
clinical fact (50M rows, 6-7 dims, 30 measures), N=1000 gives ~95%
detection of >5%-divergent measures with ~3 minutes of comparator
runtime per conversion. Defaults will be:
- `samplingDensity: "low"` → N=200 per fact (≈45s)
- `samplingDensity: "medium"` → N=1000 (≈3min)
- `samplingDensity: "high"` → N=10000 (≈25min, full validation)

---

# Visual translator coverage matrix


> **Code-only close — no operator action required.** Task #83
> (2026-05-09) closes assessment gaps **CF3** (real Container / Map /
> Button translators instead of placeholder cards) and **CF4**
> (Conditional Formatting translated to a working Power BI rule, not
> just preserved as an annotation) by code. Map / waterfall /
> histogram remain on the deferred list (project task #134 tracks).
> See [`docs/honesty-policy.md`](./honesty-policy.md).

## Operator Knob — `PBIX_VISUALS_V2`

`PBIX_VISUALS_V2` is **on by default as of Task #105 (2026-05-10).** Pin
to `=off` (`/false`/`0`/`no`/`disabled`) during a planned cutover window
to recover the pre-#83 placeholder behavior. The same opt-out exists for
`PBIX_SCRIPT_V2` (real M for RESIDENT/MAPPING/CONCATENATE/PRECEDING,
manual_review for BINARY) and `PBIX_MODEL_V2` (rebuild-guidance card on
the conversion report). All three are read by their respective accessors
in `server/services/featureFlags.ts` via literal `process.env.<NAME>`
reads so the secrets-provider guard stays green.

When V2 is on, a single conversion run will:

1. Map a Qlik **container** to its child visuals + a header textbox
   (instead of one placeholder per container).
2. Map a Qlik **button** to a Power BI `actionButton` carrying the
   bookmark / page-nav / clear-selections target (instead of a
   "manual rebuild required" textbox).
3. Map a Qlik **map** to either Microsoft `azureMap` (point/heat) or
   `filledMap` (area/region) based on parsed `mapMeta`.
4. Translate measure-level **conditional formatting** into model-side
   DAX measures wired into Power BI's color rules — `<measure>_Color`
   into `objects.dataPoint.fill` (font/data color) and
   `<measure>_BackColor` into `objects.values.backColor` (table/matrix
   background) — instead of preserving the Qlik color expression as an
   annotation only.

## Per-Type Coverage

| Qlik chart type   | V1 (default) behavior                              | V2 behavior                                                                | Notes                                                                                                                                                                                  |
|-------------------|----------------------------------------------------|----------------------------------------------------------------------------|----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| `container`       | Placeholder textbox                                | Header textbox + each child as its own visual on the same sheet            | Container's `qlikObjectId` is preserved on the header so audit tracebacks resolve. Children inherit suffix-qualified ids to avoid cross-container collisions.                          |
| `button`          | Placeholder textbox                                | `actionButton` shape with text + `visualLink` target                       | Multi-action buttons collapse to the first mapped action; remaining actions surface in `objects.general.qlikUnmappedActions` for the analyst.                                          |
| `map`             | Placeholder textbox                                | `azureMap` (point/heat/unknown) or `filledMap` (area/region)               | Choice driven entirely by parsed `mapMeta.mapType`. Lat/Lon or Geo field projections come straight from `mapMeta`, not from the generic dimension list (Qlik dim ordering isn't safe). |
| Measure-level CF (font) | `qlikColorExpression` annotation, `-10` confidence | `<measure>_Color` model measure (DAX `SWITCH(TRUE(), …)`) bound via `objects.dataPoint.fill` rule | See "Conditional formatting safety" below.                                                                                                                                             |
| Measure-level CF (background) | `qlikBackgroundColorExpression` annotation, `-10` confidence | `<measure>_BackColor` model measure (DAX `SWITCH(TRUE(), …)`) bound via `objects.values.backColor` rule | Table/matrix cell background is the correct Power BI target. See "Conditional formatting safety" below.                                                                               |

All other chart types (bar, line, pie, table, KPI, gauge, treemap,
combo, scatter, heat-map, …) are **unchanged** under V2 — they were
already real translators in V1.

## Conditional formatting safety

Color rules on a clinician's mortality KPI are an actual patient-safety
hazard if mistranslated, so the V2 CF translator
(`server/services/qlikColorExpression.ts`) is conservative-by-design.

It translates exactly three Qlik shapes:

1. `if(<measure-cmp-number>, <color>, <color>)` → 1-branch `SWITCH`
2. Nested `if(…, if(…, if(…, …)))` chains up to 8 branches
3. Bare color literals (`red()`, `'#FF0000'`, `rgb(255,0,0)`,
   `argb(255,255,0,0)`) → DAX string literal

Anything else — set-analysis (`{<Year={2025}>}`), aggregation
substitution, boolean conjunctions (`and`/`or`/`not`), unknown named
colors, branch counts above 8 — falls back to the V1 annotation path
with `conditional_formatting_annotation_only` so the analyst rebuilds
manually. **Better no color than a wrong color.**

The translated measure is registered with `kind: "color"` so the
conversion engine flushes it with `dataType: "string"` and
`formatString: ""` (Power BI Desktop will reject the model otherwise).

Both the **font/data color** expression (`qAttrExprDefs[0]`) and the
**background color** expression (`qAttrExprDefs[1]`) travel through the
same three-shape translator. Each resolves its own parent measure once,
then emits an independent binding: font color → `<measure>_Color` on
`objects.dataPoint.fill`; background → `<measure>_BackColor` on
`objects.values.backColor` (the correct Power BI target for
table/matrix cell shading). A single visual can carry both — e.g. a
mortality-rate cell that turns its text red **and** its background pale
amber — and the emitter binds each independently. When only one of the
two expressions translates, only that binding is emitted; the other
falls back to the annotation path.

The `-10` `conditional_formatting_annotation_only` confidence penalty
fires **only when a CF expression was present but could not be
translated** (the analyst still has to rebuild that rule by hand). It is
**not** stamped when the CF expression was successfully translated into
a color/background measure — a successful translation is not a manual-
review liability, and the earlier behavior of always stamping it
produced a false "annotation only" note on fully-automated visuals.

## Out of Scope (Deliberate)

- **Per-dimension CF**: both measure-level font color
  (`qAttrExprDefs[0]`) and measure-level background color
  (`qAttrExprDefs[1]`) are now translated, but **per-dimension**
  conditional formatting (CF attached to a dimension column rather than
  a measure) still travels through the annotation path — Power BI's
  per-column color rules need a different binding shape we don't emit
  yet.
- **CF that references a different aggregation than its parent measure**:
  rejected with `cf_references_distinct_aggregation` (rare in
  the reference corpus per Privacy Office sample-set review).
- **Button hover / press states**: Power BI's `actionButton` exposes
  `selectedState` styling but Qlik's source doesn't carry an
  equivalent — V2 emits the rest state only.
- **Custom map themes / extensions**: `azureMap` ships with the
  default theme; Qlik custom layers (esri, OSM tile overrides) are not
  ported.

---

# Translation report API


Per-job DAX translation report. For every Qlik expression captured at
conversion time, the endpoint **re-runs it through the live translator**
and emits the resulting DAX, the translator's confidence score, and any
warnings. This is the QA artifact migration leads send to a Power BI
developer before sign-off.

Sprint #11 added this endpoint alongside new Set Analysis edge-case
detection — see [§What the translator now flags](#what-the-translator-now-flags).

## Endpoint

```
GET /api/jobs/:id/translation-report
GET /api/jobs/:id/translation-report?format=csv
```

- **Auth**: requires session (any signed-in role).
- **Default format**: JSON.
- **CSV format**: RFC-4180 quoted; safe for Excel.
- **404** if the job does not exist.
- **200 with empty `expressions: []`** if the job has no captured
  expressions (typical for jobs that uploaded only a QVD with no script).

## JSON shape

```json
{
  "jobId": "abc-123",
  "jobName": "ED-Throughput.qvf",
  "generatedAt": "2026-05-05T18:46:21.504Z",
  "expressions": [
    {
      "original": "sum({<Year={2025}>} Sales)",
      "converted": "CALCULATE(SUM(Sales[Sales]), Year[Year] = 2025)",
      "type": "set_analysis",
      "status": "success",
      "confidence": 0.95,
      "warnings": []
    },
    {
      "original": "sum({<Year=P({1<Region={'OH'}>} Year)>} Sales)",
      "converted": "// MANUAL REVIEW: Set Analysis P() function",
      "type": "set_analysis",
      "status": "manual_review",
      "confidence": 0.0,
      "warnings": [
        "Set Analysis P()/E() functions have no direct DAX equivalent — model with KEEPFILTERS or TREATAS"
      ]
    }
  ],
  "summary": {
    "total": 2,
    "success": 1,
    "warning": 0,
    "manualReview": 1
  }
}
```

## CSV shape

```
original,converted,type,status,confidence,warnings
"sum({<Year={2025}>} Sales)","CALCULATE(SUM(Sales[Sales]), Year[Year] = 2025)",set_analysis,success,0.95,
"sum({<Year=P(...)>} Sales)","// MANUAL REVIEW: ...",set_analysis,manual_review,0,"Set Analysis P()/E() functions have no direct DAX equivalent — model with KEEPFILTERS or TREATAS"
```

Quoting follows RFC 4180: any field containing a comma, double-quote, or
newline is wrapped in double-quotes; embedded double-quotes are escaped
by doubling. This survives Excel, Power BI's "Get Data → Text/CSV"
loader, and `csv` module imports in Python without further massaging.

## What the translator now flags

The translator emits `status: "manual_review"` (not `"success"`) when it
detects any of the following Set Analysis patterns. As of **Task #125**
(2026-05-10) these patterns no longer ship best-effort DAX at all — the
converter writes a non-runnable
`ERROR("MANUAL_REWRITE_REQUIRED [<reason>]: <original Qlik>")`
placeholder, sets `translation_status='manual_required'`, and lists the
expression in the new "Must Rewrite" tile on `/data-validation`. The
placeholder will throw at evaluation time in Power BI Desktop / the
XMLA endpoint, so reviewers physically cannot ship a report that still
contains one. Silently producing wrong DAX is the worst outcome for a
migration tool:

| Pattern | Example | Why it's manual review |
|---|---|---|
| `P()` / `E()` set functions | `sum({<Region=P(Region)>} Sales)` | DAX has no direct equivalent; needs KEEPFILTERS or TREATAS modeling |
| Alternate-state references | `sum({1<...>} Sales)`, `sum({$_1<...>} Sales)`, `sum({[State A]<...>} Sales)` | Power BI's bookmark/state model is not a 1:1 mapping |
| Set algebra operators | `sum({1+$<...>} Sales)`, `{$*1<...>}`, `{$-1<...>}` | Union/intersection/difference of sets must be re-modeled per measure |
| Wildcard search | `sum({<Region={'OH*'}>} Sales)` | Becomes `SEARCH()` or `CONTAINSSTRING()` patterns; literal text must be reviewed |
| Additive set modifier (`+=`) | `sum({<Region+={'Central'}>} Sales)` | Unions members into the current selection; faithful only when the field is not on the visual axis (Qlik adds extra rows a measure cannot reproduce). Subtractive `-=` is still auto-translated via `KEEPFILTERS(NOT(...))` |
| Full set minus current selection (`{1-$}`) | `sum({1-$} Sales)` | The complement of the live selection has no single context-free DAX form; it depends on the dimension differenced on and the live slicer state |
| Selection-scoped dollar expansion (`$(=Max/Min(...))`) | `sum({<Year=$(=Max(Year))>} Sales)` | Qlik evaluates the max/min over the **current selection** then filters to it; the old `CALCULATE(MAX(f), ALL(f))` discarded the selection and returned the **global** value (silently wrong on any filtered dashboard). Now an `ERROR()` placeholder carrying a `VAR _sel = MAX/MIN('Table'[f])` rewrite hint |

Edge cases that remain `success` (no warning) include simple equality
modifiers, multi-value sets, and `1`-only set bases without operators.

**Phantom-reference time-intelligence & top-N** (`set_year_to_date`,
`set_month_to_date`, `set_quarter_to_date`, `set_prior_year`,
`set_prior_period_months`, `set_rolling_12_months`, `set_top_n_rank`)
are *not* `ERROR()` refusals — they emit a correct DAX scaffold, but that
scaffold references a `DateTable[Date]` date dimension / `[RankingMeasure]`
that the single-table output model does not contain, so it throws at model
load until a reviewer wires the real objects. When left unbound they ship at
medium confidence (70) with `requiresManualReview` set and a `[reason:KEY]`
warning, so the fidelity tally flags them rather than crediting them as
faithful. The emitter binds them to real objects (marked Date table /
`RankingMeasure`) when it can build them faithfully — for `set_top_n_rank`
the `RankingMeasure` reproduces the aggregation the Qlik `Rank(...)` used
(`SUM`/`AVERAGE`/`COUNTA`/`DISTINCTCOUNT`/`MAX`/`MIN`, Task #195), and binding
only happens when every top-N expression ranks on the same aggregation +
field. See `docs/dax-pattern-coverage.md` for the per-pattern table.

## Use it from the UI

Migration leads usually open the report from the job detail page
("Download translation report" button — JSON for the `/api/...` REST
client, CSV for Excel review). Direct curl works for CI:

```bash
# JSON
curl -s -b cookie.jar https://vizshift.example.com/api/jobs/$JOB_ID/translation-report \
  | jq '.summary'

# CSV → spreadsheet
curl -s -b cookie.jar "https://vizshift.example.com/api/jobs/$JOB_ID/translation-report?format=csv" \
  -o report.csv
```

## Implementation pointer

- Route: `server/routes/translationReport.ts`
- Translator (single source of truth for DAX generation):
  `server/expressionTranslator.ts` — `translateSetAnalysis`,
  `translateExpression`, `translateScript`
- Tests: `server/routes/translationReport.test.ts` (9),
  `server/expressionTranslator.setanalysis.test.ts` (edge cases)

---

# Conversion corpus governance


> **Code-only close — no operator action required.** Closes
> assessment gap **CF2** (fidelity-regression coverage on real-world
> dashboards) by code: the corpus lives at
> `tests/fixtures/qlik-corpus/` and the CI guardrail in
> `server/services/__test__/goldenCorpus.test.ts` runs every PR.
> Maturing the corpus from synthetic to scrubbed-real customer
> dashboards (per §"Scrub policy" below) is operator-side data
> contribution, not a code gap. See
> [`docs/honesty-policy.md`](./honesty-policy.md).

## What this is

A versioned set of representative Qlik dashboards (synthetic today;
scrubbed-real customer dashboards as the corpus matures) plus
checked-in **golden snapshots** of what the conversion pipeline must
produce for each. CI runs every emitted PBIX through a structural
differ against the golden; any drift fails the build with a focused
diff report.

The corpus is the authoritative regression gate. A passing CI on
`main` means: every dashboard in the corpus still converts to a PBIX
whose structural shape (model tables, measure DAX, relationships,
report pages, theme) matches what we shipped last release. Any
intentional pipeline change that legitimately moves the goldens MUST
go through the [golden-update process](#golden-update-process) below.

## Repository layout

```
tests/fixtures/qlik-corpus/
  manifest.json                # corpus index — apps, smoke flags, fidelity targets, ownership
  <app-id>/
    input.json                 # synthetic ConversionReport that drives the pipeline
    README.md                  # per-app: source provenance, scope, fidelity target, owner
    golden/
      structural-snapshot.json # normalized model + measures + pages + theme + IR shape
      UPDATED.md               # append-only reviewer attestation log
      fidelity-target.json     # (optional) visual-diff threshold for the sidecar pipeline
      baselines/               # (optional) Qlik baseline PNGs per page (sidecar-managed)
      rendered/                # (optional) Power BI rendered PNGs (sidecar-managed)
```

## Corpus app categories (target end-state, ten apps)

The **target** corpus is ten representative hospital dashboards:
Cardiology KPI, Quality Outcomes, ED Throughput, Length-of-Stay,
Readmissions, Pharmacy Adherence, Revenue Cycle, Workforce
Productivity, Population Health, Patient Experience.

**Today the corpus is bootstrapped with three synthetic apps**
(Cardiology KPI, ED Throughput, Quality Outcomes) covering the three
primary translator paths (single-table + measures, multi-table +
relationships, themed). Real-app addition is a per-app coordination
task with the customer's analytics team — see
[Scrub procedure (real customer apps)](#scrub-procedure-real-customer-apps).

## Scrub procedure (real customer apps)

Synthetic apps don't need scrubbing — they ship with no PHI by
construction. When adding a **real** customer app:

1. **Permission**: written approval from the dashboard owner AND the
   customer's Privacy Office. Approval is filed alongside the PR that
   adds the app.
2. **Field-name review**: any field name that is itself PHI (e.g.
   "MRN", "Patient_DOB", "SSN_Last4") gets renamed to a synthetic
   placeholder (`Identifier1`, `BirthDateBucket`, `IdSuffix`). Field
   *types* stay real — the conversion pipeline's behavior depends on
   them.
3. **Sample-row scrub**: ALL embedded sample rows MUST be replaced
   with synthetic rows of the same cardinality and value distribution
   (use your standard data-synthesis tooling).
4. **Load-script scrub**: connection strings, file paths, and any
   in-script literals that reference real systems get replaced with
   `lib://Synthetic/...` paths.
5. **Section Access scrub**: real user IDs and group SIDs in Section
   Access tables get replaced with synthetic placeholders that
   preserve the access structure but not the identities.
6. **Provenance**: in the manifest entry set `scrubProvenance` to the
   scrubbed-source value of the union in `tests/util/qlikCorpus.ts`
   (rather than `"synthetic"`); record the scrub date and reviewer in the
   per-app `README.md`.
7. **Privacy Office sign-off**: the scrubbed `.qvf` is reviewed by the
   Privacy Office before commit. Sign-off is recorded in the PR.

## Adding a corpus app

1. Create `tests/fixtures/qlik-corpus/<app-id>/`.
2. For a synthetic app: write `input.json` (see existing apps for the
   shape — minimum: `qvdMetadata`, `dataTypeMapping`).
3. For a real app: place the scrubbed `source.qvf` and a small
   `parser.json` describing how the harness should drive
   `parseQVDFile`; the harness loader will be extended at that time
   (the loader is intentionally generic — `input.json` today, `qvf
   + parser.json` tomorrow).
4. Add the app to `manifest.json` with `smoke: true` if you want it
   on every PR (≤2 apps) or `smoke: false` for full-corpus-only.
5. Bootstrap the golden:
   ```bash
   npx tsx scripts/update-golden.ts \
     --attest "<your-name>" \
     --reason "bootstrap <app-id>" \
     --app <app-id> --bootstrap
   ```
6. Verify locally: `npx vitest run tests/e2e/conversion-corpus.test.ts`.
7. Commit normally, then open the PR with `[golden-update]` in the title and link the
   bootstrap approval in the PR description.

## Golden-update process

When a pipeline change intentionally moves what the corpus produces:

1. Make the pipeline change. Run the smoke corpus locally — it WILL
   fail with a structural drift report.
2. Inspect the drift report. Confirm every drift line is intentional
   and aligned with the change description.
3. Get reviewer approval (fidelity reviewer + dashboard owner for any
   app whose golden moves). Approval is the gate, NOT the script.
4. Regenerate goldens:
   ```bash
   npx tsx scripts/update-golden.ts \
     --attest "<reviewer-name>" \
     --reason "<short reason — references the PR / approval>"
   ```
   This rewrites `golden/structural-snapshot.json` for every corpus
   app, appends an entry to each `golden/UPDATED.md`, and prints the
   per-app diff for sanity check.
5. Re-run the corpus locally — should be green now.
6. Commit. The PR title MUST contain `[golden-update]`. The PR
   description MUST link to the fidelity-review approval and explain
   why each app's golden moved.
7. CI's golden-update workflow asserts the PR title pattern + verifies
   that every changed `structural-snapshot.json` has a matching new
   line in its `UPDATED.md`. PRs without attestation are auto-rejected.

## CI integration

- **Per-PR (smoke)**: `npx vitest run tests/e2e/conversion-corpus.test.ts`
  runs only `smoke: true` apps. Fast (seconds). Fails the PR on any
  structural drift.
- **`main` + nightly (full)**: `RUN_CORPUS_FULL=1 npx vitest run
  tests/e2e/conversion-corpus.test.ts` runs every app. Slower
  (minutes today; hours when the corpus reaches ten real apps with
  visual-diff enabled). Failures page the on-call fidelity engineer.
- **Diff artifact**: when CI fails, the structural drift report is
  uploaded as a build artifact so the reviewer can see exactly which
  dimension changed without re-running locally.
- **Visual diff** (Task #62 + #79): runs out-of-band on the Windows
  visual-fidelity sidecar VM, posts per-page scores back to the queue
  table, surfaces in the Conversion Report UI. Not part of this
  Linux-only test harness because the Power BI render path is
  Windows-only — see `docs/sidecars.md`.

## What the structural diff covers (today)

- `compatibilityLevel` (Tabular Model rev).
- Tables: by-name set, columns + data types per table.
- Measures: by `(table, name)`, normalized DAX (whitespace-collapsed
  for pbi-tools compatibility).
- Relationships: full tuple (`fromTable`, `fromColumn`, `toTable`,
  `toColumn`).
- Pages: name, displayName, visual count.
- Theme: name and part path (catches the brandingTheme regression
  this differ was retroactively built to detect).
- IR count summary: the same `summarizeIr` shape the post-emission
  validator (Task #81) compares; catches drift the structural diff
  could miss when `prebuiltLayout` is in play.

## What the structural diff does NOT cover (yet)

- **Visual layout precision** (positions, sizes, formatting). The
  visual-fidelity sidecar's pixel-diff covers this out-of-band.
- **DAX semantic equivalence** (only normalized whitespace today —
  `Sum(X)` and `SUM(X)` would diff). AST-normalized DAX is a Task #82
  follow-on once the DAX parser is migrated to a typed AST.
- **Section Access → RLS roles**. Roles aren't yet captured in the
  structural snapshot; will be added when the RLS translator emits
  IR-native (per ADR-002 §"Translator migration policy").
- **PBIX byte-equality**. The differ is intentionally
  shape-equivalence, not byte-equivalence — pbi-tools normalizes
  whitespace and reorders `model.expressions[]` in ways that don't
  affect Power BI Desktop loading.

## Owner

The fidelity team (`vizshift-fidelity@example.org`) owns
the corpus, the goldens, and the scrub policy. Per-app
`README.md` lists the per-app golden owner who signs off on intentional
golden moves.

---

# AI-suggested DAX for flagged expressions


Closes the "manual review" black box. After every conversion, expressions
the deterministic translator + Task #54 pattern library could not handle
are batched to OpenAI for a proposed DAX measure. Analysts review on the
conversion-report **AI suggestions** tab and click Accept or Reject.

## Architecture

```
Worker ─► generateSuggestionsForJob(jobId)
            │
            ├─ isAiConfigured()         ─► returns reason="ai_not_configured" cleanly
            ├─ storage.getConversionJob ─► returns reason="no_job" cleanly
            ├─ getExpressionsByJob → selectFlaggedExpressions(cap)
            ├─ getDataMappings → buildContext(table, fields, peer measures)
            ├─ for each batch of N:
            │     ├─ buildPrompts(ctx, batch)
            │     ├─ openai.chat.completions.create(...)  ◄── customer's tenant only
            │     ├─ parseAiResponse → FixerProposal[]
            │     └─ validateProposedDax (cheap local sanity)
            └─ storage.bulkInsertAiDaxSuggestions(candidates)  ◄── idempotent
```

The worker hook lives in `server/worker/processor.ts` immediately after
the Task #27 QVD-suggestion mining block. Both hooks share the same
**best-effort contract**: a thrown error is logged at `warn` and
swallowed so it cannot wedge the conversion's terminal state.

## Storage

Migration `0010_ai_dax_suggestions.sql`:

* `ai_dax_suggestions` table — one row per (job, expression_name).
* `UQ_ai_dax_suggestions_job_expr` UNIQUE — DB-level guard against
  double-suggestions even under concurrent fixer invocations.
* `audit_logs_action_chk` extended with `ai_suggestion_proposed`,
  `ai_suggestion_accepted`, `ai_suggestion_rejected`.

Storage methods (`server/storage/aiSuggestions.ts`):

| Method                              | Purpose                                       |
| ----------------------------------- | --------------------------------------------- |
| `listAiDaxSuggestionsForJob(jobId)` | UI tab payload                                |
| `getAiDaxSuggestion(id)`            | Pre-decision lookup for the route             |
| `bulkInsertAiDaxSuggestions(rows)`  | Worker insert; pre-check + race-safe catch    |
| `decideAiDaxSuggestion(args)`       | CAS update gated by `status='proposed'`       |

`bulkInsertAiDaxSuggestions` does a pre-check `SELECT (job_id, expression_name)`
and skips known pairs **before** the INSERT, then catches the
`UNIQUE / 2627 / 2601` race-window error if a concurrent fixer beat us
to it. This keeps the common path single-statement-per-row without
swallowing real errors.

`decideAiDaxSuggestion` is a CAS: the WHERE clause includes
`status='proposed'`. If two analysts double-click Accept / Reject, the
second one gets `undefined` back and the route returns 409
`ALREADY_DECIDED`. There is no "last write wins"; the first decision
sticks.

## Routes

All four routes are auth-only + `requireMinRole("analyst")`.

| Method | Path                                             | Purpose                                   |
| ------ | ------------------------------------------------ | ----------------------------------------- |
| GET    | `/api/jobs/:jobId/ai-suggestions`                | List suggestions + `aiConfigured` flag    |
| POST   | `/api/jobs/:jobId/ai-suggestions/generate`       | Manual fixer trigger (analyst on demand)  |
| POST   | `/api/ai-suggestions/:id/accept`                 | CAS to `accepted` + audit                 |
| POST   | `/api/ai-suggestions/:id/reject`                 | CAS to `rejected` + audit                 |

`/generate` returns 503 `AI_NOT_CONFIGURED` cleanly when the OpenAI key
is unset — the UI panel uses this to render the "configure
`OPENAI_API_KEY`" Alert in place of suggestions.

## Validation

`validateProposedDax(proposed, qlik)` runs **before** persistence. It
rejects:

| Error key             | Reason                                                      |
| --------------------- | ----------------------------------------------------------- |
| `empty`               | Model returned only whitespace                              |
| `too_long`            | > 4 KB — likely runaway hallucination                       |
| `unbalanced`          | Parens / brackets / braces don't close                      |
| `unterminated_string` | Open `"` at end of string                                   |
| `echoed_qlik`         | Model returned the Qlik expression verbatim                 |
| `no_dax_constructs`   | No DAX function call, table-qualified ref, or column ref    |

Strings are tracked so brackets inside `"..."` literals don't false-fire.

## Environment

| Variable                            | Default       | Notes                              |
| ----------------------------------- | ------------- | ---------------------------------- |
| `OPENAI_API_KEY` (+ `OPENAI_BASE_URL`) | unset      | Customer's OpenAI tenant only      |
| `AI_FIXER_MAX_EXPRESSIONS_PER_JOB`  | `25`          | Clamped to [1, 200]                |
| `AI_FIXER_BATCH_SIZE`               | `10`          | Clamped to [1, 50]                 |
| Model                               | `gpt-4.1-mini` | hard-coded; bump in `aiExpressionFixer.ts` |

The cap is the hard ceiling on OpenAI cost per conversion: a 5,000-
expression QVF that's mostly flagged still produces at most 25 fixer
suggestions per run (analysts can re-trigger via `/generate` if they
want more).

## Audit

| Action                    | When                                  |
| ------------------------- | ------------------------------------- |
| `ai_suggestion_proposed`  | Worker / manual generate inserted ≥1  |
| `ai_suggestion_accepted`  | Analyst clicked Accept                |
| `ai_suggestion_rejected`  | Analyst clicked Reject                |

Worker uses `storage.createAuditLog` (terminal-state path); routes use
`appendAuditLog` from `server/audit/chain` (request handlers).

## Out of scope

* Auto-accept of high-confidence suggestions — analyst review is
  mandatory.
* Custom fine-tuning / retrieval — every call is a stateless
  chat-completion against the configured model.
* Visuals — this task is expressions only. Visual fidelity is covered
  by Task #53.
