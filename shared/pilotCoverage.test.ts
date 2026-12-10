/**
 * Task #499 — unit tests for the pure pilot-coverage module.
 *
 * Honesty edges pinned here:
 *  - classification reads recorded kinds only; internal kinds create no
 *    scenario; unknown shapes go to "other", never guessed into a bucket;
 *  - the matrix always shows all five scenario rows (zero IS the finding);
 *  - the recommendation is deterministic regardless of input order and
 *    never fills a gap with an ineligible candidate;
 *  - exports carry the disclaimer and the gaps verbatim.
 */
import { describe, it, expect } from "vitest";
import {
  scenarioForSourceKind,
  classifyJobScenarios,
  buildPilotCoverageMatrix,
  describePilotCandidate,
  recommendPilotSet,
  buildSelectionGaps,
  pilotPlanToCsv,
  pilotPlanToMarkdown,
  PILOT_SUGGESTION_DISCLAIMER,
  PILOT_NO_GAPS_MESSAGE,
  PILOT_SCENARIO_LABELS,
  type PilotJobInput,
} from "./pilotCoverage";
import type { ConversionReport } from "./schema";

function reportWithKinds(kinds: string[]): ConversionReport {
  return {
    mFidelity: {
      dataSources: kinds.map((kind, i) => ({
        name: `src${i}`,
        type: "other",
        kind,
      })),
    },
  } as unknown as ConversionReport;
}

describe("scenarioForSourceKind", () => {
  it("maps database engines to onprem_db", () => {
    ["sql_server", "oracle", "postgres", "mysql", "odbc"].forEach((k) => {
      expect(scenarioForSourceKind(k)).toBe("onprem_db");
    });
  });

  it("maps qvd/rest/file kinds to their scenarios", () => {
    expect(scenarioForSourceKind("qvd")).toBe("qvd");
    expect(scenarioForSourceKind("rest")).toBe("api");
    ["excel", "csv", "xml", "parquet", "sharepoint"].forEach((k) => {
      expect(scenarioForSourceKind(k)).toBe("file");
    });
  });

  it("internal load-script kinds create NO scenario", () => {
    ["resident", "inline", "mapping", "preceding"].forEach((k) => {
      expect(scenarioForSourceKind(k)).toBeNull();
    });
  });

  it("unknown shapes classify as other — never guessed into a bucket", () => {
    expect(scenarioForSourceKind("binary")).toBe("other");
    expect(scenarioForSourceKind("unknown")).toBe("other");
    expect(scenarioForSourceKind("some_future_kind")).toBe("other");
    expect(scenarioForSourceKind(undefined)).toBe("other");
  });
});

describe("classifyJobScenarios", () => {
  it("no report → unclassified, not classifiable", () => {
    const s = classifyJobScenarios(null);
    expect(s.classifiable).toBe(false);
    expect(s.primary).toBe("unclassified");
    expect(s.scenarios).toEqual([]);
  });

  it("report without source rows → unclassified", () => {
    const s = classifyJobScenarios({} as ConversionReport);
    expect(s.classifiable).toBe(false);
  });

  it("empty source list → internal-only (stated, not hidden)", () => {
    const s = classifyJobScenarios(reportWithKinds([]));
    expect(s.classifiable).toBe(true);
    expect(s.internalOnly).toBe(true);
    expect(s.primary).toBe("internal_only");
  });

  it("inline/resident-only apps are internal-only", () => {
    const s = classifyJobScenarios(reportWithKinds(["inline", "resident"]));
    expect(s.internalOnly).toBe(true);
    expect(s.scenarios).toEqual([]);
  });

  it("single scenario becomes the primary", () => {
    const s = classifyJobScenarios(reportWithKinds(["sql_server", "sql_server", "inline"]));
    expect(s.scenarios).toEqual(["onprem_db"]);
    expect(s.primary).toBe("onprem_db");
    expect(s.primaryLabel).toBe(PILOT_SCENARIO_LABELS.onprem_db);
  });

  it("multiple scenarios → mixed, canonical order", () => {
    const s = classifyJobScenarios(reportWithKinds(["rest", "qvd", "sql_server"]));
    expect(s.scenarios).toEqual(["onprem_db", "qvd", "api"]);
    expect(s.primary).toBe("mixed");
  });
});

