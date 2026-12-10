# VizShift Capability Audit

**Date:** 2026-08-23
**Method:** Every answer below was verified by reading executable code in this repository (file + symbol cited). Documentation, UI copy, class names, config keys, and docstrings were **not** accepted as evidence. `SHIPPING` = implemented and exercised by tests or a working runtime path. `PARTIAL` = implemented with real limits, gaps, or unproven edges (the gap is stated). `NOT PRESENT` = no executable evidence found. Anything the deck asserts must trace to a row here; the closing section lists claims the deck must not make.

---

## Data movement

### Q1. Does the code move data from a source into Microsoft Fabric / OneLake? Which modules, via what mechanism?

**Status:** PARTIAL (fully implemented and end-to-end tested against a stub; not yet executed against a live Fabric tenant, and one manual binding step is required)

**Evidence:**
- `server/services/fabricApi.ts` — Fabric REST API client: creates a **Data Factory Copy job item** in the customer workspace, runs it on demand, and polls the job instance to completion. Long-running-operation redirects are gated by `isTrustedFabricUrl` (fail-closed SSRF allowlist); throttling retries honor `Retry-After`.
- `server/services/fabricMovementStore.ts` — `movementConfigSchema` (workspace + lakehouse), AES-encrypted Entra service-principal movement credential (summary-only reads), per-mapping `fabric_movement_items` with lease claim/takeover and versioned compare-and-swap (`casPatchMovementState`) so multiple replicas can't double-run.
- `server/services/fabricMovementRuntime.ts` — run-keyed arrival verification: a verdict is bound to the exact `jobInstanceId` that produced it.
- `shared/fabricMovement.ts` — `MINIMAL_COPY_JOB_CONTENT`, `movementSupportFor` (per-source support verdicts), `compareLandedColumns`.
- `server/routes/fabricMovement.ts` — admin API with data-classification/PHI acknowledgment gate ahead of any Fabric side effect.

**Mechanism:** VizShift does not stream bytes itself. It orchestrates **Microsoft's own copy engine** via the Fabric REST API: create Copy job → operator binds source/destination once in the Fabric UI → VizShift runs the job on demand, polls it, then independently verifies arrival by querying the Lakehouse SQL endpoint (Q20). Not a notebook, not a direct OneLake write.

**Caveat:**
1. The Copy job VizShift creates is deliberately **minimal (zero activities)**; source→destination binding is a one-time manual step in the Fabric UI per mapping. The `getDefinition` read-back can prove the job is "still minimal" vs. "changed" — it can never prove "correctly bound."
2. **No live-tenant run is evidenced in this repository.** Every recorded end-to-end run used the dev/e2e stub (`FABRIC_API_TEST_BASE`, positively allowlisted to non-deploy environments). Live Entra SP sign-in against a real Fabric tenant is a pilot step, tracked as an open task.
3. Movement is blocked until a data-classification/PHI acknowledgment is recorded; the policy is re-checked before each Fabric side effect.

### Q2. What write format does it produce — Delta, Parquet, CSV, SQL tables?

**Status:** PARTIAL (format is owned by Fabric, not by this code; code proves SQL-queryable tables only)

**Evidence:** `server/services/fabricSqlCount.ts` — after a run, VizShift executes a real `SELECT COUNT_BIG(*)` and a parameterized `INFORMATION_SCHEMA.COLUMNS` query against the **Lakehouse SQL analytics endpoint** (TDS via tedious, TLS not skippable, Entra token auth). That proves the landed object is a queryable Lakehouse table.

**Caveat:** The write format is decided by the Copy job's destination configuration inside Fabric, not by VizShift. Delta is Microsoft's documented Lakehouse table format, but **nothing in this repo writes or verifies Delta** — the deck must say "lands as Lakehouse tables, queryable via the SQL endpoint," not "writes Delta." Append-vs-overwrite is likewise owned by Fabric's destination config; VizShift only raises a heuristic warning when a landed count is an exact multiple of the expected count (`countMultipleOf`, `shared/fabricMovement.ts`).

### Q3. What is the write target — Lakehouse, Warehouse, SQL endpoint, or local path?

**Status:** PARTIAL (the only target the code supports is a Fabric **Lakehouse**; the actually-bound destination inside the Copy job cannot be read back)

**Evidence:** `movementConfigSchema` in `server/services/fabricMovementStore.ts` accepts a workspace ID and a **lakehouse** ID — there is no warehouse field. Arrival verification reads through the Lakehouse SQL analytics endpoint (`server/services/fabricSqlCount.ts`). `movementSupportFor("fabric_warehouse")` in `shared/fabricMovement.ts` returns `not_applicable` ("already in Fabric").

