/**
 * Task #106 — Per-measure data-sample fidelity comparator.
 *
 * Drives a pair of `MeasureEvaluator`s (Qlik baseline + PBIX
 * generated) over a sampled dimension cross-product and emits one
 * `measure_fidelity_samples` row per (measure, dim-tuple). Status
 * derivation:
 *
 *   - both sides ok + values within tolerance → `matched`
 *   - both sides ok + values outside tolerance → `mismatched`
 *   - Qlik side errored                       → `qlik_error`
 *   - PBIX side errored                       → `pbix_error`
 *   - both sides errored                      → `qlik_error` (Qlik first)
 *
 * The aggregate (`matched / (matched + mismatched)`) is the
 * "data fidelity %" the UI badge surfaces alongside the visual %.
 *
 * No I/O. The caller injects evaluators + the storage writer; this
 * keeps the pure pipeline trivial to unit-test under all four
 * branches.
 */
import type {
  EvaluatorResult,
  DimensionTuple,
  MeasureEvaluator,
} from "./measureEvaluator";
import type {
  InsertMeasureFidelitySample,
  MeasureSampleStatus,
} from "@shared/schema";

export interface MeasureSpec {
  name: string;
  expression: string;
}

export interface CompareOptions {
  /**
   * Relative tolerance for `matched`. `0.005` = within 0.5% of the
   * Qlik value. Default 0.005.
   */
  relTolerance?: number;
  /**
   * Absolute tolerance for `matched` when both values are very
   * small (sub-1.0 magnitude); applied as max(rel, abs).
   * Default 1e-6.
   */
  absTolerance?: number;
}

const DEFAULT_REL_TOLERANCE = 0.005;
const DEFAULT_ABS_TOLERANCE = 1e-6;

/**
 * Compute matchPct as `1 - min(1, |q - p| / max(|q|, ε))`.
 * Returns 1.0 when both values are 0 (perfect match on zero).
 * Returns 0 when either side is non-finite.
 */
export function matchPercent(qlikValue: number, pbixValue: number): number {
  if (!Number.isFinite(qlikValue) || !Number.isFinite(pbixValue)) return 0;
  if (qlikValue === 0 && pbixValue === 0) return 1;
  const denom = Math.max(Math.abs(qlikValue), 1e-9);
  const diff = Math.abs(qlikValue - pbixValue);
  return Math.max(0, Math.min(1, 1 - diff / denom));
}

export function classifyPair(
  q: EvaluatorResult,
  p: EvaluatorResult,
  opts?: CompareOptions,
): {
  status: MeasureSampleStatus;
  matchPct: number | null;
  errorMessage: string | null;
} {
  if (!q.ok && !p.ok) {
    return {
      status: "qlik_error",
      matchPct: null,
      errorMessage: `qlik:${q.reason} ${q.message}; pbix:${p.reason} ${p.message}`,
    };
  }
  if (!q.ok) {
    return {
      status: "qlik_error",
      matchPct: null,
      errorMessage: `${q.reason}: ${q.message}`,
    };
  }
  if (!p.ok) {
    return {
      status: "pbix_error",
      matchPct: null,
      errorMessage: `${p.reason}: ${p.message}`,
    };
  }
  if (q.value === null && p.value === null) {
    return { status: "matched", matchPct: 1, errorMessage: null };
  }
  if (p.value === null) {
    return {
      status: "pbix_error",
      matchPct: null,
      errorMessage: "pbix returned null; measure missing or returned BLANK",
    };
  }
  if (q.value === null) {
    return {
      status: "qlik_error",
      matchPct: null,
      errorMessage: "qlik returned null; measure undefined for dimension tuple",
    };
  }
  const pct = matchPercent(q.value, p.value);
  const relTol = opts?.relTolerance ?? DEFAULT_REL_TOLERANCE;
  const absTol = opts?.absTolerance ?? DEFAULT_ABS_TOLERANCE;
  const diff = Math.abs(q.value - p.value);
  const ok = diff <= absTol || pct >= 1 - relTol;
  return {
    status: ok ? "matched" : "mismatched",
    matchPct: pct,
    errorMessage: null,
  };
}

export interface CompareMeasuresInput {
  jobId: string;
  qlik: MeasureEvaluator;
  pbix: MeasureEvaluator;
  measures: MeasureSpec[];
  dimensionTuples: DimensionTuple[];
  options?: CompareOptions;
}

export interface CompareMeasuresOutput {
  samples: InsertMeasureFidelitySample[];
  aggregate: {
    total: number;
    matched: number;
    mismatched: number;
    qlikErrors: number;
    pbixErrors: number;
    /** matched / (matched + mismatched); null when no comparable samples. */
    dataMatchPct: number | null;
  };
}

/**
 * Run both evaluators for every (measure, dim-tuple) and return the
 * full sample batch + an aggregate the caller can stamp on the
 * fidelity job. Caller is responsible for actually writing to
 * `measure_fidelity_samples` (storage layer keeps this fn pure).
 */
export async function compareMeasures(
  input: CompareMeasuresInput,
): Promise<CompareMeasuresOutput> {
  const samples: InsertMeasureFidelitySample[] = [];
  let matched = 0,
    mismatched = 0,
    qlikErrors = 0,
    pbixErrors = 0;
  for (const m of input.measures) {
    for (const dim of input.dimensionTuples) {
      const [q, p] = await Promise.all([
        input.qlik.evaluate({
          measureName: m.name,
          measureExpression: m.expression,
          dimensions: dim,
        }),
        input.pbix.evaluate({
          measureName: m.name,
          measureExpression: m.expression,
          dimensions: dim,
        }),
      ]);
      const cls = classifyPair(q, p, input.options);
      if (cls.status === "matched") matched++;
      else if (cls.status === "mismatched") mismatched++;
      else if (cls.status === "qlik_error") qlikErrors++;
      else if (cls.status === "pbix_error") pbixErrors++;
      samples.push({
        jobId: input.jobId,
        measureName: m.name,
        dimensionSignature: dim.signature,
        qlikValue: q.ok ? q.value : null,
        pbixValue: p.ok ? p.value : null,
        matchPct: cls.matchPct,
        status: cls.status,
        errorMessage: cls.errorMessage,
      });
    }
  }
  const denom = matched + mismatched;
  return {
    samples,
    aggregate: {
      total: samples.length,
      matched,
      mismatched,
      qlikErrors,
      pbixErrors,
      dataMatchPct: denom > 0 ? matched / denom : null,
    },
  };
}