describe("buildPilotCoverageMatrix", () => {
  it("always emits all five rows, zeros preserved", () => {
    const m = buildPilotCoverageMatrix([]);
    expect(m.rows).toHaveLength(5);
    expect(m.rows.every((r) => r.total === 0)).toBe(true);
  });

  it("counts jobs per scenario × verdict; mixed jobs count in each scenario they touch", () => {
    const m = buildPilotCoverageMatrix([
      { summary: classifyJobScenarios(reportWithKinds(["sql_server"])), verdict: "auto_ready" },
      { summary: classifyJobScenarios(reportWithKinds(["qvd", "rest"])), verdict: "needs_review" },
      { summary: classifyJobScenarios(null), verdict: "not_ready" },
      { summary: classifyJobScenarios(reportWithKinds(["inline"])), verdict: "auto_ready" },
    ]);
    const row = (s: string) => m.rows.filter((r) => r.scenario === s)[0];
    expect(row("onprem_db").autoReady).toBe(1);
    expect(row("qvd").needsReview).toBe(1);
    expect(row("api").needsReview).toBe(1);
    expect(row("file").total).toBe(0);
    expect(m.totalJobs).toBe(4);
    expect(m.classifiable).toBe(3);
    expect(m.unclassifiable).toBe(1);
    expect(m.internalOnly).toBe(1);
  });
});

function input(partial: Partial<PilotJobInput> & { jobId: string }): PilotJobInput {
  return {
    jobName: partial.jobId,
    completed: true,
    verdict: "auto_ready",
    triageReasons: [],
    signalsTotal: 0,
    scenarios: ["onprem_db"],
    ...partial,
  };
}

describe("describePilotCandidate", () => {
  it("states coverage and the zero-touch triage state", () => {
    const c = describePilotCandidate(input({ jobId: "a", scenarios: ["qvd", "api"] }));
    expect(c.reasons[0]).toBe("Covers: QVD files, API / web service.");
    expect(c.reasons[1]).toContain("zero-touch ready");
  });

  it("discloses review flags (first two triage reasons) without asserting success", () => {
    const c = describePilotCandidate(
      input({
        jobId: "a",
        verdict: "needs_review",
        triageReasons: ["2 expressions need manual rewrite", "1 visual fell back", "third"],
      }),
    );
    expect(c.reasons[1]).toContain("Flagged for review before piloting");
    expect(c.reasons[1]).toContain("2 expressions need manual rewrite");
    expect(c.reasons[1]).not.toContain("third");
  });
});

