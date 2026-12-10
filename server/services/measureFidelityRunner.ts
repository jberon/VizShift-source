/**
 * Task #128 — measure-fidelity comparator runner.
 *
 * Wires the live evaluators (`QlikSenseClient.evaluateMeasure` →
 * Engine API; `XmlaEvaluator` → Power BI / Fabric DAX HTTP gateway)
 * into the comparator orchestrator and persists the resulting samples
 * to `measure_fidelity_samples`. Designed to be invoked
 * fire-and-forget from the worker after a successful conversion;
 * never throws (best-effort by spec).
 *
 * Sampling strategy v1 (this slice):
 *   - Pull DAX-translated, non-manual-required measures from the
 *     conversion job's `expressions` rows.
 *   - Cap at `min(sampleCount, expressionCount)` to honour admin
 *     samplingDensity.
 *   - For dim tuples, use the empty grand-total tuple. Per-tuple
 *     sampling against Qlik field-value extraction is the next
 *     follow-up; see `docs/measured-fidelity.md` § Roadmap.
 *
 * Why empty dim tuples first: every measure produces *one*
 * comparable number for the grand total, which is the cheapest
 * possible round-trip (one Engine eval + one DAX eval per measure)
 * and matches what an analyst sanity-checks first when reviewing a
 * fresh conversion. Per-dimension drilldown is additive when the
 * field-value mining lands.
 */
import { storage } from "../storage";
import { compareMeasures, type MeasureSpec } from "./measureComparator";
import type {
  DimensionTuple,
  EvaluatorResult,
  MeasureEvaluator,
} from "./measureEvaluator";
import { PbixMeasureEvaluator } from "./measureEvaluator";
import type { InsertMeasureFidelitySample } from "@shared/schema";
import { QlikSenseClient } from "./qlikSenseClient";
import { XmlaEvaluator, type XmlaConfig } from "./xmlaMeasureEvaluator";
import {
  loadMeasureFidelitySettings,
  type MeasureFidelitySettings,
} from "./measureFidelitySettings";
import {
  buildTablesByFieldFromMappings,
  buildDimensionTuples,
  resolveDaxColumn,
  type TablesByField,
  type DimFieldValues,
} from "./measureFidelityFieldResolver";

class QlikSenseEvaluatorAdapter implements MeasureEvaluator {
  readonly side = "qlik" as const;
  constructor(
    private readonly client: QlikSenseClient,
    private readonly qlikAppId: string,
  ) {}
  async evaluate(args: {
    measureName: string;
    measureExpression: string;
    dimensions: DimensionTuple;
  }): Promise<EvaluatorResult> {
    const dims = Object.entries(args.dimensions.values).map(([field, value]) => ({
      field,
      value,
    }));
    const r = await this.client.evaluateMeasure({
      qlikAppId: this.qlikAppId,
      measureName: args.measureName,
      measureExpression: args.measureExpression,
      dimensions: dims,
    });
    if (r.ok) return { ok: true, value: r.data.value };
    return { ok: false, reason: r.reason, message: r.message };
  }
}

class XmlaEvaluatorAdapter implements MeasureEvaluator {
  readonly side = "pbix" as const;
  constructor(
    private readonly evaluator: XmlaEvaluator,
    /**
     * Task #217 — Qlik field → DAX 'Table'[Column] resolver derived from
     * the IR's `model.tablesByField` (reconstructed here from the job's
     * persisted `data_mappings`). Empty for the grand-total-only path.
     */
    private readonly tablesByField: TablesByField,
  ) {}
  async evaluate(args: {
    measureName: string;
    dimensions: DimensionTuple;
  }): Promise<EvaluatorResult> {
    // Resolve each dim field to a real DAX column. The empty-dim
    // grand-total path resolves to zero dims (unfiltered grand total).
    // Honesty policy: an UNRESOLVABLE field must NOT fall back to a
    // `table=field` guess — that silently returns the grand total (or a
    // phantom-column error) instead of the sliced cell. We fail the
    // sample honestly so the comparator records a pbix_error, not a
    // fabricated match.
    const dims: Array<{ table: string; column: string; value: string | number | null }> = [];
    for (const [field, value] of Object.entries(args.dimensions.values)) {
      const ref = resolveDaxColumn(this.tablesByField, field);
      if (!ref) {
        return {
          ok: false,
          reason: "unsupported",
          message: `no DAX column mapping for Qlik field "${field}" (tablesByField unresolved)`,
        };
      }
      dims.push({ table: ref.table, column: ref.column, value });
    }
    const r = await this.evaluator.evaluateMeasure({
      measureName: args.measureName,
      dimensions: dims,
    });
    if (r.ok) return { ok: true, value: r.value };
    return { ok: false, reason: r.reason, message: r.message };
  }
}

