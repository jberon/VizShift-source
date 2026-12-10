# DAX Pattern Coverage — Set Analysis

> Task #54 — auto-translation coverage for Qlik Set Analysis idioms.
> Companion to `docs/conversion-engine.md`. Updated 2026-05-08.

## Why this exists

Before Task #54, the conversion engine flagged most non-trivial Set Analysis
expressions with the generic note:

> _Complex patterns detected — manual verification recommended_

That bucketed dozens of mechanically-translatable shapes (P()/E() with
`Avg`, set algebra, top-N, MTD, prior-period DATEADD) into the same
"analyst rewrite" pile as genuinely irreducible patterns (nested P()
chains, `[State::Field]` with no slicer wired). The cost: an analyst had
to open the Conversion Report, eyeball each flagged expression, and
hand-translate idioms the engine could have done deterministically.

This document is the **canonical contract** for which Set Analysis
shapes the engine now auto-translates, which it still flags, and the
exact reason key surfaced in the Expressions tab when a flag fires.

## How to read each row

- **Qlik input** — minimum-viable Qlik fragment that triggers the pattern.
- **DAX output** — what the engine emits. Placeholders in `/* … */`
  comments call out what the analyst must verify (e.g. dimension key for
  set algebra, ranking measure for top-N).
- **Reason key** — `set_*` token that ends up in
  `expressionFidelity.flaggedReasons` when the pattern fires. The
  Expressions tab humanizes via `SET_ANALYSIS_REASON_LABELS` (mirrored
  in `client/src/components/ConversionReport.tsx` to keep the client
  bundle server-free).
- **Confidence** — translator confidence band feeding the
  auto-translated vs flagged tally on the report.

## Auto-translated (no manual rewrite needed)

| Pattern ID                          | Qlik input                                                      | DAX output (key parts)                                                         | Confidence |
| ----------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------ | ---------- |
| `set_simple_equals`                 | `Sum({<Year={'2024'}>} Sales)`                                  | `CALCULATE(SUM(Sales), Year = "2024")`                                         | 95         |
| `set_multiple_values`               | `Sum({<Region={'East','West'}>} Sales)`                         | `CALCULATE(SUM(Sales), Region IN {"East", "West"})`                            | 90         |
| `set_full_set`                      | `Sum({1} Sales)`                                                | `CALCULATE(SUM(Sales), ALL(<Table>))`                                          | 85         |
| `set_only_function`                 | `Sum({<Year=Only(Year)>} Sales)`                                | `CALCULATE(SUM(Sales), Year = SELECTEDVALUE(Year))`                            | 85         |

## Time-intelligence + top-N (backing objects materialized by the emitter)

> **Task #190 — the `DateTable[Date]` / `[RankingMeasure]` references are no
> longer phantom when the emitter can build them.** These patterns emit a
> correctly-shaped DAX scaffold that references a marked date dimension
> (`DateTable[Date]`) or a ranking measure (`[RankingMeasure]`). Previously
> the single-table output model contained neither, so the DAX threw at model
> load and every one of these shipped at **confidence 70 (medium)** with
> `requiresManualReview: true`. The PBIX emitter (`generatePBIXFile` in
> `server/conversion.ts`) now **materializes the backing objects**:
>
> - A real **marked Date table** (`dataCategory: "Time"`) with a contiguous
>   daily `Date` calendar column **plus the calendar hierarchy analysts expect**
>   for slicers and drill-downs (Task #196): `Year`, `Quarter`, `Month` (1–12
>   number) and `Month Name` (a DAX `FORMAT(…, "MMMM")` column sorted by the
>   `Month` number so it orders Jan…Dec, not alphabetically). The calendar span
>   is **derived from the fact's real min/max date at refresh time** (the Date
>   table's Power Query references the fact query, `try`-guarded so any
>   refresh-time failure — renamed column, all-null dates — falls back to the
>   fixed `2010–2035` window rather than breaking the refresh). Emitted with a
>   `manyToOne` relationship from the fact's detected date column to
>   `DateTable[Date]` — emitted **only when the fact has a date column** to
>   relate to.
> - A **`RankingMeasure`** on the fact table that reproduces the aggregation
>   the Qlik `Rank(...)` used — `SUM`/`AVERAGE`/`COUNTA`/`DISTINCTCOUNT`/`MAX`/
>   `MIN` of the ranked field (Task #195; a bare `Rank(field)` is an implicit
>   SUM). Emitted **only when every top-N expression ranks on the same
>   aggregation AND field**, so a single measure is faithful. A `Rank(...)`
>   over an aggregation we cannot reproduce exactly (arithmetic, nested
>   aggregations, `Aggr(...)`, etc.) does **not** bind.
>
> When the emitter will materialize the object, the pattern **binds**: it
> promotes to **high confidence** (90 time-intel / 88 top-N), drops
> `requiresManualReview`, and emits a non-flagging bound warning (no
> `[reason:KEY]`), so the fidelity tally **credits** it as faithful. The
> binding signal is carried in `PatternContext.dateTable` /
> `PatternContext.rankingMeasure`, built by `buildBackingObjectContext` in
> `server/services/timeIntelModel.ts` from the same field mappings + expression
> set the emitter uses — so the persisted confidence and the emitted model
> stay in lock-step.
>
> **When the emitter CANNOT build the object** (no fact date column for
> time-intel; divergent or unresolvable rank fields for top-N) the reference
> stays phantom: the pattern keeps **confidence 70 (medium)**,
> `requiresManualReview: true`, and its `[reason:KEY]` phantom warning, so the
> tally flags it. We never emit a Date table with no fact relationship or a
> RankingMeasure that doesn't match the ranked field — that would be
> silently-wrong DAX.

