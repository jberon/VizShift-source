/**
 * Task #499 — pilot coverage: scenario vocabulary, per-job classification,
 * estate coverage matrix, deterministic pilot-set recommendation, and the
 * pilot-plan export builders.
 *
 * Honesty rules this module enforces:
 *  - Scenario classification reads PERSISTED conversion metadata only (the
 *    recorded source kinds in a job's conversion report) — no re-parsing,
 *    no inference beyond the recorded kinds.
 *  - A recommendation is a suggestion with stated reasons (scenarios
 *    covered, triage state). It never asserts an app will pass a pilot —
 *    every export carries PILOT_SUGGESTION_DISCLAIMER verbatim.
 *  - Gaps are first-class findings: an empty scenario column, or a
 *    scenario with no completed app to pilot, is reported plainly and is
 *    never papered over with a filler candidate.
 *
 * All labels and sentences are single-sourced here (repo convention);
 * server and client render them verbatim.
 */
import type { ConversionReport, TriageVerdict } from "./schema";
import { csvField } from "./csv";

// ─── Scenario vocabulary ─────────────────────────────────────────────────

export const PILOT_SCENARIO_VALUES = [
  "onprem_db",
  "qvd",
  "api",
  "file",
  "other",
] as const;
export type PilotScenario = (typeof PILOT_SCENARIO_VALUES)[number];

export const PILOT_SCENARIO_LABELS: Record<PilotScenario, string> = {
  onprem_db: "On-prem database",
  qvd: "QVD files",
  api: "API / web service",
  file: "File-based (Excel, CSV, SharePoint)",
  other: "Other sources",
};

/**
 * The three scenarios a pilot conversation is expected to cover (per the
 * evaluator's brief). Absence of a CORE scenario is always reported as a
 * gap; other scenarios only produce gaps when they exist in the estate
 * but can't be piloted.
 */
export const CORE_PILOT_SCENARIOS: readonly PilotScenario[] = ["onprem_db", "qvd", "api"];

/**
 * Recorded source kind → pilot scenario. `null` = load-script-internal
 * (resident/inline/mapping/preceding) — data that lives inside the app,
 * not an external source, so it creates no pilot scenario. Kinds not
 * listed here (binary, unknown, future kinds) classify as "other":
 * externally-sourced but of unclassified shape.
 */
const KIND_TO_SCENARIO: Record<string, PilotScenario | null> = {
  sql_server: "onprem_db",
  oracle: "onprem_db",
  postgres: "onprem_db",
  mysql: "onprem_db",
  odbc: "onprem_db",
  qvd: "qvd",
  rest: "api",
  excel: "file",
  csv: "file",
  xml: "file",
  parquet: "file",
  sharepoint: "file",
  resident: null,
  inline: null,
  mapping: null,
  preceding: null,
};

export function scenarioForSourceKind(kind: string | undefined | null): PilotScenario | null {
  if (!kind) return "other";
  if (Object.prototype.hasOwnProperty.call(KIND_TO_SCENARIO, kind)) {
    return KIND_TO_SCENARIO[kind];
  }
  return "other";
}

// ─── Per-job classification ──────────────────────────────────────────────

export type PilotPrimaryScenario = PilotScenario | "mixed" | "internal_only" | "unclassified";

export const PILOT_PRIMARY_LABELS: Record<PilotPrimaryScenario, string> = {
  ...PILOT_SCENARIO_LABELS,
  mixed: "Mixed sources",
  internal_only: "No external sources",
  unclassified: "Not classifiable yet",
};

export interface JobScenarioSummary {
  /** False when the job has no persisted source rows to read (no report). */
  classifiable: boolean;
  /** External-source scenarios present, in canonical order. */
  scenarios: PilotScenario[];
  /** Classifiable, but every recorded source is app-internal. */
  internalOnly: boolean;
  primary: PilotPrimaryScenario;
  primaryLabel: string;
}

