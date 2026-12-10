import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, act } from "@testing-library/react";
import { CrossTabLogoutListener } from "./CrossTabLogoutListener";
import {
  SESSION_ACTIVITY_STORAGE_KEY,
  SESSION_ENDED_STORAGE_KEY,
} from "@/lib/crossTabActivity";

/**
 * Task #531 — component coverage for the session-ended listener. The REAL
 * two-tab storage-event propagation (a logout in tab A redirecting tab B)
 * is covered by e2e/logout-crosstab.spec.ts in a real browser; jsdom can
 * only simulate the receiving side by dispatching StorageEvents (which per
 * spec fire only in OTHER tabs, so a dispatched event IS the cross-tab
 * case).
 */

// Drive /api/auth/me deterministically, LogoutButton-test-style.
let meData: unknown = null;
vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({ data: meData }),
}));

const clearMock = vi.fn();
vi.mock("@/lib/queryClient", () => ({
  // apiRequest is imported transitively (loginRedirectUrl lives in
  // SessionTimeoutWarning.tsx); the listener itself never calls it.
  apiRequest: vi.fn(),
  queryClient: { clear: () => clearMock() },
  getQueryFn: () => () => null,
}));

const realMe = { id: "u1", username: "clinician", authBypassed: false };

function dispatchEnded(value: string | null = String(Date.now() - 250)) {
  act(() => {
    window.dispatchEvent(
      new StorageEvent("storage", { key: SESSION_ENDED_STORAGE_KEY, newValue: value }),
    );
  });
}

describe("CrossTabLogoutListener", () => {
  const originalLocation = window.location;
  let assignMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    meData = null;
    clearMock.mockReset();
    window.localStorage.clear();
    assignMock = vi.fn();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { assign: assignMock, pathname: "/patients", search: "?q=1" },
    });
  });

  afterEach(() => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: originalLocation,
    });
  });

  it("hard-redirects to /login (sanitized returnTo) and purges the query cache on a broadcast", () => {
    meData = realMe;
    render(<CrossTabLogoutListener />);

    dispatchEnded();

    expect(clearMock).toHaveBeenCalledOnce();
    expect(assignMock).toHaveBeenCalledTimes(1);
    expect(assignMock).toHaveBeenCalledWith(
      `/login?returnTo=${encodeURIComponent("/patients?q=1")}`,
    );
  });

  it("handles only the first broadcast — duplicates cannot double-navigate", () => {
    meData = realMe;
    render(<CrossTabLogoutListener />);

    dispatchEnded();
    dispatchEnded();

    expect(assignMock).toHaveBeenCalledTimes(1);
    expect(clearMock).toHaveBeenCalledOnce();
  });

  it("the login page ignores the signal — no redirect loop", () => {
    meData = realMe;
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { assign: assignMock, pathname: "/login", search: "?returnTo=%2Fpatients" },
    });
    render(<CrossTabLogoutListener />);

    dispatchEnded();

    expect(assignMock).not.toHaveBeenCalled();
    expect(clearMock).not.toHaveBeenCalled();
  });

  it("inert while no signed-in session is known in this tab", () => {
    meData = null;
    render(<CrossTabLogoutListener />);

    dispatchEnded();

    expect(assignMock).not.toHaveBeenCalled();
    expect(clearMock).not.toHaveBeenCalled();
  });

  it("inert under bypassed auth — there is no real session to end", () => {
    meData = { ...realMe, authBypassed: true };
    render(<CrossTabLogoutListener />);

    dispatchEnded();

    expect(assignMock).not.toHaveBeenCalled();
    expect(clearMock).not.toHaveBeenCalled();
  });

  it("ignores garbage values, removals, and unrelated keys — no false sign-outs", () => {
    meData = realMe;
    render(<CrossTabLogoutListener />);

    dispatchEnded("definitely:not:a:stamp");
    dispatchEnded(null); // key removed in another tab
    act(() => {
      // An ACTIVITY stamp means the session is alive — the ended listener
      // must never treat it as a sign-out.
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: SESSION_ACTIVITY_STORAGE_KEY,
          newValue: String(Date.now()),
        }),
      );
      window.dispatchEvent(new StorageEvent("storage", { key: null, newValue: null }));
    });

    expect(assignMock).not.toHaveBeenCalled();
    expect(clearMock).not.toHaveBeenCalled();
  });

  it("stops listening after unmount", () => {
    meData = realMe;
    const { unmount } = render(<CrossTabLogoutListener />);
    unmount();

    dispatchEnded();

    expect(assignMock).not.toHaveBeenCalled();
    expect(clearMock).not.toHaveBeenCalled();
  });
});
