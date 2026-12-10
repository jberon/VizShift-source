import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, act, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import DataMovementAdmin from "./DataMovement";
import { queryClient } from "@/lib/queryClient";
import {
  MOVEMENT_UNVERIFIABLE_REASON_LABELS,
  MOVEMENT_RERUN_APPEND_CAUTION,
  MOVEMENT_THROTTLED_RESULT_SENTENCE,
} from "@shared/fabricMovement";
import {
  MOVEMENT_SUMMARY_API_PATH,
  MOVEMENT_SUMMARY_NOT_ASSESSED_CAVEAT,
} from "@shared/movementSummary";

/**
 * Task #479 — auto-follow of an in-flight Fabric Copy-job run.
 *
 * Pins down the client polling contract:
 *  1. While the last run is NotStarted/InProgress and live mode is ready,
 *     the page POSTs the per-mapping status endpoint on an interval
 *     (first check after 5s, then every 20s) — the same endpoint the
 *     manual Refresh button uses, so the server-side honesty contract
 *     (status only from Microsoft; once-per-transition audit) is untouched.
 *  2. Polling stops the moment the poll reports a terminal status
 *     (Completed/Failed/Cancelled/Deduped), with a single toast.
 *  3. No polling when live mode is unconfigured, and none for runs that
 *     are already terminal.
 *  4. Consecutive failures back off (40s → 60s cap) and give up after 3
 *     with ONE destructive toast — intermediate failures never toast.
 *     (Failure counting is explicit in the loop: TanStack's failureCount
 *     resets per fetch, so it can't count consecutive poll failures.)
 *  5. A hidden tab fully pauses polling; visibility resumes it.
 *  6. A successful manual Refresh restarts a paused follower.
 *
 * Mechanics: fake timers; global fetch mocked (drives BOTH the snapshot
 * query and the status POSTs through the real queryClient); useToast
 * mocked to observe toasts without mounting a Toaster.
 */

const toastMock = vi.fn();
vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: toastMock }),
}));

const FIRST_MS = 5_000;
const BASE_MS = 20_000;

interface RunShape {
  jobInstanceId: string;
  status: string;
  startedAt: string;
}

function runShape(status: string, jobInstanceId = "run-1"): RunShape {
  return { jobInstanceId, status, startedAt: "2026-08-22T10:00:00.000Z" };
}

function snapshot(run: RunShape | null, opts: { liveModeReady?: boolean } = {}) {
  return {
    config: { workspaceId: "w1", lakehouseId: null, enabled: true },
    credential: {
      authMode: "client_secret",
      modeLabel: "Client secret",
      hasClientSecret: true,
      hasCertificate: false,
    },
    liveModeReady: opts.liveModeReady ?? true,
    mappings: [
      {
        id: "map-1",
        filenamePattern: "sales.qvd",
        kind: "mssql",
        kindLabel: "SQL Server",
        support: { status: "supported", fabricConnector: "SQL Server", notes: [] },
        state: {
          itemId: "item-1",
          displayName: "sales",
          workspaceId: "w1",
          createdAt: "2026-08-22T09:00:00.000Z",
          sourceBinding: "unknown",
          ...(run ? { lastRun: run } : {}),
        },
      },
    ],
  };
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

/** Advance fake time and flush the async continuations it wakes. */
async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function setDocumentHidden(hidden: boolean) {
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => (hidden ? "hidden" : "visible"),
  });
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
}

