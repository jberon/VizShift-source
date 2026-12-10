import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, act, fireEvent, cleanup } from "@testing-library/react";
import { SessionTimeoutWarning } from "./SessionTimeoutWarning";
import {
  SESSION_ACTIVITY_STORAGE_KEY,
  SESSION_ENDED_STORAGE_KEY,
} from "@/lib/crossTabActivity";

/**
 * Regression lock-in for the healthcare-grade idle-session policy
 * (Task #292) and its cross-tab coordination (Task #298).
 *
 * Pinned behaviors:
 *
 *  1. Multi-tab guard — on local expiry we GET /api/auth/me first and, if the
 *     server's lastSeenAt is fresher than this tab's local activity, we adopt
 *     that stamp and do NOT log out (another tab kept the session alive).
 *  2. Explicit-consent rule — mouse/keyboard activity while the warning dialog
 *     is OPEN must not extend the session; only "Stay signed in" does.
 *  3. Heartbeat — POST /api/auth/heartbeat fires only after real user activity,
 *     never from the background timer alone (and never from adopted foreign
 *     activity).
 *  4. A 401 from /api/auth/me during the expiry resync proceeds to logout +
 *     hard redirect to /login.
 *  5. Cross-tab coordination (Task #298) — sampled activity publishes a shared
 *     localStorage stamp; stamps from other tabs extend this tab's idle clock,
 *     dismiss an open warning dialog, and are re-read directly (pass 1 and a
 *     final pass) before any sign-out, so one idle tab can never destroy a
 *     session that is active in a sibling tab. A server-confirmed 401 still
 *     beats any stamp: a dead session cannot be revived client-side.
 *
 * Mechanics: fake timers with explicit advancement; useQuery mocked to drive
 * the /api/auth/me policy; apiRequest and global fetch mocked so no real
 * network happens; window.location.assign spied to assert the redirect.
 * Cross-tab activity is simulated by dispatching StorageEvents (per spec they
 * only ever fire in OTHER tabs, so a dispatched event IS the cross-tab case);
 * jsdom's same-window setItem fires no storage event, which conveniently
 * models the "missed event" scenarios. REAL two-tab propagation is covered by
 * e2e/session-timeout-crosstab.spec.ts in a real browser.
 */

// Drive /api/auth/me (the policy source) deterministically, LogoutButton-style.
let meData: unknown = null;
vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({ data: meData }),
}));

// Mock the mutating client so heartbeat / logout POSTs are observable and
// never hit the network.
const apiRequestMock = vi.fn();
vi.mock("@/lib/queryClient", () => ({
  apiRequest: (...args: any[]) => apiRequestMock(...args),
}));

// idleMs the component's warnMs/heartbeat math is derived from.
//   warnMs         = min(120000, max(15000, idleMs/5))
//   heartbeatEvery = min(240000, max(30000, idleMs/3))
// With idleMs = 600000 (10 min): warnMs = 120000, heartbeatEvery = 200000.
const IDLE_MS = 600_000;
const WARN_MS = 120_000; // dialog opens with this much time left
const HEARTBEAT_EVERY_MS = 200_000;

const activeMe = {
  id: "u1",
  username: "clinician",
  authBypassed: false,
  sessionPolicy: { idleMs: IDLE_MS, absoluteMs: 8 * 60 * 60_000 },
  lastSeenAt: null,
  loginAt: null,
};

/** Advance fake time by `ms`, letting the 1s interval fire (and flush the
 * microtasks any async expiry/heartbeat path queues). */
async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

/** A resolved fetch Response stub for /api/auth/me. */
function meResponse(body: object, ok = true, status = 200) {
  return {
    ok,
    status,
    json: async () => body,
  } as unknown as Response;
}

/** Simulate another tab publishing an activity stamp: storage events only
 * ever fire in OTHER tabs, so dispatching one here IS the cross-tab case. */