export function classifyJobScenarios(
  report: ConversionReport | null | undefined,
): JobScenarioSummary {
  const rows = report?.mFidelity?.dataSources;
  if (!Array.isArray(rows)) {
    return {
      classifiable: false,
      scenarios: [],
      internalOnly: false,
      primary: "unclassified",
      primaryLabel: PILOT_PRIMARY_LABELS.unclassified,
    };
  }
  const present: Partial<Record<PilotScenario, true>> = {};
  rows.forEach((r) => {
    const s = scenarioForSourceKind((r as { kind?: string }).kind);
    if (s) present[s] = true;
  });
  const scenarios = PILOT_SCENARIO_VALUES.filter((s) => present[s] === true);
  if (scenarios.length === 0) {
    return {
      classifiable: true,
      scenarios,
      internalOnly: true,
      primary: "internal_only",
      primaryLabel: PILOT_PRIMARY_LABELS.internal_only,
    };
  }
  const primary: PilotPrimaryScenario = scenarios.length === 1 ? scenarios[0] : "mixed";
  return {
    classifiable: true,
    scenarios,
    internalOnly: false,
    primary,
    primaryLabel: PILOT_PRIMARY_LABELS[primary],
  };
}

// ─── Coverage matrix (scenario × triage) ─────────────────────────────────

export interface PilotMatrixInput {
  summary: JobScenarioSummary;
  verdict: TriageVerdict;
}

export interface PilotCoverageMatrixRow {
  scenario: PilotScenario;
  scenarioLabel: string;
  autoReady: number;
  needsReview: number;
  notReady: number;
  /** Jobs whose scenario set includes this scenario (any triage state). */
  total: number;
}

export interface PilotCoverageMatrix {
  /** Always all five scenario rows — a zero column IS the finding. */
  rows: PilotCoverageMatrixRow[];
  totalJobs: number;
  classifiable: number;
  /** Jobs with no persisted source rows to read (conversion not finished, or report missing). */
  unclassifiable: number;
  /** Classifiable jobs whose recorded sources are all app-internal. */
  internalOnly: number;
}

export function buildPilotCoverageMatrix(inputs: PilotMatrixInput[]): PilotCoverageMatrix {
  const rowsByScenario: Record<PilotScenario, PilotCoverageMatrixRow> = {} as Record<
    PilotScenario,
    PilotCoverageMatrixRow
  >;
  PILOT_SCENARIO_VALUES.forEach((s) => {
    rowsByScenario[s] = {
      scenario: s,
      scenarioLabel: PILOT_SCENARIO_LABELS[s],
      autoReady: 0,
      needsReview: 0,
      notReady: 0,
      total: 0,
    };
  });
  let classifiable = 0;
  let unclassifiable = 0;
  let internalOnly = 0;
  inputs.forEach((input) => {
    if (!input.summary.classifiable) {
      unclassifiable += 1;
      return;
    }
    classifiable += 1;
    if (input.summary.internalOnly) {
      internalOnly += 1;
      return;
    }
    input.summary.scenarios.forEach((s) => {
      const row = rowsByScenario[s];
      row.total += 1;
      if (input.verdict === "auto_ready") row.autoReady += 1;
      else if (input.verdict === "needs_review") row.needsReview += 1;
      else row.notReady += 1;
    });
  });
  return {
    rows: PILOT_SCENARIO_VALUES.map((s) => rowsByScenario[s]),
    totalJobs: inputs.length,
    classifiable,
    unclassifiable,
    internalOnly,
  };
}

// ─── Deterministic pilot-set recommendation ──────────────────────────────

export const PILOT_VERDICT_LABELS: Record<TriageVerdict, string> = {
  auto_ready: "Zero-touch ready",
  needs_review: "Needs review",
  not_ready: "Not ready",
};

export const PILOT_SUGGESTION_DISCLAIMER =
  "Suggestions come from recorded conversion facts only (source kinds and triage state) — being picked does not assert an app will pass the pilot.";

export const PILOT_EMPTY_SET_MESSAGE =
  "No completed conversions are available to pilot yet.";

/** Emitted only when the SELECTION leaves no gap of any kind. */
export const PILOT_NO_GAPS_MESSAGE =
  "None — this selection exercises every scenario recorded in the estate that a completed conversion can cover.";

