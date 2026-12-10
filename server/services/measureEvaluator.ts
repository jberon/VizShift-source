/**
 * Task #106 — Pluggable measure evaluator interface.
 *
 * The per-measure data-sample fidelity comparator
 * (`measureComparator.ts`) needs to ask both sides — Qlik baseline
 * and PBIX generated — for the same measure value at the same
 * dimension tuple. Both sides have very different transports
 * (Qlik Engine API over WebSocket; Power BI XMLA via the
 * postprocess sidecar) and different operational deferral
 * timelines, so they're hidden behind this small interface.
 *
 * Two production implementations ship as separate concerns; both
 * are live as of Task #128 (full wire shape in
 * `docs/measured-fidelity.md`):
 *   - Qlik side: `QlikSenseClient.evaluateMeasure` delegates to the
 *     hand-rolled WebSocket JSON-RPC Engine API client in
 *     `qlikEngineClient.ts` (`OpenDoc → CreateSessionObject →
 *     GetHyperCubeData`). Returns `not_configured` on a non-Qlik
 *     install so the comparator degrades honestly instead of
 *     inventing a number.
 *   - Power BI side: `XmlaEvaluator` (`xmlaMeasureEvaluator.ts`)
 *     POSTs an `EVALUATE ROW(...)` DAX query to a configurable XMLA
 *     HTTP gateway — Power BI `/executeQueries`, a Fabric XMLA
 *     proxy, or the on-prem postprocess sidecar listener.
 *
 * `MockMeasureEvaluator` (below) is a TEST/SEED evaluator ONLY. It
 * drives the comparator's unit tests and gives analysts populating
 * `measure_fidelity_samples` by hand a stable shape to mirror — it
 * is never the production path.
 */

export interface DimensionTuple {
  /** Stable canonical signature for storage / dedup. */
  signature: string;
  /** Per-dim values; mirrors the Qlik hypercube row order. */
  values: Record<string, string | number | null>;
}

export type EvaluatorReason =
  | "not_configured"
  | "auth"
  | "transport"
  | "parse"
  | "http"
  | "timeout"
  | "unsupported";

export type EvaluatorResult =
  | { ok: true; value: number | null }
  | { ok: false; reason: EvaluatorReason; message: string };

export interface MeasureEvaluator {
  /** Stable identifier for logs / sample.errorMessage. */
  readonly side: "qlik" | "pbix";
  evaluate(args: {
    measureName: string;
    measureExpression: string;
    dimensions: DimensionTuple;
  }): Promise<EvaluatorResult>;
}

export interface PbixMeasureEvaluatorConfig {
  endpoint: string;
  token: string | null;
  jobId: string;
  timeoutMs?: number;
}

interface PbixEvaluateResponse {
  value?: unknown;
  error?: { message?: unknown };
}

/**
 * Evaluates a measure against the generated PBIX owned by the Windows
 * postprocess sidecar. Unlike XmlaEvaluator, this transport identifies the
 * conversion artifact on every request, so the sidecar opens and queries the
 * PBIX produced for this job rather than an unrelated pre-published dataset.
 */
export class PbixMeasureEvaluator implements MeasureEvaluator {
  readonly side = "pbix" as const;

  constructor(
    private readonly config: PbixMeasureEvaluatorConfig,
    private readonly resolveDimensions: (
      tuple: DimensionTuple,
    ) => Array<{ table: string; column: string; value: string | number | null }>,
  ) {}

  async evaluate(args: {
    measureName: string;
    measureExpression: string;
    dimensions: DimensionTuple;
  }): Promise<EvaluatorResult> {
    let query: string;
    try {
      const { buildExecuteDaxQuery } = await import("./xmlaMeasureEvaluator");
      query = buildExecuteDaxQuery(
        args.measureName,
        this.resolveDimensions(args.dimensions),
      );
    } catch (error) {
      return { ok: false, reason: "unsupported", message: (error as Error).message };
    }

    const controller = new AbortController();
    const timeoutMs = this.config.timeoutMs ?? 120_000;
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Accept: "application/json",
      };
      if (this.config.token) headers.Authorization = `Bearer ${this.config.token}`;
      const response = await fetch(this.config.endpoint, {
        method: "POST",
        headers,
        signal: controller.signal,
        body: JSON.stringify({ jobId: this.config.jobId, query }),
      });
      if (response.status === 401 || response.status === 403) {
        return { ok: false, reason: "auth", message: `PBIX evaluator auth failed (${response.status})` };
      }
      if (!response.ok) {
        return { ok: false, reason: "http", message: `PBIX evaluator HTTP ${response.status}` };
      }
      const payload = (await response.json()) as PbixEvaluateResponse;
      if (payload.error) {
        return {
          ok: false,
          reason: "parse",
          message: String(payload.error.message ?? "PBIX evaluation failed"),
        };
      }
      if (payload.value === null || payload.value === undefined) {
        return { ok: true, value: null };
      }
      const value =
        typeof payload.value === "number" ? payload.value : Number(payload.value);
      return Number.isFinite(value)
        ? { ok: true, value }
        : { ok: false, reason: "parse", message: "PBIX evaluator returned a non-numeric value" };
    } catch (error) {
      const aborted = controller.signal.aborted;
      return {
        ok: false,
        reason: aborted ? "timeout" : "transport",
        message: aborted
          ? `PBIX evaluation timed out after ${timeoutMs}ms`
          : (error as Error).message,
      };
    } finally {
      clearTimeout(timer);
    }
  }
}

/**
 * Test/seed evaluator. Returns canned values keyed by
 * `${measureName}|${dimensions.signature}` so the comparator
 * orchestrator's branching logic is exhaustively testable
 * without standing up a real Qlik or PBIX endpoint.
 */
export class MockMeasureEvaluator implements MeasureEvaluator {
  constructor(
    public readonly side: "qlik" | "pbix",
    private readonly results: Map<string, EvaluatorResult>,
  ) {}
  async evaluate(args: {
    measureName: string;
    dimensions: DimensionTuple;
  }): Promise<EvaluatorResult> {
    const key = `${args.measureName}|${args.dimensions.signature}`;
    return (
      this.results.get(key) ?? {
        ok: false,
        reason: "not_configured",
        message: `MockMeasureEvaluator: no canned result for ${key}`,
      }
    );
  }
}