export interface MeasureFidelityRunOutcome {
  status:
    | "ok"
    | "off"
    | "no_qlik_app"
    | "no_xmla_endpoint"
    | "no_measures"
    | "error";
  insertedSamples: number;
  comparedMeasures: number;
  message?: string;
}

function resolvePbixSidecarConfig():
  | { endpoint: string; token: string }
  | null {
  const endpoint = process.env.PBIX_MEASURE_EVALUATOR_ENDPOINT?.trim();
  const token = process.env.POSTPROCESS_SERVICE_TOKEN?.trim();
  if (!endpoint || !token || token.length < 32) return null;
  try {
    const url = new URL(endpoint);
    const loopback =
      url.hostname === "localhost" ||
      url.hostname === "127.0.0.1" ||
      url.hostname === "::1";
    if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
      return null;
    }
  } catch {
    return null;
  }
  return { endpoint, token };
}

/**
 * Pull measure specs from the job's expressions table. Filters to
 * rows that translated to a non-empty DAX expression and whose
 * `expressionType` is "measure" (the conversion engine stamps this
 * via `extractReasonKeys` heuristics). `manual_required` translation
 * status is excluded — those rows ship `ERROR("MANUAL_REWRITE_...")`
 * placeholders that would always fail XMLA evaluation.
 */
async function loadMeasureSpecsForJob(
  jobId: string,
  cap: number,
): Promise<MeasureSpec[]> {
  const all = await storage.getExpressionsByJob(jobId);
  const out: MeasureSpec[] = [];
  for (const e of all) {
    if (out.length >= cap) break;
    if (!e.daxExpression || !e.qlikExpression) continue;
    const status = (e as { translationStatus?: string }).translationStatus;
    if (status === "manual_required") continue;
    // Skip pure-script blocks and variable definitions; only true
    // measures (aggregations, set-analysis, calc fields, master
    // items) make sense to evaluate via DAX/Engine round-trip.
    if (
      e.expressionType === "script" ||
      e.expressionType === "variable"
    )
      continue;
    // `Expression.name` is the canonical measure identifier — that's
    // what the Power BI model exposes as `[<name>]` and what XMLA's
    // CALCULATE([<name>], ...) round-trip will resolve. Skip rows
    // without a usable name rather than fabricate a synthetic id
    // (that would just guarantee an XMLA "measure not found" error
    // for every sample).
    const measureName = e.name?.trim();
    if (!measureName) continue;
    out.push({ name: measureName, expression: e.qlikExpression });
  }
  return out;
}

/**
 * How many distinct dimension FIELDS we per-tuple sample. Kept small so a
 * comparator run stays a few hundred round-trips, not a combinatorial
 * blow-up. The per-cell budget (`sampleCount`) is the harder cap applied
 * later by `buildDimensionTuples`.
 */
const MAX_DIM_FIELDS = 3;
/** How many real values we enumerate per dimension field from Qlik. */
const MAX_VALUES_PER_FIELD = 20;

/**
 * Derive the single output DAX table name for this job. VizShift emits a
 * single-table import model, so every mapped column lives here. Prefers
 * the QVD/QVW table name, then the first M-fidelity table, then the
 * documented `"ConvertedTable"` default (matches `buildIrForGeneratePbix`).
 */
function resolveOutputTableName(
  job: { conversionReport?: import("@shared/schema").ConversionReport | null } | undefined,
): string {
  const report = job?.conversionReport ?? null;
  const qvdName = report?.qvdMetadata?.tableName?.trim();
  if (qvdName) return qvdName;
  const mTable = report?.mFidelity?.tables?.[0]?.tableName?.trim();
  if (mTable) return mTable;
  return "ConvertedTable";
}