| Pattern ID                          | Qlik input                                                      | DAX output (key parts)                                                         | Bound confidence | Unbound confidence | Backing object |
| ----------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------ | ---------------- | ------------------ | -------------- |
| `set_top_n_rank`                    | `Sum({<Customer={"=Rank(Avg(Sales))<=10"}>} Sales)`             | `CALCULATE(SUM(Sales), TOPN(10, VALUES(Customer), [RankingMeasure], DESC))`    | 88 (high)        | 70 (medium)        | `RankingMeasure` = detected agg (`SUM`/`AVERAGE`/`COUNTA`/`DISTINCTCOUNT`/`MAX`/`MIN`) of the rank field |
| `set_year_to_date`                  | `Sum({<YTDFlag={1}>} Sales)`                                    | `CALCULATE(SUM(Sales), DATESYTD(DateTable[Date]))`                             | 90 (high)        | 70 (medium)        | marked Date table + rel |
| `set_month_to_date`                 | `Sum({<MTDFlag={1}>} Sales)`                                    | `CALCULATE(SUM(Sales), DATESMTD(DateTable[Date]))`                             | 90 (high)        | 70 (medium)        | marked Date table + rel |
| `set_quarter_to_date`               | `Sum({<QTDFlag={1}>} Sales)`                                    | `CALCULATE(SUM(Sales), DATESQTD(DateTable[Date]))`                             | 90 (high)        | 70 (medium)        | marked Date table + rel |
| `set_prior_year`                    | `Sum({<Year=$(=Year(Today())-1)>} Sales)`                       | `CALCULATE(SUM(Sales), SAMEPERIODLASTYEAR(DateTable[Date]))`                   | 90 (high)        | 70 (medium)        | marked Date table + rel |
| `set_prior_period_months`           | `Sum({<MonthYear={"=$(=AddMonths(Max(MonthYear),-3))"}>} Sales)`| `CALCULATE(SUM(Sales), DATEADD(DateTable[Date], -3, MONTH))`                   | 90 (high)        | 70 (medium)        | marked Date table + rel |
| `set_rolling_12_months`             | `Sum({<MonthYear={">=…-11 months"}>} Sales)`                    | `CALCULATE(SUM(Sales), DATESINPERIOD(DateTable[Date], MAX(...), -12, MONTH))`  | 90 (high)        | 70 (medium)        | marked Date table + rel |

## Still flagged (analyst rewrite required)

These shapes are detected and tagged but **not** auto-translated. The
reason key shows up in the Expressions tab's "Why expressions were
flagged" breakdown so an analyst can triage by frequency.