describe("recommendPilotSet", () => {
  it("prefers one multi-scenario app over two singles (greedy coverage-first pick)", () => {
    const r = recommendPilotSet([
      input({ jobId: "a", scenarios: ["onprem_db"] }),
      input({ jobId: "b", scenarios: ["qvd"] }),
      input({ jobId: "c", verdict: "needs_review", scenarios: ["onprem_db", "qvd"] }),
    ]);
    expect(r.set.map((c) => c.jobId)).toEqual(["c"]);
    // api is a CORE scenario absent from this estate — still reported.
    expect(r.gaps.map((g) => g.scenario)).toEqual(["api"]);
  });

  it("prefers auto-ready on equal coverage", () => {
    const r = recommendPilotSet([
      input({ jobId: "b", verdict: "needs_review", signalsTotal: 3 }),
      input({ jobId: "a" }),
    ]);
    expect(r.set.map((c) => c.jobId)).toEqual(["a"]);
  });

  it("breaks remaining ties by fewer flagged signals, then name", () => {
    const byName = recommendPilotSet([
      input({ jobId: "z", jobName: "Zeta" }),
      input({ jobId: "m", jobName: "Alpha" }),
    ]);
    expect(byName.set[0].jobId).toBe("m");
    const bySignals = recommendPilotSet([
      input({ jobId: "x", jobName: "Alpha", verdict: "needs_review", signalsTotal: 5 }),
      input({ jobId: "y", jobName: "Zeta", verdict: "needs_review", signalsTotal: 1 }),
    ]);
    expect(bySignals.set[0].jobId).toBe("y");
  });

  it("is deterministic regardless of input order", () => {
    const jobs = [
      input({ jobId: "a", scenarios: ["onprem_db"] }),
      input({ jobId: "b", verdict: "needs_review", scenarios: ["qvd", "api"] }),
      input({ jobId: "c", scenarios: ["qvd"] }),
      input({ jobId: "d", verdict: "needs_review", scenarios: ["file"] }),
    ];
    const forward = recommendPilotSet(jobs);
    const reversed = recommendPilotSet(jobs.slice().reverse());
    expect(reversed.set.map((c) => c.jobId)).toEqual(forward.set.map((c) => c.jobId));
    // c (qvd) adds nothing once b covered qvd+api — the greedy set excludes it.
    expect(forward.set.map((c) => c.jobId)).toEqual(["b", "a", "d"]);
  });

  it("never fills a gap: non-completed apps are not candidates", () => {
    const r = recommendPilotSet([
      input({ jobId: "a", scenarios: ["onprem_db"] }),
      input({ jobId: "b", completed: false, verdict: "not_ready", scenarios: ["api"] }),
    ]);
    expect(r.set.map((c) => c.jobId)).toEqual(["a"]);
    const apiGap = r.gaps.filter((g) => g.scenario === "api")[0];
    expect(apiGap.kind).toBe("not_yet_pilotable");
    expect(apiGap.message).toContain("none has completed conversion");
  });

  it("reports an absent CORE scenario as a first-class gap", () => {
    const r = recommendPilotSet([input({ jobId: "a", scenarios: ["onprem_db", "qvd"] })]);
    const gapScenarios = r.gaps.map((g) => g.scenario);
    expect(gapScenarios).toContain("api");
    const api = r.gaps.filter((g) => g.scenario === "api")[0];
    expect(api.kind).toBe("absent");
    expect(api.message).toContain("No app in the estate records");
    // Non-core absent scenarios produce no gap noise.
    expect(gapScenarios).not.toContain("file");
    expect(gapScenarios).not.toContain("other");
  });

  it("slots list candidates best-first with the set's pick marked", () => {
    const r = recommendPilotSet([
      input({ jobId: "good", jobName: "Good" }),
      input({ jobId: "flagged", jobName: "Flagged", verdict: "needs_review", signalsTotal: 2 }),
    ]);
    const slot = r.slots.filter((s) => s.scenario === "onprem_db")[0];
    expect(slot.pickedJobId).toBe("good");
    expect(slot.candidates.map((c) => c.jobId)).toEqual(["good", "flagged"]);
  });

  it("an empty estate recommends nothing and reports the core trio absent", () => {
    const r = recommendPilotSet([]);
    expect(r.set).toEqual([]);
    expect(r.slots).toEqual([]);
    expect(r.gaps.map((g) => g.scenario)).toEqual(["onprem_db", "qvd", "api"]);
  });
});

describe("recommendPilotSet — greedy is not guaranteed minimum (why no surface claims minimality)", () => {
  it("can return more apps than the true minimum cover; every claim stays cardinality-free", () => {
    // True minimum here is 2 (b + c cover all four scenarios), but greedy
    // ties on initial coverage (2 each), picks "a" by name, and ends with 3.
    // This is exactly why UI/exports say "recommended", never "minimal".
    const r = recommendPilotSet([
      input({ jobId: "a", jobName: "a", scenarios: ["onprem_db", "qvd"] }),
      input({ jobId: "b", jobName: "b", scenarios: ["onprem_db", "api"] }),
      input({ jobId: "c", jobName: "c", scenarios: ["qvd", "file"] }),
    ]);
    expect(r.set.map((x) => x.jobId)).toEqual(["a", "b", "c"]);
    expect(r.gaps).toEqual([]); // full coverage is still guaranteed
  });
});

