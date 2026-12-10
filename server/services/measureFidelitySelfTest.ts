/**
 * Task #215 — operator self-test / on-demand run helpers for the
 * measured measure-fidelity comparator.
 *
 * Why this exists:
 *   The comparator (`runMeasureFidelity`) runs fire-and-forget from the
 *   worker after a conversion and swallows every failure into a coarse
 *   typed outcome. That is the right behaviour for the hot path, but it
 *   leaves an operator who has just wired up their Qlik Engine + Power BI
 *   XMLA endpoints with no way to answer two go-live questions:
 *
 *     1. "Did my endpoint config actually resolve?" (status)
 *     2. "What are the real evaluated numbers on a representative
 *        migrated dashboard?" (run --job)
 *
 *   These helpers are pure (no DB, no network, no env access) so the CLI
 *   can format an honest readiness report and a run verdict that match
 *   the UI badge semantics in `deriveFidelityBadge` exactly — a badge
 *   reads "Measured" ONLY when a real comparison produced comparable
 *   samples; otherwise it degrades to "Heuristic estimate".
 *
 * The env/DB/network side-effects live in `server/cli.ts`, which passes
 * already-resolved values into these functions.
 */
import type { MeasureFidelityAggregate } from "@shared/schema";
import type { SamplingDensity } from "./measureFidelitySettings";

export interface MeasureFidelityReadinessInput {
  samplingDensity: SamplingDensity;
  sampleCount: number;
  /** From `loadMeasureFidelitySettings().xmla`. */
  xmlaEndpoint: string | null;
  xmlaTokenPresent: boolean;
  xmlaDatasetId: string | null;
  /** Admin-UI Qlik Engine URL override (settings.qlikEngine.url). */
  qlikUrlFromSettings: string | null;
  /** Env fallback base URL (`QLIK_BASELINE_BASE_URL`, via resolveQlikSenseConfig). */
  qlikUrlFromEnv: string | null;
  qlikTokenPresent: boolean;
  /** Default Qlik app id (settings.qlikEngine.appId); a per-job qlikAppId can still supply this. */
  qlikDefaultAppId: string | null;
}

export interface MeasureFidelityReadiness {
  densityOff: boolean;
  samplingDensity: SamplingDensity;
  sampleCount: number;
  xmlaEndpointResolved: boolean;
  xmlaEndpoint: string | null;
  xmlaTokenPresent: boolean;
  xmlaDatasetId: string | null;
  qlikUrlResolved: boolean;
  qlikUrl: string | null;
  qlikUrlSource: "admin-ui" | "env" | null;
  qlikTokenPresent: boolean;
  qlikDefaultAppId: string | null;
  /**
   * True when density is on AND both endpoints resolve. Note this does
   * NOT require a default app id — a per-job `qlikAppId` can supply it,
   * so a missing default surfaces as a warning, not a hard blocker.
   */
  wouldRun: boolean;
  /** Hard blockers preventing any run. */
  blockers: string[];
  /** Non-fatal notes (e.g. missing default app id, missing token). */
  warnings: string[];
}

/**
 * Fold the resolved settings + env into a readiness verdict. Pure —
 * mirrors the gate order in `runMeasureFidelity` (off → xmla → qlik).
 */
export function resolveMeasureFidelityReadiness(
  input: MeasureFidelityReadinessInput,
): MeasureFidelityReadiness {
  const densityOff = input.samplingDensity === "off" || input.sampleCount <= 0;
  const xmlaEndpointResolved = !!input.xmlaEndpoint;
  const qlikUrl = input.qlikUrlFromSettings ?? input.qlikUrlFromEnv ?? null;
  const qlikUrlResolved = !!qlikUrl;
  const qlikUrlSource: "admin-ui" | "env" | null = input.qlikUrlFromSettings
    ? "admin-ui"
    : input.qlikUrlFromEnv
      ? "env"
      : null;

  const blockers: string[] = [];
  if (densityOff) {
    blockers.push(
      "Sampling density is 'off' — the comparator is disabled and every badge stays 'Heuristic estimate'.",
    );
  }
  if (!xmlaEndpointResolved) {
    blockers.push(
      "XMLA endpoint is not configured (set via /admin/measure-fidelity or XMLA_ENDPOINT).",
    );
  }
  if (!qlikUrlResolved) {
    blockers.push(
      "Qlik Engine URL is not configured (set via /admin/measure-fidelity or QLIK_BASELINE_BASE_URL).",
    );
  }

  const warnings: string[] = [];
  if (!input.qlikDefaultAppId) {
    warnings.push(
      "No default Qlik app id — a run only works when the conversion job carries its own qlikAppId (set qlikEngine.appId to cover jobs that don't).",
    );
  }
  if (!input.qlikTokenPresent) {
    warnings.push(
      "No Qlik Engine bearer token — connections proceed unauthenticated; set one unless your Engine allows anonymous access.",
    );
  }
  if (xmlaEndpointResolved && !input.xmlaTokenPresent) {
    warnings.push(
      "No XMLA bearer token — the gateway must allow unauthenticated EVALUATE, otherwise every pbix sample errors.",
    );
  }

  return {
    densityOff,
    samplingDensity: input.samplingDensity,
    sampleCount: input.sampleCount,
    xmlaEndpointResolved,
    xmlaEndpoint: input.xmlaEndpoint,
    xmlaTokenPresent: input.xmlaTokenPresent,
    xmlaDatasetId: input.xmlaDatasetId,
    qlikUrlResolved,
    qlikUrl,
    qlikUrlSource,
    qlikTokenPresent: input.qlikTokenPresent,
    qlikDefaultAppId: input.qlikDefaultAppId,
    wouldRun: !densityOff && xmlaEndpointResolved && qlikUrlResolved,
    blockers,
    warnings,
  };
}