| Reason key                          | Trigger                                                         | Why we don't auto-translate                                                    |
| ----------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `set_p_function` / `set_e_function` / `set_p_e_function` | Any `P()`/`E()` set function — both the `Sum/Avg/Count/Min/Max + {1}` shape and nested/arithmetic-wrapped shapes | Formerly the `+{1}` shape emitted `IN VALUES(...)` / `NOT(... IN VALUES(...))`, but P()/E() need KEEPFILTERS/TREATAS modeling and dimension-key intent we can't infer — now a non-runnable `ERROR()` placeholder in every shape |
| `set_alternate_state` / `set_alternate_state_bracket` | `{$1<…>}`, `{$_1<…>}`, `{[State Name]<…>}`, and `[State::Field]` bracket refs | Power BI has no alternate-state primitive — analyst picks bookmarks vs a disconnected slicer; no context-free DAX form, so a non-runnable `ERROR()` placeholder |
| `set_algebra` (generic detector)    | Set algebra outside the auto-translated `Sum()` shapes          | `Avg/Count/Min/Max` algebra shapes still need dimension-key context            |
| `set_algebra_union` / `set_algebra_intersect` / `set_algebra_except` | `Sum({A+B} …)`, `Sum({A*B} …)`, `Sum({A-B} …)` between two explicit sets | Union/intersection/difference need the analyst to pick the dimension key — a guessed key silently returns wrong totals, so we emit a non-runnable `ERROR()` placeholder (was previously mislabeled as auto-translated) |
| `set_exclude_current`               | `Sum({1-$} …)` — full set **minus** current selection          | The complement of the live selection has no single context-free DAX form (depends on the dimension + slicer state); the old `ALLEXCEPT(TableName, DimTable[…])` form referenced a phantom table and had the wrong semantics — now a non-runnable `ERROR()` placeholder |
| `set_dollar_expansion`              | `Sum({<Year=$(=Max(Year))>} …)` / `$(=Min(…))` — selection-scoped dollar expansion | Qlik's `$(=Max/Min(f))` evaluates over the **current selection** then filters to that value; the old `CALCULATE(MAX(f), ALL(f))` discarded the selection and returned the **global** max/min (silently-wrong number on any filtered dashboard). No context-free DAX form captures the selection scope, so now a non-runnable `ERROR()` placeholder with a `VAR _sel = MAX/MIN('Table'[f])` rewrite hint |
| `set_field_addition`                | `Sum({<Field+={…}>} …)` — additive `+=`                          | `+=` unions members into the current selection; faithful only when the field is **not** a visual dimension (on the axis Qlik adds extra rows a measure cannot). The old `IN {…} \|\| TRUE` form silently removed all filtering — now a non-runnable `ERROR()` placeholder (subtractive `-=` is still auto-translated via `KEEPFILTERS`) |
| `set_wildcard`                      | `Sum({<Field={'*foo*'}>} …)` — wildcard / `?` search inside a set | `CONTAINSSTRING()` over-matches leading-/trailing-only wildcards, silently returning the wrong rows; the analyst must pick CONTAINSSTRING / STARTSWITH / ENDSWITH / SEARCH per case — now a non-runnable `ERROR()` placeholder |

## How the tally surfaces

Every conversion stamps `conversionReport.expressionFidelity`:

```ts
{
  total: 50,                    // expressions analyzed
  autoTranslated: 47,           // confidence high|medium
  flagged: 3,                   // confidence low
  flaggedReasons: {
    set_alternate_state: 2,
    set_p_e_function: 1,
  },
}
```

The Expressions tab on `ConversionReportDialog` renders three count
tiles + a per-reason list (sorted desc) so the analyst sees at a glance
which *kind* of pattern is dominating their flag pile.

## Adding a new pattern

1. Append a `ConversionPattern` to `SET_ANALYSIS_PATTERNS` in
   `server/services/patternLibrary.ts`. If the pattern still needs
   analyst follow-up, leave a `[reason:KEY]` tag in `warnings` and
   register `KEY` in `SET_ANALYSIS_REASON_LABELS`
   (`server/expressionTranslator.ts`) **and** in the inlined
   `EXPRESSION_REASON_LABELS` constant in
   `client/src/components/ConversionReport.tsx`.
2. Add a unit test under `Task #54 — Set Analysis pattern expansion` in
   `patternLibrary.test.ts` asserting the regex matches its example and
   the template emits the expected DAX.
3. Add a row to the table above (and bump confidence in the existing
   pattern coverage section if you generalized an existing pattern).

## Non-goals

- We do not attempt to **execute** the generated DAX against a
  Tabular model — that's `validation_rules` territory.
- We do not auto-pick the dimension key for set algebra. The emitted
  `'Dim'[Key]` placeholder is intentional — guessing the wrong key
  silently produces wrong totals; an explicit placeholder forces the
  analyst to confirm.
- AI-suggested DAX rewrites for the still-flagged patterns are tracked
  separately under the AI Assistant downstream task; this engine is
  deliberately deterministic.