describe("DataMovement auto-follow", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let snapshotBody: unknown;
  let statusHandler: () => Response;
  let verifyHandler: () => Response;

  const statusPosts = () =>
    fetchMock.mock.calls.filter(
      ([url, init]) =>
        String(url).includes("/status") &&
        String((init as RequestInit | undefined)?.method ?? "GET").toUpperCase() === "POST",
    ).length;

  const verifyPosts = () =>
    fetchMock.mock.calls.filter(
      ([url, init]) =>
        String(url).includes("/verify") &&
        String((init as RequestInit | undefined)?.method ?? "GET").toUpperCase() === "POST",
    ).length;

  async function renderPage() {
    render(
      <QueryClientProvider client={queryClient}>
        <DataMovementAdmin />
      </QueryClientProvider>,
    );
    await advance(0); // flush the initial snapshot fetch
  }

  beforeEach(() => {
    queryClient.clear();
    toastMock.mockReset();
    statusHandler = () => jsonResponse(500, { error: "not configured by this test" });
    // Task #491 — a Completed follow hands off to auto-verify; default to an
    // honest unverifiable verdict so follow tests stay focused on polling.
    verifyHandler = () =>
      jsonResponse(200, {
        ok: true,
        verification: {
          verdict: "unverifiable",
          reason: "no_lakehouse_configured",
          jobInstanceId: "run-1",
          checkedAt: "2026-08-23T12:00:00.000Z",
        },
      });
    fetchMock = vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      if (method === "GET" && url === "/api/admin/fabric-movement") {
        return jsonResponse(200, snapshotBody);
      }
      if (method === "POST" && url.includes("/api/admin/fabric-movement/items/") && url.endsWith("/status")) {
        return statusHandler();
      }
      if (method === "POST" && url.includes("/api/admin/fabric-movement/items/") && url.endsWith("/verify")) {
        return verifyHandler();
      }
      throw new Error(`Unexpected fetch in test: ${method} ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    queryClient.clear();
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    // Restore jsdom's prototype getters if a test shadowed them.
    delete (document as unknown as Record<string, unknown>).hidden;
    delete (document as unknown as Record<string, unknown>).visibilityState;
  });

  it("polls the status endpoint on an interval while the run is active, keeping manual Refresh available", async () => {
    snapshotBody = snapshot(runShape("InProgress"));
    statusHandler = () =>
      jsonResponse(200, { ok: true, state: { itemId: "item-1", lastRun: runShape("InProgress") } });

    await renderPage();
    expect(screen.getByTestId("text-autofollow-map-1")).toBeInTheDocument();
    expect(screen.getByTestId("button-refresh-map-1")).toBeInTheDocument();
    expect(statusPosts()).toBe(0); // nothing before the first delay

    await advance(FIRST_MS);
    expect(statusPosts()).toBe(1);

    await advance(BASE_MS);
    expect(statusPosts()).toBe(2);

    await advance(BASE_MS);
    expect(statusPosts()).toBe(3);
    // Steady-state polling never toasts.
    expect(toastMock).not.toHaveBeenCalled();
  });

  it("stops on a terminal status, toasts once, auto-verifies the arrival, and the follower unmounts", async () => {
    snapshotBody = snapshot(runShape("InProgress"));
    statusHandler = () => {
      // The server stamped the terminal state — the next snapshot read shows it.
      snapshotBody = snapshot(runShape("Completed"));
      return jsonResponse(200, {
        ok: true,
        state: { itemId: "item-1", lastRun: runShape("Completed") },
      });
    };

    await renderPage();
    await advance(FIRST_MS);
    expect(statusPosts()).toBe(1);
    expect(toastMock).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Run Completed" }),
    );

    // Task #491 — Completed hands off to arrival verification exactly once,
    // and the verdict toast names what the check could (not) prove.
    await advance(1_000); // let the snapshot refetch + verify mutation land
    expect(verifyPosts()).toBe(1);
    expect(toastMock).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Arrival could not be verified" }),
    );
    expect(toastMock).toHaveBeenCalledTimes(2); // run toast + verdict toast, nothing else

    // Snapshot refetch landed → badge terminal, follower gone, no more polls.
    expect(screen.queryByTestId("text-autofollow-map-1")).toBeNull();
    expect(screen.getByText("Run Completed")).toBeInTheDocument();
    await advance(3 * BASE_MS);
    expect(statusPosts()).toBe(1);
    expect(verifyPosts()).toBe(1); // one handoff, one verification
  });

  it("a Failed run toasts destructively and never auto-verifies", async () => {
    snapshotBody = snapshot(runShape("InProgress"));
    statusHandler = () => {
      snapshotBody = snapshot(runShape("Failed"));
      return jsonResponse(200, {
        ok: true,
        state: { itemId: "item-1", lastRun: runShape("Failed") },
      });
    };

    await renderPage();
    await advance(FIRST_MS);
    await advance(1_000);
    expect(toastMock).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Run Failed", variant: "destructive" }),
    );
    expect(verifyPosts()).toBe(0);
  });

  it("does not poll when live mode is unconfigured", async () => {
    snapshotBody = snapshot(runShape("InProgress"), { liveModeReady: false });
    await renderPage();
    expect(screen.queryByTestId("text-autofollow-map-1")).toBeNull();
    await advance(FIRST_MS + 3 * BASE_MS);
    expect(statusPosts()).toBe(0);
  });

  it("does not poll a run that is already terminal", async () => {
    snapshotBody = snapshot(runShape("Failed"));
    await renderPage();
    expect(screen.queryByTestId("text-autofollow-map-1")).toBeNull();
    await advance(FIRST_MS + 3 * BASE_MS);
    expect(statusPosts()).toBe(0);
  });

  it("backs off on consecutive failures (40s → 60s) and gives up after 3 with one toast", async () => {
    snapshotBody = snapshot(runShape("InProgress"));
    statusHandler = () => jsonResponse(502, { error: "Fabric is unreachable" });

    await renderPage();
    await advance(FIRST_MS);
    expect(statusPosts()).toBe(1); // failure #1 → next in 40s
    expect(toastMock).not.toHaveBeenCalled(); // no per-failure toast spam

    await advance(39_000);
    expect(statusPosts()).toBe(1);
    await advance(1_000);
    expect(statusPosts()).toBe(2); // failure #2 → next in 60s (cap)
    expect(toastMock).not.toHaveBeenCalled();

    await advance(59_000);
    expect(statusPosts()).toBe(2);
    await advance(1_000);
    expect(statusPosts()).toBe(3); // failure #3 → give up

    expect(toastMock).toHaveBeenCalledTimes(1);
    expect(toastMock).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Auto-refresh paused", variant: "destructive" }),
    );
    expect(screen.getByTestId("text-autofollow-paused-map-1")).toBeInTheDocument();

    await advance(5 * BASE_MS);
    expect(statusPosts()).toBe(3); // paused stays paused
  });

  it("pauses while the tab is hidden and resumes on visibility", async () => {
    snapshotBody = snapshot(runShape("InProgress"));
    statusHandler = () =>
      jsonResponse(200, { ok: true, state: { itemId: "item-1", lastRun: runShape("InProgress") } });

    await renderPage();
    await advance(FIRST_MS);
    expect(statusPosts()).toBe(1);

    setDocumentHidden(true);
    await advance(5 * BASE_MS);
    expect(statusPosts()).toBe(1); // hidden tab never polls

    setDocumentHidden(false);
    await advance(1_000); // resume delay
    expect(statusPosts()).toBe(2);
  });

  it("a successful manual Refresh restarts a paused follower", async () => {
    snapshotBody = snapshot(runShape("InProgress"));
    statusHandler = () => jsonResponse(502, { error: "Fabric is unreachable" });

    await renderPage();
    // Drive to give-up: 5s (#1), +40s (#2), +60s (#3 → paused).
    await advance(FIRST_MS);
    await advance(40_000);
    await advance(60_000);
    expect(statusPosts()).toBe(3);
    expect(screen.getByTestId("text-autofollow-paused-map-1")).toBeInTheDocument();

    // The outage clears; the operator clicks Refresh.
    statusHandler = () =>
      jsonResponse(200, { ok: true, state: { itemId: "item-1", lastRun: runShape("InProgress") } });
    await act(async () => {
      fireEvent.click(screen.getByTestId("button-refresh-map-1"));
    });
    await advance(0);
    expect(statusPosts()).toBe(4); // the manual POST itself

    // Follower is re-keyed: following again, and auto-polling resumes.
    expect(screen.getByTestId("text-autofollow-map-1")).toBeInTheDocument();
    await advance(FIRST_MS);
    expect(statusPosts()).toBe(5);
  });

  // ─── Task #492 — cheaper polls + server-follower dedupe ────────────────

  const statusCallBodies = () =>
    fetchMock.mock.calls
      .filter(
        ([url, init]) =>
          String(url).includes("/status") &&
          String((init as RequestInit | undefined)?.method ?? "GET").toUpperCase() === "POST",
      )
      .map(([, init]) => (init as RequestInit | undefined)?.body);

  it("auto polls send statusOnly:true; manual Refresh stays a full read", async () => {
    snapshotBody = snapshot(runShape("InProgress"));
    statusHandler = () =>
      jsonResponse(200, { ok: true, state: { itemId: "item-1", lastRun: runShape("InProgress") } });

    await renderPage();
    await advance(FIRST_MS);
    expect(statusPosts()).toBe(1);
    const bodies = statusCallBodies();
    expect(JSON.parse(String(bodies[0]))).toEqual({ statusOnly: true });

    // Manual Refresh must NOT carry the flag — it keeps the binding check.
    await act(async () => {
      fireEvent.click(screen.getByTestId("button-refresh-map-1"));
    });
    await advance(0);
    const after = statusCallBodies();
    expect(after).toHaveLength(2);
    const manual = after[1] ? JSON.parse(String(after[1])) : {};
    expect(manual.statusOnly).toBeUndefined();
  });

  it("skips auto-verify when the poll already carries this run's verdict (server follower verified first)", async () => {
    snapshotBody = snapshot(runShape("InProgress"));
    statusHandler = () => {
      snapshotBody = snapshot(runShape("Completed"));
      return jsonResponse(200, {
        ok: true,
        state: {
          itemId: "item-1",
          lastRun: runShape("Completed"),
          verification: {
            verdict: "verified",
            jobInstanceId: "run-1",
            checkedAt: "2026-08-23T12:00:00.000Z",
          },
        },
      });
    };

    await renderPage();
    await advance(FIRST_MS);
    expect(statusPosts()).toBe(1);
    expect(toastMock).toHaveBeenCalledWith(expect.objectContaining({ title: "Run Completed" }));
    await advance(1_000);
    // The server-side follower already verified THIS run — no re-count.
    expect(verifyPosts()).toBe(0);
    expect(toastMock).toHaveBeenCalledTimes(1); // run toast only, no verdict toast
    await advance(3 * BASE_MS);
    expect(verifyPosts()).toBe(0);
  });
});

// ─── Task #488 — snapshot rendering, gating, and warning surfaces ────────
//
// The server side of these contracts is pinned in
// server/routes/fabricMovement.test.ts and the journey integration suite;
// these tests pin the CLIENT half: what the admin actually sees — create
// gating with the reason in the tooltip, the access-check verdict panel,
// the honest binding/run badges, credential-form gating, and the
// stateWarning/auditWarning disclosures that must never be dropped.
describe("DataMovement snapshot rendering & actions", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let snapshotBody: unknown;
  /** Handlers keyed "METHOD url" for everything beyond the snapshot GET. */
  let handlers: Record<string, () => Response>;

  function mapping(overrides: Record<string, unknown> = {}) {
    return {
      id: "map-1",
      filenamePattern: "sales.qvd",
      kind: "mssql",
      kindLabel: "SQL Server",
      support: { status: "supported", fabricConnector: "SQL Server", notes: [] },
      ...overrides,
    };
  }

  function readySnapshot(mappings: unknown[], extra: Record<string, unknown> = {}) {
    return {
      config: { workspaceId: "w1", lakehouseId: null, enabled: true },
      credential: {
        authMode: "client_secret",
        modeLabel: "Client secret",
        hasClientSecret: true,
        hasCertificate: false,
      },
      liveModeReady: true,
      mappings,
      ...extra,
    };
  }

  async function renderPage() {
    render(
      <QueryClientProvider client={queryClient}>
        <DataMovementAdmin />
      </QueryClientProvider>,
    );
    // Real timers here: a macrotask tick lets the snapshot fetch start …
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    // … but one tick is NOT always enough for fetch → json → TanStack
    // notify to finish (cold module start pushes it past one tick, and the
    // first test to render then asserts against a loading-state DOM). Wait
    // until the snapshot query has actually settled.
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
  }

  async function click(testId: string) {
    // Buttons here gate on snapshot data (config/credential/liveModeReady);
    // clicking a still-disabled button would silently no-op, so wait for
    // enablement first (real timers — waitFor polls).
    await waitFor(() => expect(screen.getByTestId(testId)).toBeEnabled());
    await act(async () => {
      fireEvent.click(screen.getByTestId(testId));
    });
    // Let the mutation promise chain + snapshot invalidation settle.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }

  beforeEach(() => {
    queryClient.clear();
    toastMock.mockReset();
    handlers = {};
    fetchMock = vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      if (method === "GET" && url === "/api/admin/fabric-movement") {
        return jsonResponse(200, snapshotBody);
      }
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

  it("export stays available while live-mode create is gated off, with the reason in the tooltip", async () => {
    snapshotBody = {
      config: null,
      credential: null,
      liveModeReady: false,
      mappings: [mapping()],
    };
    await renderPage();
    // The definition export is the always-available floor.
    expect(screen.getByTestId("button-export-definitions")).toHaveAttribute(
      "href",
      "/api/admin/fabric-movement/export",
    );
    const create = screen.getByTestId("button-create-map-1");
    expect(create).toBeDisabled();
    expect(create).toHaveAttribute(
      "title",
      "Configure live mode first — the export works without it",
    );
  });

  it("a failed access check renders classification, guidance, and the verbatim error — and gates Create with its own reason", async () => {
    snapshotBody = readySnapshot([mapping()]);
    handlers["POST /api/admin/fabric-movement/check-access"] = () =>
      jsonResponse(200, {
        ok: false,
        result: {
          status: "failed",
          workspaceId: "w1",
          checkedAt: "2026-08-22T10:00:00.000Z",
          classification: "tenant_setting",
          guidance:
            'In the Fabric admin portal, enable "Service principals can use Fabric APIs" for this principal.',
          detail: "Fabric API 401 — PowerBINotAuthorizedException: The caller is not authorized",
        },
      });
    await renderPage();
    await click("button-check-access");

    expect(screen.getByTestId("badge-access-failed").textContent).toBe(
      "Blocked by tenant setting",
    );
    expect(screen.getByTestId("text-access-guidance").textContent).toContain(
      "Service principals can use Fabric APIs",
    );
    expect(screen.getByTestId("text-access-detail").textContent).toContain(
      "PowerBINotAuthorizedException",
    );
    expect(toastMock).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Fabric access check failed", variant: "destructive" }),
    );
    const create = screen.getByTestId("button-create-map-1");
    expect(create).toBeDisabled();
    expect(create).toHaveAttribute(
      "title",
      "The last Fabric access check failed — fix the workspace access above, then re-check",
    );
  });

  it("a green access check shows the honest note; Create then works and surfaces the server's note AND auditWarning", async () => {
    snapshotBody = readySnapshot([mapping()]);
    handlers["POST /api/admin/fabric-movement/check-access"] = () =>
      jsonResponse(200, {
        ok: true,
        result: {
          status: "ok",
          workspaceId: "w1",
          checkedAt: "2026-08-22T10:00:00.000Z",
          note: "The service principal can list this workspace's items. This proves sign-in and workspace visibility (Viewer is enough for that) — it does not prove the Contributor role that creating Copy jobs requires.",
        },
      });
    handlers["POST /api/admin/fabric-movement/items"] = () =>
      jsonResponse(201, {
        ok: true,
        state: { itemId: "item-9", sourceBinding: "unknown" },
        note: "Item created with the minimal documented definition. One-time step: open it in Fabric and bind the source (and destination), then run from here.",
        auditWarning: "Audit append failed — the item exists but the audit row is missing.",
      });
    await renderPage();
    await click("button-check-access");
    expect(screen.getByTestId("text-access-ok").textContent).toContain(
      "does not prove the Contributor role",
    );
    expect(toastMock).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Workspace reachable" }),
    );

    await click("button-create-map-1");
    expect(toastMock).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Copy job created in Fabric",
        description: expect.stringContaining("One-time step"),
      }),
    );
    // The audit disclosure must never be dropped on the floor.
    expect(toastMock).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Audit warning", variant: "destructive" }),
    );
  });

  it("binding and run badges stay honest: still-empty, changed-in-Fabric, unknown, failed-with-reason, never-run", async () => {
    snapshotBody = readySnapshot([
      mapping({
        id: "m-unbound",
        filenamePattern: "a.qvd",
        state: {
          itemId: "item-a",
          displayName: "a",
          workspaceId: "w1",
          createdAt: "t",
          sourceBinding: "unbound",
          bindingBasis: "definition_minimal",
          lastRun: { jobInstanceId: "ji-ok", status: "Completed", startedAt: "t" },
        },
      }),
      mapping({
        id: "m-modified",
        filenamePattern: "b.qvd",
        state: {
          itemId: "item-b",
          displayName: "b",
          workspaceId: "w1",
          createdAt: "t",
          sourceBinding: "unknown",
          bindingBasis: "definition_modified",
        },
      }),
      mapping({
        id: "m-failed",
        filenamePattern: "c.qvd",
        state: {
          itemId: "item-c",
          displayName: "c",
          workspaceId: "w1",
          createdAt: "t",
          sourceBinding: "unknown",
          lastRun: {
            jobInstanceId: "ji-bad",
            status: "Failed",
            startedAt: "t",
            failureReason: "CopyJobSourceMissing: the copy job has no source connection configured",
          },
        },
      }),
      mapping({
        id: "m-manual",
        filenamePattern: "d.qvd",
        support: { status: "unsupported", fabricConnector: null, notes: ["no verified connector"] },
      }),
    ]);
    await renderPage();

    // findByText (not getByText): renderPage flushes one macrotask, but under
    // full-file runs the fetch→json→TanStack notify chain can need one more
    // tick — this first assertion waits for the snapshot to actually render.
    expect(
      await screen.findByText("Not bound yet — definition still empty"),
    ).toBeInTheDocument();
    expect(screen.getByText("Changed in Fabric — confirm binding there")).toBeInTheDocument();
    expect(screen.getByText("Binding unknown")).toBeInTheDocument();
    expect(screen.getByText("Run Completed")).toBeInTheDocument();
    expect(screen.getByText("Run Failed")).toBeInTheDocument();
    // Microsoft's failureReason is shown verbatim, not summarized away.
    expect(
      screen.getByText(/no source connection configured/),
    ).toBeInTheDocument();
    // Unsupported mapping: labeled Manual, no Create button, never a state row.
    expect(screen.getByText("Manual — no verified connector")).toBeInTheDocument();
    expect(screen.queryByTestId("button-create-m-manual")).toBeNull();
    expect(screen.getByText("Not created")).toBeInTheDocument();
    // Two rows honestly say "Never run": the modified-binding mapping (no
    // lastRun) and the never-created manual mapping.
    expect(screen.getAllByText("Never run")).toHaveLength(2);
  });

  it("an undecryptable stored credential is called out for re-saving", async () => {
    snapshotBody = readySnapshot([], {
      liveModeReady: false,
      credential: {
        authMode: "client_secret",
        modeLabel: "Client secret",
        hasClientSecret: false,
        hasCertificate: false,
        undecryptable: true,
      },
    });
    await renderPage();
    // findBy retries: under CPU contention the fetch→json→notify chain can
    // need more than renderPage's single macrotask settling tick.
    const summary = await screen.findByTestId("text-credential-summary");
    expect(summary.textContent).toContain("cannot be decrypted — re-save it");
  });

  it("the credential form refuses to submit until tenant, client, and secret are all present", async () => {
    snapshotBody = readySnapshot([]);
    handlers["PUT /api/admin/fabric-movement/credential"] = () =>
      jsonResponse(200, { ok: true });
    await renderPage();
    expect(screen.getByTestId("button-save-credential")).toBeDisabled();

    fireEvent.change(screen.getByTestId("input-tenant-id"), { target: { value: "tenant-1" } });
    fireEvent.change(screen.getByTestId("input-client-id"), { target: { value: "client-1" } });
    expect(screen.getByTestId("button-save-credential")).toBeDisabled(); // secret still missing
    fireEvent.change(screen.getByTestId("input-client-secret"), { target: { value: "s3cr3t" } });
    expect(screen.getByTestId("button-save-credential")).toBeEnabled();

    await click("button-save-credential");
    expect(toastMock).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Credential stored (encrypted)" }),
    );
    const putCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        String(url) === "/api/admin/fabric-movement/credential" &&
        String((init as RequestInit | undefined)?.method).toUpperCase() === "PUT",
    );
    expect(putCall).toBeDefined();
    const sent = JSON.parse(String((putCall![1] as RequestInit).body));
    expect(sent).toMatchObject({ authMode: "client_secret", tenantId: "tenant-1", clientId: "client-1" });
  });

  it("Run surfaces the server's nothing-counts-as-moved note and never drops a stateWarning", async () => {
    snapshotBody = readySnapshot([
      mapping({
        id: "map-1",
        state: {
          itemId: "item-1",
          displayName: "n",
          workspaceId: "w1",
          createdAt: "t",
          sourceBinding: "unknown",
        },
      }),
    ]);
    handlers["POST /api/admin/fabric-movement/items/map-1/run"] = () =>
      jsonResponse(202, {
        ok: true,
        jobInstanceId: "ji-1",
        status: "NotStarted",
        note: "Run accepted by Fabric. Refresh status to follow it — nothing counts as moved until this run reports Completed.",
        stateWarning:
          "Fabric accepted the run, but recording it locally lost a concurrent-update race — refresh status to reconcile.",
      });
    await renderPage();
    await click("button-run-map-1");
    expect(toastMock).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Run accepted by Fabric",
        description: expect.stringContaining("nothing counts as moved"),
      }),
    );
    expect(toastMock).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Recorded with a warning",
        description: expect.stringContaining("concurrent-update race"),
        variant: "destructive",
      }),
    );
  });

  it("a Refresh whose binding read failed warns loudly instead of pretending the check happened", async () => {
    snapshotBody = readySnapshot([
      mapping({
        id: "map-1",
        state: {
          itemId: "item-1",
          displayName: "n",
          workspaceId: "w1",
          createdAt: "t",
          sourceBinding: "bound",
        },
      }),
    ]);
    handlers["POST /api/admin/fabric-movement/items/map-1/status"] = () =>
      jsonResponse(200, {
        ok: true,
        state: { itemId: "item-1", sourceBinding: "bound" },
        bindingCheckError: "Fabric API 500 — InternalError: boom",
      });
    await renderPage();
    await click("button-refresh-map-1");
    expect(toastMock).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Run status refreshed; binding check failed",
        description: expect.stringContaining("boom"),
        variant: "destructive",
      }),
    );
  });

  // ─── Task #491 — run duration + arrival-verification rendering ─────────

  const doneRun = (over: Record<string, unknown> = {}) => ({
    jobInstanceId: "run-1",
    status: "Completed",
    startedAt: "2026-08-22T10:00:00.000Z",
    ...over,
  });

  const withState = (
    id: string,
    run: Record<string, unknown> | null,
    verification?: Record<string, unknown>,
  ) =>
    mapping({
      id,
      state: {
        itemId: `item-${id}`,
        displayName: id,
        workspaceId: "w1",
        createdAt: "2026-08-22T09:00:00.000Z",
        sourceBinding: "unknown",
        ...(run ? { lastRun: run } : {}),
        ...(verification ? { verification } : {}),
      },
    });

  it("run duration renders from Microsoft's two timestamps only — absent timestamps mean no duration claim", async () => {
    snapshotBody = readySnapshot([
      withState(
        "map-1",
        doneRun({ startTimeUtc: "2026-08-23T14:00:00Z", endTimeUtc: "2026-08-23T14:09:30Z" }),
      ),
    ]);
    await renderPage();
    const duration = await screen.findByTestId("text-run-duration");
    expect(duration.textContent).toContain("Ran 9m 30s");
    expect(duration.textContent).toContain("Microsoft's timestamps");

    cleanup();
    queryClient.clear();
    snapshotBody = readySnapshot([withState("map-1", doneRun())]);
    await renderPage();
    // Wait for the mapping row to land, then assert no duration is claimed.
    await screen.findByTestId("text-verification-pending-map-1");
    expect(screen.queryByTestId("text-run-duration")).toBeNull();
  });

  it("verification verdicts render honestly: verified / mismatch / unverifiable+detail, pending, and stale", async () => {
    const common = {
      checkedAt: "2026-08-23T12:00:00.000Z",
      destinationTable: "dbo.fact_sales",
      destinationBasis: "landing_suggestion",
      expectedBasis: "qvd_header",
    };
    snapshotBody = readySnapshot([
      withState("map-v", doneRun(), {
        verdict: "verified",
        jobInstanceId: "run-1",
        countedRows: 123456,
        expectedRows: 123456,
        ...common,
      }),
      withState("map-m", doneRun(), {
        verdict: "mismatch",
        jobInstanceId: "run-1",
        countedRows: 120000,
        expectedRows: 123456,
        ...common,
      }),
      withState("map-u", doneRun(), {
        verdict: "unverifiable",
        jobInstanceId: "run-1",
        checkedAt: "2026-08-23T12:00:00.000Z",
        reason: "table_not_found",
        reasonDetail: "Invalid object name 'dbo.fact_sales'.",
      }),
      withState("map-p", doneRun()),
      withState(
        "map-s",
        { jobInstanceId: "run-2", status: "InProgress", startedAt: "2026-08-22T11:00:00.000Z" },
        { verdict: "verified", jobInstanceId: "run-1", checkedAt: "2026-08-23T12:00:00.000Z" },
      ),
    ]);
    await renderPage();

    expect((await screen.findByTestId("badge-verification-map-v")).textContent).toContain(
      "Rows verified: 123,456",
    );
    expect(screen.getByTestId("text-verification-note-map-v").textContent).toContain(
      "header count",
    );
    expect(screen.getByTestId("badge-verification-map-m").textContent).toContain(
      "Row mismatch: 120,000 counted, 123,456 expected",
    );
    expect(screen.getByTestId("badge-verification-map-u").textContent).toContain("Not verifiable");
    expect(screen.getByTestId("text-verification-note-map-u").textContent).toBe(
      MOVEMENT_UNVERIFIABLE_REASON_LABELS.table_not_found,
    );
    expect(screen.getByTestId("text-verification-detail-map-u").textContent).toContain(
      "Invalid object name",
    );
    expect(screen.getByTestId("text-verification-pending-map-p").textContent).toContain(
      "Arrival not verified yet",
    );
    expect(screen.getByTestId("text-verification-stale-map-s").textContent).toContain(
      "Earlier run's verdict: verified",
    );
  });

  it("Task #506 — column checks and the append hypothesis render the shared sentences verbatim", async () => {
    const common = {
      checkedAt: "2026-08-23T12:00:00.000Z",
      destinationTable: "dbo.fact_sales",
      destinationBasis: "landing_suggestion",
      expectedBasis: "qvd_header",
    };
    snapshotBody = readySnapshot([
      // Verified with a column match.
      withState("map-cm", doneRun(), {
        verdict: "verified",
        jobInstanceId: "run-1",
        countedRows: 123456,
        expectedRows: 123456,
        ...common,
        columnCheck: {
          status: "match",
          expectedBasis: "qvd_header",
          landedBasis: "information_schema",
          expectedColumns: 1,
          comparedColumns: 1,
        },
      }),
      // Equal counts, columns differ → mismatch driven by columns.
      withState("map-cd", doneRun(), {
        verdict: "mismatch",
        jobInstanceId: "run-1",
        countedRows: 123456,
        expectedRows: 123456,
        ...common,
        columnCheck: {
          status: "mismatch",
          expectedBasis: "qvd_header",
          landedBasis: "information_schema",
          expectedColumns: 1,
          comparedColumns: 0,
          missingColumns: ["ClaimID"],
        },
      }),
      // Verified count, columns couldn't be read → named reason + admin detail.
      withState("map-nc", doneRun(), {
        verdict: "verified",
        jobInstanceId: "run-1",
        countedRows: 123456,
        expectedRows: 123456,
        ...common,
        columnCheck: {
          status: "not_checked",
          reason: "columns_query_failed",
          reasonDetail: "column-list query timed out after 30000ms",
        },
      }),
      // Exact double → append hypothesis, worded as one.
      withState("map-x2", doneRun(), {
        verdict: "mismatch",
        jobInstanceId: "run-1",
        countedRows: 246912,
        expectedRows: 123456,
        ...common,
      }),
    ]);
    await renderPage();

    expect((await screen.findByTestId("text-verification-columns-map-cm")).textContent).toBe(
      "Columns checked: the 1 column from the converted QVD copy's header is present on the landed table with a compatible SQL type.",
    );

    expect(screen.getByTestId("badge-verification-map-cd").textContent).toContain(
      "Columns differ — rows matched: 123,456",
    );
    expect(screen.getByTestId("text-verification-columns-map-cd").textContent).toContain(
      "Missing from the landed table: ClaimID.",
    );

    expect(screen.getByTestId("badge-verification-map-nc").textContent).toContain("Rows verified");
    expect(screen.getByTestId("text-verification-columns-map-nc").textContent).toContain(
      "Columns not compared",
    );
    expect(screen.getByTestId("text-verification-columns-detail-map-nc").textContent).toContain(
      "column-list query timed out",
    );

    const multiple = screen.getByTestId("text-verification-multiple-map-x2").textContent ?? "";
    expect(multiple).toContain("exactly 2× the expected count");
    expect(multiple).toContain("hypothesis, not an observed fact");
    // No column claim is fabricated when no columnCheck was recorded.
    expect(screen.queryByTestId("text-verification-columns-map-x2")).toBeNull();
  });

  it("Verify arrival appears only for a Completed run and relays the server's verdict on click", async () => {
    snapshotBody = readySnapshot([
      withState("map-1", {
        jobInstanceId: "run-1",
        status: "InProgress",
        startedAt: "2026-08-22T10:00:00.000Z",
      }),
    ]);
    await renderPage();
    await screen.findByTestId("text-autofollow-map-1"); // row landed (InProgress follow note)
    expect(screen.queryByTestId("button-verify-map-1")).toBeNull();

    cleanup();
    queryClient.clear();
    snapshotBody = readySnapshot([withState("map-1", doneRun())]);
    handlers["POST /api/admin/fabric-movement/items/map-1/verify"] = () =>
      jsonResponse(200, {
        ok: true,
        verification: {
          verdict: "verified",
          jobInstanceId: "run-1",
          checkedAt: "2026-08-23T12:00:00.000Z",
          destinationTable: "dbo.fact_sales",
          destinationBasis: "landing_suggestion",
          countedRows: 123456,
          expectedRows: 123456,
          expectedBasis: "qvd_header",
        },
      });
    await renderPage();
    await click("button-verify-map-1");
    expect(toastMock).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Row count verified",
        description: expect.stringContaining("123,456"),
      }),
    );
  });

  it("Task #506 — an equal-count column mismatch never toasts as a row-count mismatch", async () => {
    snapshotBody = readySnapshot([withState("map-1", doneRun())]);
    handlers["POST /api/admin/fabric-movement/items/map-1/verify"] = () =>
      jsonResponse(200, {
        ok: true,
        verification: {
          verdict: "mismatch",
          jobInstanceId: "run-1",
          checkedAt: "2026-08-23T12:00:00.000Z",
          destinationTable: "dbo.fact_sales",
          destinationBasis: "landing_suggestion",
          countedRows: 123456,
          expectedRows: 123456,
          expectedBasis: "qvd_header",
          columnCheck: {
            status: "mismatch",
            expectedBasis: "qvd_header",
            landedBasis: "information_schema",
            expectedColumns: 1,
            comparedColumns: 0,
            missingColumns: ["ClaimID"],
          },
        },
      });
    await renderPage();
    await click("button-verify-map-1");
    expect(toastMock).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Columns differ — row count matched",
        description: expect.stringContaining("Missing from the landed table: ClaimID."),
        variant: "destructive",
      }),
    );
    const mismatchToasts = toastMock.mock.calls.filter(
      (c) => (c[0] as { title?: string }).title === "Row-count mismatch",
    );
    expect(mismatchToasts).toHaveLength(0);
  });

  it("Verify arrival is disabled without a stored credential", async () => {
    snapshotBody = readySnapshot([withState("map-1", doneRun())], { credential: null });
    await renderPage();
    await waitFor(() => expect(screen.getByTestId("button-verify-map-1")).toBeDisabled());
  });
});

// ─── Task #492 — bulk actions + server-follower stall disclosure ─────────
//
// Server-side outcome rules are pinned in server/routes/fabricMovement.test.ts;
// these pin what the admin SEES: candidate counts on the two bulk buttons,
// the per-mapping outcome dialog (nothing summarized away), Continue for a
// deadline-bounded pass, and the amber stall note when the server-side
// follower gave up on a run.
describe("DataMovement bulk actions & follower stall", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let snapshotBody: unknown;
  let handlers: Record<string, () => Response>;

  function mapping(overrides: Record<string, unknown> = {}) {
    return {
      id: "map-1",
      filenamePattern: "sales.qvd",
      kind: "mssql",
      kindLabel: "SQL Server",
      support: { status: "supported", fabricConnector: "SQL Server", notes: [] },
      ...overrides,
    };
  }

  function readySnapshot(mappings: unknown[], extra: Record<string, unknown> = {}) {
    return {
      config: { workspaceId: "w1", lakehouseId: null, enabled: true },
      credential: {
        authMode: "client_secret",
        modeLabel: "Client secret",
        hasClientSecret: true,
        hasCertificate: false,
      },
      liveModeReady: true,
      mappings,
      ...extra,
    };
  }

  function stateFor(id: string, over: Record<string, unknown> = {}) {
    return {
      itemId: `item-${id}`,
      displayName: id,
      workspaceId: "w1",
      createdAt: "2026-08-22T09:00:00.000Z",
      sourceBinding: "unknown",
      ...over,
    };
  }

  async function renderPage() {
    render(
      <QueryClientProvider client={queryClient}>
        <DataMovementAdmin />
      </QueryClientProvider>,
    );
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }

  async function click(testId: string) {
    await waitFor(() => expect(screen.getByTestId(testId)).toBeEnabled());
    await act(async () => {
      fireEvent.click(screen.getByTestId(testId));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }

  beforeEach(() => {
    queryClient.clear();
    toastMock.mockReset();
    handlers = {};
    fetchMock = vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      if (method === "GET" && url === "/api/admin/fabric-movement") {
        return jsonResponse(200, snapshotBody);
      }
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

  it("bulk buttons carry honest candidate counts: create counts supported-without-item, run counts idle created items", async () => {
    snapshotBody = readySnapshot([
      mapping({ id: "map-a", filenamePattern: "a.qvd" }), // no state → create candidate
      mapping({ id: "map-b", filenamePattern: "b.qvd", state: stateFor("b") }), // idle item → run candidate
      mapping({
        id: "map-c",
        filenamePattern: "c.qvd",
        support: { status: "unsupported", fabricConnector: null, notes: [] },
      }), // never a candidate
      mapping({
        id: "map-d",
        filenamePattern: "d.qvd",
        state: stateFor("d", {
          lastRun: { jobInstanceId: "ji-d", status: "InProgress", startedAt: "t" },
        }),
      }), // active run → not runnable
      mapping({
        id: "map-e",
        filenamePattern: "e.qvd",
        state: stateFor("e", { sourceBinding: "unbound" }),
      }), // provably unbound → not runnable
      mapping({
        id: "map-f",
        filenamePattern: "f.qvd",
        support: { status: "unsupported", fabricConnector: null, notes: [] },
        state: stateFor("f"),
      }), // item exists but the mapping was edited to an unsupported source → not runnable
    ]);
    await renderPage();
    expect((await screen.findByTestId("button-bulk-create")).textContent).toContain(
      "Create all ready (1)",
    );
    expect(screen.getByTestId("button-bulk-run").textContent).toContain("Run all created (1)");
  });

  it("an idle item whose mapping became unsupported shows zero run candidates and a disabled action", async () => {
    // The item was created while the mapping was supported; the mapping
    // has since been edited to an unsupported source. The server excludes
    // it from bulk-run candidates, so the button must agree — never
    // advertise an action the server will refuse to attempt.
    snapshotBody = readySnapshot([
      mapping({
        id: "map-x",
        filenamePattern: "x.qvd",
        support: { status: "unsupported", fabricConnector: null, notes: ["no verified connector"] },
        state: stateFor("x"),
      }),
    ]);
    await renderPage();
    const run = await screen.findByTestId("button-bulk-run");
    expect(run.textContent).toContain("Run all created (0)");
    expect(run).toBeDisabled();
  });

  it("zero candidates disable the bulk buttons with the reason in the tooltip", async () => {
    snapshotBody = readySnapshot([
      mapping({
        id: "map-b",
        filenamePattern: "b.qvd",
        state: stateFor("b", { sourceBinding: "unbound" }),
      }),
    ]);
    await renderPage();
    const create = await screen.findByTestId("button-bulk-create");
    expect(create).toBeDisabled();
    expect(create).toHaveAttribute(
      "title",
      "Every supported mapping already has a Copy job item",
    );
    const run = screen.getByTestId("button-bulk-run");
    expect(run).toBeDisabled();
    expect(run).toHaveAttribute("title", "No created, idle, runnable Copy jobs right now");
  });

  it("bulk create shows every per-mapping outcome, Continue finishes a deadline-bounded pass, Close dismisses", async () => {
    snapshotBody = readySnapshot([
      mapping({ id: "map-a", filenamePattern: "a.qvd" }),
      mapping({ id: "map-b", filenamePattern: "b.qvd" }),
      mapping({ id: "map-c", filenamePattern: "c.qvd" }),
    ]);
    let pass = 0;
    handlers["POST /api/admin/fabric-movement/items/bulk-create"] = () => {
      pass += 1;
      if (pass === 1) {
        return jsonResponse(200, {
          ok: true,
          results: [
            { mappingId: "map-a", filenamePattern: "a.qvd", outcome: "created", itemId: "i-a" },
            {
              mappingId: "map-b",
              filenamePattern: "b.qvd",
              outcome: "refused",
              reason: "Another admin's create is in progress for this mapping.",
            },
          ],
          totals: { candidates: 3, processed: 2, created: 1, adopted: 0, refused: 1, failed: 0, remaining: 1 },
        });
      }
      return jsonResponse(200, {
        ok: true,
        results: [
          { mappingId: "map-c", filenamePattern: "c.qvd", outcome: "adopted", itemId: "i-c" },
        ],
        totals: { candidates: 1, processed: 1, created: 0, adopted: 1, refused: 0, failed: 0, remaining: 0 },
      });
    };
    await renderPage();
    await click("button-bulk-create");

    expect(screen.getByTestId("text-bulk-title")).toBeInTheDocument();
    expect(screen.getByTestId("text-bulk-totals").textContent).toContain(
      "2 of 3 processed: 1 created, 0 adopted, 1 refused, 0 failed — 1 not attempted yet",
    );
    expect(screen.getByTestId("row-bulk-result-map-a").textContent).toContain("created");
    const refusedRow = screen.getByTestId("row-bulk-result-map-b");
    expect(refusedRow.textContent).toContain("refused");
    expect(refusedRow.textContent).toContain("Another admin's create is in progress");

    // Continue drives the SAME action again for the remainder — and the
    // report ACCUMULATES: pass 1's rows are facts and must not vanish.
    await click("button-bulk-continue");
    expect(pass).toBe(2);
    expect(screen.getByTestId("text-bulk-totals").textContent).toContain(
      "3 of 3 processed: 1 created, 1 adopted, 1 refused, 0 failed",
    );
    expect(screen.getByTestId("row-bulk-result-map-a").textContent).toContain("created");
    expect(screen.getByTestId("row-bulk-result-map-b").textContent).toContain("refused");
    expect(screen.getByTestId("row-bulk-result-map-c").textContent).toContain("adopted");
    expect(screen.queryByTestId("button-bulk-continue")).toBeNull(); // nothing remaining

    await click("button-bulk-close");
    expect(screen.queryByTestId("text-bulk-title")).toBeNull();
  });

  it("bulk run itemizes started/refused/failed with reasons verbatim", async () => {
    snapshotBody = readySnapshot([
      mapping({ id: "map-a", filenamePattern: "a.qvd", state: stateFor("a") }),
      mapping({
        id: "map-b",
        filenamePattern: "b.qvd",
        state: stateFor("b", {
          lastRun: { jobInstanceId: "ji-b", status: "InProgress", startedAt: "t" },
        }),
      }),
    ]);
    handlers["POST /api/admin/fabric-movement/items/bulk-run"] = () =>
      jsonResponse(200, {
        ok: true,
        results: [
          { mappingId: "map-a", filenamePattern: "a.qvd", outcome: "started", jobInstanceId: "ji-new" },
          {
            mappingId: "map-b",
            filenamePattern: "b.qvd",
            outcome: "refused",
            reason: "A run is already in progress (ji-b) — one at a time per mapping.",
          },
        ],
        totals: { candidates: 2, processed: 2, started: 1, refused: 1, failed: 0, remaining: 0 },
      });
    await renderPage();
    await click("button-bulk-run");
    expect(screen.getByTestId("text-bulk-totals").textContent).toContain(
      "2 of 2 processed: 1 started, 1 refused, 0 failed",
    );
    expect(screen.getByTestId("row-bulk-result-map-a").textContent).toContain("started");
    expect(screen.getByTestId("row-bulk-result-map-b").textContent).toContain(
      "already in progress",
    );
  });

  it("Task #507 — throttled outcomes render apart from failures, verbatim, and Continue counts them as eligible", async () => {
    snapshotBody = readySnapshot([
      mapping({ id: "map-a", filenamePattern: "a.qvd", state: stateFor("a") }),
      mapping({ id: "map-b", filenamePattern: "b.qvd", state: stateFor("b") }),
    ]);
    handlers["POST /api/admin/fabric-movement/items/bulk-run"] = () =>
      jsonResponse(200, {
        ok: true,
        results: [
          {
            mappingId: "map-a",
            filenamePattern: "a.qvd",
            outcome: "throttled",
            reason: MOVEMENT_THROTTLED_RESULT_SENTENCE,
          },
        ],
        totals: { candidates: 2, processed: 1, started: 0, refused: 0, failed: 0, throttled: 1, remaining: 1 },
      });
    await renderPage();
    await click("button-bulk-run");
    expect(screen.getByTestId("text-bulk-totals").textContent).toContain(
      "1 of 2 processed: 0 started, 0 refused, 0 failed, 1 throttled by Microsoft — 1 not attempted yet",
    );
    const row = screen.getByTestId("row-bulk-result-map-a");
    expect(row.textContent).toContain("throttled");
    // The shared sentence, verbatim — "slow down", not a failure story.
    expect(row.textContent).toContain("Microsoft asked us to slow down");
    expect(row.textContent).toContain("stays eligible");
    // Both the untouched mapping AND the throttled one are still eligible.
    expect(screen.getByTestId("button-bulk-continue").textContent).toContain("Continue (2 left)");
  });

  it("Task #507 — a throttled row is superseded by its retry's outcome; 'Retry throttled' shows when nothing else remains", async () => {
    snapshotBody = readySnapshot([
      mapping({ id: "map-a", filenamePattern: "a.qvd", state: stateFor("a") }),
    ]);
    let pass = 0;
    handlers["POST /api/admin/fabric-movement/items/bulk-run"] = () => {
      pass += 1;
      if (pass === 1) {
        return jsonResponse(200, {
          ok: true,
          results: [
            {
              mappingId: "map-a",
              filenamePattern: "a.qvd",
              outcome: "throttled",
              reason: MOVEMENT_THROTTLED_RESULT_SENTENCE,
            },
          ],
          totals: { candidates: 1, processed: 1, started: 0, refused: 0, failed: 0, throttled: 1, remaining: 0 },
        });
      }
      return jsonResponse(200, {
        ok: true,
        results: [
          { mappingId: "map-a", filenamePattern: "a.qvd", outcome: "started", jobInstanceId: "ji-2" },
        ],
        totals: { candidates: 1, processed: 1, started: 1, refused: 0, failed: 0, throttled: 0, remaining: 0 },
      });
    };
    await renderPage();
    await click("button-bulk-run");
    // Nothing "remaining", but the throttled mapping is still eligible.
    expect(screen.getByTestId("button-bulk-continue").textContent).toContain(
      "Retry throttled (1)",
    );
    await click("button-bulk-continue");
    expect(pass).toBe(2);
    // Throttled is explicitly non-terminal: the retry's outcome replaced
    // it (the ONE exception to first-outcome-wins accumulation).
    const row = screen.getByTestId("row-bulk-result-map-a");
    expect(row.textContent).toContain("started");
    expect(row.textContent).not.toContain("throttled");
    expect(screen.getByTestId("text-bulk-totals").textContent).toContain(
      "1 of 1 processed: 1 started, 0 refused, 0 failed",
    );
    expect(screen.queryByTestId("button-bulk-continue")).toBeNull();
  });

  it("the amber stall note shows only while the stalled run is still active", async () => {
    snapshotBody = readySnapshot([
      mapping({
        id: "map-live",
        filenamePattern: "live.qvd",
        state: stateFor("live", {
          lastRun: {
            jobInstanceId: "ji-live",
            status: "InProgress",
            startedAt: "t",
            followerStalledAt: "2026-08-23T02:00:00.000Z",
            followerStalledReason: "Fabric API 500 — InternalError: upstream boom",
          },
        }),
      }),
      mapping({
        id: "map-done",
        filenamePattern: "done.qvd",
        state: stateFor("done", {
          lastRun: {
            jobInstanceId: "ji-done",
            status: "Completed",
            startedAt: "t",
            followerStalledAt: "2026-08-23T02:00:00.000Z",
            followerStalledReason: "stale marker from before completion",
          },
        }),
      }),
    ]);
    await renderPage();
    // Exactly ONE stall note — the Completed row must not carry one.
    const notes = await screen.findAllByTestId("text-follower-stalled");
    expect(notes).toHaveLength(1);
    expect(notes[0].textContent).toContain("Server-side follow-up paused");
    expect(notes[0].textContent).toContain("upstream boom");
  });

  // ── Task #500 — landing freshness: server verdicts rendered verbatim,
  //    stale-scoped re-run POSTs {staleOnly:true}, scope survives Continue.

  const STALE_NOTE =
    "Stale — a converted copy of the source carries timestamp 2026-08-21 06:00:00, later than the verified arrival at 2026-08-20T12:00:00.000Z. The landed data predates the source's latest recorded state; re-run the move.";

  function completedState(id: string, over: Record<string, unknown> = {}) {
    return stateFor(id, {
      lastRun: { jobInstanceId: `ji-${id}`, status: "Completed", startedAt: "t" },
      ...over,
    });
  }

  it("Task #500 — renders the server's freshness verdict and note verbatim; the stale button scopes the POST", async () => {
    snapshotBody = readySnapshot([
      mapping({
        id: "map-1",
        state: completedState("a"),
        freshness: { verdict: "stale", staleBasis: "source_newer", note: STALE_NOTE },
      }),
      mapping({
        id: "map-2",
        filenamePattern: "b.qvd",
        state: completedState("b"),
        freshness: {
          verdict: "unknown",
          unknownReason: "no_cadence",
          note: "Unknown — last verified 3 days ago. No newer source copy is recorded, but the source's refresh cadence is not imported, so currency cannot be asserted either way.",
        },
      }),
      mapping({ id: "map-3", filenamePattern: "c.qvd" }), // unmoved → not assessed
    ]);
    handlers["POST /api/admin/fabric-movement/items/bulk-run"] = () =>
      jsonResponse(200, {
        ok: true,
        results: [{ mappingId: "map-1", outcome: "started" }],
        totals: { candidates: 1, processed: 1, started: 1, refused: 0, failed: 0, remaining: 0 },
      });
    await renderPage();
    expect((await screen.findByTestId("badge-freshness-map-1")).textContent).toBe("Stale");
    expect(screen.getByTestId("text-freshness-note-map-1").textContent).toBe(STALE_NOTE);
    expect(screen.getByTestId("badge-freshness-map-2").textContent).toBe("Freshness unknown");
    expect(screen.queryByTestId("badge-freshness-map-3")).toBeNull();
    expect(screen.getByTestId("select-freshness-filter")).toBeInTheDocument();
    // Count is display arithmetic over SERVER verdicts (1 stale of 3).
    const stale = screen.getByTestId("button-bulk-rerun-stale");
    expect(stale.textContent).toContain("Re-move stale (1)");
    // Task #506 — the button opens the append caution first; the POST
    // fires only after explicit confirmation.
    await click("button-bulk-rerun-stale");
    expect((await screen.findByTestId("text-rerun-caution")).textContent).toBe(
      MOVEMENT_RERUN_APPEND_CAUTION,
    );
    expect(
      fetchMock.mock.calls.find(
        (c) => String(c[0]).endsWith("/bulk-run") && (c[1]?.method ?? "GET") === "POST",
      ),
    ).toBeUndefined();
    await click("button-confirm-rerun");
    const call = fetchMock.mock.calls.find(
      (c) => String(c[0]).endsWith("/bulk-run") && (c[1]?.method ?? "GET") === "POST",
    );
    expect(call).toBeTruthy();
    expect(JSON.parse((call![1] as RequestInit).body as string)).toEqual({ staleOnly: true });
    expect((await screen.findByTestId("text-bulk-title")).textContent).toContain("Re-move stale");
  });

  // ── Task #508 — headline strip: same rows, same server verdicts, just
  //    counted (shared bucketing); the stale chip filters the table.

  it("Task #508 — the strip counts the rows the table shows; the stale chip filters to exactly them", async () => {
    snapshotBody = readySnapshot([
      mapping({
        id: "map-1",
        state: completedState("a"),
        freshness: { verdict: "stale", staleBasis: "source_newer", note: STALE_NOTE },
      }),
      mapping({
        id: "map-2",
        filenamePattern: "b.qvd",
        state: completedState("b"),
        freshness: {
          verdict: "unknown",
          unknownReason: "no_cadence",
          note: "Unknown — last verified 3 days ago. No newer source copy is recorded, but the source's refresh cadence is not imported, so currency cannot be asserted either way.",
        },
      }),
      mapping({ id: "map-3", filenamePattern: "c.qvd" }), // unmoved
    ]);
    await renderPage();
    await screen.findByTestId("movement-summary-strip");
    // map-2: completed + verified-age-unknown → "Landed & verified";
    // map-1: stale; map-3: never run → "Not moved yet".
    expect(screen.getByTestId("chip-summary-verified").textContent).toContain("1");
    expect(screen.getByTestId("chip-summary-stale").textContent).toContain("1");
    expect(screen.getByTestId("chip-summary-unverified").textContent).toContain("0");
    expect(screen.getByTestId("chip-summary-not-moved").textContent).toContain("1");
    // Zero-count conditional chips stay hidden — no noise, no fake alarm.
    expect(screen.queryByTestId("chip-summary-failed")).toBeNull();
    expect(screen.queryByTestId("chip-summary-in-flight")).toBeNull();
    expect(screen.queryByTestId("chip-summary-not-assessed")).toBeNull();
    expect(screen.queryByTestId("text-summary-caveat")).toBeNull();
    // Click the stale chip → only the stale row remains visible.
    await click("chip-summary-stale");
    expect(screen.getByTestId("badge-freshness-map-1")).toBeInTheDocument();
    expect(screen.queryByTestId("badge-freshness-map-2")).toBeNull();
    // Clicking again returns to all mappings.
    await click("chip-summary-stale");
    expect(screen.getByTestId("badge-freshness-map-2")).toBeInTheDocument();
  });

  it("Task #508 — ?freshness=stale deep link opens the page pre-filtered", async () => {
    window.history.pushState({}, "", "/admin/data-movement?freshness=stale");
    try {
      snapshotBody = readySnapshot([
        mapping({
          id: "map-1",
          state: completedState("a"),
          freshness: { verdict: "stale", staleBasis: "source_newer", note: STALE_NOTE },
        }),
        mapping({ id: "map-2", filenamePattern: "b.qvd", state: completedState("b") }),
      ]);
      await renderPage();
      await screen.findByTestId("movement-summary-strip");
      expect(screen.getByTestId("badge-freshness-map-1")).toBeInTheDocument();
      expect(screen.queryByTestId("badge-freshness-map-2")).toBeNull();
    } finally {
      window.history.pushState({}, "", "/");
    }
  });

  it("Task #508 — landing-facts failure shows the caveat and Not assessed, never an all-clear", async () => {
    snapshotBody = readySnapshot(
      [mapping({ id: "map-1", state: completedState("a") })], // completed, no freshness
      { landingFactsUnavailable: true },
    );
    await renderPage();
    await screen.findByTestId("movement-summary-strip");
    expect(screen.getByTestId("chip-summary-not-assessed").textContent).toContain("1");
    expect(screen.getByTestId("chip-summary-stale").textContent).toContain("0");
    expect(screen.getByTestId("text-summary-caveat").textContent).toBe(
      MOVEMENT_SUMMARY_NOT_ASSESSED_CAVEAT,
    );
  });

  it("Task #506 — Cancel in the append caution dialog fires nothing", async () => {
    snapshotBody = readySnapshot([
      mapping({
        id: "map-1",
        state: completedState("a"),
        freshness: { verdict: "stale", staleBasis: "source_newer", note: STALE_NOTE },
      }),
    ]);
    await renderPage();
    await click("button-bulk-rerun-stale");
    await screen.findByTestId("text-rerun-caution");
    await click("button-cancel-rerun");
    expect(
      fetchMock.mock.calls.find(
        (c) => String(c[0]).endsWith("/bulk-run") && (c[1]?.method ?? "GET") === "POST",
      ),
    ).toBeUndefined();
  });

  it("Task #500 — Continue keeps the stale scope; a stale-scoped run never silently widens", async () => {
    snapshotBody = readySnapshot([
      mapping({
        id: "map-1",
        state: completedState("a"),
        freshness: { verdict: "stale", staleBasis: "source_newer", note: STALE_NOTE },
      }),
      mapping({
        id: "map-2",
        filenamePattern: "b.qvd",
        state: completedState("b"),
        freshness: { verdict: "stale", staleBasis: "count_changed", note: STALE_NOTE },
      }),
    ]);
    let calls = 0;
    handlers["POST /api/admin/fabric-movement/items/bulk-run"] = () => {
      calls += 1;
      return calls === 1
        ? jsonResponse(200, {
            ok: true,
            results: [{ mappingId: "map-1", outcome: "started" }],
            totals: { candidates: 2, processed: 1, started: 1, refused: 0, failed: 0, remaining: 1 },
          })
        : jsonResponse(200, {
            ok: true,
            results: [{ mappingId: "map-2", outcome: "started" }],
            totals: { candidates: 1, processed: 1, started: 1, refused: 0, failed: 0, remaining: 0 },
          });
    };
    await renderPage();
    await click("button-bulk-rerun-stale");
    await click("button-confirm-rerun"); // Task #506 caution step
    expect((await screen.findByTestId("text-bulk-title")).textContent).toContain("Re-move stale");
    await click("button-bulk-continue");
    const posts = fetchMock.mock.calls.filter(
      (c) => String(c[0]).endsWith("/bulk-run") && (c[1]?.method ?? "GET") === "POST",
    );
    expect(posts).toHaveLength(2);
    for (const p of posts) {
      expect(JSON.parse((p[1] as RequestInit).body as string)).toEqual({ staleOnly: true });
    }
    expect(screen.getByTestId("text-bulk-title").textContent).toContain("Re-move stale");
  });

  it("Task #500 — nothing stale states it plainly, disables the scoped action, and plain runs post no body", async () => {
    snapshotBody = readySnapshot([
      mapping({
        id: "map-1",
        state: completedState("a"),
        freshness: {
          verdict: "unknown",
          unknownReason: "never_verified",
          note: "Unknown — this completed run's arrival was never verified, so there is no verified landing to compare the source against. Verify arrival first.",
        },
      }),
    ]);
    handlers["POST /api/admin/fabric-movement/items/bulk-run"] = () =>
      jsonResponse(200, {
        ok: true,
        results: [{ mappingId: "map-1", outcome: "started" }],
        totals: { candidates: 1, processed: 1, started: 1, refused: 0, failed: 0, remaining: 0 },
      });
    await renderPage();
    expect((await screen.findByTestId("text-no-stale")).textContent).toBe(
      "No moved mapping shows stale-landing evidence right now.",
    );
    const stale = screen.getByTestId("button-bulk-rerun-stale");
    expect(stale.textContent).toContain("Re-move stale (0)");
    expect(stale).toBeDisabled();
    // The unscoped action still posts with NO body — absence of the flag,
    // not staleOnly:false, is what "whole estate" means to the server.
    // Task #512 — this estate's one candidate already landed (Completed),
    // so the unscoped run cautions first; the POST fires only on confirm.
    await click("button-bulk-run");
    expect((await screen.findByTestId("text-rerun-caution")).textContent).toBe(
      MOVEMENT_RERUN_APPEND_CAUTION,
    );
    expect(
      fetchMock.mock.calls.find(
        (c) => String(c[0]).endsWith("/bulk-run") && (c[1]?.method ?? "GET") === "POST",
      ),
    ).toBeUndefined();
    await click("button-confirm-rerun");
    const call = fetchMock.mock.calls.find(
      (c) => String(c[0]).endsWith("/bulk-run") && (c[1]?.method ?? "GET") === "POST",
    );
    expect(call).toBeTruthy();
    expect((call![1] as RequestInit).body).toBeUndefined();
  });

  // ── Task #512 — the append caution covers EVERY re-move of already-
  //    landed data (last run Completed), not just the stale bulk flow:
  //    the single Run button and the unscoped "Run all". First-time
  //    moves stay friction-free.

  const runPostsFor = (fetchMock: ReturnType<typeof vi.fn>, id: string) =>
    fetchMock.mock.calls.filter(
      (c) =>
        String(c[0]).includes(`/items/${id}/run`) &&
        ((c[1] as RequestInit | undefined)?.method ?? "GET") === "POST",
    );

  it("Task #512 — Run on a mapping whose last run completed cautions first; confirm fires the POST", async () => {
    snapshotBody = readySnapshot([mapping({ id: "map-1", state: completedState("a") })]);
    handlers["POST /api/admin/fabric-movement/items/map-1/run"] = () =>
      jsonResponse(202, {
        ok: true,
        jobInstanceId: "ji-2",
        status: "NotStarted",
        note: "Run accepted by Fabric.",
      });
    await renderPage();
    await click("button-run-map-1");
    expect((await screen.findByTestId("text-rerun-caution")).textContent).toBe(
      MOVEMENT_RERUN_APPEND_CAUTION,
    );
    expect(runPostsFor(fetchMock, "map-1")).toHaveLength(0);
    await click("button-confirm-rerun");
    expect(runPostsFor(fetchMock, "map-1")).toHaveLength(1);
  });

  it("Task #512 — Cancel on the single-run caution fires nothing", async () => {
    snapshotBody = readySnapshot([mapping({ id: "map-1", state: completedState("a") })]);
    await renderPage();
    await click("button-run-map-1");
    await screen.findByTestId("text-rerun-caution");
    await click("button-cancel-rerun");
    expect(runPostsFor(fetchMock, "map-1")).toHaveLength(0);
  });

  it("Task #512 — first-time moves stay friction-free: no completed run, no dialog, POST fires at once", async () => {
    snapshotBody = readySnapshot([
      mapping({ id: "map-1", state: stateFor("a") }), // never run
      mapping({
        id: "map-2",
        filenamePattern: "b.qvd",
        // A Failed run is not landed data — still friction-free.
        state: stateFor("b", {
          lastRun: { jobInstanceId: "ji-b", status: "Failed", startedAt: "t" },
        }),
      }),
    ]);
    handlers["POST /api/admin/fabric-movement/items/map-1/run"] = () =>
      jsonResponse(202, { ok: true, jobInstanceId: "ji-1", status: "NotStarted" });
    handlers["POST /api/admin/fabric-movement/items/map-2/run"] = () =>
      jsonResponse(202, { ok: true, jobInstanceId: "ji-2", status: "NotStarted" });
    await renderPage();
    await click("button-run-map-1");
    expect(screen.queryByTestId("text-rerun-caution")).toBeNull();
    expect(runPostsFor(fetchMock, "map-1")).toHaveLength(1);
    await click("button-run-map-2");
    expect(screen.queryByTestId("text-rerun-caution")).toBeNull();
    expect(runPostsFor(fetchMock, "map-2")).toHaveLength(1);
  });

  it("Task #512 — Run all including a landed mapping cautions first; Cancel fires nothing", async () => {
    snapshotBody = readySnapshot([
      mapping({ id: "map-1", state: completedState("a") }),
      mapping({ id: "map-2", filenamePattern: "b.qvd", state: stateFor("b") }),
    ]);
    await renderPage();
    expect((await screen.findByTestId("button-bulk-run")).textContent).toContain(
      "Run all created (2)",
    );
    await click("button-bulk-run");
    expect((await screen.findByTestId("text-rerun-caution")).textContent).toBe(
      MOVEMENT_RERUN_APPEND_CAUTION,
    );
    // The context line says WHY: 1 of the 2 mappings is a re-move.
    expect(screen.getByTestId("text-rerun-caution-context").textContent).toContain(
      "1 of the 2 mappings",
    );
    await click("button-cancel-rerun");
    expect(
      fetchMock.mock.calls.find(
        (c) => String(c[0]).endsWith("/bulk-run") && (c[1]?.method ?? "GET") === "POST",
      ),
    ).toBeUndefined();
  });
});

// ─── Task #493 — PHI gate UI + evidence pack ────────────────────────────
//
// The client never classifies anything: badge text, trigger labels, the
// limits note, and the gate reason all arrive server-sent. These tests pin
// the mirroring contract — verdict → badge/disabled buttons, dialog shows
// counts only, acknowledge POSTs the server's signature back verbatim.

describe("DataMovement PHI gate UI (Task #493)", () => {
  const LIMITS =
    "This check matches patterns against stored names and metadata only — it does not read the data content itself.";
  const REASON = "PHI indicators found — review and acknowledge before movement.";

  type PhiKind = "clear" | "require_ack" | "block" | "error" | "acked" | "stale";

  function phiInfo(kind: PhiKind) {
    const flaggedTriggers = [
      {
        surface: "source_metadata",
        class: "phi_indicative_field_name",
        classLabel: "PHI-indicative field name",
        count: 2,
      },
    ];
    const surfaces = [
      {
        surface: "field_names",
        surfaceLabel: "Field names",
        examined: false,
        note: "No landing copy is stored for this mapping — field names were not examined.",
      },
      {
        surface: "load_script",
        surfaceLabel: "Load script",
        examined: false,
        note: "No producer load script is stored — script text was not examined.",
      },
      { surface: "source_metadata", surfaceLabel: "Source metadata", examined: true },
    ];
    const base = {
      mode: "warn_and_acknowledge" as const,
      limitsNote: LIMITS,
      acknowledgment: null as unknown,
      reason: undefined as string | undefined,
    };
    switch (kind) {
      case "clear":
        return {
          ...base,
          gate: "allow",
          classification: {
            status: "clear",
            triggers: [],
            signature: "sig-clear",
            evaluatedAt: "2026-08-23T10:00:00Z",
            surfaces,
          },
        };
      case "require_ack":
        return {
          ...base,
          gate: "require_ack",
          reason: REASON,
          classification: {
            status: "flagged",
            triggers: flaggedTriggers,
            signature: "sig-flagged",
            evaluatedAt: "2026-08-23T10:00:00Z",
            surfaces,
          },
        };
      case "stale":
        return {
          ...base,
          gate: "require_ack",
          reason: REASON,
          acknowledgment: {
            signature: "sig-old",
            acknowledgedBy: "root",
            acknowledgedAt: "2026-08-01T10:00:00Z",
            note: null,
            current: false,
          },
          classification: {
            status: "flagged",
            triggers: flaggedTriggers,
            signature: "sig-flagged",
            evaluatedAt: "2026-08-23T10:00:00Z",
            surfaces,
          },
        };
      case "acked":
        return {
          ...base,
          gate: "allow",
          acknowledgment: {
            signature: "sig-flagged",
            acknowledgedBy: "root",
            acknowledgedAt: "2026-08-23T11:00:00Z",
            note: null,
            current: true,
          },
          classification: {
            status: "flagged",
            triggers: flaggedTriggers,
            signature: "sig-flagged",
            evaluatedAt: "2026-08-23T10:00:00Z",
            surfaces,
          },
        };
      case "block":
        return {
          ...base,
          gate: "block",
          reason: "Movement is blocked by the PHI policy.",
          classification: {
            status: "flagged",
            triggers: flaggedTriggers,
            signature: "sig-flagged",
            evaluatedAt: "2026-08-23T10:00:00Z",
            surfaces,
          },
        };
      case "error":
        return {
          ...base,
          gate: "error",
          reason: "The PHI check could not complete — movement is refused until it succeeds.",
          classification: {
            status: "error",
            triggers: [],
            signature: "unavailable",
            evaluatedAt: "2026-08-23T10:00:00Z",
            surfaces: [],
            error: "The PHI check could not read the stored review facts.",
          },
        };
    }
  }

  function phiSnapshot(phi: unknown, opts: { withItem?: boolean } = {}) {
    return {
      config: { workspaceId: "w1", lakehouseId: null, enabled: true },
      credential: {
        authMode: "client_secret",
        modeLabel: "Client secret",
        hasClientSecret: true,
        hasCertificate: false,
      },
      liveModeReady: true,
      phiMovementPolicy: { mode: "warn_and_acknowledge", ackMinRole: "admin" },
      mappings: [
        {
          id: "map-1",
          filenamePattern: "patient_*.qvd",
          kind: "mssql",
          kindLabel: "SQL Server",
          support: { status: "supported", fabricConnector: "SQL Server", notes: [] },
          phi,
          ...(opts.withItem === false
            ? {}
            : {
                state: {
                  itemId: "item-1",
                  displayName: "patient",
                  workspaceId: "w1",
                  createdAt: "2026-08-22T09:00:00.000Z",
                  sourceBinding: "unknown",
                },
              }),
        },
      ],
    };
  }

  let fetchMock: ReturnType<typeof vi.fn>;
  let snapshotBody: unknown;
  let ackResponder: () => Response;

  const ackPosts = () =>
    fetchMock.mock.calls.filter(
      ([url, init]) =>
        String(url).includes("/phi/") &&
        String(url).endsWith("/acknowledge") &&
        String((init as RequestInit | undefined)?.method ?? "GET").toUpperCase() === "POST",
    );

  async function renderPage() {
    render(
      <QueryClientProvider client={queryClient}>
        <DataMovementAdmin />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("badge-phi-map-1")).toBeInTheDocument());
  }

  beforeEach(() => {
    queryClient.clear();
    toastMock.mockReset();
    ackResponder = () => jsonResponse(200, { phi: phiInfo("acked") });
    fetchMock = vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      if (method === "GET" && url === "/api/admin/fabric-movement") {
        return jsonResponse(200, snapshotBody);
      }
      if (method === "POST" && url.includes("/phi/") && url.endsWith("/acknowledge")) {
        return ackResponder();
      }
      throw new Error(`Unexpected fetch in test: ${method} ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    cleanup();
    queryClient.clear();
    vi.unstubAllGlobals();
  });

  it("mirrors a require_ack verdict: amber badge, Run disabled with the server's reason", async () => {
    snapshotBody = phiSnapshot(phiInfo("require_ack"));
    await renderPage();
    expect(screen.getByTestId("badge-phi-map-1")).toHaveTextContent(
      "PHI indicators (2) — acknowledgment needed",
    );
    const run = screen.getByTestId("button-run-map-1");
    expect(run).toBeDisabled();
    expect(run).toHaveAttribute("title", REASON);
  });

  it("gates Create the same way when no item exists yet", async () => {
    snapshotBody = phiSnapshot(phiInfo("require_ack"), { withItem: false });
    await renderPage();
    expect(screen.getByTestId("button-create-map-1")).toBeDisabled();
    expect(screen.getByTestId("button-create-map-1")).toHaveAttribute("title", REASON);
  });

  it("a clear verdict leaves movement enabled and says what was checked", async () => {
    snapshotBody = phiSnapshot(phiInfo("clear"));
    await renderPage();
    expect(screen.getByTestId("badge-phi-map-1")).toHaveTextContent("No PHI indicators found");
    expect(screen.getByTestId("button-run-map-1")).not.toBeDisabled();
  });

  it("dialog shows server-sent findings (counts only), unexamined surfaces, and posts the signature back", async () => {
    snapshotBody = phiSnapshot(phiInfo("require_ack"));
    await renderPage();
    fireEvent.click(screen.getByTestId("button-phi-details-map-1"));
    expect(screen.getByTestId("text-phi-limits-note")).toHaveTextContent(LIMITS);
    expect(screen.getByTestId("row-phi-trigger-map-1-0")).toHaveTextContent(
      "PHI-indicative field name",
    );
    expect(screen.getByTestId("row-phi-trigger-map-1-0")).toHaveTextContent("2 hits");
    expect(screen.getByText(/field names were not examined/i)).toBeInTheDocument();
    expect(screen.getByText(/script text was not examined/i)).toBeInTheDocument();
    // Counts only — no matched text anywhere.
    expect(screen.getByText(/matched text itself is never stored or shown/i)).toBeInTheDocument();

    fireEvent.change(screen.getByTestId("input-phi-ack-note"), {
      target: { value: "Approved by compliance." },
    });
    fireEvent.click(screen.getByTestId("button-phi-acknowledge"));
    await waitFor(() => expect(ackPosts()).toHaveLength(1));
    const [url, init] = ackPosts()[0];
    expect(String(url)).toBe("/api/admin/fabric-movement/phi/map-1/acknowledge");
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({
      signature: "sig-flagged",
      note: "Approved by compliance.",
    });
    await waitFor(() =>
      expect(toastMock).toHaveBeenCalledWith(
        expect.objectContaining({ title: "PHI findings acknowledged" }),
      ),
    );
  });

  it("block mode: badge names the policy, dialog offers no acknowledge button", async () => {
    snapshotBody = phiSnapshot(phiInfo("block"));
    await renderPage();
    expect(screen.getByTestId("badge-phi-map-1")).toHaveTextContent("blocked by policy");
    expect(screen.getByTestId("button-run-map-1")).toBeDisabled();
    fireEvent.click(screen.getByTestId("button-phi-details-map-1"));
    expect(screen.getByTestId("text-phi-block-note")).toBeInTheDocument();
    expect(screen.queryByTestId("button-phi-acknowledge")).not.toBeInTheDocument();
  });

  it("a failed check fails closed in the UI: error badge, no acknowledge path", async () => {
    snapshotBody = phiSnapshot(phiInfo("error"));
    await renderPage();
    expect(screen.getByTestId("badge-phi-map-1")).toHaveTextContent(
      "PHI check failed — movement refused",
    );
    expect(screen.getByTestId("button-run-map-1")).toBeDisabled();
    fireEvent.click(screen.getByTestId("button-phi-details-map-1"));
    expect(screen.getByTestId("text-phi-error")).toHaveTextContent(/fails closed/i);
    expect(screen.queryByTestId("button-phi-acknowledge")).not.toBeInTheDocument();
  });

  it("a stale acknowledgment is called out and re-acknowledgment offered", async () => {
    snapshotBody = phiSnapshot(phiInfo("stale"));
    await renderPage();
    fireEvent.click(screen.getByTestId("button-phi-details-map-1"));
    expect(screen.getByTestId("text-phi-stale-ack")).toHaveTextContent(/no longer applies/i);
    expect(screen.getByTestId("button-phi-acknowledge")).toBeInTheDocument();
  });

  it("an acknowledged mapping shows who unlocked it and keeps movement enabled", async () => {
    snapshotBody = phiSnapshot(phiInfo("acked"));
    await renderPage();
    expect(screen.getByTestId("badge-phi-map-1")).toHaveTextContent("acknowledged");
    expect(screen.getByTestId("button-run-map-1")).not.toBeDisabled();
    fireEvent.click(screen.getByTestId("button-phi-details-map-1"));
    expect(screen.getByTestId("text-phi-acked")).toHaveTextContent("root");
  });

  it("evidence pack buttons are plain downloads of the two formats", async () => {
    snapshotBody = phiSnapshot(phiInfo("clear"));
    await renderPage();
    expect(screen.getByTestId("button-evidence-pdf")).toHaveAttribute(
      "href",
      "/api/admin/fabric-movement/evidence-pack?format=pdf",
    );
    expect(screen.getByTestId("button-evidence-csv")).toHaveAttribute(
      "href",
      "/api/admin/fabric-movement/evidence-pack?format=csv",
    );
  });
});