function yesNo(v: boolean): string {
  return v ? "yes" : "no";
}

/** Human-readable readiness report (one entry per line). */
export function formatReadinessLines(r: MeasureFidelityReadiness): string[] {
  const lines: string[] = [
    "  Measured measure-fidelity — configuration status",
    "  ────────────────────────────────────────────────",
    `  Sampling density : ${r.samplingDensity} (N=${r.sampleCount}${r.densityOff ? ", comparator disabled" : ""})`,
    `  XMLA endpoint    : ${r.xmlaEndpoint ?? "(unset)"}`,
    `  XMLA dataset id  : ${r.xmlaDatasetId ?? "(unset)"}`,
    `  XMLA token set   : ${yesNo(r.xmlaTokenPresent)}`,
    `  Qlik Engine URL  : ${r.qlikUrl ?? "(unset)"}${r.qlikUrlSource ? ` [${r.qlikUrlSource}]` : ""}`,
    `  Qlik token set   : ${yesNo(r.qlikTokenPresent)}`,
    `  Qlik default app : ${r.qlikDefaultAppId ?? "(unset)"}`,
    "",
    `  Comparator would run: ${yesNo(r.wouldRun)}`,
  ];
  if (r.blockers.length > 0) {
    lines.push("", "  Blockers:");
    for (const b of r.blockers) lines.push(`    ✖ ${b}`);
  }
  if (r.warnings.length > 0) {
    lines.push("", "  Warnings:");
    for (const w of r.warnings) lines.push(`    ! ${w}`);
  }
  lines.push(
    "",
    r.wouldRun
      ? "  Ready. Run a representative conversion:  measure-fidelity run --job <id>"
      : "  Not ready — resolve the blockers above, then re-run 'measure-fidelity status'.",
  );
  return lines;
}

export interface MeasureFidelityVerdict {
  /** True only when a real comparison produced comparable samples. */
  measured: boolean;
  /** Integer percentage (matched / matched+mismatched), or null. */
  dataPct: number | null;
  /** Badge label, identical in spirit to the UI's deriveFidelityBadge. */
  label: string;
}

/**
 * Compute the honest badge verdict for a stored aggregate. Mirrors the
 * data-only branch of `deriveFidelityBadge` (no visual fidelity payload):
 * "Measured" ONLY when there are comparable samples; otherwise
 * "Heuristic estimate".
 */
export function verdictForAggregate(
  agg: MeasureFidelityAggregate | null | undefined,
): MeasureFidelityVerdict {
  if (agg && agg.total > 0 && agg.dataMatchPct != null) {
    const dataPct = Math.round(agg.dataMatchPct * 100);
    const label =
      dataPct >= 100
        ? `Measured: ${dataPct}% data`
        : `Measured: ${dataPct}% data (${agg.mismatched} mismatched)`;
    return { measured: true, dataPct, label };
  }
  return { measured: false, dataPct: null, label: "Heuristic estimate" };
}

export interface RunOutcomeLike {
  status: string;
  insertedSamples: number;
  comparedMeasures: number;
  message?: string;
}

/** Human-readable summary of an on-demand `run --job` invocation. */
export function formatRunSummaryLines(
  jobId: string,
  outcome: RunOutcomeLike,
  agg: MeasureFidelityAggregate | null,
): string[] {
  const lines: string[] = [
    "  Measured measure-fidelity — on-demand run",
    "  ──────────────────────────────────────────",
    `  Conversion job   : ${jobId}`,
    `  Runner status    : ${outcome.status}`,
    `  Measures compared: ${outcome.comparedMeasures}`,
    `  Samples inserted : ${outcome.insertedSamples}`,
  ];
  if (outcome.message) lines.push(`  Message          : ${outcome.message}`);
  if (agg) {
    lines.push(
      "",
      `  matched=${agg.matched}  mismatched=${agg.mismatched}  qlik_errors=${agg.qlikErrors}  pbix_errors=${agg.pbixErrors}`,
    );
  }
  const verdict = verdictForAggregate(agg);
  lines.push("", `  Badge verdict    : ${verdict.label}`);
  lines.push(
    "",
    verdict.measured
      ? "  GO/NO-GO: measured numbers are live. Record this data % + any mismatches for sign-off."
      : "  GO/NO-GO: no measured numbers yet — badge stays 'Heuristic estimate'. Investigate the errors above before sign-off.",
  );
  return lines;
}
