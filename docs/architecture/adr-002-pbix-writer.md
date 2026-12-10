# ADR-002 — PBIX writer pipeline (pbi-tools + Tabular Editor 2)

- **Status:** Accepted (2026-05-09); per-translator IR-emission migration **complete (2026-05-10, Task #131)**.
- **Context:** Task #81 (writer interface + IR + selector) → Task #131
  (translator migration + default-pbi-tools + fail-closed round-trip).
  Together they close assessment gap **CF1**.

> **Conditional close — operator action required.** This ADR closes
> assessment gap **CF1** _only after_ the Windows sidecar tier is
> provisioned per [operator-handoff §1.10](../operator-handoff.md#1-pre-go-live-checklist)
> so `pbi-tools` is reachable. The application-side migration
> ([§4.2](../operator-handoff.md#4-deferred--future-state-items), project
> task #131) **landed 2026-05-10**: every conversion shape now flows
> through `layoutJsonToIrPages()` → `pages[]` so `pbiToolsWriter` wins
> in `auto` mode for visual-bearing AND visual-less PBIXes.
> Conversions on hosts without the sidecar still fall back to the
> `legacyWriter` (JSZip + hand-rolled JSON) — the gap is **mitigated**
> (writer interface in place, round-trip validator runs fail-closed,
> selector logged on every conversion) but **not closed** until the
> sidecar tier is up. See [`../honesty-policy.md`](../honesty-policy.md).
- **Supersedes:** the implicit "JSZip + hand-rolled JSON" writer that
  has shipped since v1.0 (preserved as the `legacy` fallback).
- **Related:** ADR-001 (CI platform), Task #61 (postprocess sidecar),
  Task #79 (sidecar hardening), threat_model G6.

## Problem

The PBIX format is a ZIP container of Microsoft-defined JSON parts
(`DataModelSchema`, `Report/Layout`, `DiagramLayout`, `Settings`,
`Metadata`, `Version`, `[Content_Types].xml`). Microsoft revises the
report-layer schema on a roughly monthly cadence — fields are renamed,
visual types are added, layout-config blobs gain new keys. Our
hand-rolled `generatePBIXFile` walks a `ConversionJob` and writes those
JSON parts directly. Two structural problems:

1. **No upstream schema validation.** When Microsoft revs the schema,
   our writer keeps emitting the old shape. Power BI Desktop refuses
   the resulting PBIX with no useful diagnostic. Today this is caught
   only by the postprocess sidecar (Task #61), which runs Power BI
   Desktop on a Windows host and observes the open. That happens
   *after* the PBIX has already been generated and stored — the
   sidecar's "won't open" verdict reaches the analyst as a status flip
   on a job they thought was done.

2. **Tight coupling between translators and serialization.** Every
   translator (Qlik script → M, Qlik expression → DAX, sheet → page,
   Section Access → RLS) emits straight into the JSON shape the writer
   expects. A schema rev requires an N-place change across translators.
   Translator unit tests assert JSON shape, so a benign wrapper change
   ripples through hundreds of test fixtures.

## Decision

Introduce a typed **canonical PBIX intermediate representation (IR)**
and split the writer behind a pluggable interface. Translators emit IR;
writers consume IR.

Two writers ship:

- **`legacyWriter`** — IR → PBIX via JSZip, the hand-rolled path
  factored out of `generatePBIXFile`. Runs anywhere (Linux/CI/dev),
  has no external dependencies, kept as the contractual fallback so
  the platform can never wedge on sidecar unavailability.
- **`pbiToolsWriter`** — IR → PBIX via the postprocess Windows sidecar
  (Task #61/#79), which drives:
    - **`pbi-tools core compile`** (MIT, https://github.com/pbi-tools/pbi-tools)
      for the report layer. pbi-tools owns the Microsoft-schema
      validation responsibility — it refuses to compile a PBIX that
      Power BI Desktop won't open.
    - **Tabular Editor 2** (MIT, https://github.com/TabularEditor/TabularEditor)
      for the model layer. TE2 produces a `.bim` file that round-trips
      through the same Microsoft TOM serializer Desktop uses, so a
      `.bim`-validated model is by construction a Desktop-loadable model.

A single env var `PBIX_WRITER` selects:

| Value          | Behavior                                                                        |
| -------------- | ------------------------------------------------------------------------------- |
| `auto` (default) | Probe pbi-tools; fall back to legacy on sidecar unavailability or transient error |
| `pbi-tools`    | Hard-require pbi-tools; throw if unavailable                                    |
| `legacy`       | Hard-pin legacy, never invoke the sidecar                                       |

A round-trip validator (`server/services/pbix/roundTrip.ts`) re-parses
every emitted PBIX into an `IrShape` count summary and asserts no
dimension drifted (table count, column count, measure count, partition
count, relationship count, parameter count, page count, visual count,
theme presence). This catches lossy serialization in either writer
*before* the PBIX leaves the worker.

## Why pbi-tools (not Tabular Editor 3 CLI, not direct .NET interop)

| Option                         | License                  | Decision                                                                                     |
| ------------------------------ | ------------------------ | -------------------------------------------------------------------------------------------- |
| **pbi-tools** core compile     | MIT                      | **Selected** for the report layer. Active community, Microsoft-schema-aware, MIT.            |
| **Tabular Editor 2** CLI       | MIT                      | **Selected** for the model layer. Stable .bim writer, matches Power BI's own TOM serializer. |
| Tabular Editor 3 CLI           | Commercial (per-seat)    | **Out of scope.** Operators may opt in via env, we don't ship a license.                     |
| Direct .NET TOM interop        | MIT (via NuGet)          | Rejected. Forces .NET runtime in the sidecar, doesn't help with Report/Layout.               |
| Power BI REST `Datasets/Push`  | Microsoft proprietary    | Rejected. Requires Power BI workspace; doesn't produce a PBIX file.                          |
| Hand-roll our own validator    | (in-house)               | Rejected. Microsoft schema drift outpaces in-house maintenance.                              |

## Version pinning

The sidecar Packer image (Task #79, `deploy/sidecar-vm/`) bakes in:

- `pbi-tools` ≥ 1.2.0 (pinned in `provisioner/pbi-tools.ps1`).
- Tabular Editor 2 ≥ 2.21.0.
- Power BI Desktop October 2024 LTSC build (the version the sidecar
  validates against).

Upgrades are gated on a manual sidecar Packer rebuild + sidecar VM
re-deploy through the standard maintenance-window flow. The
`pbiToolsWriter` carries no version-specific assumptions in its HTTP
payload — it sends IR and accepts the byte stream. A schema-breaking
pbi-tools upgrade surfaces as an HTTP 4xx with a parseable reason in
the response body and is logged + alerted via the existing sidecar
liveness aggregator (Task #79).

## Translator migration policy

**Status: complete (Task #131, 2026-05-10).**

`generatePBIXFile` is now a thin adapter: build IR via
`buildIrForGeneratePbix()` → `await writePbix(ir)`. The visual
translator's canonical Power BI `ReportLayoutJson` is decomposed into
the IR's `pages[]` + `config` + `layoutExtras` triple by
`layoutJsonToIrPages()` in `server/services/reportLayoutEmitter.ts`
before reaching the writer. The `IrReport.prebuiltLayout` escape
hatch — the temporary verbatim-passthrough used while translators
were being migrated — is **retired on the production hot path** and
both writers (`legacyWriter`, `pbiToolsWriter`) honor it only on a
best-effort basis for stored fixtures + a small number of legacy
unit tests.

Net effect: in `PBIX_WRITER=auto` with the sidecar reachable,
**every** conversion shape (visual-bearing + visual-less) goes
through `pbi-tools` for real Microsoft-schema validation; the
`legacyWriter` runs only when the sidecar is unavailable. The
selector's previous `irHasPrebuiltLayout` carve-out is gone.

`previewSelectionForIr(ir)` is preserved as a backwards-compat alias
for `previewSelection()` — the IR shape no longer affects writer
eligibility.

## Consequences

**Positive.**
- A schema rev caught by pbi-tools fails the PBIX *before it's stored*,
  not later from a sidecar verdict.
- Translators decouple from serialization; future schema revs touch
  one writer, not N translators.
- Round-trip validator catches any silent count drift either writer
  could introduce.
- Postprocess sidecar (Task #61) becomes a *secondary* check (does
  Desktop actually render?) rather than the only line of defense.

**Negative.**
- `pbi-tools` adds latency vs in-process JSZip emission: ~1.5–3s
  overhead per PBIX from sidecar HTTP + pbi-tools cold start (mitigated
  by sidecar warm-loop, see Task #82 plan).
- Sidecar becomes a soft dependency for the preferred path. Mitigation:
  `auto` mode falls back to legacy, audit-logged.
- pbi-tools is an external open-source project (MIT). Upgrade cadence
  is ours to manage; we pin in the Packer image and exercise via the
  smoke test on every Packer build.

**Out of scope (explicit).**
- Tabular Editor 3 CLI (commercial license).
- Authoring custom visuals (`.pbiviz`).
- Bidirectional round-trip (PBIX → IR → translators-back). Today the
  round-trip validator only re-parses to a count summary.
- Migrating every translator to emit IR — see "Translator migration
  policy" above; tracked separately so each translator is a
  self-contained PR.

## Round-trip enforcement (Task #131)

`generatePBIXFile` runs `validatePbixBufferWithIr` (structural PBIX
parts/shape + IR count-summary drift) on every emitted buffer. Post
Task #131 this is **fail-closed by default**: any `roundtrip_RT_*`
or structural issue throws.

The throw propagates to every PBIX-touching boundary:

1. **Worker conversion gate** (`server/worker/processor.ts`): after
   the worker has assembled the in-memory `conversionReport` it
   calls `generatePBIXFile(jobWithReport)` once, purely as a
   validation gate. A `pbixValidationIssues`-marked throw is
   re-thrown to the outer transaction catch which marks the job
   `failed`, audits `conversion_failed`, and never writes a
   `completed`/`completed_unverified` row. Validator-internal
   exceptions (no `pbixValidationIssues` marker) are logged and
   the conversion proceeds — the same hiccup will repeat at
   download time. The buffer itself is discarded; theme and
   measure-convention overrides remain a per-request choice
   applied when the artifact is regenerated for delivery.
2. **Download** (`/api/download/:id`, batch download): user receives
   HTTP 500; pinned by `server/routes/jobs.test.ts` "returns 500 when
   generatePBIXFile throws".
3. **Postprocess sidecar validation** (`server/routes/postprocess.ts`):
   the sidecar enqueue path treats the throw as a postprocess failure;
   when `SIDECAR_FAIL_CLOSED=true` (production default per Task #129)
   the conversion is stamped `completed_unverified`.
4. **Visual-fidelity sidecar validation** (`server/routes/visualFidelity.ts`):
   same stamping path.

Operators may downgrade to warn-only via `PBIX_RT_ENFORCE=warn` (or
`=off`); production overlays in `deploy/helm/vizshift/values-prod-ha.yaml`
deliberately do not set this. The `pbixValidationIssues` marker on
the thrown Error distinguishes real validation failures (re-thrown
through the gate) from validator hiccups (warned past it).

## Operational guidance

Production deployments with the postprocess sidecar
configured: leave `PBIX_WRITER=auto`. The first installable build that
adds the pbi-tools handler to the sidecar (Task #82) flips the active
writer with no application redeploy.

Linux-only deployments (dev, CI, evaluation environments without a
Windows sidecar): leave `PBIX_WRITER=auto`. `pbiToolsWriter.isAvailable()`
returns false on missing `PBI_TOOLS_SIDECAR_URL`/`PBI_TOOLS_SERVICE_TOKEN`
and `selectWriter()` transparently uses legacy.

Forensic / repro environments comparing old vs new writer output:
pin `PBIX_WRITER=legacy`.

Audit-team-mandated environments where any non-validated PBIX is a
release blocker: pin `PBIX_WRITER=pbi-tools`. The IR pipeline will
throw if the sidecar is unavailable rather than silently fall back —
catch this in operations and escalate.
