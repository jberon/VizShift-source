import type { ValidationRule, ValidationStatus } from "@shared/schema";

/**
 * Honest validation evaluator.
 *
 * Replaces the previous `Math.random() > 0.3` stub in the
 * `/api/validation-rules/:id/run` route, which fabricated pass/fail
 * verdicts with no basis in real data — a direct violation of the
 * honesty policy (docs/honesty-policy.md) and disqualifying for a
 * healthcare migration tool where validation IS the trust contract.
 *
 * VizShift does not (yet) execute the source Qlik query and the target
 * Power BI / DAX query itself — that requires live Qlik + Power BI
 * (XMLA) connections wired per rule. Until that exists, the ONLY honest
 * behaviour is:
 *   - compute a real, deterministic verdict when measured values are
 *     supplied (by the analyst) or an `expectedValue` baseline is set on
 *     the rule, comparing them per the rule's tolerance; OR
 *   - return an explicit `pending` ("not executed") result that says
 *     exactly what is missing — NEVER a fabricated passed/failed.
 */

export interface MeasuredValues {
  sourceValue?: number | string | null;
  targetValue?: number | string | null;
}

export interface EvaluatedValidation {
  status: ValidationStatus;
  sourceValue: string | null;
  targetValue: string | null;
  discrepancy: string | null;
  discrepancyPercent: number | null;
  errorMessage: string | null;
}

function toNumber(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const s = String(v).trim();
  if (s === "") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

// A blank or whitespace-only string carries no measured value — treat it as
// absent so it takes the honest `pending` path rather than being compared as
// an empty string (which would fabricate a `failed` verdict).
function presentOrNull(
  v: number | string | null | undefined,
): number | string | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "string" && v.trim() === "") return null;
  return v;
}

export function evaluateValidationRule(
  rule: Pick<ValidationRule, "expectedValue" | "tolerancePercent">,
  measured: MeasuredValues,
): EvaluatedValidation {
  const source = presentOrNull(measured.sourceValue);
  // The comparison baseline is the measured target when present, otherwise
  // the rule's declared expectedValue.
  const target =
    presentOrNull(measured.targetValue) ?? presentOrNull(rule.expectedValue);

  // ── Honest non-executable paths ──────────────────────────────────────
  if (source === null && target === null) {
    return {
      status: "pending",
      sourceValue: null,
      targetValue: null,
      discrepancy: null,
      discrepancyPercent: null,
      errorMessage:
        "Not executed: no measured values available. Supply sourceValue and targetValue " +
        "(or set the rule's expectedValue) — automated live Qlik/Power BI query execution " +
        "is not configured in this environment.",
    };
  }
  if (source === null || target === null) {
    return {
      status: "pending",
      sourceValue: source === null ? null : String(source),
      targetValue: target === null ? null : String(target),
      discrepancy: null,
      discrepancyPercent: null,
      errorMessage:
        "Not executed: only one side is available. Supply both a source and a target value " +
        "(or an expectedValue baseline) to produce a verdict.",
    };
  }

  const tolerance = rule.tolerancePercent ?? 0;
  const srcNum = toNumber(source);
  const tgtNum = toNumber(target);

  // ── Numeric comparison (row_count, aggregation, kpi, distinct_count,
  //    range_check, null_check — all numeric metrics) ────────────────────
  if (srcNum !== null && tgtNum !== null) {
    const discrepancy = Math.abs(srcNum - tgtNum);
    const denom = Math.abs(tgtNum);
    const discrepancyPercent =
      denom === 0 ? (discrepancy === 0 ? 0 : 100) : (discrepancy / denom) * 100;
    const exact = discrepancy === 0;
    const withinTolerance = discrepancyPercent <= tolerance;

    let status: ValidationStatus;
    if (exact) status = "passed";
    else if (withinTolerance) status = "warning"; // matches within tolerance, not exact
    else status = "failed";

    return {
      status,
      sourceValue: String(srcNum),
      targetValue: String(tgtNum),
      discrepancy: String(discrepancy),
      discrepancyPercent: Number(discrepancyPercent.toFixed(4)),
      errorMessage:
        status === "failed"
          ? `Source ${srcNum} vs target ${tgtNum} differ by ${discrepancyPercent.toFixed(
              2,
            )}% (tolerance ${tolerance}%).`
          : status === "warning"
            ? `Within tolerance: source ${srcNum} vs target ${tgtNum} differ by ${discrepancyPercent.toFixed(
                2,
              )}% (<= ${tolerance}%).`
            : null,
    };
  }

  // ── Non-numeric comparison (e.g. custom_query returning a label) ──────
  const srcStr = String(source).trim();
  const tgtStr = String(target).trim();
  const equal = srcStr === tgtStr;
  return {
    status: equal ? "passed" : "failed",
    sourceValue: srcStr,
    targetValue: tgtStr,
    discrepancy: equal ? "0" : `"${srcStr}" != "${tgtStr}"`,
    discrepancyPercent: equal ? 0 : 100,
    errorMessage: equal
      ? null
      : `Source "${srcStr}" does not match target "${tgtStr}".`,
  };
}
