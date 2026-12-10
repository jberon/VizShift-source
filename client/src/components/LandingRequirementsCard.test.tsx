/**
 * Task #439 — Cloud landing requirements card.
 *
 * Hermetic: the query client's default queryFn is overridden per test, so
 * no fetch/mocks of the app-wide fetcher are involved.
 */
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { LandingRequirementsCard } from "./LandingRequirementsCard";

function renderWithData(payload: unknown) {
  const qc = new QueryClient({
    defaultOptions: {
      queries: { queryFn: async () => payload, retry: false, staleTime: Infinity },
    },
  });
  return render(
    <QueryClientProvider client={qc}>
      <LandingRequirementsCard />
    </QueryClientProvider>,
  );
}

const FULL = {
  generatedAt: "2026-08-21T00:00:00.000Z",
  basis: { analyzedApps: 3, totalApps: 5 },
  landingOrder: [
    {
      key: "k1",
      object: "dbo.fact_claims",
      kindLabel: "SQL Server (on-premises)",
      apps: [{ id: "a", name: "A" }, { id: "b", name: "B" }],
      appCount: 2,
      viaQvd: true,
    },
    {
      key: "k2",
      object: "\\\\nas01\\gold\\ref.csv",
      kindLabel: "CSV file",
      apps: [{ id: "a", name: "A" }],
      appCount: 1,
      viaQvd: false,
    },
  ],
  alreadyCloud: [
    {
      key: "k3",
      object: "dbo.Enc",
      kindLabel: "Fabric Warehouse",
      apps: [{ id: "a", name: "A" }],
      appCount: 1,
      viaQvd: true,
    },
  ],
  openQuestions: [
    {
      type: "unmapped_qvd",
      object: "Orders.qvd",
      detail: "No registry mapping…",
      apps: [{ id: "a", name: "A" }],
      appCount: 1,
    },
  ],
  apps: [],
  notAnalyzed: [],
};

describe("LandingRequirementsCard", () => {
  it("renders derived counts, ranked landing list, and open questions", async () => {
    renderWithData(FULL);
    expect(await screen.findByTestId("stat-landing-must-land")).toHaveTextContent("2");
    expect(screen.getByTestId("stat-landing-cloud")).toHaveTextContent("1");
    expect(screen.getByTestId("stat-landing-questions")).toHaveTextContent("1");
    expect(screen.getByTestId("stat-landing-basis")).toHaveTextContent("3");
    expect(screen.getByTestId("row-landing-0")).toHaveTextContent("dbo.fact_claims");
    expect(screen.getByTestId("row-landing-0")).toHaveTextContent("via QVD");
    expect(screen.getByTestId("row-landing-0")).toHaveTextContent("2 dashboards");
    expect(screen.getByTestId("row-question-0")).toHaveTextContent("Unmapped QVD");
    expect(screen.getByTestId("row-question-0")).toHaveTextContent("Orders.qvd");
  });

  it("links both audited exports as download anchors", async () => {
    renderWithData(FULL);
    await screen.findByTestId("stat-landing-must-land");
    const csv = screen.getByTestId("button-download-landing-csv");
    const xlsx = screen.getByTestId("button-download-landing-xlsx");
    expect(csv).toHaveAttribute("href", "/api/landing-requirements?format=csv");
    expect(xlsx).toHaveAttribute("href", "/api/landing-requirements?format=xlsx");
  });

  it("shows the honest empty state when nothing is analyzed yet", async () => {
    renderWithData({
      generatedAt: "2026-08-21T00:00:00.000Z",
      basis: { analyzedApps: 0, totalApps: 4 },
      landingOrder: [],
      alreadyCloud: [],
      openQuestions: [],
      apps: [],
      notAnalyzed: [],
    });
    const empty = await screen.findByTestId("empty-landing-requirements");
    expect(empty).toHaveTextContent("None of the 4 conversions have load-script analysis yet");
  });

  it("survives a generic array-shaped mock payload without crashing", async () => {
    renderWithData([]);
    expect(await screen.findByTestId("card-landing-requirements")).toBeInTheDocument();
    expect(screen.getByTestId("empty-landing-requirements")).toBeInTheDocument();
  });

  it("survives malformed array members and non-numeric counts", async () => {
    renderWithData({
      basis: { analyzedApps: "x", totalApps: null },
      landingOrder: [null, 42, { object: "dbo.ok", appCount: "NaN?" }],
      alreadyCloud: "nope",
      openQuestions: [null, { type: "unmapped_qvd", object: "Q.qvd" }],
    });
    expect(await screen.findByTestId("card-landing-requirements")).toBeInTheDocument();
    expect(screen.getByTestId("stat-landing-must-land")).toHaveTextContent("1");
    expect(screen.getByTestId("row-landing-0")).toHaveTextContent("dbo.ok");
    expect(screen.getByTestId("row-landing-0")).toHaveTextContent("0 dashboards");
    expect(screen.getByTestId("row-question-0")).toHaveTextContent("Unmapped QVD");
  });
});