// ─── Task #520 — movement actions must refresh the movement summary ──────
//
// The Command Center movement card, sidebar "Attention Needed" badges, and
// the notification bell all read GET MOVEMENT_SUMMARY_API_PATH on a 60s
// poll. TanStack invalidation matches query keys per ARRAY ELEMENT, so
// invalidating ["/api/admin/fabric-movement"] does NOT cover the sibling
// string key [MOVEMENT_SUMMARY_API_PATH] — this page invalidates it
// EXPLICITLY at two sites (its Task #508 contract): the run-status
// follower, after a movement run's status poll lands, and the shared
// invalidate() helper behind the Fabric config/credential/action
// mutations. With the app's default staleTime of Infinity nothing else
// forces a refetch, so dropping either site would leave the at-a-glance
// surfaces lagging movement runs by up to a minute. Same probe +
// fetch-mock pattern as QvdRegistry.test.tsx (Tasks #515/#518):
// "invalidated" is observed as an actual second GET of the summary
// endpoint by an active subscriber — not by spying on invalidateQueries.
describe("DataMovement — movement actions refresh the movement summary", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let snapshotBody: unknown;
  /** Handlers keyed "METHOD url" for everything beyond the two GETs. */
  let handlers: Record<string, () => Response>;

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

  const callsTo = (method: string, url: string) =>
    fetchMock.mock.calls.filter(
      ([input, init]) =>
        String(input) === url &&
        String((init as RequestInit | undefined)?.method ?? "GET").toUpperCase() === method,
    ).length;

  const summaryGets = () => callsTo("GET", MOVEMENT_SUMMARY_API_PATH);

  function renderWithProbe() {
    render(
      <QueryClientProvider client={queryClient}>
        <MovementSummaryProbe />
        <DataMovementAdmin />
      </QueryClientProvider>,
    );
  }

  beforeEach(() => {
    queryClient.clear();
    toastMock.mockReset();
    handlers = {};
    fetchMock = vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      if (method === "GET" && url === "/api/admin/fabric-movement") {
        return jsonResponse(200, snapshotBody);
      }
      if (method === "GET" && url === MOVEMENT_SUMMARY_API_PATH) {
        return jsonResponse(200, summaryBody);
      }
      const handler = handlers[`${method} ${url}`];
      if (handler) return handler();
      throw new Error(`Unexpected fetch in test: ${method} ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    cleanup();
    queryClient.clear();
    // The follower pin runs under fake timers; the mutation pin does not.
    if (vi.isFakeTimers()) {
      vi.runOnlyPendingTimers();
      vi.useRealTimers();
    }
    vi.unstubAllGlobals();
  });

  it("a landed run-status poll (auto-follow) refetches the movement summary for subscribed surfaces", async () => {
    // Same fake-timer mechanics as the auto-follow suite above — the
    // follower's first poll fires FIRST_MS after mount.
    vi.useFakeTimers();
    snapshotBody = snapshot(runShape("InProgress"));
    handlers["POST /api/admin/fabric-movement/items/map-1/status"] = () =>
      jsonResponse(200, {
        ok: true,
        state: { itemId: "item-1", lastRun: runShape("InProgress") },
      });

    renderWithProbe();
    await advance(0); // flush the initial snapshot + summary fetches
    expect(summaryGets()).toBe(1); // the probe's initial read, nothing else
    expect(callsTo("POST", "/api/admin/fabric-movement/items/map-1/status")).toBe(0);

    await advance(FIRST_MS); // the first status poll lands (still InProgress)
    expect(callsTo("POST", "/api/admin/fabric-movement/items/map-1/status")).toBe(1);
    // Flush trap (.agents/memory/client-test-suite.md): a refetch fired from
    // inside an advance window needs one more non-zero turn to settle.
    await advance(1_000);
    // Only the follower's explicit SUMMARY_QK invalidation can cause this
    // second fetch — dropping it would leave the count at 1.
    expect(summaryGets()).toBe(2);
  });

  it("saving the movement configuration (shared invalidate() helper) refetches the movement summary", async () => {
    // Real timers, same conventions as "snapshot rendering & actions":
    // config present in the snapshot so the form prefills and Save enables.
    snapshotBody = snapshot(null);
    handlers["PUT /api/admin/fabric-movement/config"] = () =>
      jsonResponse(200, {
        ok: true,
        config: { workspaceId: "w1", lakehouseId: null, enabled: true },
      });

    renderWithProbe();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(summaryGets()).toBe(1);

    await waitFor(() => expect(screen.getByTestId("button-save-config")).toBeEnabled());
    await act(async () => {
      fireEvent.click(screen.getByTestId("button-save-config"));
    });

    await waitFor(() => expect(callsTo("PUT", "/api/admin/fabric-movement/config")).toBe(1));
    // invalidate() covers the snapshot AND the sibling summary key — only
    // the latter's explicit invalidation can cause this second fetch.
    await waitFor(() => expect(summaryGets()).toBe(2));
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(toastMock).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Movement configuration saved" }),
    );
  });
});