/**
 * Enumerate REAL dimension-field values from the live Qlik app so
 * per-tuple sampling filters on values that actually exist. Honesty
 * policy: values are NEVER fabricated — a field whose enumeration fails
 * or returns empty simply contributes no per-tuple slices (the run
 * degrades toward grand-total-only). Only fields that resolve to a real
 * DAX column (via `tablesByField`) are considered, so the XMLA side can
 * always filter them.
 */
async function loadDimensionFieldValues(args: {
  qlikClient: QlikSenseClient;
  qlikAppId: string;
  tablesByField: TablesByField;
  candidateFields: string[];
}): Promise<DimFieldValues[]> {
  const out: DimFieldValues[] = [];
  for (const field of args.candidateFields) {
    if (out.length >= MAX_DIM_FIELDS) break;
    if (!resolveDaxColumn(args.tablesByField, field)) continue;
    const r = await args.qlikClient.listFieldValues({
      qlikAppId: args.qlikAppId,
      field,
      limit: MAX_VALUES_PER_FIELD,
    });
    if (!r.ok) continue;
    const values = r.data.values.slice(0, MAX_VALUES_PER_FIELD);
    if (values.length === 0) continue;
    out.push({ field, values });
  }
  return out;
}

export interface RunMeasureFidelityArgs {
  jobId: string;
  /** Inject overrides (tests). When unset, settings + env are read. */
  overrides?: {
    settings?: MeasureFidelitySettings;
    qlikClient?: QlikSenseClient;
    xmlaConfig?: XmlaConfig;
    persistSamples?: (
      samples: InsertMeasureFidelitySample[],
    ) => Promise<number>;
    isFatalAttemptError?: (error: unknown) => boolean;
  };
}

/**
 * Execute the comparator end-to-end for one conversion. Idempotent:
 * deletes any prior `measure_fidelity_samples` rows for the job
 * before inserting the new batch so re-runs don't double-count.
 *
 * Never throws. Returns a typed outcome so the worker can audit-log
 * the right status (skipped vs ok vs error).
 */