**Caveat:** `lakehouseId` is optional in the config schema, and because destination binding lives inside the Copy job (manual, not readable back — Q1), code cannot prove where a given run landed except through the SQL-endpoint arrival check against the configured Lakehouse. Fabric **Warehouse** appears in the codebase only as an *upstream / re-point* kind: converted reports can be re-pointed at Warehouse tables via a registry mapping edit (`registerUpstream` fabric_warehouse case, `server/services/powerQueryEmitter.ts` — "Editing this one value re-points every warehouse table"). It is not a movement landing destination today. Note: `docs/pilot-brief-data-layer.md` §7 and the landing workbook's own note copy (`server/routes/landingRequirements-pure.ts`) previously said "Fabric Warehouse" for this landing target; both now say Lakehouse.

### Q4. Which source connectors exist, and what state is each in?

**Status:** PARTIAL (two distinct layers; per-source states below)

Two layers must not be conflated:
- **Movement into Fabric** — VizShift implements no connector drivers; it classifies each source against **Microsoft's documented Copy-job connector list** (`movementSupportFor`, `shared/fabricMovement.ts`; doc-basis URLs re-verified 2026-08-23): `sql_server`, `postgres`, `mysql`, `oracle`, `odbc`, `parquet`, `csv`, `rest` = supported; unknown kinds fail closed to unsupported; on-prem kinds carry a `required_if_onprem` gateway note.
- **VizShift's own live connection checks + conversion binding** (per source):

| Source | State | Evidence |
|---|---|---|
| On-prem SQL Server | SHIPPING | Live credentialed probe (`probeSqlServer`, `server/services/qvdRegistryDbProbe.ts`; TDS, TLS-first fail-closed); real M emission `Sql.Database`/`Value.NativeQuery` (`emitSqlDatabase`, `server/services/powerQueryEmitter.ts:566-594`); integration-tested against a real SQL Server (Docker). |
| Oracle | PARTIAL | Live credentialed probe (`probeOracle`, `server/services/qvdRegistryDbProbe.ts:861`; oracledb thin mode; TNS-only entries supported when a stored probe credential exists, else honestly `not_supported` — `server/services/qvdRegistryProbe.ts:395-430`); registry kind emits connector M (`powerQueryEmitter.ts:172`). No test run against a real Oracle server is recorded in this repo. |
| Postgres / MySQL | SHIPPING | Probes with full TLS matrix proven against real servers (`probePostgres`/`probeMysql`, `server/services/qvdRegistryDbProbe.ts`); real M emission. |
| REST APIs | PARTIAL | Reachability probe + conversion of **JSON feeds with offset/page-number pagination** into real `List.Generate` M (`server/services/powerQueryEmitter.ts` REST path). Cursor/next-link/token pagination, auth flows, request bodies, and CSV-over-REST are **flagged for manual review, fail-closed** — never guessed. Header *names* are stored for guidance; header values are never stored. |
| SaaS connectors (Salesforce, Workday, etc.) | NOT PRESENT | No SaaS-specific connector code exists. |
| Flat files (CSV / Parquet / folder) | SHIPPING (conversion binding) | Real M emission for file kinds; gateway classification per path (`classifyFilePath`, `shared/deploymentManifest.ts`). Movement of file content is classified per Microsoft's list like any other source. |
| Fabric Warehouse (as upstream) | SHIPPING (re-point only) | TDS alias kind, Entra-SP-probeable (`probeFabricWarehouse`, `server/services/qvdRegistryDbProbe.ts`). |

### Q5. Is there any on-premises data gateway handling?

**Status:** PARTIAL (classification + operator guidance; no programmatic gateway management)