/** Plan-document headings — chosen server-side, never by the client. */
export const PILOT_PLAN_HEADINGS = {
  recommended: "Recommended pilot set",
  selected: "Selected pilot set",
} as const;
export type PilotPlanHeadingKind = keyof typeof PILOT_PLAN_HEADINGS;

/**
 * Card copy for the coverage page. No cardinality claim ("smallest") —
 * the recommender is a deterministic greedy cover, which is not guaranteed
 * to be minimum-cardinality, so we never assert that anywhere.
 */
export const PILOT_SET_CARD_COPY = {
  recommended: {
    title: "Recommended pilot set",
    description:
      "A deterministic suggestion from recorded conversion facts — it exercises every scenario a completed conversion can cover today.",
  },
  customized: {
    title: "Pilot selection (customized)",
    description:
      "Your swapped picks. Each scenario slot still holds an app that covers it; the facts shown are unchanged.",
  },
} as const;

export interface PilotJobInput {
  jobId: string;
  jobName: string;
  completed: boolean;
  verdict: TriageVerdict;
  /** Triage reason sentences, already human-readable. */
  triageReasons: string[];
  /** Sum of triage signal counts — deterministic tie-break, lower first. */
  signalsTotal: number;
  scenarios: PilotScenario[];
}

export interface PilotCandidate {
  jobId: string;
  jobName: string;
  scenarios: PilotScenario[];
  scenarioLabels: string[];
  verdict: TriageVerdict;
  verdictLabel: string;
  /** Why this candidate is suggested — rendered verbatim. */
  reasons: string[];
}

export interface PilotScenarioSlot {
  scenario: PilotScenario;
  scenarioLabel: string;
  /** Member of the recommended set that covers this scenario. */
  pickedJobId: string | null;
  /** All completed candidates covering this scenario, best first. */
  candidates: PilotCandidate[];
}

export interface PilotGap {
  scenario: PilotScenario;
  scenarioLabel: string;
  kind: "not_yet_pilotable" | "absent" | "not_selected";
  message: string;
}

export interface PilotRecommendation {
  /** Recommended representative set, in pick order (greedy; not guaranteed minimum). */
  set: PilotCandidate[];
  slots: PilotScenarioSlot[];
  gaps: PilotGap[];
}

/** Full-coverage candidate description (stable under operator swaps). */
export function describePilotCandidate(input: PilotJobInput): PilotCandidate {
  const scenarioLabels = input.scenarios.map((s) => PILOT_SCENARIO_LABELS[s]);
  const reasons: string[] = [`Covers: ${scenarioLabels.join(", ")}.`];
  if (input.verdict === "auto_ready") {
    reasons.push("Conversion completed with nothing flagged — zero-touch ready.");
  } else if (input.verdict === "needs_review") {
    const detail =
      input.triageReasons.length > 0 ? `: ${input.triageReasons.slice(0, 2).join("; ")}` : "";
    reasons.push(`Flagged for review before piloting${detail}.`);
  } else {
    reasons.push("Conversion isn't finished — not a pilot candidate yet.");
  }
  return {
    jobId: input.jobId,
    jobName: input.jobName,
    scenarios: input.scenarios,
    scenarioLabels,
    verdict: input.verdict,
    verdictLabel: PILOT_VERDICT_LABELS[input.verdict],
    reasons,
  };
}

const VERDICT_RANK: Record<TriageVerdict, number> = {
  auto_ready: 0,
  needs_review: 1,
  not_ready: 2,
};

/** Total order so the recommendation is deterministic for a given estate. */
function rankCompare(a: PilotJobInput, b: PilotJobInput): number {
  const byVerdict = VERDICT_RANK[a.verdict] - VERDICT_RANK[b.verdict];
  if (byVerdict !== 0) return byVerdict;
  const bySignals = a.signalsTotal - b.signalsTotal;
  if (bySignals !== 0) return bySignals;
  // Codepoint compare (NOT localeCompare — locale varies by environment).
  if (a.jobName < b.jobName) return -1;
  if (a.jobName > b.jobName) return 1;
  if (a.jobId < b.jobId) return -1;
  if (a.jobId > b.jobId) return 1;
  return 0;
}

