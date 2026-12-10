# Conversion engine — how Qlik becomes Power BI

This is the deep-dive on the part of VizShift that does the actual work:
turning a Qlik artifact into a Power BI artifact. If you've ever wondered
*"how does it convert a Set Analysis expression?"* or *"what does
'confidence: 0.7' actually mean?"*, this page is for you.

For the higher-level "what files go in, what files come out" view, see
[user-guide.md](./user-guide.md). For the queue mechanics around the engine
(claim, lease, reaper), see [architecture.md](./architecture.md).

---

## The pieces

```
              ┌────────────────────────┐
              │  conversion_jobs row   │  status='pending'
              └────────────┬───────────┘
                           │  worker claims
                           ▼
              ┌────────────────────────┐
              │  worker/processor.ts   │  status='parsing'
              │   runConversion()      │
              └─────┬──────────────┬───┘
                    │              │
                    ▼              ▼
   ┌────────────────────┐   ┌────────────────────────┐
   │  conversion.ts     │   │  expressionTranslator  │
   │  parseQVDFile()    │   │  + conversionEngine    │
   │  (binary parser)   │   │  + patternLibrary      │
   └──────┬─────────────┘   └─────────┬──────────────┘
          │                           │
          │ fields, types, records    │ DAX, confidence, warnings
          ▼                           ▼
   ┌─────────────────────────────────────────────────┐
   │  data_mappings + conversionReport (JSONB)       │
   │  status='generating' → status='completed'       │
   └─────────────────────────────────────────────────┘
```

Three TypeScript modules cooperate:

| Module | Responsibility |
| --- | --- |
| [`server/worker/processor.ts`](../server/worker/processor.ts) | Orchestration: status transitions, ownership-guarded writes, audit log entries, heartbeat |
| [`server/conversion.ts`](../server/conversion.ts) | Binary QVD parsing — fields, types, record count |
| [`server/expressionTranslator.ts`](../server/expressionTranslator.ts) | The Qlik → DAX translation engine — `translateQlikToDAX()` drives the `patternLibrary` and is the single translation path shared by the worker, the routes, and the batch converter |
| [`server/services/conversionEngine.ts`](../server/services/conversionEngine.ts) | A thin wrapper *over* `translateQlikToDAX()` for the **DAX Translator** UI and `/api/expressions/convert` — it does not reimplement translation; it adds confidence scoring, alternative conversions, and the step-by-step response |
| [`server/services/patternLibrary.ts`](../server/services/patternLibrary.ts) | The data: 200+ named conversion patterns across 5 categories |

There is a **single translation engine**, not two. `translateQlikToDAX()` in
`expressionTranslator.ts` (built on `patternLibrary`) is the one primary
translator: the worker (`processor.ts`) calls it inline, the batch converter
(`conversion.ts`) calls it per expression, and `conversionEngine.ts` — which
backs the interactive DAX Translator and `/api/expressions/convert` — calls
the same function and layers confidence factors and alternatives on top of its
output. Consolidating onto one parser/translator is what keeps the worker,
the routes, and the batch path from drifting apart.

---

## The state machine, end to end

```
┌─────────┐  claim CTE      ┌─────────┐  parseQVDFile   ┌────────────┐
│ pending │ ──────────────► │ claimed │ ──────────────► │  parsing   │
└─────────┘  status update   └─────────┘  status update  └─────┬──────┘
                                                              │ fields, records
                                                              ▼
                                                        ┌────────────┐
                                                        │ converting │
                                                        └─────┬──────┘
                                                              │ data_mappings
                                                              ▼
                                                        ┌────────────┐
                                                        │ generating │
                                                        └─────┬──────┘
                                                              │ DAX, PBIX, report
                                                              ▼
                                                        ┌────────────┐
                                                        │ completed  │
                                                        └────────────┘

  Any phase can transition to:
  ┌────────┐  on caught exception (terminal_reason='error')
  │ failed │  on lease expiry      (terminal_reason='crashed')
  └────────┘  on retry exhaustion  (terminal_reason='exhausted')
              on admin force-fail  (terminal_reason='cancelled')
```

Two invariants the implementation enforces:

1. **Every status transition is ownership-guarded.** The processor uses
   `storage.updateOwnedJob(jobId, workerId, …)`, which is a `WHERE
   id=$1 AND worker_id=$2` update. If the row's `worker_id` was changed
   (admin force-requeue, reaper requeue), the update returns no rows, the
   processor logs *"lost ownership"*, and aborts cleanly without overwriting
   the new owner's state.
2. **Every status transition refreshes the lease (`claimed_at = NOW()`).** A
   long-running but healthy job can't be reaped between phases. The
   intra-phase heartbeat (`startHeartbeat`, default 30s) handles long phases.

---

## Confidence scoring — what the numbers mean

Every translation comes back with a `confidenceScore` on a **0–100 scale**
and a bucketed `confidenceLevel`:

| Level | Score range | What it means | UI behavior |
| --- | --- | --- | --- |
| `high` | ≥ 85 | Strong pattern match, low complexity, no manual-review flag | Auto-applied, marked green |
| `medium` | 65–84 | Pattern matched but with moderate complexity or caveats | Auto-applied, marked yellow, surfaces in report |
| `low` | 40–64 | Weak match or high complexity | Marked red, **must be reviewed before deploy** |
| `manual` | < 40 | No usable translation produced — analyst must rewrite from scratch | Expression lands in `translation_status='manual_required'` and the emitted DAX is a non-runnable `ERROR("MANUAL_REWRITE_REQUIRED [<reason>]: …")` placeholder (Task #125). The placeholder will throw at evaluation time in Power BI Desktop / the XMLA endpoint, so it cannot be silently shipped |

The score is computed in two passes (see `calculateFinalConfidence` and
`calculateComplexity` in
[`conversionEngine.ts`](../server/services/conversionEngine.ts)):

**Pass 1 — base pattern confidence.** The highest-confidence pattern that
matched the expression contributes its declared `confidence` (typically
85 for high-quality patterns, 65 for medium, 40 for low). If no pattern
matches, the lightweight `translateQlikToDAX()` fallback contributes 85 /
65 / 40 based on its own confidence label.

**Pass 2 — complexity adjustment.** A complexity score (0–100, capped) is
computed as:

```
complexity = 20
           + 4 × (open-paren count)
           + 6 × (function call count)
           + 12 if the expression contains { … }            (Set Analysis braces)
           + 18 if it contains Aggr(
           + 22 if it contains Peek/Previous/Above/Below
           + 18 if it contains a Range* function
           + 15 if it contains $( … )                       (variable expansion)
           + 10 if it contains TOTAL
           + 25 if it contains an alternate-state reference
           + 15 if it contains P( or E(
           + 8  × max bracket-nesting depth
```

The final confidence then:

```
score = pattern_confidence
score +=  5  if more than 1 pattern matched
score +=  5  if more than 3 patterns matched
score -= 15  if complexity > 80
score -=  8  if complexity > 60   (mutually exclusive with the above)
score +=  5  if complexity < 40
score = clamp(score, 0, 100)
```

The `confidenceFactors` returned alongside the score are diagnostic, not
formula inputs:

- `patternMatch` — `max(matchedPattern.confidence)`, or 50 if no match
- `complexity` — `100 − complexityScore` (so higher is better, 0–100)
- `validation` — currently a constant 70; reserved for a future syntactic-check pass

**Manual-review trigger.** `manualReviewRequired = true` when
`finalConfidence < 60` **or** when any matched pattern carries the explicit
`requiresManualReview: true` flag in the pattern library. About a third of
the 200+ patterns set this flag — they are typically Set Analysis variants
involving `P()`, `E()`, alternate-state references, set algebra, or
wildcard search, where the engine produces a *best-effort* translation but
does not trust it without a human eye.

**Treat `< 65` (anything below `medium`) as needs-review before
publishing.** This is what the UI uses to color-code expressions in the
job's translation report.

---

## The pattern library

[`patternLibrary.ts`](../server/services/patternLibrary.ts) is a flat array of
~200 `ConversionPattern` records spread across five categories:

| Category | Examples covered |
| --- | --- |
| **Set Analysis** (`SET_ANALYSIS_PATTERNS`) | `Sum({<Year={2024}>} Sales)`, alternate-state, set algebra (`+`, `-`, `*`), `$1` modifier |
| **AGGR** (`AGGR_PATTERNS`) | `Aggr(Sum(Sales), Customer)`, nested AGGR, AGGR-with-Distinct |
| **Inter-record** (`INTER_RECORD_PATTERNS`) | `Above`, `Below`, `Peek`, `Previous`, `RangeSum`, `RowNo` |
| **Script** (`SCRIPT_PATTERNS`) | `LOAD … FROM`, `RESIDENT`, `CONCATENATE`, `MAPPING LOAD`, `LET`/`SET` variables |
| **Advanced** (`ADVANCED_PATTERNS`) | NPrinting macros, GeoAnalytics calls, Direct Discovery, binary load |

Each pattern is:

```ts
{
  id: "set_basic_filter",
  category: "set_analysis",
  description: "Sum with single-field filter",
  qlikRegex: /Sum\(\{<(\w+)=\{([^}]+)\}>\}\s*(\w+)\)/i,
  daxTemplate: "CALCULATE(SUM([{measure}]), {field} = {value})",
  confidence: 0.9,
  warnings: [],
  examples: [...]
}
```

Pattern matching:

1. `detectExpressionType()` classifies the expression by regex into one of
   the five categories (or `general`).
2. `findMatchingPatterns()` runs every pattern in that category against the
   expression; matches are scored.
3. The highest-confidence match is applied; lower-confidence runners-up
   become `alternativeConversions` in the response (the UI shows them in a
   "Try alternative" dropdown).
4. If the highest match is < 0.85, the engine adds a `warnings[]` entry
   explaining what the user should double-check.

### What is auto-flagged for human review

Many patterns produce a translation **but mark it `requiresManualReview:
true`** because semantics don't transfer cleanly. The engine still returns a
best-effort DAX translation, but the response carries
`manualReviewRequired: true` and the UI surfaces a "must be reviewed"
banner. Common cases:

- `P()` and `E()` (possible/excluded value functions) — DAX has no direct
  analog; the engine offers a `CALCULATETABLE` / `EXCEPT` shape but a human
  must confirm the intended set semantics.
- Wildcard search inside Set Analysis (`{<Field={"*foo*"}>}`) — DAX
  `SEARCH()` has different null behavior.
- Alternate-state references (`{[Sales 2023]<Year={2024}>}`) — Power BI has
  no native alternate states; converted using a calculation-group / measure
  pattern that needs validation.
- Set algebra against a state name (`$1 + [Sales 2023]`) — same reason.
- `$(…)` variable-expansion inside an expression — depends on what the
  variable resolves to at runtime.

These are documented per-pattern in `patternLibrary.ts` (search for
`requiresManualReview: true`) and surface in the **Validation page** as
actionable items.

See also [troubleshooting.md §"Wrong DAX produced"](./troubleshooting.md).

---

## Type mapping

Field-level type translation is a static table in
[`worker/processor.ts`](../server/worker/processor.ts):

| Qlik type | Power BI type | Notes |
| --- | --- | --- |
| `INTEGER` | `Int64` | |
| `REAL`, `DOUBLE` | `Double` | |
| `FIX`, `MONEY` | `Decimal` | Currency precision preserved |
| `DATE`, `TIME`, `TIMESTAMP` | `DateTime` | Power BI has no separate Date / Time types |
| `INTERVAL` | `Duration` | |
| `TEXT`, `ASCII`, `HIDDEN` | `Text` | |
| anything else | `Text` | Safe fallback; flagged in mapping |

Field names are sanitized with `replace(/[^a-zA-Z0-9_]/g, "_")` to satisfy
Power BI identifier rules. The original name is preserved in
`data_mappings.sourceField` for traceability.

---

## Section Access → RLS

Qlik **Section Access** restricts visibility at the row level by joining a
"users / groups / fields" table into the data model. Power BI does the
equivalent with **RLS roles** plus a DAX filter expression per role.

Conversion is two-pass:

1. **Parse** the Section Access block from the load script into
   `section_access_rules` rows: `(rule_type, user_field, group_field,
   value_field)`.
2. **Generate** Power BI roles and DAX filters into `rls_mappings`. The
   DAX template:

   ```
   [{value_field}] IN VALUES('SectionAccessTable'[{value_field}])
   ```

   …combined with a `USERPRINCIPALNAME()` lookup in the security table.

Anything that doesn't translate cleanly (dynamic group resolution against a
non-AD source, multi-tenant overrides, runtime user-id mutation) lands in
`rls_conversion_status='needs_review'` and surfaces in the Validation page.

The conversion is documented per-rule in the **Section Access → RLS report**
attached to the job.

---

## Where each piece fires

| Code path | What runs | When |
| --- | --- | --- |
| `POST /api/upload` → `runConversion` | Inline conversion in the web process | `WORKER_MODE=inline` (dev / small loads) |
| `worker/loop.ts` → `runConversion` | External worker batch-claims up to `WORKER_BATCH_SIZE` (default 8) jobs per tick via the SQL Server claim CTE (`UPDLOCK, READPAST, ROWLOCK` + `OUTPUT inserted.*`), then fans them out concurrently up to `WORKER_MAX_CONCURRENCY`; pickup is by 1 s polling plus an in-process wakeup notifier | `WORKER_MODE=external` |
| `POST /api/expressions/translate` | Lightweight `translateQlikToDAX()` | DAX Translator UI, single expression |
| `POST /api/expressions/convert` | Full `conversionEngine.convert()` with pattern matching, alternatives, confidence factors | DAX Translator UI, deep mode |
| `POST /api/expressions/batch-convert` | `conversionEngine.batchConvert()` over an array | "Translate all" button on a job |
| `POST /api/expressions/optimize-dax` | DAX optimizer pass — collapses nested CALCULATEs, hoists VAR | Power BI Optimizer page |

The split exists so the worker stays **fast and predictable** for batch
runs, while the interactive UI gets the **rich, slow** engine response.

---

## Testing the engine

The engine is heavily tested — these are the suites worth knowing:

- `server/expressionTranslator.test.ts` — basic function map, operators,
  field references
- `server/expressionTranslator.setanalysis.test.ts` — Set Analysis-specific
  patterns and the deliberate-non-translations
- `server/services/patternLibrary.test.ts` — every pattern matches its own
  examples
- `server/services/conversionEngine.test.ts` — end-to-end: confidence
  factors, alternatives, batch summary

If you add a pattern: add it to `patternLibrary.ts`, add its `examples` to
the test, and run `npx vitest run server/services/`. The CI runs all 1554
server tests.

---

## What this engine is *not*

- **Not a Qlik runtime.** It does not execute Qlik load scripts; it parses
  them.
- **Not a Power BI publisher.** It produces a `.pbix` file plus a conversion
  report. Publishing is a separate step (the Deployment page calls Power BI
  REST APIs from `integration_connections`).
- **Not a guarantee.** Confidence < 0.85 means a human should look. We have
  found 0.85+ to be a good auto-apply threshold across the reference corpus,
  but for high-stakes financial measures we recommend reviewing every
  expression regardless of score.

---

## PBIX writer pipeline (Task #81 + Task #131)

The hand-rolled JSZip serialization that has shipped since v1.0 is
now factored behind a typed **canonical PBIX intermediate
representation (IR)** and a pluggable writer interface. See
[ADR-002](./architecture/adr-002-pbix-writer.md) for the full
rationale and the alternatives considered.

