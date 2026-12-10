/**
 * Task #515 — registry writes must refresh the movement-health summary.
 *
 * The Command Center movement card, sidebar "Attention Needed" badges, and
 * the notification bell all read GET /api/admin/fabric-movement/summary on
 * a 60s poll. TanStack invalidation matches query keys per ARRAY ELEMENT,
 * so invalidating ["/api/admin/qvd-registry"] does NOT cover the sibling
 * string key [MOVEMENT_SUMMARY_API_PATH] — every registry mutation site
 * must invalidate it EXPLICITLY. With the app's default staleTime of
 * Infinity nothing else forces a refetch, so if a refactor drops one of
 * those explicit invalidations, every at-a-glance surface silently lags
 * estate changes by up to a minute. These tests pin the contract for the
 * three canonical estate writes (create, edit, delete) and — Task #518 —
 * the five remaining estate-changing paths: Validate/Test now, the
 * Suggestions-tab accept, the per-row rebind accept, and both bulk-import
 * apply flows (CSV upload and Qlik-catalog pull).
 *
 * Harness: fetch-mock + the real singleton queryClient, same pattern as
 * DataMovement.test.tsx ("snapshot rendering & actions"). A minimal probe
 * component subscribes to the summary key exactly like the real consumers
 * do, so "invalidated" is observed as an actual refetch of the summary
 * endpoint — not by spying on invalidateQueries internals.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, act, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import QvdRegistryPage from "./QvdRegistry";
import { queryClient } from "@/lib/queryClient";
import { MOVEMENT_SUMMARY_API_PATH } from "@shared/movementSummary";

const toastMock = vi.fn();
vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: toastMock }),
}));

/**
 * Active observer of the summary key — stands in for MovementHealthCard,
 * AppSidebar, and NotificationBell, which all subscribe with exactly this
 * key through the app's default queryFn. Because the default staleTime is
 * Infinity and no polling interval is set here, the ONLY thing that can
 * trigger a second fetch of the summary endpoint during a test is an
 * explicit invalidation of this key.
 */
function MovementSummaryProbe() {
  useQuery({ queryKey: [MOVEMENT_SUMMARY_API_PATH] });
  return null;
}

function jsonResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: String(status),
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as unknown as Response;
}

/** Registry entry as served on the wire (dates are ISO strings). */
function entryRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "e1",
    filenamePattern: "Sales_*.qvd",
    upstreamKind: "sql_server",
    upstreamConfig: {
      server: "db1.example.org",
      database: "EDW",
      schema: "dbo",
      table: "Sales",
    },
    sourceDirPath: null,
    contentSha256: null,
    notes: null,
    createdBy: null,
    createdAt: "2026-08-01T00:00:00.000Z",
    updatedAt: "2026-08-01T00:00:00.000Z",
    lastStatus: null,
    lastMessage: null,
    lastCheckedAt: null,
    lastDurationMs: null,
    lastVerification: null,
    ...overrides,
  };
}

/** Honest wire shape of the summary endpoint (one not-yet-moved mapping). */
const summaryBody = {
  ok: true,
  summary: {
    counts: {
      total: 1,
      verified: 0,
      stale: 0,
      landedUnverified: 0,
      notAssessed: 0,
      runFailed: 0,
      inFlight: 0,
      otherOutcome: 0,
      notMoved: 1,
    },
    filterCounts: { stale: 0, fresh: 0, unknown: 0, unassessed: 1 },
    landingFactsUnavailable: false,
    attention: { stale: [], runFailed: [] },
  },
};

/** count:0 affected-jobs response — keeps the post-save re-queue offer quiet. */
function noAffectedJobs(registryId: string, registryPattern: string) {
  return jsonResponse(200, {
    registryId,
    registryPattern,
    count: 0,
    preview: [],
    cap: 20,
    capRemaining: 20,
    recentRequeuesByMe: 0,
  });
}