async function crossTabStamp(atMs: number, key: string | null = SESSION_ACTIVITY_STORAGE_KEY) {
  await act(async () => {
    window.dispatchEvent(
      new StorageEvent("storage", { key, newValue: String(atMs) }),
    );
  });
}

describe("SessionTimeoutWarning", () => {
  const originalLocation = window.location;
  let fetchMock: ReturnType<typeof vi.fn>;
  let assignMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    meData = null;
    apiRequestMock.mockReset();
    apiRequestMock.mockResolvedValue(new Response(null, { status: 200 }));

    // Shared cross-tab stamp: fake timers restart at the real clock each
    // test, so a stamp published by a previous test would read as "fresh"
    // here and silently rescue sessions. Always start clean.
    window.localStorage.clear();

    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    assignMock = vi.fn();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { assign: assignMock, pathname: "/patients", search: "?q=1" },
    });

    // Fake timers also freeze Date.now(), so idle math is deterministic.
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: originalLocation,
    });
  });

  it("renders nothing when there is no active idle policy", () => {
    meData = null;
    const { container } = render(<SessionTimeoutWarning />);
    expect(container.innerHTML).toBe("");
  });

  it("renders nothing for a bypassed session even with an idle policy", () => {
    meData = { ...activeMe, authBypassed: true };
    const { container } = render(<SessionTimeoutWarning />);
    expect(container.innerHTML).toBe("");
  });

  it("opens the countdown dialog ~2 minutes before the idle deadline", async () => {
    meData = activeMe;
    render(<SessionTimeoutWarning />);

    // Just before the warn threshold: no dialog yet.
    await advance(IDLE_MS - WARN_MS - TICK());
    expect(screen.queryByTestId("dialog-session-timeout")).toBeNull();

    // Cross the warn threshold: dialog appears with a countdown.
    await advance(2 * TICK());
    expect(screen.getByTestId("dialog-session-timeout")).toBeInTheDocument();
    expect(screen.getByTestId("text-session-countdown")).toBeInTheDocument();
  });

  it("multi-tab guard: a fresher server lastSeenAt is adopted and does NOT log out", async () => {
    meData = activeMe;
    render(<SessionTimeoutWarning />);

    // Server reports activity from ANOTHER tab, 1s ago (fresher than this
    // tab's local activity, which is stuck at mount time). Resync must adopt
    // it and keep the session alive.
    const nowAtExpiry = Date.now() + IDLE_MS; // fake-clock time when we cross the deadline
    fetchMock.mockResolvedValue(
      meResponse({ ...activeMe, lastSeenAt: nowAtExpiry - 1_000 }),
    );

    // Drive local idle past the deadline.
    await advance(IDLE_MS + TICK());

    // It consulted the server...
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/auth/me",
      expect.objectContaining({ credentials: "include" }),
    );
    // ...but did NOT log out or redirect.
    expect(apiRequestMock).not.toHaveBeenCalledWith("POST", "/api/auth/logout");
    expect(assignMock).not.toHaveBeenCalled();
  });

  it("explicit-consent: activity while the dialog is open does not extend; only 'Stay signed in' does", async () => {
    meData = activeMe;
    // Keep the server from rescuing us if we ever reach expiry.
    fetchMock.mockResolvedValue(meResponse({ ...activeMe, lastSeenAt: null }));
    render(<SessionTimeoutWarning />);

    // Open the warning dialog.
    await advance(IDLE_MS - WARN_MS + TICK());
    expect(screen.getByTestId("dialog-session-timeout")).toBeInTheDocument();

    // Mouse/keyboard activity while the dialog is open must be IGNORED —
    // the session keeps counting down to expiry.
    await act(async () => {
      window.dispatchEvent(new MouseEvent("mousemove"));
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
    });

    // Run out the remaining warn window → the session should expire despite
    // the activity, proving activity did NOT extend it.
    await advance(WARN_MS + 2 * TICK());
    expect(apiRequestMock).toHaveBeenCalledWith("POST", "/api/auth/logout");
    expect(assignMock).toHaveBeenCalled();
    // Task #531: the idle-expiry sign-out (logout POST succeeded) broadcasts
    // the session end so sibling tabs redirect too.
    expect(window.localStorage.getItem(SESSION_ENDED_STORAGE_KEY)).not.toBeNull();
  });

  it("explicit-consent: 'Stay signed in' extends the session and closes the dialog", async () => {
    meData = activeMe;
    render(<SessionTimeoutWarning />);

    await advance(IDLE_MS - WARN_MS + TICK());
    const dialog = screen.getByTestId("dialog-session-timeout");
    expect(dialog).toBeInTheDocument();

    apiRequestMock.mockClear();
    await act(async () => {
      fireEvent.click(screen.getByTestId("button-stay-signed-in"));
    });

    // The button is the explicit-consent path: it resets local activity and
    // sends a heartbeat, and closes the dialog.
    expect(apiRequestMock).toHaveBeenCalledWith("POST", "/api/auth/heartbeat");
    expect(screen.queryByTestId("dialog-session-timeout")).toBeNull();

    // And the session survives past what would have been the old deadline.
    await advance(TICK());
    expect(apiRequestMock).not.toHaveBeenCalledWith("POST", "/api/auth/logout");
    expect(assignMock).not.toHaveBeenCalled();
  });

  it("heartbeat: NOT sent by the background timer alone (no user activity)", async () => {
    meData = activeMe;
    render(<SessionTimeoutWarning />);

    // Idle the whole heartbeat cadence without any user activity. Because
    // lastActivityRef never advances past lastHeartbeatRef, no heartbeat POST
    // should fire from the timer.
    await advance(HEARTBEAT_EVERY_MS + 2 * TICK());
    expect(apiRequestMock).not.toHaveBeenCalledWith("POST", "/api/auth/heartbeat");
  });

  it("heartbeat: sent after real user activity once the cadence elapses", async () => {
    meData = activeMe;
    render(<SessionTimeoutWarning />);

    // Real activity advances lastActivityRef beyond lastHeartbeatRef.
    // Activity is throttled to once per 5s, and mount already sampled at t=0,
    // so wait past the sample window before dispatching.
    await advance(6_000);
    await act(async () => {
      window.dispatchEvent(new MouseEvent("mousedown"));
    });

    // Now roll past the heartbeat cadence (measured from mount's
    // lastHeartbeatRef) so the timer condition fires.
    await advance(HEARTBEAT_EVERY_MS + 2 * TICK());
    expect(apiRequestMock).toHaveBeenCalledWith("POST", "/api/auth/heartbeat");
  });

  it("401 from /api/auth/me during resync proceeds to logout + redirect to /login", async () => {
    meData = activeMe;
    fetchMock.mockResolvedValue(meResponse({}, false, 401));
    render(<SessionTimeoutWarning />);

    await advance(IDLE_MS + TICK());

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/auth/me",
      expect.objectContaining({ credentials: "include" }),
    );
    expect(apiRequestMock).toHaveBeenCalledWith("POST", "/api/auth/logout");
    expect(assignMock).toHaveBeenCalledTimes(1);
    const target = assignMock.mock.calls[0][0] as string;
    expect(target).toContain("/login?returnTo=");
    // The sanitized returnTo preserves the pre-expiry path+search.
    expect(target).toBe(`/login?returnTo=${encodeURIComponent("/patients?q=1")}`);
    // Task #531: a server-confirmed 401 is a confirmed end → broadcast it.
    expect(window.localStorage.getItem(SESSION_ENDED_STORAGE_KEY)).not.toBeNull();
  });

  describe("cross-tab coordination (Task #298)", () => {
    it("a stamp from another tab extends the idle deadline past the old one — and extends, not disables", async () => {
      meData = activeMe;
      fetchMock.mockResolvedValue(meResponse({ ...activeMe, lastSeenAt: null }));
      render(<SessionTimeoutWarning />);

      // Stay just short of the warn threshold, then another tab reports
      // activity NOW.
      await advance(IDLE_MS - WARN_MS - 5_000);
      await crossTabStamp(Date.now());

      // Cross the ORIGINAL deadline: no dialog, no logout — the foreign
      // stamp moved the deadline.
      await advance(WARN_MS + 10_000);
      expect(screen.queryByTestId("dialog-session-timeout")).toBeNull();
      expect(apiRequestMock).not.toHaveBeenCalledWith("POST", "/api/auth/logout");
      expect(assignMock).not.toHaveBeenCalled();

      // Idle out from the stamp with a stale server → the sign-out still
      // happens: the stamp EXTENDED the timer, it didn't disable it.
      await advance(IDLE_MS + 2 * TICK());
      expect(apiRequestMock).toHaveBeenCalledWith("POST", "/api/auth/logout");
      expect(assignMock).toHaveBeenCalled();
    });

    it("the open warning dialog dismisses itself on foreign activity — without triggering OUR heartbeat", async () => {
      meData = activeMe;
      render(<SessionTimeoutWarning />);

      await advance(IDLE_MS - WARN_MS + TICK());
      expect(screen.getByTestId("dialog-session-timeout")).toBeInTheDocument();

      // Another tab's user moved the mouse (recorded there while ITS dialog
      // was closed, i.e. legitimately) — this tab's countdown must dismiss
      // itself without any local interaction.
      await crossTabStamp(Date.now());
      await advance(TICK());
      expect(screen.queryByTestId("dialog-session-timeout")).toBeNull();

      // Foreign activity must never drive THIS tab's heartbeat: local
      // activity is still stuck at mount, so the cadence condition stays
      // false (each tab heartbeats only for its own real activity).
      await advance(HEARTBEAT_EVERY_MS + 2 * TICK());
      expect(apiRequestMock).not.toHaveBeenCalledWith("POST", "/api/auth/heartbeat");
      expect(apiRequestMock).not.toHaveBeenCalledWith("POST", "/api/auth/logout");
    });

    it("pre-logout pass 1 re-reads the persisted stamp directly, before any server round-trip", async () => {
      meData = activeMe;
      fetchMock.mockResolvedValue(meResponse({ ...activeMe, lastSeenAt: null }));
      render(<SessionTimeoutWarning />);

      // Another tab wrote a stamp but the event never reached this tab —
      // jsdom's same-window setItem fires no storage event, which is exactly
      // the "missed/delayed event" case the direct re-read exists for.
      await advance(IDLE_MS - 5_000);
      window.localStorage.setItem(SESSION_ACTIVITY_STORAGE_KEY, String(Date.now()));

      // Cross this tab's local deadline: the direct re-read must rescue the
      // session before the server is even consulted.
      await advance(10_000);
      expect(apiRequestMock).not.toHaveBeenCalledWith("POST", "/api/auth/logout");
      expect(assignMock).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("a stamp landing while the server resync is in flight prevents the sign-out (final pass)", async () => {
      meData = activeMe;
      let resolveFetch!: (r: Response) => void;
      fetchMock.mockReturnValue(
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
      );
      render(<SessionTimeoutWarning />);

      // Reach expiry with the resync hanging.
      await advance(IDLE_MS + TICK());
      expect(fetchMock).toHaveBeenCalled();

      // The user acts in another tab while the fetch is in flight; the
      // server's answer itself is a stale no-rescue response.
      await act(async () => {
        window.dispatchEvent(
          new StorageEvent("storage", {
            key: SESSION_ACTIVITY_STORAGE_KEY,
            newValue: String(Date.now()),
          }),
        );
        resolveFetch(meResponse({ ...activeMe, lastSeenAt: null }));
        await vi.advanceTimersByTimeAsync(TICK());
      });

      expect(apiRequestMock).not.toHaveBeenCalledWith("POST", "/api/auth/logout");
      expect(assignMock).not.toHaveBeenCalled();
    });

    it("a server-confirmed 401 signs out even when a stamp lands mid-check — dead sessions can't be revived client-side", async () => {
      meData = activeMe;
      let resolveFetch!: (r: Response) => void;
      fetchMock.mockReturnValue(
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
      );
      render(<SessionTimeoutWarning />);

      await advance(IDLE_MS + TICK());
      await act(async () => {
        window.dispatchEvent(
          new StorageEvent("storage", {
            key: SESSION_ACTIVITY_STORAGE_KEY,
            newValue: String(Date.now()),
          }),
        );
        resolveFetch(meResponse({}, false, 401));
        await vi.advanceTimersByTimeAsync(TICK());
      });

      expect(apiRequestMock).toHaveBeenCalledWith("POST", "/api/auth/logout");
      expect(assignMock).toHaveBeenCalled();
    });

    it("network failure during resync: a fresh cross-tab stamp still prevents the sign-out", async () => {
      meData = activeMe;
      let rejectFetch!: (e: unknown) => void;
      fetchMock.mockReturnValue(
        new Promise<Response>((_resolve, reject) => {
          rejectFetch = reject;
        }),
      );
      render(<SessionTimeoutWarning />);

      await advance(IDLE_MS + TICK());
      await act(async () => {
        window.dispatchEvent(
          new StorageEvent("storage", {
            key: SESSION_ACTIVITY_STORAGE_KEY,
            newValue: String(Date.now()),
          }),
        );
        rejectFetch(new TypeError("network down"));
        await vi.advanceTimersByTimeAsync(TICK());
      });

      // The user is demonstrably present in a sibling tab on this machine —
      // destroying the shared session over a fetch blip would re-introduce
      // the cross-tab logout bug with no security gain (the logout POST
      // couldn't reach the server either).
      expect(apiRequestMock).not.toHaveBeenCalledWith("POST", "/api/auth/logout");
      expect(assignMock).not.toHaveBeenCalled();
    });

    it("network failure with every tab idle still fails safe to logout + redirect", async () => {
      meData = activeMe;
      fetchMock.mockRejectedValue(new TypeError("network down"));
      render(<SessionTimeoutWarning />);

      await advance(IDLE_MS + 2 * TICK());
      expect(apiRequestMock).toHaveBeenCalledWith("POST", "/api/auth/logout");
      expect(assignMock).toHaveBeenCalled();
      // The logout POST itself succeeded (default mock) → confirmed end →
      // the broadcast still reaches sibling tabs.
      expect(window.localStorage.getItem(SESSION_ENDED_STORAGE_KEY)).not.toBeNull();
    });

    it("an UNCONFIRMED end (resync and logout POST both unreachable) redirects this tab but broadcasts nothing", async () => {
      meData = activeMe;
      fetchMock.mockRejectedValue(new TypeError("network down"));
      apiRequestMock.mockRejectedValue(new TypeError("network down"));
      render(<SessionTimeoutWarning />);

      await advance(IDLE_MS + 2 * TICK());
      expect(apiRequestMock).toHaveBeenCalledWith("POST", "/api/auth/logout");
      expect(assignMock).toHaveBeenCalled();
      // No server confirmation reached us: a sibling tab might still hold a
      // live session (our POST never arrived), so nothing may be broadcast —
      // idle siblings still fail safe through their own timers.
      expect(window.localStorage.getItem(SESSION_ENDED_STORAGE_KEY)).toBeNull();
    });

    it("a logout POST rejected with 401 (already gone) still counts as a confirmed end", async () => {
      meData = activeMe;
      fetchMock.mockRejectedValue(new TypeError("network down")); // resync can't confirm
      apiRequestMock.mockRejectedValue(
        Object.assign(new Error("401: Authentication required"), { status: 401 }),
      );
      render(<SessionTimeoutWarning />);

      await advance(IDLE_MS + 2 * TICK());
      expect(assignMock).toHaveBeenCalled();
      expect(window.localStorage.getItem(SESSION_ENDED_STORAGE_KEY)).not.toBeNull();
    });

    it("a garbage stamp is ignored — corruption fails toward signing out", async () => {
      meData = activeMe;
      fetchMock.mockResolvedValue(meResponse({ ...activeMe, lastSeenAt: null }));
      window.localStorage.setItem(SESSION_ACTIVITY_STORAGE_KEY, "definitely:not:a:number");
      render(<SessionTimeoutWarning />);

      await advance(IDLE_MS + 2 * TICK());
      expect(apiRequestMock).toHaveBeenCalledWith("POST", "/api/auth/logout");
      expect(assignMock).toHaveBeenCalled();
    });

    it("a far-future stamp is rejected, not clamped into permanent freshness", async () => {
      meData = activeMe;
      fetchMock.mockResolvedValue(meResponse({ ...activeMe, lastSeenAt: null }));
      window.localStorage.setItem(
        SESSION_ACTIVITY_STORAGE_KEY,
        String(Date.now() + 100 * IDLE_MS),
      );
      render(<SessionTimeoutWarning />);

      await advance(IDLE_MS + 2 * TICK());
      expect(apiRequestMock).toHaveBeenCalledWith("POST", "/api/auth/logout");
      expect(assignMock).toHaveBeenCalled();
    });

    it("storage events for unrelated keys never extend the session", async () => {
      meData = activeMe;
      fetchMock.mockResolvedValue(meResponse({ ...activeMe, lastSeenAt: null }));
      render(<SessionTimeoutWarning />);

      await advance(IDLE_MS - WARN_MS - 5_000);
      await crossTabStamp(Date.now(), "vizshift-favorites");

      // The unrelated write changes nothing: expiry arrives on the original
      // schedule.
      await advance(WARN_MS + 5_000 + 2 * TICK());
      expect(apiRequestMock).toHaveBeenCalledWith("POST", "/api/auth/logout");
      expect(assignMock).toHaveBeenCalled();
    });

    it("sampled local activity publishes the shared stamp; activity while the dialog is open publishes nothing", async () => {
      meData = activeMe;
      render(<SessionTimeoutWarning />);

      // Past the 5s sample window (mount counts as the first sample).
      await advance(6_000);
      await act(async () => {
        window.dispatchEvent(new MouseEvent("mousedown"));
      });
      const published = window.localStorage.getItem(SESSION_ACTIVITY_STORAGE_KEY);
      expect(published).toBe(String(Date.now()));

      // Within the sample window: throttled, no re-publish.
      await advance(1_000);
      await act(async () => {
        window.dispatchEvent(new MouseEvent("mousedown"));
      });
      expect(window.localStorage.getItem(SESSION_ACTIVITY_STORAGE_KEY)).toBe(published);

      // While THIS tab's dialog is open the explicit-consent rule holds for
      // siblings too: nothing is recorded, so nothing is published.
      await advance(IDLE_MS - WARN_MS + TICK()); // dialog opens (idle counted from t≈6s)
      expect(screen.getByTestId("dialog-session-timeout")).toBeInTheDocument();
      window.localStorage.removeItem(SESSION_ACTIVITY_STORAGE_KEY);
      await act(async () => {
        window.dispatchEvent(new MouseEvent("mousemove"));
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
      });
      expect(window.localStorage.getItem(SESSION_ACTIVITY_STORAGE_KEY)).toBeNull();
    });

    it("'Stay signed in' publishes the shared stamp so sibling tabs dismiss their dialogs too", async () => {
      meData = activeMe;
      render(<SessionTimeoutWarning />);

      await advance(IDLE_MS - WARN_MS + TICK());
      expect(screen.getByTestId("dialog-session-timeout")).toBeInTheDocument();
      expect(window.localStorage.getItem(SESSION_ACTIVITY_STORAGE_KEY)).toBeNull();

      await act(async () => {
        fireEvent.click(screen.getByTestId("button-stay-signed-in"));
      });
      expect(window.localStorage.getItem(SESSION_ACTIVITY_STORAGE_KEY)).toBe(
        String(Date.now()),
      );
    });
  });
});

/** The component's tick cadence (1s). Named for readability at call sites. */
function TICK() {
  return 1_000;
}