**Evidence:** `shared/deploymentManifest.ts` — `GatewayRequirement = "required" | "not_required" | "depends"` (line 31); per-kind classification in `KIND_INFO` (146-238); file-path classification `classifyFilePath` (399-419); the deployment manifest renders a gateway-needed statement plus setup guidance (credentials, per-database driver prerequisites on the gateway machine, privacy levels, the fact that File sources refresh under the gateway's *saved* Windows account — behavior re-verified against Microsoft docs 2026-08). `movementSupportFor` carries `required_if_onprem` notes for movement.

**Caveat:** There is no gateway API client — VizShift does not provision, bind, or administer a gateway. It tells the operator whether one is needed and how to set it up.

### Q6. Is refresh scheduling or incremental refresh implemented, or is loading one-shot?

**Status:** Incremental refresh SHIPPING (gated on operator confirmation); refresh *scheduling* NOT PRESENT

**Evidence (incremental refresh):** `server/services/powerQueryEmitter.ts:2434-2499` registers `RangeStart`/`RangeEnd` datetime parameters and wraps partition M in `Table.SelectRows`; the deciding pass `server/conversion.ts:1327-1383` requires an operator-**confirmed** decision (`incrementalRefreshDecisions[table].confirmed`) plus a date column plus usable partition M, then writes a full `refreshPolicy` (rolling-window years, incremental days, source expression); serialized into the PBIX model by `server/services/pbix/writers/legacyWriter.ts:77-88,91-103`. So the generated model carries a real incremental-refresh policy — parameters *and* policy — when a decision is confirmed; otherwise neither.

**Evidence (scheduling absent):** No Power BI/Fabric refresh-API call exists anywhere. `server/services/scriptAnalyzer.ts:2267+, 2366-2367` only emit recommendation text (including a sample REST call — sample text, not an invocation). Fabric movement runs are operator-triggered on-demand. Qlik reload-schedule import does not exist: `assessFreshnessForMapping` (`server/services/fabricMovementRuntime.ts`) passes cadence `null` unconditionally, so landing freshness reads stale-or-unknown. (Scheduled *conversions* exist — `/api/scheduled-conversions`, `server/routes/admin.ts` — but that schedules conversion jobs, not data refreshes.)

---

## QVD handling

### Q7. How is a QVD read? Native parser or shell-out to Qlik? Entry point?

**Status:** SHIPPING (native TypeScript header parser) + PARTIAL (data extraction via a separately deployed sidecar)

**Evidence:** Entry point `parseQVDFile(buffer, sourceFileType?)`, `server/conversion.ts:541-546`. It locates `</QvdTableHeader>`, decodes the bounded prefix as UTF-8 XML (`fast-xml-parser`), and extracts table metadata, field headers, an optional embedded load script, and calculated expressions (`:558-669`). Field typing via `mapQVDFieldType` (`:698-757`) — Qlik content tags outrank the display `NumberFormat.Type`. **No shell-out to Qlik exists anywhere on the path**; Qlik app binaries are explicitly rejected as unsupported (`:517-522, 566-585`).

The in-process parser reads the **header only** (schema/metadata) — no symbol-table or data-page reader in TypeScript. QVD **data** extraction is delegated to an external materialization service called over HTTP (`server/services/qvdParquetSidecar.ts`; contract in `tools/qvd-parquet-sidecar/README.md`, which describes it as a .NET 8 service — **the service implementation is not in this repository**). Materialization is operator-driven, not automatic: admin endpoints record materialized Parquet per QVD basename and toggle the opt-in (`server/routes/qvdLineage.ts:256-321`; `server/services/qvdMaterializedRegistry.ts`, `qvd.materialized` map, opt-in default on); the emitter then consumes the recorded map during conversion (Q8).

**Caveat:** This repo contains only the sidecar's HTTP client and contract — the service itself is a separate deployment whose runtime behavior (including the .NET 8 claim) is contract-documented, not proven by code here. Encrypted QVDs are refused by contract (`encrypted_qvd_unsupported`). Without a deployed sidecar, QVD data is never read — only schema.

### Q8. What exactly does a QVD become at the end of the pipeline?

**Status:** SHIPPING

**Trace:** upload → `enqueueOrRun` (`server/routes/jobs.ts:562-590`) → worker parses (`server/worker/processor.ts:272-275` → `parseQVDFile`) → type mappings (`:299-305`) → partition M selection (`buildPartitionM`, `server/conversion.ts:1738-1787`) → `generatePBIXFile` → `writePbix` (`server/conversion.ts:945-962`; `server/services/pbix/writers/legacyWriter.ts:179-218,302-314`) → download `/api/download/:id` (`server/routes/jobs.ts:237-273`).

**Final artifact: a PBIX file — structurally validated, not yet Desktop-proven.** It contains `DataModelSchema` (tables, typed columns, translated DAX measures, relationships, optional incremental-refresh policy), `Report/Layout`, Settings/Metadata/Version/DiagramLayout. Writer selection (`writePbix`, `server/services/pbix/writers/index.ts`): default `auto` prefers an optional pbi-tools Windows sidecar and transparently falls back to the hand-rolled legacy writer; that sidecar is not yet implemented (`pbiToolsWriter.isAvailable()` returns false without its env vars), so the legacy writer is the de facto production path today. The repo's own evidence ledger marks "opens and refreshes in Power BI Desktop" as **not proven** (`docs/pilot-evidence.md`, honesty ledger; a draft verification task exists). The QVD's rows are **not embedded** in the PBIX. The QVD-backed table's Power Query partition is one of three things, decided in priority order by `emitQvdContents` (`server/services/powerQueryEmitter.ts:652-749`):
1. **Registry-bound real connector M** — the table re-points to the governed upstream source (SQL Server, Postgres, etc.) recorded in the QVD registry;
2. **`Parquet.Document(File.Contents(...))`** — when the sidecar has materialized that QVD to Parquet (fidelity `real`);
3. **A disclosed CSV-shaped placeholder** (fidelity `placeholder`) — when neither exists. Ambiguous registry matches deliberately fall to placeholder rather than guessing.

### Q9. Is a standalone QVD handled differently from a QVD referenced inside a load script?

**Status:** SHIPPING — both paths exist and deliberately converge

**Evidence:** Standalone QVD (no script): the worker synthesizes a QVD LOAD statement through the single shared `synthesizeQvdStatement` and feeds it to the same emitter (`server/conversion.ts:1770-1780`; `server/worker/processor.ts:770-820`). Script-referenced QVD: `parseLoadStatements` (`server/conversion.ts:1755-1763`) produces the statement from the script. Both then flow through the same `emitQvdContents` decision (Q8), so registry re-pointing, Parquet materialization, and placeholder disclosure behave identically.

### Q10. Is Qlik load-script transformation logic parsed and reproduced? Which constructs?

**Status:** PARTIAL — real M for the common core; disclosed manual-review stubs for the rest (nothing silently drops)

**Evidence:** Parser `server/services/loadStatementParser.ts`; emitter `server/services/powerQueryEmitter.ts`.

Reproduced as **real M**:
- SQL JOINs — parsed into `ParsedJoin` (`loadStatementParser.ts:77-87,113-116`), emitted through `Value.NativeQuery` preserving JOIN topology (`powerQueryEmitter.ts:566-594`)
- Field renames / AS, projection, casts (`assemble`, `powerQueryEmitter.ts:1790-1808`)
- RESIDENT loads — real query reference `#"<table>"` + projection/rename/cast/WHERE (`:985-1020`)
- MAPPING LOAD / ApplyMap — real underlying-source M + NestedJoin/Expand equivalent (`emitMappingHelper`, `:1023-1059`)
- PRECEDING LOAD pure renames — recursive fold to `Table.RenameColumns` (`emitPrecedingFolded`, `:1062-1110`)
- CONCATENATE — `Table.Combine` (`:518-524, 1700-1754`)
- INLINE — real `Table.FromRows` (`:1231-1250`)
- WHERE on connector/file loads — `translateWhereToM` with a three-valued-logic guard (a NULL field must never turn TRUE in M where Qlik/SQL said unknown); on SQL JOIN loads, WHERE is synthesized into the native SQL (`:569-584`)

**Manual-review** (one-row stub + guidance comment, fidelity demoted, listed in the report):
- BINARY loads (`emitBinaryManualReview`, `:1113-1145`)
- CROSSTABLE / INTERVALMATCH / GENERIC / HIERARCHY / HIERARCHYBELONGSTO (`emitTransformPrefixManualReview`, `:1148-1228`)
- Qlik join-prefixes attached to those unsupported transform loads
- Computed outer fields in preceding loads (preserved as TODO comments)
- Unsafe WHERE on RESIDENT; WHERE on REST feeds
- Implicit CONCATENATE target field-set resolution (annotated — Qlik's field-set matching has no M equivalent)

### Q11. Are data types explicitly mapped or inferred at load? Are rolling/incremental QVD sets detected?

**Status:** Types SHIPPING (explicit, two-stage); rolling-set detection NOT PRESENT

**Evidence:** Stage 1 `mapQVDFieldType` (`server/conversion.ts:721-757`) — content tags (`$date`, `$integer`, `$text`…) outrank the display format; validated against a real-world public QVD corpus at the parser level. Stage 2 `mapQlikTypeToPowerBI` (`server/worker/processor.ts:140-147`): INTEGER→Int64, REAL/DOUBLE/FIX→Double/Decimal, MONEY→Decimal, DATE/TIME/TIMESTAMP→DateTime, INTERVAL→Duration, TEXT/ASCII/HIDDEN→Text; M-level types via `getMQueryType` (`server/conversion.ts:1800-1809`). Exception: INLINE table values land as text and require explicit typing (`powerQueryEmitter.ts:1232-1235`).

**Rolling/monthly QVD file series are not detected.** The parser's scope explicitly excludes incremental wiring (`loadStatementParser.ts:27-29`); `RangeStart`/`RangeEnd` are generic partition parameters (`powerQueryEmitter.ts:2490-2493`), not file-series inference.

---

## Modeling and architecture

### Q12. Is there medallion layering — bronze/silver/gold — or flat tables?

**Status:** PARTIAL — a deliberate **bronze-only landing contract**; no silver/gold creation code exists

**Evidence:** `BRONZE_CONTRACT` and `deriveLandingTarget` in `server/routes/landingRequirements-pure.ts`: each source object lands **as-is** — same columns, same grain, one Lakehouse table per object. Target names derive only from real evidence (source table name / `dbo` default / file basename / none — never guessed); column expectations come only from parsed QVD headers; refresh evidence is the QVD copy timestamp or an explicit "unknown."

**Caveat:** Silver/gold curation is explicitly the customer team's work, by design. The re-point mechanism is how curated tables enter the picture later: editing one registry mapping re-points converted reports from bronze to silver/gold tables (`registerUpstream`, `server/services/powerQueryEmitter.ts`). The deck must present the medallion end-state as **VizShift lands verified bronze; the customer curates silver/gold; reports re-point via a registry edit** — not as automated medallion layering.

### Q13. Does the code generate a Power BI semantic model? What artifact?

**Status:** PARTIAL — a structurally validated PBIX with an embedded `DataModelSchema` JSON model; Power BI Desktop compatibility is not yet proven

**Evidence:** Hand-rolled writer `server/services/pbix/writers/legacyWriter.ts:179-218,302-314` emits `[Content_Types].xml`, `DataModelSchema` (tables/columns/partitions `:91-96`, translated measures `:91-103`, relationships `:123-146,204-216`, refresh policy `:77-88`), `Report/Layout`, Settings, Metadata, Version, DiagramLayout, optional theme. Measure translation begins at `server/conversion.ts:1003-1008`.

**Caveat:** Structural validation exists (writer output + PBIX schema self-checks), but no recorded evidence proves Power BI Desktop opens and refreshes the emitted model — the repo's own evidence ledger marks that "Not proven here" (`docs/pilot-evidence.md`), with a draft verification task open. A second writer path exists in code — `pbiToolsWriter` (`server/services/pbix/writers/pbiToolsWriter.ts`) posts the model IR to a Windows sidecar driving pbi-tools + Tabular Editor 2 — but that sidecar is not yet implemented, so it is a design seam, not a shipped capability; the statements here (including the missing `DataMashup` part) describe the legacy writer's actual output.

**NOT PRESENT:** TMDL output, PBIP output, XMLA-based model creation/import, Power BI REST dataset creation, and the `DataMashup` part. The only XMLA client in the repo evaluates measure values for fidelity comparison (`server/services/xmlaMeasureEvaluator.ts:12-35,161-186`) — it never creates artifacts.

### Q14. Is a star schema produced, or are source tables passed through as-is?

**Status:** NOT PRESENT (no dimensional redesign) — tables pass through; relationships are inferred

**Evidence:** Load-script tables are emitted 1:1 as model tables. Qlik associations become model relationships via `detectRelationships` (`server/services/relationshipDetector.ts:4-19,149-157,225+`; applied at `server/conversion.ts:1395-1417`). One narrow extension: a qualifying date column plus a time-intelligence measure materializes a marked DateTable and its relationship (`server/conversion.ts:1419-1444`).

**Caveat:** The deck may say "model with inferred relationships and an auto-materialized date table where needed" — never "star schema."

---

## Conversion layer

### Q15. Where is the Qlik-expression-to-DAX translation? Count the mapped functions and categories.

**Status:** SHIPPING

**Evidence:** `translateQlikToDAX` in `server/expressionTranslator.ts`; mapping object `QLIK_TO_DAX_FUNCTIONS` (lines 51-160) contains **90 mapping entries** (counted; includes aliases such as `avg`/`average` — entries, not unique DAX targets). Categories as grouped in the code: **Aggregation, Count variations, Text, Date, Math, Logical, Ranking, Financial.** Set analysis is additionally routed through `translateSimpleSetAnalysis` (`server/services/simpleSetAnalysis.ts`).

**Caveat:** The Date group includes start/end-of-period and `inmonth`/`inyear`/`inquarter` mappings; time-intelligence semantics are approximated and annotated rather than held in a distinct time-intel table.

### Q16. How is set analysis handled? What fraction of forms are supported?

**Status:** PARTIAL — **no supported-fraction number exists anywhere in the code; the deck must not state one**

**Evidence:** Canonical parser `parseSetAggregation` (`server/services/simpleSetAnalysis.ts:71`); canonical translator `translateSimpleSetAnalysis` (`:123`), called from `translateQlikToDAX` (`server/expressionTranslator.ts:336-380`) and the interactive path (`server/services/scriptAnalyzer.ts:337,447`).

Translated forms: `{$}` (current selections); `{1}` and `{1<...>}` (full set → `CALCULATE(agg, REMOVEFILTERS())` with a whitelisted aggregate wrapper); field clear `Field=`; single values (numeric/bare/quoted); multi-value lists → `IN`; comparison values `>=, <=, <>, >, <`; `$()` variable expansion → `@variable`; wildcard strings (`*x*`, `x*`, `*x`); dotted field names.

Explicitly **refused → forced manual rewrite** (fail-closed, surfaced in the report): `P()`/`E()` element functions, alternate states (`$0`/`$1`), bookmark references, additive/implicit modifiers (`+=` etc.), set algebra. Confidence scores (90/60/30; high threshold 85; `scoreSetAnalysisConversion`) are triage signals — **not** coverage percentages.

**Caveat:** One primary engine, but three pattern-dispatch sites still exist (a pattern-first loop in `server/services/conversionEngine.ts` plus two passes in `server/expressionTranslator.ts`); fidelity statements must hold across all three.

### Q17. Which Qlik visual types map to which Power BI visuals?

**Status:** SHIPPING — verbatim from `SUPPORTED` (`server/services/visualMappingSpec.ts:86-229`) + `V2_OVERRIDES` (`:248-265`):

| Qlik | Power BI |
|---|---|
| bar_chart:column | clusteredColumnChart |
| bar_chart:bar | clusteredBarChart |
| bar_chart:stacked | stackedColumnChart |
| bar_chart:default | clusteredColumnChart |
| line_chart:default | lineChart |
| line_chart:area | areaChart |
| combo_chart:default | lineStackedColumnComboChart |
| pie_chart:default | pieChart |
| pie_chart:donut | donutChart |
| scatter_chart:default | scatterChart |
| treemap:default | treemap |
| straight_table:default | table |
| pivot_table:default | matrix |
| kpi:default | card |
| gauge:default | gauge |
| text_object:default | textbox |
| list_box:default | slicer |
| filter_pane:default | slicer |
| map:default | azureMap (area maps → filledMap; ArcGIS provider → arcgisMap) |
| waterfall:default | waterfallChart |
| histogram:default | clusteredColumnChart |
| container:default (V2) | bookmarkNavigator |
| button:default (V2) | actionButton |

Unmapped types fall to a placeholder (`shape`, supported:false, confidence 0) with a manual-rebuild flag (`getVisualMapping`, `:320-330`). Explicitly unsupported with named reasons: boxplot, distribution_plot, mekko_chart, custom_extension.

### Q18. Is section access converted to RLS? Is object-level security handled?

**Status:** RLS SHIPPING; automatic OLS NOT PRESENT

**Evidence:** Parser `parseSectionAccessScript` (`server/services/sectionAccessParser.ts:234`) — `Section Access;` blocks, `LOAD … INLINE`, ADMIN/USERID/NTNAME/GROUP, data reductions, OMIT. Translator `server/services/sectionAccessTranslator.ts` (`translate`, `translateUser`/`translateGroup`/`translateNtName`, reduction branches, `translateMany`) emits RLS role DAX; results persist into the conversion report (`server/worker/processor.ts:705-728,873-874`).

**Caveat:** ADMIN rows produce a documented role but **no DAX** (workspace admin is out of scope). OMIT columns are captured as metadata with `FALSE()`/`manual_required` — object-level security cannot be expressed in DAX; the punch list turns OMIT into an explicit manual OLS work item (Tabular Editor / model metadata) (`server/routes/punchList-pure.ts:236-253`).

### Q19. Is there a measurable conversion coverage number — tests, benchmarks, a report generator?

**Status:** PARTIAL — a real per-app/estate **report generator** exists; **no benchmark and no universal number exists**; measured value-fidelity has never produced a number

**Evidence:** `buildFidelityReport` (`server/routes/fidelityReport-pure.ts:157+`) computes, per converted app, from live conversion outputs: expressions (faithful = high confidence; needs-review = medium/low; refused = must-rewrite), visuals (translated/placeholder + fallback measures), M-source table fidelity (real/placeholder/manual_review), RLS counts. `coverage()` (`:129-138`) = `floor(faithful/total*100)`, **capped at 99 whenever any non-faithful work remains**. Estate rollup over completed jobs plus CSV export: `summarizeEstate` (`:344-421`), `estateFidelityToCsv` (`:456-473`). Tests exercise the 100/99/null cases.

Separately, measured Qlik-vs-Power-BI **value** comparison machinery is fully implemented (`runMeasureFidelity`, `server/services/measureFidelityRunner.ts` — Qlik Engine evaluation vs. XMLA DAX evaluation, `compareMeasures` → matched/mismatched/errors + `dataMatchPct`, idempotent persisted samples and aggregates) but is config-gated (needs an XMLA endpoint + Qlik Engine URL) and **no real run is evidenced in this repository or its data**: until a run exists the latest aggregate is null and readiness reports "Heuristic estimate" (`server/services/readinessChecks.test.ts:455`).

**Caveat:** Any percentage shown to a customer must be described as "computed per converted app, at conversion time, by counting faithful vs. total items" — and no measured accuracy number can be quoted at all.

---

## Validation and operations

### Q20. Is there reconciliation logic — row counts, measure-value comparison, schema drift? What does it output?

**Status:** PARTIAL (three real mechanisms; one of them not yet exercised against real endpoints)

**Evidence:**
- **Row counts.** Generated `row_count` validation rules per fact table (`generateValidationRules`, `server/services/validationRuleGenerator.ts:8,135-153`; persisted results, `shared/schema.ts:400-421`). After Fabric movement, arrival verification runs a live `SELECT COUNT_BIG(*)` and compares landed columns vs. QVD-header expectations (`server/services/fabricMovementRuntime.ts:576-728`; `server/services/fabricSqlCount.ts`; `compareLandedColumns` with a fixed match/mismatch/not_checked reason vocabulary; verdicts are bound to the exact job run; exact-multiple counts raise an append warning).
- **Measure-value comparison.** Implemented end-to-end (Q19: runner, comparator, persisted samples/aggregates, worker/CLI/readiness invocation) — gated on configuration; **no real Qlik-vs-Power-BI run is evidenced**, so its output to date is the honest "Heuristic estimate" readiness state.
- **Schema drift.** Three scoped implementations: PBIX structural self-check for CI/preflight (`detectPbixSchemaDrift`, `server/services/pbix/schemaDrift.ts`); landed-vs-expected column comparison (movement verification above); and registry drift checking across recorded sources (`runRegistryDriftCheck`, `server/services/qvdRegistryDriftDetector.ts:1-21,201-452` — per-entry ok/unreachable/table_missing/not_supported/error, append-only probe history, rebind proposals, audit-chain events).

**Output:** persisted validation results, per-run movement evidence + audit records, measure-fidelity samples/aggregates (when run), registry probe history and connection sweeps — i.e., evidence per app, not a verbal assurance.

### Q21. Is there Qlik tenant inventory, app complexity scoring, dependency mapping, or orphaned-app detection?

**Status:** PARTIAL

**Evidence (present):** Qlik Cloud app intake — `/api/v1/apps` listing that creates conversion jobs (`server/routes/migration.ts:204`, apps route `:334+`). QRS **data-connection** catalog intake mapped to registry candidates (`fetchCatalog`/`mapCatalogToCandidates`, `server/services/qlikCatalogClient.ts:92-167,195-247`). Upload intake for QVF/QVW/QVS. QVD-centric dependency mapping: producer/consumer lineage and supply chain (`server/services/qvdLineageWalker.ts`, `server/services/qvdSupplyChain.ts`).

**NOT PRESENT:** QMC/Repository full estate inventory (beyond that narrow data-connection catalog), app complexity scoring, orphaned-app/unused-object detection, complete app→QVD→upstream lineage inventory.

### Q22. Is there workspace deployment, deployment-pipeline support, or source control integration?

**Status:** NOT PRESENT

**Evidence:** The executable artifact path ends at PBIX generation + authenticated download (`server/conversion.ts:945-962`; `server/routes/jobs.ts:237-273`). No workspace publish call, no PBIX import API, no deployment pipelines, no git integration of conversion outputs. (REST snippets in `server/services/scriptAnalyzer.ts:2366-2367` are sample text in recommendations, not calls.)

### Q23. TODO / FIXME / NotImplementedError / empty-except sweep on claimed paths

**Status:** Clean — no hidden stubs on any path claimed above

**Findings (full sweep of `server/`, `shared/`, `client/src`, non-test):**
- No Python in the repo (so no `NotImplementedError` / `pass #` domain); zero "not implemented"-style throws; zero empty catch blocks in non-test server/shared code.
- Every TODO/FIXME hit is part of the **disclosure feature itself**, not a gap: the emitter deliberately writes `// TODO(analyst): …` comments into *generated* M for predicates it refuses to guess (6 sites in `server/services/powerQueryEmitter.ts`, 1 in `server/services/visualTranslator.ts`), and the chart-expression fallback emits `// TODO: translate "<expr>" to DAX` (`server/services/scriptAnalyzer.ts:4927`). Each of these demotes fidelity and appears in the conversion report. Remaining hits are doc comments describing that behavior and user-facing reason copy (`shared/reasonLabels.ts:122,124`).
- Deck obligation: slide 9 must still say plainly that flagged expressions ship as TODO comments for human review — that is the mechanism working as designed.

---

## Claims we cannot make

The deck must not assert any of the following, because the code does not support them:

1. **"We have moved data into a live Fabric tenant."** No live-tenant run is evidenced in the repository — every recorded end-to-end movement run used a test stub. Live Entra sign-in against a real tenant is a pilot step. Say: "movement machinery is built and stub-verified; the pilot proves it live."
2. **"Data lands as Delta."** Format (and append/overwrite) is owned by the Fabric Copy job's destination config. Say: "lands as Lakehouse tables, queryable via the SQL endpoint."
3. **"Zero-touch movement."** Copy-job source→destination binding is a one-time manual Fabric UI step per mapping; VizShift proves the job ran and the table arrived — it cannot prove the binding is correct in advance.
4. **"Automated medallion architecture."** Bronze landing only, by contract. Silver/gold is the customer's curation; reports re-point later via one registry edit.
5. **"Star schema output."** Tables pass through as-is with inferred relationships (plus an auto date table where warranted).
6. **"TMDL / PBIP / XMLA deployment / dataset via API."** The model artifact is a PBIX with embedded `DataModelSchema`; no `DataMashup` part.
7. **"Publish to workspace / deployment pipelines / source control."** PBIX is downloaded and published manually.
8. **"Refresh schedules migrate."** No refresh scheduling, no Qlik scheduler import; movement runs are on-demand; landing freshness reads stale-or-unknown until cadence import exists.
9. **Any universal conversion-coverage percentage or accuracy benchmark.** Only per-app computed reports exist (capped at 99% while any manual work remains). No real Qlik-vs-Power-BI value-comparison run is evidenced — readiness honestly reports "Heuristic estimate."
10. **Any set-analysis coverage fraction.** Simple forms translate; `P()`/`E()`, alternate states, bookmarks, and additive modifiers are refused to manual rewrite by design.
11. **"Section access fully converts."** USERID/NTNAME/GROUP reductions → RLS roles, yes; ADMIN rows emit no DAX; OMIT becomes a manual OLS work item — no automatic object-level security.
12. **"SaaS connectors."** None exist.
13. **"REST feeds convert."** Only JSON + offset/page-number pagination converts; next-link/cursor/token, auth flows, bodies, CSV-over-REST are flagged for manual work.
14. **"Qlik estate inventory / complexity scoring / orphan detection."** Only Qlik Cloud app listing + QRS data-connection catalog + QVD lineage exist.
15. **"VizShift reads QVD data everywhere."** In-process parsing is header/schema only; QVD data extraction requires the separately deployed .NET sidecar (encrypted QVDs refused).
16. **"Gateway management."** Classification and setup guidance only.
17. **"Automatic incremental refresh detection."** Policies are emitted only for operator-confirmed decisions; rolling QVD file series are not detected.
18. **"The generated PBIX opens and refreshes in Power BI Desktop."** Structural validation exists, but the repo's own evidence ledger marks Desktop open/refresh as not proven — it is an explicit pilot verification gate. Present the PBIX as "generated and structurally validated; Desktop verification happens in the pilot."

**Stale internal docs flagged during this audit** (both since corrected): `docs/pilot-brief-data-layer.md` §7 said the landing target was a Fabric **Warehouse** table — §7 and the landing workbook's own note copy (`server/routes/landingRequirements-pure.ts`) now say Lakehouse; §8 option 3 called VizShift-driven movement "Proposed, not built" — it now says built and stub-verified.