/**
 * Deterministic greedy set cover — NOT guaranteed minimum-cardinality, which
 * is why no user-facing surface may claim "minimal" or "smallest" — over the
 * scenarios that completed jobs can
 * cover: repeatedly pick the candidate covering the most uncovered
 * scenarios; ties break by triage rank, then fewer flagged signals, then
 * name, then id. Input order never affects the result.
 */
export function recommendPilotSet(jobs: PilotJobInput[]): PilotRecommendation {
  const eligible = jobs
    .filter((j) => j.completed && j.scenarios.length > 0)
    .slice()
    .sort(rankCompare);

  const coverable: Partial<Record<PilotScenario, true>> = {};
  eligible.forEach((j) => {
    j.scenarios.forEach((s) => {
      coverable[s] = true;
    });
  });

  const uncovered: Partial<Record<PilotScenario, true>> = { ...coverable };
  const uncoveredCount = (): number =>
    PILOT_SCENARIO_VALUES.filter((s) => uncovered[s] === true).length;

  const describedById: Record<string, PilotCandidate> = {};
  const describe = (j: PilotJobInput): PilotCandidate => {
    if (!describedById[j.jobId]) describedById[j.jobId] = describePilotCandidate(j);
    return describedById[j.jobId];
  };

  const set: PilotCandidate[] = [];
  const inSet: Record<string, true> = {};
  while (uncoveredCount() > 0) {
    let best: PilotJobInput | null = null;
    let bestGain = 0;
    // eligible is rank-sorted, so the FIRST candidate with the max gain
    // wins ties — deterministic by construction.
    eligible.forEach((j) => {
      if (inSet[j.jobId]) return;
      const gain = j.scenarios.filter((s) => uncovered[s] === true).length;
      if (gain > bestGain) {
        bestGain = gain;
        best = j;
      }
    });
    if (!best) break; // nothing left can cover anything (shouldn't happen)
    const picked: PilotJobInput = best;
    inSet[picked.jobId] = true;
    set.push(describe(picked));
    picked.scenarios.forEach((s) => {
      delete uncovered[s];
    });
  }

  const slots: PilotScenarioSlot[] = PILOT_SCENARIO_VALUES.filter(
    (s) => coverable[s] === true,
  ).map((s) => {
    const candidates = eligible
      .filter((j) => j.scenarios.indexOf(s) !== -1)
      .map(describe);
    let pickedJobId: string | null = null;
    set.forEach((c) => {
      if (pickedJobId === null && c.scenarios.indexOf(s) !== -1) pickedJobId = c.jobId;
    });
    return { scenario: s, scenarioLabel: PILOT_SCENARIO_LABELS[s], pickedJobId, candidates };
  });

  const covered: PilotScenario[] = PILOT_SCENARIO_VALUES.filter((s) => coverable[s] === true);
  return { set, slots, gaps: buildSelectionGaps(covered, jobs) };
}

/**
 * Honest gap list for a SPECIFIC selection of scenarios (what a chosen set
 * of apps actually covers), evaluated against the whole estate:
 *  - `not_selected`  — completed apps could cover it, but the selection doesn't;
 *  - `not_yet_pilotable` — recorded in the estate, but no completed app covers it;
 *  - `absent`        — core scenario with no recorded source anywhere.
 * The recommendation covers everything coverable, so for it only the last
 * two forms can appear. One canonical-order pass; one gap per scenario.
 */