describe("buildSelectionGaps", () => {
  const estate = [
    input({ jobId: "a", scenarios: ["onprem_db"] }),
    input({ jobId: "b", scenarios: ["qvd", "api"] }),
    input({ jobId: "c", completed: false, verdict: "not_ready", scenarios: ["file"] }),
  ];

  it("flags coverable scenarios the selection skips as not_selected", () => {
    const gaps = buildSelectionGaps(["onprem_db"], estate);
    const byScenario: Record<string, (typeof gaps)[number]> = {};
    gaps.forEach((g) => {
      byScenario[g.scenario] = g;
    });
    expect(byScenario.qvd.kind).toBe("not_selected");
    expect(byScenario.qvd.message).toContain("none is in this selection");
    expect(byScenario.api.kind).toBe("not_selected");
    // file exists but has no completed app — still not_yet_pilotable, not not_selected.
    expect(byScenario.file.kind).toBe("not_yet_pilotable");
  });

  it("returns no gaps when the selection covers everything coverable and nothing is missing", () => {
    const gaps = buildSelectionGaps(
      ["onprem_db", "qvd", "api"],
      estate.slice(0, 2), // drop the incomplete file app
    );
    expect(gaps).toEqual([]);
  });

  it("keeps absent-core gaps regardless of selection", () => {
    const gaps = buildSelectionGaps(["onprem_db"], [input({ jobId: "a" })]);
    expect(gaps.map((g) => `${g.scenario}:${g.kind}`)).toEqual(["qvd:absent", "api:absent"]);
  });
});

describe("exports", () => {
  const set = [
    describePilotCandidate(
      input({ jobId: "a", jobName: 'Sales, "North"', scenarios: ["onprem_db", "qvd"] }),
    ),
  ];
  const gaps = recommendPilotSet([
    input({ jobId: "a", scenarios: ["onprem_db", "qvd"] }),
  ]).gaps;

  it("CSV escapes fields, includes gaps and the disclaimer note", () => {
    const csv = pilotPlanToCsv(set, gaps, "2026-08-23T12:00:00Z");
    expect(csv).toContain("row_type,app,scenarios,triage,notes");
    expect(csv).toContain('"Sales, ""North"""');
    expect(csv).toContain("gap,");
    expect(csv).toContain(PILOT_SUGGESTION_DISCLAIMER);
    expect(csv.indexOf("\r\n")).toBeGreaterThan(-1);
  });

  it("CSV neutralizes spreadsheet formula injection in user-controlled names", () => {
    const evil = describePilotCandidate(
      input({ jobId: "e", jobName: '=HYPERLINK("http://x","y")', scenarios: ["qvd"] }),
    );
    const csv = pilotPlanToCsv([evil], [], "t");
    expect(csv).toContain("'=HYPERLINK");
    expect(csv).not.toContain('\n=HYPERLINK');
  });

  it("Markdown includes the disclaimer, table, and gap bullets", () => {
    const md = pilotPlanToMarkdown(set, gaps, "2026-08-23T12:00:00Z", "recommended");
    expect(md).toContain("# Pilot coverage plan");
    expect(md).toContain("## Recommended pilot set");
    expect(md).toContain(`> ${PILOT_SUGGESTION_DISCLAIMER}`);
    expect(md).toContain('| Sales, "North" |');
    expect(md).toContain("- **API / web service:**");
  });

  it("Markdown labels a non-recommended selection honestly", () => {
    const md = pilotPlanToMarkdown(set, gaps, "t", "selected");
    expect(md).toContain("## Selected pilot set");
    expect(md).not.toContain("## Recommended pilot set");
  });

  it("Markdown states an empty set instead of inventing rows", () => {
    const md = pilotPlanToMarkdown([], [], "t", "recommended");
    expect(md).toContain("_No completed conversions are available to pilot yet._");
    expect(md).toContain(PILOT_NO_GAPS_MESSAGE);
  });
});