- IR types — `server/services/pbix/ir.ts`
- Writer interface + error type — `server/services/pbix/writers/types.ts`
- `legacyWriter` (IR → PBIX via JSZip) — `server/services/pbix/writers/legacyWriter.ts`
- `pbiToolsWriter` (IR → PBIX via the Windows sidecar's `pbi-tools core compile`) — `server/services/pbix/writers/pbiToolsWriter.ts`
- Selector + `writePbix(ir)` entry point — `server/services/pbix/writers/index.ts`
- Layout-JSON → IR-pages adapter — `server/services/reportLayoutEmitter.ts` (`layoutJsonToIrPages`)
- Round-trip validator (count-summary diff) — `server/services/pbix/roundTrip.ts`

Selection is via the `PBIX_WRITER` env var (`auto` default,
`pbi-tools` hard-require, `legacy` hard-pin). In `auto`, the
selector probes pbi-tools (env-gated by `PBI_TOOLS_SIDECAR_URL` +
`PBI_TOOLS_SERVICE_TOKEN`) and falls back to legacy on retriable
failure; non-retriable IR-shape rejections (4xx) surface so a bad
IR can't sneak past the upstream validator.

**Migration status (Task #131, 2026-05-10): complete.**
`generatePBIXFile` is now a thin adapter — it builds IR via
`buildIrForGeneratePbix()` (which routes the visual translator's
canonical `ReportLayoutJson` through `layoutJsonToIrPages()` for
**every** conversion shape, visual-bearing AND visual-less) and
delegates to `await writePbix(ir)`. The previous `prebuiltLayout`
escape hatch is retired on this hot path and the selector's
`irHasPrebuiltLayout` carve-out is gone, so `pbi-tools` wins in
`auto` mode whenever the sidecar is reachable.

Post-emission round-trip validation is **fail-closed by default**:
any structural or `roundtrip_RT_*` issue throws and the failure
propagates to every PBIX-consuming boundary (download, postprocess
sidecar, visual-fidelity sidecar). Operators may downgrade to
warn-only via `PBIX_RT_ENFORCE=warn` (or `=off`) for narrow forensic
windows; production overlays don't set it.

### Writer selection & degradation signals

`writePbix(ir)` returns two telemetry flags that `generatePBIXFile`
turns into Prometheus counters (Task #253) so an operator can tell a
healthy legacy-only install apart from a broken preferred-writer path:

- **`fellBack` → `vizshift_pbix_writer_fallback_total`.** A
  *configured/preferred* writer threw and we fell back to legacy. The
  conversion still succeeds, but the preferred writer is broken and
  should be investigated. Alert: `VizShiftPbixWriterFallback`
  (`deploy/prometheus/alerts.yml`).
- **`sidecarAbsent` → `vizshift_pbix_writer_sidecar_absent_total`.**
  `auto` mode wanted pbi-tools but the sidecar was unconfigured or
  unreachable, so it silently resolved to legacy *without* a runtime
  error. This is **expected** on an intentionally Linux-only /
  legacy-only deployment — pin `PBIX_WRITER=legacy` there, which takes
  the explicit-legacy branch and never increments this counter (and so
  never fires `VizShiftPbixWriterSidecarAbsent`).

Both alerts fire on a non-zero **rate**, not the raw counter, so a
single historical event does not alert forever.

**Self-regression guard.** `server/services/pbix/schemaDrift.ts`
(`detectPbixSchemaDrift`) pins a golden descriptor of the parts +
`DataModelSchema` shape + `Version` string the legacy writer emits, and
the `pbix-schema-drift` preflight check builds a fixture PBIX and
asserts zero drift. This catches an *unintended* change to our own
emitted structure — it does **not** detect real Microsoft PBIX-format
drift (there is no authoritative machine-readable PBIX schema to diff
against). A deliberate writer change means consciously updating the
descriptor.

## Power Query M emission (Task #13)

Until 2026-05-08 every PBIX produced by `generatePBIXFile` shipped the same
placeholder partition: a `Table.FromRows(Json.Document(Binary.Decompress(...)))`
shell with no real connector binding. The translated DAX measures landed
correctly, but the resulting `.pbix` had to be opened in Power BI Desktop and
manually re-pointed at a real source before it could refresh — turning every
"converted" dashboard into a manual rebuild.

Task #13 closes that gap. When the conversion report carries the original
Qlik load script (`report.qvdMetadata.loadScript`), the PBIX generator now
emits **real, connector-bound M** for the partition's `source.expression`
plus the matching Power BI **Parameters** in `DataModelSchema.model.expressions`.
With no load script, the legacy `Table.FromRows` shell is preserved so the
seed/mock paths and any caller without script context keep working unchanged.

### Pipeline

```
loadScript ──► parseLoadStatements()  ──► ParsedLoadStatement[]
                                            │
                                            ▼
                                     emitPowerQueryM(stmt, registry)
                                            │
                                            ▼
                                  { m, fidelity, parametersUsed, reason }
                                            │
                                            ▼
                          DataModelSchema.model.tables[].partitions[].source.expression
                          DataModelSchema.model.expressions    ← renderParameterExpressions(registry)
```

### LOAD-statement parser (`server/services/loadStatementParser.ts`)

- Tokenizer respects single-quoted strings, `[bracket identifiers]`,
  `// line` comments, `/* block */` comments, and `REM ... ;` comments — so
  `;` inside `'a;b'` or `[Strange;Field]` does not break statement boundaries.
- Tracks `LIB CONNECT TO 'X'` so subsequent `SQL SELECT` statements inherit
  the connection name; connection name → `SourceKind` is heuristic
  (`oracle|orcl` → `oracle`, `odbc|dsn` → `odbc`, `sharepoint` → `sharepoint`,
  default `sql_server`).
- Classifies each statement into one of:
  `sql_server`, `oracle`, `postgres`, `mysql`, `odbc`, `excel`, `csv`, `xml`,
  `sharepoint`, `qvd`, `resident`, `inline`, `mapping`, `unknown`.
- Extracts fields with `AS` renames, infers types from Qlik cast wrappers
  (`Date#`/`Timestamp#` → `date`/`datetime`, `Num#`/`Money` → `number`),
  preserves `WHERE` text verbatim, flags computed projections.
- Marks `RESIDENT`, `INLINE`, `MAPPING LOAD`, and Preceding-Load shapes as
  `isParseable=false` with a stable `parseFailReason` machine code.

### Emitter (`server/services/powerQueryEmitter.ts`)

| Source kind   | Emitted M head                                              |
| ------------- | ----------------------------------------------------------- |
| `sql_server`  | `Sql.Database(P_<conn>_Server, P_<conn>_Database)` + `{[Schema=…, Item=…]}[Data]` |
| `oracle`      | `Oracle.Database(P_<conn>_Server)` + schema/table navigation |
| `odbc`        | `Odbc.Query("dsn=" & P_<conn>_DSN, "<synthesized SELECT>")` |
| `csv`         | `Csv.Document(File.Contents(P_<conn>_FilePath), [Delimiter=…, Encoding=1252])` + `Table.PromoteHeaders` |
| `excel`       | `Excel.Workbook(File.Contents(P_<conn>_FilePath))` + sheet navigation + `Table.PromoteHeaders` |
| `xml`         | `Xml.Tables(File.Contents(P_<conn>_FilePath))` |
| `sharepoint`  | `SharePoint.Files(P_<conn>_SiteURL)` + filename filter |
| `qvd`         | placeholder bound to `P_<conn>_FilePath` with
                  `reason="qvd_requires_upstream_conversion"` (Power Query has
                  no native QVD reader; the parameter is wired anyway so the
                  analyst only has to swap the connector) — **unless** the
                  basename is mapped in the QVD source registry, which re-binds
                  the load to real upstream M (see § QVD source registry). |
| anything else | placeholder (see below). |

### WHERE-clause translation (Task #20)

`translateWhereToM(whereText)` converts the Qlik/SQL `WHERE` clause into an
M predicate for a `Table.SelectRows` step. The supported grammar: comparisons
(`=`, `<>`, `<`, `>`, `<=`, `>=`) against string/number/date literals,
`AND`/`OR` with parentheses, `IN (…)` lists, `IS [NOT] NULL`, `match()` /
`mixmatch()` (Qlik *exact* matching, case-sensitive / case-insensitive —
wildcards belong to `wildmatch()`, which is deliberately not translated), and
`NOT` over a single term.

Two invariants the translator enforces:

- **Filter before projection.** The `Filtered` step (or `WhereFiltered` when
  the connector body already defines `Filtered`, e.g. SharePoint) is spliced
  **before** `Table.SelectColumns` / `Table.RenameColumns` /
  `Table.TransformColumnTypes`, because Qlik evaluates `WHERE` against the
  *source* table — predicates use pre-alias column names and may reference
  columns that are never projected. Filtering after projection would throw
  a missing-field error at refresh.
- **Three-valued-logic parity.** M's comparison operators are total (`null
  <> 5` is `true`; SQL and Qlik treat it as unknown and exclude the row), so
  a naive translation silently returns *more* rows than the Qlik original.
  Every negation-shaped construct — `<>`, `NOT IN`, prefix `NOT` — carries a
  `[Field] <> null` guard so null rows stay excluded exactly as in SQL/Qlik.
  Constructs whose null semantics can't be guaranteed are refused rather
  than approximated: `NOT` over compound groups, double `NOT`, `= NULL` /
  `<> NULL` comparisons, `wildmatch()`.

Anything outside the grammar (or refused) falls back to the pre-Task-#20
behavior — the original `WHERE` is preserved as a `// Original WHERE: …`
comment with a `TODO(analyst)` line, **and** the table's fidelity is demoted
to `manual_review` with reason `where_untranslated` so the conversion report
counts it. The failure mode is always a loud TODO, never a silently dropped
or silently wrong filter.

After the filter step, `Table.SelectColumns` keeps only the requested fields,
`Table.RenameColumns` applies `AS` aliases, and `Table.TransformColumnTypes`
applies the inferred Qlik casts.

### Parameter registry

A single `ParameterRegistry` is threaded through every `emitPowerQueryM` call
in a generation pass. Parameters are keyed by
`<connection>|<param-suffix>` so the same `P_OurSqlServer_Server` is registered
exactly once even across dozens of LOADs against the same connection. At PBIX
write time, `renderParameterExpressions(registry)` produces the canonical
`{ name, kind: "m", expression: ["…IsParameterQuery=true…"] }` shape that
`DataModelSchema.model.expressions` expects. Defaults and `IsParameterQueryRequired`
are set so the analyst sees them in Power BI Desktop's *Manage Parameters*
dialog with the correct type pre-selected.

Registry-bound QVD loads register their upstream identity through the same
registry (`registerUpstream`): SQL-shaped upstreams get a **shared**
`P_<server>_Server` parameter per host plus a `P_<server>_<db>_Database`
parameter per database (the parameter *name* encodes value identity because
registration is first-wins — two databases on one host must never collide
into one parameter), Oracle gets `P_<tns>_TnsName`, ODBC `P_<dsn>_DSN`, and
file bindings `P_<path>_FilePath`. Server/database values are therefore
**never inlined as literals** in registry-bound M: re-pointing an entire
report at a new environment — including an on-prem → Fabric warehouse move —
is an edit to one or two parameter values in *Manage Parameters* (or dataset
settings after publish), not a query rewrite. A registry-bound QVD skips its
dead `P_…_FilePath` placeholder parameter so the PBIX carries only
parameters that are actually referenced.

### Placeholder fallback (provenance, not erasure)

Unparseable LOADs (`RESIDENT`, `INLINE`, `MAPPING`, Preceding Load, anything
the classifier returns `unknown` for) emit:

```m
// TODO(analyst): real Power Query connector could not be inferred (<reason>).
// Original Qlik LOAD preserved below for manual reconstruction:
// <every line of the original Qlik LOAD prefixed with `// `>
let
    Source = #table(type table [Note = text], {{"Replace this placeholder with a real source binding."}})
in
    Source
```

So even the failure path is auditable: the analyst can see exactly which
Qlik construct didn't translate and what the original looked like, without
having to cross-reference the source file.

### Fidelity reporting

`analyzeLoadScriptFidelity(loadScript)` is a pure function exported from
`server/conversion.ts` that returns:

```ts
{
  tables: [{ tableName, fidelity: "real" | "placeholder" | "manual_review", sourceKind, reason? }],
  dataSources: [{ kind, connectionName?, sourceTable?, filePath? }],  // dedup'd
  counts: { real, placeholder, manualReview },
}
```

`manual_review` is the third state: real (or stub) M was emitted but a
construct needs analyst confirmation before the table can be trusted —
untranslatable `WHERE` clauses (`where_untranslated`), transform-prefix
stubs (`intervalmatch_load_unsupported` and friends), BINARY loads.

The worker stamps this onto `conversionReport.mFidelity` (server-side, in
`server/conversion.ts`) so the UI renders "47 of 53 tables bound to real
sources, 4 placeholders, 2 manual review" without re-running PBIX
generation. `counts.manualReview` is *optional* in the shared schema —
reports persisted before the field existed still parse, and
`MFidelityPanel.tsx` derives the count from `tables` when absent.

### QVD source registry (Task #51) — re-binding QVD loads to real upstream M

Power Query has no native QVD reader, so a bare `LOAD … FROM lib://qvd/x.qvd`
can normally only emit the `qvd_requires_upstream_conversion` placeholder. The
QVD source registry is the admin-maintained escape hatch: it maps a QVD
**basename** to the upstream source that produces it, and the emitter consults
the registry at emission time. On a hit, the table binds to real upstream M
(fidelity `real`, with a `// Re-bound via QVD registry` provenance note); the
statement's own `WHERE` clause is still applied **on top** of the registry
query — translated when the grammar allows (see § WHERE-clause translation),
otherwise TODO comment + `manual_review` demotion.

Supported upstream kinds (`shared/schema.ts::qvdUpstreamKindValues`):

| Kind | Binds via | Notes |
|---|---|---|
| `sql_server` | `Sql.Database(server, database)` + schema/table or native query | |
| `fabric_warehouse` | `Sql.Database(<workspace SQL endpoint>, <warehouse>)` | Same TDS wire protocol as SQL Server; emitted M carries two leading `//` comments naming the endpoint and "Entra ID at refresh time". First-class kind so warehouse-backed mappings are labeled honestly instead of masquerading as on-prem SQL Server. The registry probe verifies it with stored Entra credentials — client secret, certificate, or the host's managed identity (see below). |
| `postgres` / `mysql` / `oracle` | native connectors | |
| `odbc` | `Odbc.Query` against a DSN | |
| `parquet` / `csv` | file bindings | The snapshot path for QVDs with no live upstream (bulk-export history once, bind to the files). |
| `rest` | `Json.Document(Web.Contents(#"P_<host>_Url"))` | API-fed QVDs (Task #468). Rows declare `url` (http(s), **GET only** — validation fails closed on any other method because a non-GET can't be safely re-issued on every scheduled refresh) and optionally `headerNames` — header **names only**; values are rejected at the write boundary (`:`/`=` paste guard) and never stored. Anonymous rows bind to real M behind **one shared URL parameter** (same URL on two entries = one param = one-edit re-point; same host, different path = distinct params). Rows with header names emit a `manual_review` placeholder (`rest_custom_headers_registry`) whose comments name each header and give a rebuild recipe referencing the shared parameter — a runnable query would fabricate credentials. Emission is a single request by design; pagination for registry-bound rows is out of scope (draft #453). Excluded from bulk retarget (URL identity has no server-level move), CSV import (no url column — rows skip with an actionable reason), credential storage, and the preflight ladder. |

Config validation is per-kind (`validateUpstreamConfig` in
`server/services/qvdRegistry.ts` — e.g. the SQL-shaped kinds require
`server` + `database` + `table` **or** `query`). The admin **Validate**
action probes each entry (`server/services/qvdRegistryProbe.ts`) and stamps
one of `ok` / `unreachable` / `table_missing` / `not_supported` / `error`.
`rest` entries probe **TCP reachability of the endpoint host only** (explicit
port, else 443/80 by scheme) and stamp `reachability_only` — deliberately no
HTTP request: without stored header values an authenticated feed would 401
(a fake "broken" verdict), and a 200 would over-claim health without checking
the payload shape Power Query needs. Power BI authenticates at refresh time.
`fabric_warehouse` probes with stored **Entra credentials** over the same TDS
path as the SQL Server probe (TLS mandatory, no `trustServerCertificate`
override). Three sign-in modes (`shared/fabricProbeAuth.ts`, Task #418;
stored rows without an `authMode` are `client_secret`):

- `client_secret` — app registration + client secret: `user`/`password`
  carry the client ID/secret, `tenantId` completes the triplet (tedious
  acquires the token itself). The original mode, behavior unchanged.
- `certificate` — app registration + PEM certificate (certificate + private
  key in one bundle, stored in the same encrypted envelope as passwords and
  never echoed back; no shared secret at all). The probe acquires the token
  via `@azure/identity` `ClientCertificateCredential` and hands it to
  tedious as an access token. Works from **any** host, including on-prem
  installs.
- `default_azure` — the VizShift host's own Azure identity
  (`DefaultAzureCredential`: managed identity, or `AZURE_*` environment
  variables); an optional user-assigned managed-identity client ID rides in
  `user`. No secret material stored at all — but it **only works when the
  VizShift server itself runs in Azure** (or has `AZURE_*` set); a plain
  on-prem host cannot use this mode. Token acquisition is bounded by the
  probe deadline, so a hung IMDS endpoint on a non-Azure host fails fast as
  `entra_token_failed: …` instead of stalling the validator run.

One shared structural check (`fabricSignInBlocker`) gates every surface —
credential PUT, test route, carry-over, and the validator fall-through —
in lock-step: client-secret and certificate modes block on a missing
`tenantId` (certificate also on a missing PEM) with an actionable note;
`default_azure` never blocks. Without stored credentials the probe degrades
to TCP reachability of the workspace SQL endpoint with an explicit "sign-in
not verified" note — never a fake `unreachable`. Validation status:

- **Mocked-driver unit tests** — full Entra sign-in and `SELECT TOP 0` paths
  for all three modes verified in `server/services/qvdRegistryDbProbe.test.ts`:
  SP-secret connection contract, certificate → `ClientCertificateCredential`
  ctor args + `database.windows.net/.default` scope + access-token hand-off,
  managed identity → `DefaultAzureCredential` (with/without user-assigned
  client ID), AADSTS failures surfaced as `entra_token_failed` with no TDS
  attempt, and legacy rows never touching `@azure/identity`.
- **Probe-credential test route** (`POST /api/admin/qvd-registry/probe-credentials/test`)
  — confirmed to route placeholder credentials through the Entra driver;
  `*.datawarehouse.fabric.microsoft.com` DNS resolves to Microsoft Azure IPs,
  TCP reaches the TDS port, and connection is rejected cleanly (no auth) —
  consistent with the expected "socket hang up" from an invalid service principal,
  not a network block.
- **Live Entra sign-in + `SELECT TOP 0`** against a real Fabric workspace —
  all three modes (`client_secret`, `certificate`, `default_azure`) remain
  unproven against a live tenant; no Fabric workspace was available during
  development. A step-by-step pilot runbook covering all three modes plus seven
  deliberate failure cases (expired secret, wrong tenant, unregistered cert,
  missing Workspace Viewer role / "Service principals can use Fabric APIs"
  disabled, wrong warehouse name, IMDS timeout on non-Azure host) is in
  [`docs/fabric-pilot-runbook.md`](./fabric-pilot-runbook.md). Run that
  runbook with the first Fabric-backed customer and replace this bullet with
  mode-specific confirmed bullets following the recording template at the end
  of the runbook.

**Data movement — VizShift-driven Fabric Copy jobs (Task #469).** Admins
drive Microsoft's own Copy job pipeline from Admin → Data Movement
(`/admin/data-movement`): create a minimal Copy-job item in the workspace,
hand the binding step to the operator in the Fabric UI, then run and poll
until Microsoft reports `Completed`. The run-instance id + `Completed` read
back from the job API is the **only** evidence VizShift ever treats as "data
moved" — no intermediate state is labelled "moved". Validation status:

- **Mocked-transport integration tests** — full create → definition read →
  run → poll cycle verified against Microsoft's documented API shapes in
  `server/routes/fabricMovement.test.ts` and the movement-store unit tests.
  The per-mapping CAS state machine (claim insert, version-gated status
  transitions, lease takeover, adopt-by-name recovery) is proven by real
  sqlite integration suites and a gated MSSQL twin.
- **Floor path (no credentials)** — the definition-export endpoint
  (`GET /api/admin/fabric-movement/export`) returns a per-mapping bundle with
  source identity, `copyjob-content.json`, manual binding steps, and Microsoft
  Learn citations verified 2026-08-22. Unsupported/not-applicable kinds appear
  in the bundle's `unsupported` list with a reason. REST mappings list header
  names only (values were never stored).
- **Live pilot — run + failure cases M-1–M-5** — deferred (last attempted
  2026-08-22; Contributor SP credentials for a live Fabric tenant were not
  supplied to this environment, so the
  runbook could not be driven from here). A step-by-step walkthrough is in
  [`docs/fabric-pilot-runbook.md`](./fabric-pilot-runbook.md) §"Data movement
  — driving Copy jobs from VizShift". Run that runbook with the first
  Fabric-backed customer and replace this bullet with the confirmed results,
  quoting the exact Fabric error text each deliberate failure case produced:

  | # | Setup | Expected surface | Observed Fabric error text |
  | --- | --- | --- | --- |
  | M-1 | SP has Viewer (not Contributor) | `502`, Fabric 403 verbatim | *to be filled during pilot* |
  | M-2 | Workspace not on Fabric capacity | `502`, Microsoft capacity error verbatim | *to be filled* |
  | M-3 | Run before source binding | `Failed` + `failureReason` from Microsoft | *to be filled* |
  | M-4 | "SP can use Fabric APIs" disabled | `502`, Entra/Fabric 401 verbatim | *to be filled* |
  | M-5 | Network drop mid-create | `502` (outcome unknown) → adopt on retry | *to be filled* |

  If the pilot yields real bound `getDefinition` read-backs, record their
  observed shapes here — source/destination payloads that Microsoft does not
  document — so future richer pre-fill can be built on confirmed shapes, not
  invented ones.

- **Live throttling recovery (Task #513)** — deferred to the pilot; no local
  environment can make Microsoft actually throttle us, so the Task #507
  machinery (429 retries honoring `Retry-After`, the distinct **throttled**
  outcome that stays Continue-eligible) is proven against simulated
  responses only. The observation side is ready and always on: every Fabric
  response passes a chokepoint that records each throttle signal's raw wire
  form (verbatim `Retry-After` + `errorCode` + what the parser made of
  them), surfaced with a mechanical comparison verdict at
  `GET /api/admin/fabric-movement/throttle-observations` and logged per
  signal. Run the pilot proof via
  [`docs/fabric-pilot-runbook.md`](./fabric-pilot-runbook.md)
  §"Throttling recovery proof" — a natural bulk pass, or the deliberate
  read-only burst (`scripts/pilot-throttle-burst.ts`, refuses non-real
  origins) — then replace this bullet with the observed forms: every
  distinct `Retry-After` form (delta-seconds / HTTP-date / other) and
  `errorCode` vs `FABRIC_THROTTLE_ERROR_CODES`
  (TooManyRequests / RequestBlocked / Throttled), the comparison verdict,
  and the recovery time. A mismatch is fixed in
  `server/services/fabricApi.ts` and pinned with a regression test.

**Preflight ladder (Task #414)** — every registry row's **Preflight** action
runs `server/services/connectionPreflight.ts`: DNS → TCP → TLS → sign-in →
zero-row query, stopping at the first failure. DNS and TCP are probed
directly; TLS, sign-in, and query are classified from ONE credentialed
driver attempt — TLS negotiation happens *inside* the TDS/PG/MySQL
protocols, so a raw socket-level TLS probe would test the wrong thing
(Oracle's driver owns its transport entirely, so its TLS stage is an honest
"skipped"). Fabric failures separate the four confusables: AADSTS
secret-problem codes (bad/expired secret → the app registration's
"Certificates & secrets" blade), the tenant setting **"Service principals
can use Fabric APIs"** vs a missing **Workspace Viewer** role (dual fix —
the driver can't tell them apart), and wrong warehouse name — checked
BEFORE login-failed, because SQL error 4060's text literally contains
"Login failed". Certificate errors at the driver hop are called out as a
TLS-inspection proxy (Fabric TLS is never skippable; on-prem SQL Server
gets the CA-install vs `trustServerCertificate` tradeoff). No stored
credential degrades to an honest "Reachable only"; non-SQL kinds render
"Not supported" stages. Reports export as a timestamped PDF carrying
classified guidance only (bare codes, never raw driver text); every run is
audited and read-only — preflight never stamps the row's validate status.

When adding a new kind, note the probe switch has **no** `never`-exhaustiveness
check — a kind without an explicit case lands on the runtime "unknown upstream
kind" error belt while `tsc` stays green.

Multi-hop QVD chains (`db → staging.qvd → fact.qvd`) are auto-suggested into
the registry by the lineage walker — see [`./lineage.md`](./lineage.md)
§ "QVD lineage discovery".

**Retargeting (on-prem ⇄ Fabric).** Registry entries on SQL-endpoint kinds
(`sql_server`, `fabric_warehouse`, `postgres`, `mysql`) can be moved between
platforms as a first-class action instead of a raw config edit. The admin UI's
per-row **Retarget** dialog keeps schema/table/query fixed, takes the new
endpoint + database/warehouse, and shows the REAL before/after M emitted by
the production emitter (`POST /api/admin/qvd-registry/:id/preview-retarget` —
never a hand-built approximation; emission failure is a 422, not a guessed
preview). A server-level move (`POST /api/admin/qvd-registry/bulk-retarget`)
follows the CSV-import dry-run → confirm shape, carries an optional
`databaseMap` for per-database renames (Fabric warehouse names rarely match
on-prem DB names), refuses to apply if any entry would become invalid, caps
at 200 entries, and writes a single `bulk_retarget` audit detail. A kind flip
through the plain `PUT` is stamped with a `retarget: {from, to}` audit detail
so platform moves are findable in audit review. Existing per-entry
affected-jobs / requeue flows pick up conversions that used the old binding.

**What "one-parameter re-point" means in the PBIX.** A registry-bound
`fabric_warehouse` conversion emits two named parameters in the PBIX —
`P_<server-stem>_Server` and `P_<server-stem>_<db-stem>_Database` — both
marked `IsParameterQuery=true` (required). Every query table that reads from
that warehouse references these parameters instead of inline literals. In Power
BI Desktop the analyst edits only those two parameter values (Transform data →
Manage parameters) to point the whole report at a different Fabric endpoint
or warehouse. This is verified end-to-end on the dev server: a synthetic QVW
with a `FROM [lib://DW/VizShiftFabricProof.qvd] (qvd)` load, a matching
`fabric_warehouse` registry entry, a completed conversion, and inspection of the
extracted PBIX `DataModelSchema` all confirm two `IsParameterQuery=true` required
parameters (`P_<stem>_Server`, `P_<stem>_<db-stem>_Database`) and a table M of the
form `Sql.Database(#"P_..._Server", #"P_..._Database")` with the Entra comment
headers — no inline literals anywhere (re-confirmed 2026-08-20). The
`conversionReport.mFidelity.dataSources` entry records `registryBound: true`,
`upstreamKind: "fabric_warehouse"`, `server`, `database`, and both `parameterNames`.
Opening the PBIX in Power BI Desktop and performing a live refresh against a
real Fabric workspace is deferred to the first pilot with tenant access (requires
Fabric workspace SQL endpoint, an Entra service principal with Workspace Viewer
access, and Fabric API access enabled in the tenant admin portal).

**Deployment manifest.** `shared/deploymentManifest.ts` builds the
per-source gateway handoff (on-prem gateway required vs cloud/Entra vs file
paths, exact gateway data-source match strings, DSN/TNS prerequisites,
shared parameter names, privacy-level note) strictly from
`ConversionReport.mFidelity.dataSources[]` — the analyzer now records each
registry-bound source's real upstream identity (`upstreamKind`, `server`,
`database`, `dsn`, `tnsName`, `registryBound`) plus every real emission's
`parameterNames`. Reports stamped before this capture degrade honestly: the
manifest labels the gap and tells the admin to re-run the conversion, never
guessing connection strings. Rendered in the conversion report's Data
Sources tab (deployment handoff card + Markdown download, client-side).

### Incremental refresh policies (Task #132)

The detector at `server/services/modelDecisions.ts:detectIncrementalRefreshCandidates` flags large fact tables with a date column as candidates. Until Task #132 the candidates only surfaced as advisory rationale on the conversion report — the writer never emitted the TOM `refreshPolicy` Power BI Desktop expects, so confirming a candidate had no effect on the output PBIX. Task #132 closes that loop.

The flow:

1. **Per-org default policy.** Admins set `{historyYears, incrementalDays}` (default 5y / 30d) on the `/admin/incremental-refresh` page (backed by `/api/admin/incremental-refresh-defaults`). Stored encrypted in `app_settings` (`incrementalRefresh.defaultPolicy`); admin edits emit `incremental_refresh_defaults_{updated,cleared}` audit rows (added to `audit_logs_action_chk` via migration `0032`). The worker calls `loadIncrementalRefreshDefaults()` BEFORE `analyzeModelExtensions()` and threads the policy in via `options.incrementalRefreshDefaults`, so every detected candidate's `recommendedWindow` (and the analyst's confirmation form pre-fill) reflects the org default. Failure to load defaults is non-fatal — the detector falls back to the built-in 5y/30d (aligned with the platform default).
2. **Per-job confirmation.** Analysts confirm each candidate from the conversion report dialog. The PUT lands at `/api/jobs/:id/incremental-refresh-decisions` (analyst+, hard-capped at 200 rows) and merges `incrementalRefreshDecisions: { [tableName]: { confirmed, dateColumn, historyYears, incrementalDays } }` onto `conversionReport`.
3. **Emission.** `generatePBIXFile` (`server/conversion.ts`) checks `report.incrementalRefreshDecisions[tableName]` for each table — if `confirmed`, it:
   - Calls `wrapPartitionForIncrementalRefresh(partitionM, dateColumn, registry)` (new export in `powerQueryEmitter.ts`) which registers `RangeStart`/`RangeEnd` as `kind: "datetime"` parameters and splices a final step `RangeFiltered = Table.SelectRows(<lastStep>, each [#"<DateColumn>"] >= RangeStart and [#"<DateColumn>"] < RangeEnd)` before `in`. Date-column quotes are escaped (`"` → `""`) inside the `[#"..."]` reference.
   - Captures the **pre-wrap** M body as `refreshPolicy.sourceExpression` so Power BI Desktop / the XMLA endpoint can re-derive partitions at refresh time.
   - Stamps `IrTable.refreshPolicy = { policyType: "basic", rollingWindowGranularity: "year", rollingWindowPeriods: <historyYears>, incrementalGranularity: "day", incrementalPeriods: <incrementalDays>, sourceExpression: <baseM> }` onto the table.
4. **Writers.** Both PBIX writers serialize `refreshPolicy` verbatim. `legacyWriter.emitTable` includes the field when present; `pbiToolsWriter` is a type-only passthrough (it streams the IR JSON to the sidecar unchanged). The two `RangeStart`/`RangeEnd` Parameters land in `model.expressions` with `Type="DateTime"` + `#datetime(yyyy, m, d, 0, 0, 0)` literal defaults — the exact shape Power BI Desktop's policy validator requires before enabling incremental refresh on the table.

UI: `client/src/components/ConversionReport.tsx` renders an editable per-candidate row with date-column / history-years / incremental-days inputs and a **Confirm incremental refresh** button. Confirmed rows show a green badge and become read-only until the analyst clicks **Edit**.

Tests: `powerQueryEmitter.incremental.test.ts` (RangeStart/RangeEnd registration + DateTime rendering + wrap splicing + quote escaping), `legacyWriter.refreshPolicy.test.ts` (TOM passthrough + omission when absent), `incrementalRefreshSettings.test.ts` (encrypted round-trip, corrupt-payload fallback, schema bounds), `incrementalRefresh.test.ts` (admin RBAC + audit + per-job 404/RBAC/merge/validation).

### Storage mode: DirectQuery + Composite (Task #133)

Until Task #133 every emitted PBIX shipped with `partition.mode = "import"`, regardless of source kind or row count. Operators migrating large SQL Server / Oracle facts had to hand-edit the published model in Power BI Desktop to flip the table to DirectQuery — error-prone and easy to forget. Task #133 puts the choice into the conversion report itself.

The flow:

1. **Recommendation.** `server/services/storageModeRecommendations.ts` walks the parsed `ParsedLoadStatement[]` and emits a per-table `{recommendedMode, sourceKind, recordCount, reasonCode, rationale, foldingWarnings}` tuple. Policy: `import` for unknown row counts (`reason:no_row_count`), non-foldable sources (`reason:source_not_foldable`, e.g. QVD / inline / file-based), and `< 1M` rows; `dual` (Composite) for `1M–10M` rows on SQL Server / Oracle (`reason:row_count_in_composite_band`); `direct_query` for `> 10M` rows on the same eligible kinds (`reason:row_count_above_dq_floor`). Thresholds (`importCeiling: 1_000_000`, `dqFloor: 10_000_000`) are tunable per-call; the per-org override is a follow-up. The folding pre-flight (`detectFoldingWarnings`) flags computed projections (`EXPR AS field`) and Qlik-specific WHERE functions (`Peek`, `Previous`, `RangeSum`, `Aggr`) — these don't fold to SQL and the analyst must either rewrite them as a database view or keep the table in Import mode.
2. **Worker stamping.** `server/worker/processor.ts` calls `recommendStorageModes(stmts, { recordCounts: { [primaryTable]: parseResult.recordCount } })` after `analyzeModelExtensions` and stamps the result onto `conversionReport.storageModeRecommendations`. Sibling tables get `null` row count and default to Import per policy. Failure here is non-fatal — the analyst can still ship the PBIX in default Import.
3. **Per-job confirmation.** Analysts pick a mode per table from the conversion report dialog. The PUT lands at `/api/jobs/:id/storage-mode-decisions` (analyst+, hard-capped at 200 rows) and **replaces** (not merges) `conversionReport.storageModeDecisions`. The route refuses any DirectQuery / Composite choice on a `source_not_foldable` table (defense in depth on top of the UI's disabled radios) AND refuses DQ / Composite on a table with non-empty `foldingWarnings` unless the analyst explicitly opts in via `acknowledgeFoldingWarnings: { [tableName]: true }`. Acknowledgements are mirrored into the `storage_mode_decisions_updated` audit row's `details.acknowledgedFoldingWarnings` so the forensic trail captures who accepted the perf risk (added to `audit_logs_action_chk` via migration `0033`).
4. **Emission.** `generatePBIXFile` runs a per-table decision pass BEFORE the incremental-refresh wrap so the chosen mode applies whether or not the table is also wrapped for IR. For each table whose name appears in `report.storageModeDecisions`, every partition's `mode` is overwritten via `storageModeToTomPartitionMode` (`import` / `directQuery` / `dual`). Mixed modes within a single table are not supported by Power BI Desktop, so the pass stamps every partition uniformly. **Emission guardrail**: a `directQuery` / `dual` decision is auto-downgraded to `import` if the partition's actual M body isn't anchored at a foldable connector (`Sql.Database(...)` / `Oracle.Database(...)`). The route layer vets the source kind from the load-script parser, but the emitter could still fall back to a CSV / Excel / JSON shape; downgrading is strictly safer than emitting an unloadable PBIX.
5. **Writers.** Both PBIX writers honor `partition.mode` verbatim (no writer change needed — the IR's `IrPartition.mode` was already a `"import" | "directQuery" | "dual"` discriminator).

UI: `StorageModeDecisionList` in `client/src/components/ConversionReport.tsx` renders a per-table row with three mode radios; the chosen mode shows as a "Mode chosen: DirectQuery (folding-checked)" badge and any folding warnings surface as an amber list when DirectQuery / Composite is selected. The DirectQuery / Composite radios are disabled for `source_not_foldable` tables. For tables with non-empty `foldingWarnings`, the analyst sees an "I accept the perf risk" checkbox below the warning list — the save is held until the box is ticked, then the PUT payload includes `acknowledgeFoldingWarnings: { [table]: true }` to satisfy the route's enforcement contract.

Tests: `storageModeRecommendations.test.ts` (8 — recommender thresholds + folding pre-flight + TOM mapper), `storageMode.test.ts` (route — 8: 404 / garbage / non-foldable rejection / unknown table / happy-path persist + audit / 200-row cap / folding-warnings unacknowledged-rejected / folding-warnings acknowledged-passed + audit), and `server/conversion.storageMode.test.ts` (4 — golden E2E asserting `partition.mode === "directQuery" | "dual" | "import"` in the emitted DataModelSchema for SQL Server load + auto-downgrade to `import` for CSV load when DQ requested).

**Trade-off**: per-table record counts only cover the primary QVD today (one authoritative number per upload). Sibling tables surface as `recordCount: null` and the recommender refuses to upgrade them past Import. Surfacing per-table counts for sibling load-script tables (e.g. via a sample probe) is a follow-up.

### Test coverage

- `server/services/loadStatementParser.test.ts` — 24 tests (statement
  splitting, comment stripping, field-list parsing, AS/cast inference,
  source classification per connector, unparseable shapes).
- `server/services/powerQueryEmitter.test.ts` — 14 tests (each connector's
  M head, parameter dedup across multiple LOADs, WHERE-clause preservation,
  placeholder provenance, `renderParameterExpressions` shape).
- `server/conversion.test.ts` — 4 new integration tests that build a real
  PBIX and assert `Sql.Database`/`Csv.Document` in the partition expression
  + Parameters in `DataModelSchema.model.expressions` + the no-script
  fallback path.

## Visual translation (Task #24)

VizShift now auto-converts Qlik chart objects into Power BI visuals so
the generated PBIX opens in Desktop with a recognizable layout, not an
empty page.

### Pipeline

```
QVF zip ──► tryParseQvfSheetsFromZip()  ──► ParsedQlikSheet[]
                                                    │
                                                    ▼
                                      translateVisuals({sheets, tableName})
                                                    │
                                ┌───────────────────┼────────────────────┐
                                ▼                   ▼                    ▼
                       getVisualMapping()    buildReportLayout()   outcomesToVisualMappingInserts()
                       (Qlik type ─► PBI)    (Report/Layout JSON)  (visual_mappings rows)
```

### Chart-type mapping

| Qlik chart type | Power BI visual | Notes |
|---|---|---|
| `bar_chart` (column) | `clusteredColumnChart` | Default Qlik orientation |
| `bar_chart` (bar) | `clusteredBarChart` | `orientation: "horizontal"` |
| `bar_chart` (stacked) | `stackedColumnChart` | `barGrouping: "stacked"` |
| `line_chart` | `lineChart` | |
| `line_chart` (area) | `areaChart` | `chartType` includes "area" |
| `combo_chart` | `lineStackedColumnComboChart` | Y + Y2 measures |
| `pie_chart` | `pieChart` | |
| `pie_chart` (donut) | `donutChart` | `innerRadius > 0` or `showAsDonut` |
| `scatter_chart` | `scatterChart` | X / Y / Size measure roles |
| `treemap` | `treemap` | Group / Details / Values |
| `straight_table` | `table` | Dims + measures pour into Values |
| `pivot_table` | `matrix` | Rows / Columns / Values |
| `kpi` | `card` | Single Values measure |
| `gauge` | `gauge` | Y + optional Min/Max/Target |
| `text_object` | `textbox` | Body preserved verbatim |
| `list_box` / `filter_pane` | `slicer` | Field role |
| `map` (point, Azure / built-in) | `azureMap` | Lat/Lon/Size; multi-layer maps stack one visual per Qlik layer. Default when no ArcGIS marker is present. **Task #134** — first-class, no V2 flag required. |
| `map` (area / region, Azure / built-in) | `filledMap` | Geo-field bound (WKT preferred over geoField); emitter swaps from `azureMap` when `mapMeta.mapType === "area"`. **Task #134** |
| `map` (point or area, ArcGIS) | `arcgisMap` | Detected when `mapMeta.provider === "arcgis"` — the parser sets this from the Qlik object's `provider` / `mapProvider` props or from an `arcgis`/`esri` marker on the rawType / extension reference (e.g. `qlik-sense-extension-arcgis-...`). Single Power BI ArcGIS Maps visual per layer; role bindings match the layer kind (point → Latitude/Longitude/Size, area → Location/Color). Falls back to `azureMap`/`filledMap` when no ArcGIS signal is present, because ArcGIS Maps for Power BI is a separately licensed bundle that not every PBI tenant has enabled. **Task #134** |
| `waterfall` | `waterfallChart` | Native PBI visual; dim 0 → Category, dim 1 → Breakdown (optional), measure 0 → Y. Confidence is penalized 15 pts when no Breakdown dim is present (`waterfall_missing_breakdown_dim`). **Task #134** |
| `histogram` | `clusteredColumnChart` | Power BI has no native histogram and DAX has no native binning; the emitter stamps a `objects.general.qlikHistogramBin` annotation carrying the parsed `binWidth` / `binCount` so the analyst can recreate the binning rule via a Power Query group-by-bin step. Confidence is penalized 15 pts when no `binWidth` is parsed (`histogram_missing_bin_width_manual_binning_required`). **Task #134** |

Genuine out-of-scope types still emit a placeholder `textbox` with
"Manual rebuild required" copy + the original Qlik chart type:
`boxplot`, `distribution_plot`, and (Task #134) two
**explicitly never-automatable** types:

| Qlik chart type | Reason code | Why it can't be automated |
|---|---|---|
| `mekko_chart` | `never_automatable_no_powerbi_native_equivalent_rebuild_as_stacked_bar` | Power BI has no native marimekko / mekko visual. The closest first-party fallback is a stacked bar chart, but the variable-width-column semantics that make a mekko useful (each column's width is a second measure) cannot be expressed in any built-in PBI visual. Operators should rebuild as a stacked bar and accept the loss of the second-measure encoding, or import a paid AppSource custom visual. |
| `custom_extension` | `never_automatable_qlik_extension_is_js_bundle_rebuild_as_custom_visual` | Qlik custom extensions are arbitrary JavaScript bundles — there is no source code in the QVF beyond the `qlik-sense-extension-*` reference. Any "translation" would be guessing at the extension's intended visual semantics. Operators rebuild as a Power BI custom visual (TypeScript + D3) using the Qlik extension's source as the spec. |

`container` and `button` are translated by the V2 pipeline
(`PBIX_VISUALS_V2`) — see V2_OVERRIDES in `visualMappingSpec.ts`.

### Outcome record

Each visual produces a `VisualTranslationOutcome` stamped onto
`conversionReport.visualSummary.outcomes[]`:

```ts
{
  qlikObjectId, sheetName, title,
  qlikChartType, powerbiVisualType,
  status: "translated" | "placeholder",
  confidence: 0-100,         // baseConfidence minus binding penalties
  reason?: string,           // stable code when placeholder
  notes: string[],           // e.g. "no_measures_bound"
  dimensionCount, measureCount,
}
```

Per-visual rows are also persisted to `visual_mappings` via
`storage.createVisualMapping`, so the catalogue UI (Task #25) can show
which Power BI visual every Qlik chart became, with confidence + notes.

### Files

- `server/services/visualMappingSpec.ts` — Qlik→PBI mapping table + role bindings
- `server/services/qlikObjectParser.ts` — QVF zip → `ParsedQlikSheet[]`
- `server/services/reportLayoutEmitter.ts` — `Report/Layout` JSON builder
- `server/services/visualTranslator.ts` — orchestrator + `outcomesToVisualMappingInserts`

## Manual rewrite playbook

Task #296. This is the canonical rewrite guide that every
`*_load_unsupported` manual-review block and reason label points at. Each
entry covers one Qlik construct the engine deliberately does **not**
auto-translate: what Qlik does, why no safe Power Query/DAX equivalent can
be emitted mechanically, and the concrete rebuild recipe an analyst should
follow. The emitter ships an abbreviated version of each recipe inline in
the generated M comments (`PREFIX_GUIDANCE` in
`server/services/powerQueryEmitter.ts`); this section is the full text.

Honesty rule (docs/honesty-policy.md): each of these constructs used to be
either silently dropped from the statement list (paren-arg prefixes) or
mis-translated as a plain load (paren-less `GENERIC LOAD`). As of Task #296
they always surface as explicit per-statement `manual_review` findings with
the original Qlik statement preserved as provenance comments — never a
silent gap.

### INTERVALMATCH LOAD (`intervalmatch_load_unsupported`)

**Qlik semantics.** `IntervalMatch(Value) LOAD Start, End …` (usually under
an `INNER JOIN` qualifier) joins each discrete value to *every* interval
that contains it — a range join. The extended form
`IntervalMatch(Value, Key1, Key2)` adds equality key terms.

**Why not auto-translated.** Power Query merges (`Table.NestedJoin` /
`Table.Join`) are equality-only; there is no range-predicate join. A
mechanical translation would need a cross-join whose cardinality the engine
cannot bound safely (values × intervals can explode), so the decision —
Power Query vs DAX, and whether the data volume tolerates a cross-join —
belongs to the analyst.

**Rebuild recipe.**
1. *Power Query inequality merge*: add the interval table as a nested cell
   on every value row (`Table.AddColumn(Values, "I", each Intervals)`),
   expand it (`Table.ExpandTableColumn`), then filter
   `Table.SelectRows(each [Value] >= [Start] and [Value] <= [End])`.
   For the extended keyed form, add the key equality terms to the same
   `SelectRows` predicate (or pre-filter the nested table per row).
2. *DAX bridge table*: `FILTER(CROSSJOIN(Values, Intervals), Values[V] >=
   Intervals[Start] && Values[V] <= Intervals[End])` as a calculated table,
   related to both sides — or skip materialization and apply the same
   `FILTER` inside the affected measures.

Prefer (1) when the product of the two tables is small enough to evaluate
at refresh time; prefer (2) when intervals change rarely and you want the
join visible in the model.

### GENERIC LOAD (`generic_load_unsupported`)

**Qlik semantics.** `GENERIC LOAD Key, Attribute, Value …` pivots a long
key/attribute/value table into one two-column table **per attribute**
(each named `<table>.<attribute>`), auto-associated by key.

**Why not auto-translated.** The output is N dynamically-named tables whose
count and names depend on the *data*, not the script. The engine cannot
know the attribute domain at conversion time, and Power BI models want
explicitly declared tables.

**Rebuild recipe.** Either:
1. One query per attribute: `Table.SelectRows(Source, each [Attribute] =
   "X")` then `Table.Pivot` (or just remove the Attribute column and rename
   Value → X). Repeat per attribute you actually need — most models only
   use a handful.
2. Single wide query: `Table.Pivot(Source,
   List.Distinct(Source[Attribute]), "Attribute", "Value")` — valid when
   all attribute values share a type and a single wide table fits the
   model better than the Qlik-style generic split.

### HIERARCHY LOAD (`hierarchy_load_unsupported`)

**Qlik semantics.** `HIERARCHY(NodeId, ParentId, NodeName, …) LOAD …`
expands an adjacent-nodes (parent/child) table into one column per depth
level plus path columns.

**Why not auto-translated.** The expansion depth is data-dependent, and
Power BI's idiomatic equivalent lives in DAX (parent-child functions), not
Power Query — emitting a recursive M expansion would produce a
hard-to-maintain query that fights the platform's native pattern.

**Rebuild recipe.** Load the raw adjacent-nodes table unchanged, then add
DAX calculated columns:
```dax
Path    = PATH(Node[NodeId], Node[ParentId])
Level1  = PATHITEM([Path], 1)   -- one column per expected depth
LevelN  = PATHITEM([Path], N)
Depth   = PATHLENGTH([Path])
```
Build the visual hierarchy from `Level1..LevelN`. Ragged-hierarchy
display (hiding blank deeper levels) is a visual-level setting.

### HIERARCHYBELONGSTO LOAD (`hierarchybelongsto_load_unsupported`)

**Qlik semantics.** Expands an adjacent-nodes table into an **ancestor
bridge**: one row for every (node, ancestor) pair including self —
Qlik apps use it to select a subtree by picking any ancestor.

**Why not auto-translated.** Same data-dependent recursion as HIERARCHY,
plus the output is a bridge table whose role (many-to-many subtree
filtering) requires modeling decisions (relationship direction,
cross-filter behavior) the engine must not guess.

**Rebuild recipe.**
1. *DAX*: on the base table compute `Path = PATH(...)`, then generate the
   bridge as a calculated table — `GENERATE(Node, SELECTCOLUMNS(FILTER(
   Node2, PATHCONTAINS(Node[Path], Node2[NodeId])), "AncestorId",
   Node2[NodeId]))` (names adjusted) — and relate bridge→node with the
   filter direction your subtree-selection UX needs.
2. *Power Query*: recursive self-merge via `List.Generate` over parent
   hops until fixpoint — workable, but harder to maintain than the DAX
   route; use only when the bridge must exist at refresh time.

### CROSSTABLE LOAD (`crosstable_load_unsupported`)

**Qlik semantics.** `CrossTable(AttrName, ValueName, N) LOAD …` unpivots
every column after the first N qualifier columns into (attribute, value)
rows.

**Why not auto-translated.** This one *has* a first-class Power Query
equivalent, but binding it mechanically requires knowing which loaded
columns are qualifiers vs attribute columns **after** expression aliasing
and `*` expansion — guessing wrong silently corrupts the unpivot. The
recipe is trivial for a human with the real column list in front of them.

**Rebuild recipe.**
```powerquery
Table.UnpivotOtherColumns(Source, {"Qualifier1", …, "QualifierN"},
                          "Attribute", "Value")
```
`N` (the qualifier-column count) is the third `CrossTable()` argument,
default 1. Keep those N columns fixed and unpivot the rest. Rename
`Attribute`/`Value` to the names given in the Qlik prefix arguments.

### INLINE LOAD (auto-translated — `inline_table_literal`)

Not a manual-review case: since Task #296 a **well-formed** `LOAD * INLINE
[…]` converts to real M — the literal's own header and rows become
`Table.FromRows` with the exact values (fidelity `real`). Values import as
text (Qlik INLINE carries no type declarations); add
`Table.TransformColumnTypes` for numeric/date columns. A **malformed**
literal (a data row wider than the header) still emits an explicit
placeholder with reason `inline_table_unsupported` naming the offending
row — fix the literal in Qlik or hand-build the `#table`.

### Deliberate refusals elsewhere in the engine

For the same honesty reasons, these are flagged rather than guessed
(unchanged by Task #296, listed here for one-stop reference):

- **BINARY LOAD** (`binary_load_manual_review` /
  `binary_load_unsupported`) — Power BI has no model-level import;
  migrate the upstream app first or re-bind the tables to their
  underlying sources (see the emitter's inline guidance).
- **Advanced Set Analysis** — `P()`/`E()`, alternate-state references,
  set algebra operators, and wildcard searches are emitted best-effort
  and flagged `requiresManualReview` by the DAX translator; the emitted
  DAX must be verified by an analyst.
- **Section Access fact-anchored RLS** — when a REDUCTION field has no
  dimension relationship the RLS filter anchors on the fact table and a
  per-role warning directs the operator to verify filter propagation
  (see threat_model.md § Information Disclosure).
