/**
 * Task #515 — the Command Center Refresh button must refresh the
 * movement-health summary.
 *
 * handleRefresh explicitly invalidates [MOVEMENT_SUMMARY_API_PATH] because
 * TanStack invalidation matches query keys per ARRAY ELEMENT — no other
 * key on this page prefix-covers that sibling string, and the app's
 * default staleTime is Infinity, so dropping that line would leave the
 * movement card (and the sidebar badges / notification bell, which share
 * the key) stale for up to the 60s poll interval after a manual refresh.
 *
 * Harness: fetch-mock + the real singleton queryClient, same pattern as
 * DataMovement.test.tsx ("snapshot rendering & actions"). The page's own
 * MovementHealthCard is the live subscriber of the summary key here, so
 * the assertion is the real user-visible contract: clicking Refresh
 * refetches the summary endpoint.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, act, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import MigrationCommandCenter from "./MigrationCommandCenter";
import { queryClient } from "@/lib/queryClient";
import { MOVEMENT_SUMMARY_API_PATH } from "@shared/movementSummary";

function jsonResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: String(status),
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as unknown as Response;
}

const statsBody = {
  totalApps: 3,
  convertedApps: 1,
  validatedApps: 1,
  deployedApps: 0,
  expressionsConverted: 42,
  highConfidence: 30,
  blockers: 0,
};

const landingBody = {
  generatedAt: "2026-08-24T00:00:00.000Z",
  basis: { analyzedApps: 0, totalApps: 0 },
  landingOrder: [],
  alreadyCloud: [],
  openQuestions: [],
  inventoryUnconfirmed: [],
};

/** Honest wire shape of the summary endpoint (1 verified, 1 not moved). */
const summaryBody = {
  ok: true,
  summary: {
    counts: {
      total: 2,
      verified: 1,
      stale: 0,
      landedUnverified: 0,
      notAssessed: 0,
      runFailed: 0,
      inFlight: 0,
      otherOutcome: 0,
      notMoved: 1,
    },
    filterCounts: { stale: 0, fresh: 1, unknown: 0, unassessed: 1 },
    landingFactsUnavailable: false,
    attention: { stale: [], runFailed: [] },
  },
};

describe("MigrationCommandCenter Refresh — movement summary invalidation", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  /** Handlers keyed "METHOD url" for everything the page mounts. */
  let handlers: Record<string, () => Response>;

  const summaryGets = () =>
    fetchMock.mock.calls.filter(
      ([input, init]) =>
        String(input) === MOVEMENT_SUMMARY_API_PATH &&
        String((init as RequestInit | undefined)?.method ?? "GET").toUpperCase() === "GET",
    ).length;

  async function renderPage() {
    render(
      <QueryClientProvider client={queryClient}>
        <MigrationCommandCenter />
      </QueryClientProvider>,
    );
    // One macrotask lets the initial fetches start …
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    // … then settle on the queries actually finishing (one tick is NOT
    // always enough for fetch → json → TanStack notify on a cold start).
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
  }

  beforeEach(() => {
    queryClient.clear();
    handlers = {
      // MovementHealthCard's summary query is gated on the REAL session role
      // (useIsAdmin → GET /api/auth/me); without an admin session the card
      // renders nothing and there would be no summary subscriber to refetch.
      ["GET /api/auth/me"]: () =>
        jsonResponse(200, { id: "u1", username: "ana", role: "admin" }),
      ["GET /api/migration-projects/stats"]: () => jsonResponse(200, statsBody),
      ["GET /api/recommendations"]: () => jsonResponse(200, []),
      ["GET /api/activity-feed"]: () => jsonResponse(200, []),
      ["GET /api/landing-requirements"]: () => jsonResponse(200, landingBody),
      [`GET ${MOVEMENT_SUMMARY_API_PATH}`]: () => jsonResponse(200, summaryBody),
    };
    fetchMock = vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      const handler = handlers[`${method} ${url}`];
      if (handler) return handler();
      throw new Error(`Unexpected fetch in test: ${method} ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    cleanup();
    queryClient.clear();
    vi.unstubAllGlobals();
  });

  it("clicking Refresh refetches the movement summary card", async () => {
    await renderPage();

    // The movement card is this page's live subscriber to the summary key —
    // it rendered the server's counts verbatim from the first (only) fetch.
    expect(screen.getByTestId("card-movement-health")).toBeInTheDocument();
    expect(screen.getByTestId("stat-movement-verified").textContent).toContain("1");
    expect(summaryGets()).toBe(1);

    await waitFor(() => expect(screen.getByTestId("button-refresh")).toBeEnabled());
    await act(async () => {
      fireEvent.click(screen.getByTestId("button-refresh"));
    });

    // handleRefresh's explicit MOVEMENT_SUMMARY_API_PATH invalidation is the
    // only mechanism that can refetch here (staleTime Infinity; the 60s poll
    // never elapses in this test) — dropping it would leave the count at 1.
    await waitFor(() => expect(summaryGets()).toBe(2));
    // The Promise.all in handleRefresh resolves and the button re-enables.
    await waitFor(() => expect(screen.getByTestId("button-refresh")).toBeEnabled());
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
  });
});