/** Pending scan suggestion as served on the wire (dates are ISO strings). */
function suggestionRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "s1",
    filenamePattern: "Inventory_*.qvd",
    upstreamKind: "sql_server",
    upstreamConfig: {
      server: "db1.example.org",
      database: "EDW",
      schema: "dbo",
      table: "Inventory",
    },
    sourceDirPath: null,
    sourceJobId: null,
    sourceLine: null,
    confidence: "high",
    signature: "sig-s1",
    status: "pending",
    reviewedBy: null,
    reviewedAt: null,
    createdAt: "2026-08-01T00:00:00.000Z",
    ...overrides,
  };
}

/** Pending rebind suggestion for entry e1 as served on the wire. */
function rebindRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "rb1",
    registryId: "e1",
    candidateSchema: "dbo",
    candidateTable: "Sales_v2",
    confidence: "high",
    score: 92,
    reason: "same server, similar name",
    signature: "sig-rb1",
    status: "pending",
    reviewedBy: null,
    reviewedAt: null,
    createdAt: "2026-08-01T00:00:00.000Z",
    ...overrides,
  };
}

/** Bulk-import preview/apply body (the import endpoints' wire shape). */
function importPreviewBody(overrides: Record<string, unknown> = {}) {
  return {
    dryRun: true,
    create: [
      {
        rowNumber: 2,
        filenamePattern: "Bulk_*.qvd",
        upstreamKind: "sql_server",
        upstreamConfig: {
          server: "db2.example.org",
          database: "EDW",
          schema: "dbo",
          table: "Bulk",
        },
      },
    ],
    update: [],
    skip: [],
    counts: { create: 1, update: 0, skip: 0 },
    ...overrides,
  };
}

