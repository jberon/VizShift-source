/**
 * Task #499 — render tests for the Pilot Coverage page.
 *
 * The payload is built with the REAL shared module so the page is tested
 * against exactly what the server emits — no hand-invented strings.
 */
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import PilotCoverage from "./PilotCoverage";
import {
  buildPilotCoverageMatrix,
  recommendPilotSet,
  PILOT_SUGGESTION_DISCLAIMER,
  PILOT_EMPTY_SET_MESSAGE,
  PILOT_SET_CARD_COPY,
  type PilotJobInput,
  type JobScenarioSummary,
} from "@shared/pilotCoverage";

function summary(scenarios: JobScenarioSummary["scenarios"]): JobScenarioSummary {
  return {
    classifiable: true,
    scenarios,
    internalOnly: scenarios.length === 0,
    primary: scenarios.length === 1 ? scenarios[0] : scenarios.length === 0 ? "internal_only" : "mixed",
    primaryLabel: "x",
  };
}

const inputs: PilotJobInput[] = [
  {
    jobId: "sql-1",
    jobName: "Sales Ops",
    completed: true,
    verdict: "auto_ready",
    triageReasons: [],
    signalsTotal: 0,
    scenarios: ["onprem_db"],
  },
  {
    jobId: "mix-1",
    jobName: "Web Metrics",
    completed: true,
    verdict: "needs_review",
    triageReasons: ["2 data sources need manual work"],
    signalsTotal: 2,
    scenarios: ["qvd", "api"],
  },
];

function payloadFor(jobInputs: PilotJobInput[]) {
  return {
    generatedAt: "2026-08-23T00:00:00.000Z",
    disclaimer: PILOT_SUGGESTION_DISCLAIMER,
    matrix: buildPilotCoverageMatrix(
      jobInputs.map((j) => ({ summary: summary(j.scenarios), verdict: j.verdict })),
    ),
    recommendation: recommendPilotSet(jobInputs),
  };
}

function renderPage(payload: ReturnType<typeof payloadFor>) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  qc.setQueryData(["/api/pilot-coverage"], payload);
  return render(
    <QueryClientProvider client={qc}>
      <PilotCoverage />
    </QueryClientProvider>,
  );
}

describe("PilotCoverage page", () => {
  it("renders the matrix (all five rows), disclaimer, and the recommended set verbatim", () => {
    renderPage(payloadFor(inputs));
    expect(screen.getByTestId("text-disclaimer").textContent).toBe(PILOT_SUGGESTION_DISCLAIMER);
    expect(screen.getByTestId("row-scenario-onprem_db")).toBeTruthy();
    expect(screen.getByTestId("row-scenario-other")).toBeTruthy();
    // Both picks render with their server-built reasons.
    expect(screen.getByTestId("pilot-candidate-mix-1").textContent).toContain("Web Metrics");
    expect(screen.getByTestId("pilot-candidate-mix-1").textContent).toContain(
      "Covers: QVD files, API / web service.",
    );
    expect(screen.getByTestId("pilot-candidate-sql-1").textContent).toContain("Sales Ops");
    // Full coverage → no gap callouts.
    expect(screen.queryByTestId("gap-api")).toBeNull();
    // Card copy is the shared, claim-free wording (no "smallest" assertions).
    expect(screen.getByTestId("text-set-title").textContent).toContain(
      PILOT_SET_CARD_COPY.recommended.title,
    );
    expect(screen.getByText(PILOT_SET_CARD_COPY.recommended.description)).toBeTruthy();
  });

  it("shows gap callouts verbatim when core scenarios are uncovered", () => {
    renderPage(payloadFor([inputs[0]])); // only the on-prem app
    expect(screen.getByTestId("gap-qvd").textContent).toContain(
      "No app in the estate records QVD files sources",
    );
    expect(screen.getByTestId("gap-api").textContent).toContain(
      "No app in the estate records API / web service sources",
    );
  });

  it("states an empty estate honestly instead of inventing candidates", () => {
    renderPage(payloadFor([]));
    expect(screen.getByTestId("text-empty-set").textContent).toBe(PILOT_EMPTY_SET_MESSAGE);
    expect(screen.getByTestId("gap-onprem_db")).toBeTruthy();
  });
});