export function buildSelectionGaps(
  selectedScenarios: PilotScenario[],
  jobs: PilotJobInput[],
): PilotGap[] {
  const selected: Partial<Record<PilotScenario, true>> = {};
  selectedScenarios.forEach((s) => {
    selected[s] = true;
  });
  const presentAnywhere: Partial<Record<PilotScenario, number>> = {};
  const completedCovering: Partial<Record<PilotScenario, number>> = {};
  jobs.forEach((j) => {
    j.scenarios.forEach((s) => {
      presentAnywhere[s] = (presentAnywhere[s] ?? 0) + 1;
      if (j.completed) completedCovering[s] = (completedCovering[s] ?? 0) + 1;
    });
  });

  const gaps: PilotGap[] = [];
  PILOT_SCENARIO_VALUES.forEach((s) => {
    if (selected[s] === true) return;
    const label = PILOT_SCENARIO_LABELS[s];
    const completedN = completedCovering[s] ?? 0;
    const anyN = presentAnywhere[s] ?? 0;
    if (completedN > 0) {
      gaps.push({
        scenario: s,
        scenarioLabel: label,
        kind: "not_selected",
        message: `${completedN} completed app${completedN === 1 ? "" : "s"} can cover ${label}, but none is in this selection — the plan does not exercise this scenario.`,
      });
    } else if (anyN > 0) {
      gaps.push({
        scenario: s,
        scenarioLabel: label,
        kind: "not_yet_pilotable",
        message: `${anyN} app${anyN === 1 ? "" : "s"} record${anyN === 1 ? "s" : ""} ${label} sources, but none has completed conversion — this scenario can't be piloted yet.`,
      });
    } else if (CORE_PILOT_SCENARIOS.indexOf(s) !== -1) {
      gaps.push({
        scenario: s,
        scenarioLabel: label,
        kind: "absent",
        message: `No app in the estate records ${label} sources — the pilot can't cover this scenario.`,
      });
    }
  });
  return gaps;
}

// ─── Pilot plan exports (CSV / Markdown) ─────────────────────────────────

export function pilotPlanToCsv(
  set: PilotCandidate[],
  gaps: PilotGap[],
  generatedAt: string,
): string {
  const lines: string[] = ["row_type,app,scenarios,triage,notes"];
  set.forEach((c) => {
    lines.push(
      [
        "candidate",
        csvField(c.jobName),
        csvField(c.scenarioLabels.join("; ")),
        csvField(c.verdictLabel),
        csvField(c.reasons.join(" ")),
      ].join(","),
    );
  });
  gaps.forEach((g) => {
    lines.push(["gap", "", csvField(g.scenarioLabel), "", csvField(g.message)].join(","));
  });
  lines.push(["note", "", "", "", csvField(`Generated ${generatedAt}. ${PILOT_SUGGESTION_DISCLAIMER}`)].join(","));
  return lines.join("\r\n") + "\r\n";
}

/** Escape a cell for a Markdown table. */
function mdCell(s: string): string {
  return s.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

export function pilotPlanToMarkdown(
  set: PilotCandidate[],
  gaps: PilotGap[],
  generatedAt: string,
  headingKind: PilotPlanHeadingKind,
): string {
  const out: string[] = [];
  out.push("# Pilot coverage plan");
  out.push("");
  out.push(`Generated ${generatedAt}.`);
  out.push("");
  out.push(`> ${PILOT_SUGGESTION_DISCLAIMER}`);
  out.push("");
  out.push(`## ${PILOT_PLAN_HEADINGS[headingKind]}`);
  out.push("");
  if (set.length === 0) {
    out.push(`_${PILOT_EMPTY_SET_MESSAGE}_`);
  } else {
    out.push("| App | Scenarios | Conversion triage | Why suggested |");
    out.push("| --- | --- | --- | --- |");
    set.forEach((c) => {
      out.push(
        `| ${mdCell(c.jobName)} | ${mdCell(c.scenarioLabels.join(", "))} | ${mdCell(c.verdictLabel)} | ${mdCell(c.reasons.join(" "))} |`,
      );
    });
  }
  out.push("");
  out.push("## Coverage gaps");
  out.push("");
  if (gaps.length === 0) {
    out.push(PILOT_NO_GAPS_MESSAGE);
  } else {
    gaps.forEach((g) => {
      out.push(`- **${g.scenarioLabel}:** ${g.message}`);
    });
  }
  out.push("");
  return out.join("\n");
}