describe("QvdRegistry — registry writes refresh the movement summary", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  /** Handlers keyed "METHOD url" for everything the page may call. */
  let handlers: Record<string, () => Response>;
  let confirmSpy: { mockRestore: () => void } | null = null;

  const callsTo = (method: string, url: string) =>
    fetchMock.mock.calls.filter(
      ([input, init]) =>
        String(input) === url &&
        String((init as RequestInit | undefined)?.method ?? "GET").toUpperCase() === method,
    ).length;

  const summaryGets = () => callsTo("GET", MOVEMENT_SUMMARY_API_PATH);

  async function renderPage() {
    render(
      <QueryClientProvider client={queryClient}>
        <MovementSummaryProbe />
        <QvdRegistryPage />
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

  async function click(testId: string) {
    // Wait for the target to exist and be enabled first — clicking a
    // still-disabled button would silently no-op (real timers; waitFor polls).
    await waitFor(() => expect(screen.getByTestId(testId)).toBeEnabled());
    await act(async () => {
      fireEvent.click(screen.getByTestId(testId));
    });
    // Let the mutation promise chain + invalidations start settling.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }

  beforeEach(() => {
    queryClient.clear();
    toastMock.mockReset();
    handlers = {
      ["GET /api/admin/qvd-registry"]: () => jsonResponse(200, { entries: [entryRow()] }),
      ["GET /api/qvd-collisions"]: () => jsonResponse(200, { collisions: [] }),
      ["GET /api/admin/qvd-registry/probe-credentials"]: () =>
        jsonResponse(200, { credentials: [] }),
      ["GET /api/admin/qvd-registry/suggestions"]: () => jsonResponse(200, { suggestions: [] }),
      ["GET /api/admin/qvd-registry/rebind-suggestions"]: () =>
        jsonResponse(200, { suggestions: [] }),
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
    confirmSpy?.mockRestore();
    confirmSpy = null;
    // Some tests mount straight onto a non-default tab via ?tab= (the page
    // reads the URL once on mount); reset so later tests get "mappings".
    window.history.replaceState({}, "", "/");
  });

  it("creating a mapping refetches the movement summary for subscribed surfaces", async () => {
    handlers["POST /api/admin/qvd-registry"] = () =>
      jsonResponse(200, { entry: entryRow({ id: "e-new", filenamePattern: "New_*.qvd" }) });
    handlers["GET /api/admin/qvd-registry/e-new/affected-jobs?previewLimit=50"] = () =>
      noAffectedJobs("e-new", "New_*.qvd");

    await renderPage();
    expect(summaryGets()).toBe(1); // the probe's initial read, nothing else

    await click("button-add-entry");
    // Guided create opens on the prerequisites step; continue to the form.
    await click("button-prereq-continue");
    fireEvent.change(screen.getByTestId("input-pattern"), {
      target: { value: "New_*.qvd" },
    });
    await click("button-save");

    await waitFor(() => expect(callsTo("POST", "/api/admin/qvd-registry")).toBe(1));
    // Only the explicit MOVEMENT_SUMMARY_API_PATH invalidation can cause
    // this second fetch — dropping it would leave the count at 1.
    await waitFor(() => expect(summaryGets()).toBe(2));
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
  });

  it("editing a mapping refetches the movement summary", async () => {
    handlers["PUT /api/admin/qvd-registry/e1"] = () =>
      jsonResponse(200, { entry: entryRow({ notes: "edited" }) });
    handlers["GET /api/admin/qvd-registry/e1/affected-jobs?previewLimit=50"] = () =>
      noAffectedJobs("e1", "Sales_*.qvd");

    await renderPage();
    expect(summaryGets()).toBe(1);

    // Edit flow lands straight on the form, prefilled from the entry.
    await click("button-edit-e1");
    await click("button-save");

    await waitFor(() => expect(callsTo("PUT", "/api/admin/qvd-registry/e1")).toBe(1));
    await waitFor(() => expect(summaryGets()).toBe(2));
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
  });

  it("deleting a mapping refetches the movement summary", async () => {
    handlers["DELETE /api/admin/qvd-registry/e1"] = () => jsonResponse(200, { ok: true });
    // The row's delete button guards with window.confirm.
    confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);

    await renderPage();
    expect(summaryGets()).toBe(1);

    await click("button-delete-e1");

    await waitFor(() => expect(callsTo("DELETE", "/api/admin/qvd-registry/e1")).toBe(1));
    await waitFor(() => expect(summaryGets()).toBe(2));
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
  });

  // ─── Task #518 — the five remaining estate-changing paths ──────────────
  // Each flow below carries its own explicit MOVEMENT_SUMMARY_API_PATH
  // invalidation in QvdRegistry.tsx; losing any one of them would stale
  // the at-a-glance surfaces for that flow only, so each gets its own pin.

  it("running Validate registry (Test now) refetches the movement summary", async () => {
    handlers["POST /api/admin/qvd-registry/validate"] = () =>
      jsonResponse(200, {
        checkedAt: "2026-08-24T00:00:00.000Z",
        summary: { ok: 1, unreachable: 0, table_missing: 0, not_supported: 0, error: 0 },
        verificationSummary: { signedIn: 1, reachableOnly: 0, failed: 0, notSupported: 0 },
        results: [
          {
            id: "e1",
            status: "ok",
            message: "Signed in; probe query verified",
            durationMs: 12,
            checkedAt: "2026-08-24T00:00:00.000Z",
            verification: "signed_in",
          },
        ],
      });

    await renderPage();
    expect(summaryGets()).toBe(1);

    await click("button-validate-registry");

    await waitFor(() => expect(callsTo("POST", "/api/admin/qvd-registry/validate")).toBe(1));
    // The probe run persists new statuses server-side — the summary must
    // follow. Only the explicit invalidation can cause this second fetch.
    await waitFor(() => expect(summaryGets()).toBe(2));
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
  });

  it("accepting a scan suggestion (Suggestions tab) refetches the movement summary", async () => {
    // The page reads ?tab= once on mount — land straight on Suggestions.
    window.history.replaceState({}, "", "/?tab=suggestions");
    handlers["GET /api/admin/qvd-registry/suggestions"] = () =>
      jsonResponse(200, { suggestions: [suggestionRow()] });
    handlers["POST /api/admin/qvd-registry/suggestions/s1/accept"] = () =>
      jsonResponse(201, {
        entry: entryRow({ id: "e-sugg", filenamePattern: "Inventory_*.qvd" }),
        suggestion: suggestionRow({ status: "accepted" }),
        alreadyExisted: false,
      });

    await renderPage();
    expect(summaryGets()).toBe(1);

    await click("button-accept-s1"); // Quick Accept, no dialog

    await waitFor(() =>
      expect(callsTo("POST", "/api/admin/qvd-registry/suggestions/s1/accept")).toBe(1),
    );
    await waitFor(() => expect(summaryGets()).toBe(2));
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
  });

  it("accepting a per-row rebind suggestion refetches the movement summary", async () => {
    handlers["GET /api/admin/qvd-registry/rebind-suggestions"] = () =>
      jsonResponse(200, { suggestions: [rebindRow()] });
    handlers["POST /api/admin/qvd-registry/rebind-suggestions/rb1/accept"] = () =>
      jsonResponse(200, {
        entry: entryRow({
          upstreamConfig: {
            server: "db1.example.org",
            database: "EDW",
            schema: "dbo",
            table: "Sales_v2",
          },
        }),
        suggestion: rebindRow({ status: "accepted" }),
      });

    await renderPage();
    expect(summaryGets()).toBe(1);

    await click("button-rebind-e1"); // opens the row's rebind dialog
    await click("button-rebind-accept-rb1");

    await waitFor(() =>
      expect(callsTo("POST", "/api/admin/qvd-registry/rebind-suggestions/rb1/accept")).toBe(1),
    );
    await waitFor(() => expect(summaryGets()).toBe(2));
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
  });

  it("applying a bulk CSV import refetches the movement summary (dry-run does not)", async () => {
    window.history.replaceState({}, "", "/?tab=bulk");
    handlers["GET /api/admin/qvd-registry/catalog-credentials"] = () =>
      jsonResponse(200, { configured: false });
    handlers["POST /api/admin/qvd-registry/import"] = () => jsonResponse(200, importPreviewBody());
    handlers["POST /api/admin/qvd-registry/import?confirm=true"] = () =>
      jsonResponse(200, importPreviewBody({ dryRun: false, applied: { created: 1, updated: 0 } }));

    await renderPage();
    expect(summaryGets()).toBe(1);

    fireEvent.change(screen.getByTestId("input-csv-file"), {
      target: {
        files: [
          new File(["filename_pattern,upstream_kind\n"], "registry.csv", { type: "text/csv" }),
        ],
      },
    });
    await click("button-csv-dryrun");
    await waitFor(() => expect(callsTo("POST", "/api/admin/qvd-registry/import")).toBe(1));
    // The dry-run writes nothing — it must NOT churn the summary.
    expect(summaryGets()).toBe(1);

    await click("button-confirm-import");

    await waitFor(() =>
      expect(callsTo("POST", "/api/admin/qvd-registry/import?confirm=true")).toBe(1),
    );
    await waitFor(() => expect(summaryGets()).toBe(2));
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
  });

  it("applying a Qlik-catalog pull refetches the movement summary (dry-run does not)", async () => {
    window.history.replaceState({}, "", "/?tab=bulk");
    handlers["GET /api/admin/qvd-registry/catalog-credentials"] = () =>
      jsonResponse(200, {
        configured: true,
        baseUrl: "https://qlik.example.org",
        path: "/qrs/dataconnection/full",
        keyPreview: "••••1234",
        updatedAt: null,
        updatedBy: null,
      });
    handlers["POST /api/admin/qvd-registry/import-from-catalog"] = () =>
      jsonResponse(200, importPreviewBody({ source: "qlik_catalog" }));
    handlers["POST /api/admin/qvd-registry/import-from-catalog?confirm=true"] = () =>
      jsonResponse(
        200,
        importPreviewBody({
          source: "qlik_catalog",
          dryRun: false,
          applied: { created: 1, updated: 0 },
        }),
      );

    await renderPage();
    expect(summaryGets()).toBe(1);

    await click("button-catalog-dryrun");
    await waitFor(() =>
      expect(callsTo("POST", "/api/admin/qvd-registry/import-from-catalog")).toBe(1),
    );
    expect(summaryGets()).toBe(1);

    await click("button-confirm-import");

    await waitFor(() =>
      expect(callsTo("POST", "/api/admin/qvd-registry/import-from-catalog?confirm=true")).toBe(1),
    );
    await waitFor(() => expect(summaryGets()).toBe(2));
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
  });
});