export async function runMeasureFidelity(
  args: RunMeasureFidelityArgs,
): Promise<MeasureFidelityRunOutcome> {
  try {
    const settings =
      args.overrides?.settings ?? (await loadMeasureFidelitySettings());
    if (settings.samplingDensity === "off" || settings.sampleCount <= 0) {
      return { status: "off", insertedSamples: 0, comparedMeasures: 0 };
    }
    const pbixSidecar = resolvePbixSidecarConfig();
    if (!settings.xmla.endpoint && !pbixSidecar) {
      return {
        status: "no_xmla_endpoint",
        insertedSamples: 0,
        comparedMeasures: 0,
      };
    }
    const job = await storage.getConversionJob(args.jobId);
    const qlikAppId =
      (job as { qlikAppId?: string | null } | undefined)?.qlikAppId ??
      settings.qlikEngine.appId;
    if (!qlikAppId) {
      return {
        status: "no_qlik_app",
        insertedSamples: 0,
        comparedMeasures: 0,
      };
    }
    const measures = await loadMeasureSpecsForJob(args.jobId, settings.sampleCount);
    if (measures.length === 0) {
      return { status: "no_measures", insertedSamples: 0, comparedMeasures: 0 };
    }
    // Per-org admin overrides win over the env-derived defaults so
    // multi-tenant or per-environment installs can point at distinct
    // Qlik tenants without shipping a different env file.
    const qlikClient =
      args.overrides?.qlikClient ??
      (await (async () => {
        const { resolveQlikSenseConfig } = await import("./qlikSenseClient");
        const envCfg = resolveQlikSenseConfig();
        const baseUrl = settings.qlikEngine.url ?? envCfg?.baseUrl ?? null;
        const token = settings.qlikEngine.token ?? envCfg?.token ?? null;
        if (!baseUrl) return null;
        // QlikSenseConfig.token is `string` for historical reasons; the
        // engine client only emits an Authorization header when the
        // value is non-empty so passing "" is the documented "no auth"
        // sentinel here.
        return new QlikSenseClient({
          baseUrl,
          token: token ?? "",
          timeoutMs: envCfg?.timeoutMs ?? 8000,
        });
      })());
    if (!qlikClient) {
      return {
        status: "no_qlik_app",
        insertedSamples: 0,
        comparedMeasures: 0,
        message:
          "Qlik Engine URL not configured (set via /admin/measure-fidelity or QLIK_BASELINE_BASE_URL)",
      };
    }
    const xmlaCfg: XmlaConfig =
      args.overrides?.xmlaConfig ?? {
        endpoint: settings.xmla.endpoint ?? "",
        token: settings.xmla.token,
        datasetId: settings.xmla.datasetId,
        timeoutMs: 12000,
      };
    const xmla = new XmlaEvaluator(xmlaCfg);
    const qAdapter = new QlikSenseEvaluatorAdapter(qlikClient, qlikAppId);
    // Task #217 — reconstruct the Qlik-field → DAX 'Table'[Column]
    // resolver from the job's persisted data_mappings (the same mappings
    // that fed `buildTablesByField` at IR build time). Every mapping's
    // sourceField is a candidate dimension field.
    const outputTable = resolveOutputTableName(job);
    const dataMappings = await storage.getDataMappings(args.jobId);
    const tablesByField = buildTablesByFieldFromMappings(
      outputTable,
      dataMappings.map((m) => ({
        sourceField: (m as { sourceField?: string | null }).sourceField ?? "",
        targetField: (m as { targetField?: string | null }).targetField ?? "",
      })),
    );
    const pAdapter: MeasureEvaluator = pbixSidecar
      ? new PbixMeasureEvaluator(
          {
            endpoint: pbixSidecar.endpoint,
            token: pbixSidecar.token,
            jobId: args.jobId,
          },
          (tuple) => {
            const dims: Array<{
              table: string;
              column: string;
              value: string | number | null;
            }> = [];
            for (const [field, value] of Object.entries(tuple.values)) {
              const ref = resolveDaxColumn(tablesByField, field);
              if (!ref) {
                throw new Error(
                  `no DAX column mapping for Qlik field "${field}" (tablesByField unresolved)`,
                );
              }
              dims.push({ table: ref.table, column: ref.column, value });
            }
            return dims;
          },
        )
      : new XmlaEvaluatorAdapter(xmla, tablesByField);
    // Enumerate REAL dimension values from Qlik for a bounded set of
    // candidate fields, then build measures×tuples within the sample
    // budget. `buildDimensionTuples` always emits the grand-total tuple
    // first, so an empty enumeration honestly degrades to total-only.
    const candidateFields = dataMappings
      .map((m) => (m as { sourceField?: string | null }).sourceField ?? "")
      .filter((f): f is string => f.length > 0);
    const dimFieldValues = await loadDimensionFieldValues({
      qlikClient,
      qlikAppId,
      tablesByField,
      candidateFields,
    });
    const dimensionTuples: DimensionTuple[] = buildDimensionTuples({
      dimFieldValues,
      measureCount: measures.length,
      sampleCount: settings.sampleCount,
    });
    const out = await compareMeasures({
      jobId: args.jobId,
      qlik: qAdapter,
      pbix: pAdapter,
      measures,
      dimensionTuples,
    });
    // Idempotent rewrite — clear any prior samples so re-runs after
    // a settings change reflect the fresh comparator output.
    const inserted = args.overrides?.persistSamples
      ? await args.overrides.persistSamples(out.samples)
      : await (async () => {
          try {
            await storage.deleteMeasureFidelitySamplesForJob(args.jobId);
          } catch {
            /* best-effort */
          }
          return storage.insertMeasureFidelitySamples(out.samples);
        })();
    return {
      status: "ok",
      insertedSamples: inserted,
      comparedMeasures: measures.length,
    };
  } catch (e) {
    if (args.overrides?.isFatalAttemptError?.(e)) throw e;
    return {
      status: "error",
      insertedSamples: 0,
      comparedMeasures: 0,
      message: (e as Error).message,
    };
  }
}
