import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { Query } from "@tanstack/react-query";
import {
  apiRequest,
  getQueryFn,
  onGateLocked,
  pollingInterval,
  queryClient,
  readRetryDelay,
  shouldRetryRead,
  __resetPollingState,
  READ_GC_TIME_MS,
  READ_MAX_RETRIES,
  READ_MAX_RETRY_DELAY_MS,
  READ_STALE_TIME_MS,
  type ApiError,
} from "./queryClient";

describe("queryClient read recovery defaults", () => {
  it("uses finite freshness/cache windows and focus/reconnect recovery", () => {
    const options = queryClient.getDefaultOptions();
    expect(options.queries?.staleTime).toBe(READ_STALE_TIME_MS);
    expect(options.queries?.gcTime).toBe(READ_GC_TIME_MS);
    expect(options.queries?.refetchOnWindowFocus).toBe(true);
    expect(options.queries?.refetchOnReconnect).toBe(true);
    expect(options.mutations?.retry).toBe(false);
  });

  it("retries transient read failures only within the bound", () => {
    expect(shouldRetryRead(0, new Error("network unavailable"))).toBe(true);
    expect(shouldRetryRead(1, { status: 503 })).toBe(true);
    expect(shouldRetryRead(1, { status: 408 })).toBe(true);
    expect(shouldRetryRead(1, { status: 429 })).toBe(true);
    expect(shouldRetryRead(READ_MAX_RETRIES, { status: 503 })).toBe(false);
  });

  it.each([400, 401, 403, 404, 409, 422])(
    "does not retry non-transient HTTP %s responses",
    (status) => {
      expect(shouldRetryRead(0, { status })).toBe(false);
    },
  );

  it("uses bounded exponential retry delay", () => {
    expect(readRetryDelay(0)).toBe(1_000);
    expect(readRetryDelay(1)).toBe(2_000);
    expect(readRetryDelay(20)).toBe(READ_MAX_RETRY_DELAY_MS);
  });
});

describe("queryClient 401 interceptor", () => {
  const originalLocation = window.location;
  const originalFetch = global.fetch;
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    queryClient.clear();
    global.fetch = fetchMock as any;
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { assign: vi.fn(), pathname: "/dashboard", search: "?tab=active", href: "http://localhost/dashboard?tab=active" },
    });
  });

  afterEach(() => {
    Object.defineProperty(window, "location", { configurable: true, value: originalLocation });
    global.fetch = originalFetch;
  });

  describe("apiRequest", () => {
    it("redirects to /login with returnTo on 401 from a protected endpoint", async () => {
      queryClient.setQueryData(["/api/auth/me"], { role: "admin" });
      fetchMock.mockResolvedValue(new Response("nope", { status: 401 }));
      await expect(apiRequest("GET", "/api/jobs")).rejects.toThrow();
      expect(queryClient.getQueryData(["/api/auth/me"])).toBeNull();
      expect((window.location.assign as any)).toHaveBeenCalledWith(
        "/login?returnTo=%2Fdashboard%3Ftab%3Dactive",
      );
    });

    it("does NOT redirect on 401 from /api/auth/me", async () => {
      fetchMock.mockResolvedValue(new Response("nope", { status: 401 }));
      await expect(apiRequest("GET", "/api/auth/me")).rejects.toThrow();
      expect((window.location.assign as any)).not.toHaveBeenCalled();
    });

    it("does NOT redirect when already on /login", async () => {
      Object.defineProperty(window, "location", {
        configurable: true,
        value: { assign: vi.fn(), pathname: "/login", search: "", href: "http://localhost/login" },
      });
      fetchMock.mockResolvedValue(new Response("nope", { status: 401 }));
      await expect(apiRequest("POST", "/api/auth/login", { u: "x" })).rejects.toThrow();
      expect((window.location.assign as any)).not.toHaveBeenCalled();
    });

    it("does NOT redirect on 401 GATE_LOCKED and notifies gate-locked listeners", async () => {
      // Shared-portal gate posture: a GATE_LOCKED 401 means "enter the shared
      // password", not "log in" — redirecting to /login would trap portal
      // visitors. The app shell subscribes via onGateLocked to open the dialog.
      const listener = vi.fn();
      const unsubscribe = onGateLocked(listener);
      try {
        fetchMock.mockResolvedValue(
          new Response(JSON.stringify({ error: "Gate locked", code: "GATE_LOCKED" }), {
            status: 401,
            headers: { "Content-Type": "application/json" },
          }),
        );
        await expect(apiRequest("POST", "/api/upload")).rejects.toThrow();
        expect((window.location.assign as any)).not.toHaveBeenCalled();
        expect(listener).toHaveBeenCalledTimes(1);
      } finally {
        unsubscribe();
      }
    });

    it("does NOT redirect on 200 OK", async () => {
      fetchMock.mockResolvedValue(new Response('{"ok":true}', { status: 200 }));
      const res = await apiRequest("GET", "/api/jobs");
      expect(res.ok).toBe(true);
      expect((window.location.assign as any)).not.toHaveBeenCalled();
    });
  });

  describe("getQueryFn", () => {
    it("returns null on 401 when on401='returnNull' (no redirect)", async () => {
      fetchMock.mockResolvedValue(new Response("nope", { status: 401 }));
      const fn = getQueryFn({ on401: "returnNull" });
      const result = await fn({ queryKey: ["/api/auth/me"], signal: new AbortController().signal, meta: undefined });
      expect(result).toBeNull();
      expect((window.location.assign as any)).not.toHaveBeenCalled();
    });

    it("redirects on 401 when on401='throw' for a protected endpoint", async () => {
      fetchMock.mockResolvedValue(new Response("nope", { status: 401 }));
      const fn = getQueryFn({ on401: "throw" });
      await expect(
        fn({ queryKey: ["/api/jobs"], signal: new AbortController().signal, meta: undefined }),
      ).rejects.toThrow();
      expect((window.location.assign as any)).toHaveBeenCalledWith(
        "/login?returnTo=%2Fdashboard%3Ftab%3Dactive",
      );
    });

    it("does NOT redirect on 401 GATE_LOCKED with on401='throw' and notifies gate-locked listeners", async () => {
      const listener = vi.fn();
      const unsubscribe = onGateLocked(listener);
      try {
        fetchMock.mockResolvedValue(
          new Response(JSON.stringify({ error: "Gate locked", code: "GATE_LOCKED" }), {
            status: 401,
            headers: { "Content-Type": "application/json" },
          }),
        );
        const fn = getQueryFn({ on401: "throw" });
        await expect(
          fn({ queryKey: ["/api/jobs"], signal: new AbortController().signal, meta: undefined }),
        ).rejects.toThrow();
        expect((window.location.assign as any)).not.toHaveBeenCalled();
        expect(listener).toHaveBeenCalledTimes(1);
      } finally {
        unsubscribe();
      }
    });
  });

  describe("structured ApiError (status/code parsing)", () => {
    it("attaches status and machine-readable code from a JSON error body", async () => {
      const body = JSON.stringify({
        error: "Service temporarily unavailable. The database cannot be reached.",
        code: "DB_UNAVAILABLE",
      });
      fetchMock.mockResolvedValue(new Response(body, { status: 503 }));
      const err = await apiRequest("GET", "/api/jobs").then(
        () => {
          throw new Error("expected rejection");
        },
        (e: ApiError) => e,
      );
      // Message format unchanged: "<status>: <raw body>".
      expect(err.message).toBe(`503: ${body}`);
      expect(err.status).toBe(503);
      expect(err.code).toBe("DB_UNAVAILABLE");
      expect(err.body).toEqual(JSON.parse(body));
    });

    it("leaves code undefined for non-JSON error bodies", async () => {
      fetchMock.mockResolvedValue(new Response("boom", { status: 500 }));
      const err = await apiRequest("GET", "/api/jobs").then(
        () => {
          throw new Error("expected rejection");
        },
        (e: ApiError) => e,
      );
      expect(err.message).toBe("500: boom");
      expect(err.status).toBe(500);
      expect(err.code).toBeUndefined();
    });
  });
});

describe("pollingInterval — F-04 resilient backoff", () => {
  const BASE = 3_000;
  const POLL_MAX = 60_000;

  // Minimal fake of the TanStack Query object the callback actually reads.
  function makeQuery(hash: string): Query<any, any, any, any> {
    return {
      queryHash: hash,
      state: { status: "success", errorUpdateCount: 0 },
    } as unknown as Query<any, any, any, any>;
  }

  beforeEach(() => {
    __resetPollingState();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    __resetPollingState();
  });

  it("polls at exactly baseMs while healthy (zero consecutive failures)", () => {
    const poll = pollingInterval(BASE);
    const q = makeQuery("healthy");
    expect(poll(q)).toBe(BASE);
    // Repeated healthy observations stay at base.
    expect(poll(q)).toBe(BASE);
  });

  it("returns a value inside the jitter window on failure (0.5x–1.0x target)", () => {
    const poll = pollingInterval(BASE);
    const q = makeQuery("jitter");
    // One distinct failure → target = min(BASE*2, POLL_MAX) = 6000.
    q.state.status = "error";
    q.state.errorUpdateCount = 1;
    const target = BASE * 2;
    for (let i = 0; i < 100; i++) {
      const v = poll(q);
      expect(v).toBeGreaterThanOrEqual(Math.round(target * 0.5));
      expect(v).toBeLessThanOrEqual(target);
    }
  });

  it("backs off exponentially as the consecutive-failure count grows", () => {
    // Pin jitter to the top of the window so we can assert the raw target.
    vi.spyOn(Math, "random").mockReturnValue(1);
    const poll = pollingInterval(BASE);
    const q = makeQuery("grow");
    q.state.status = "error";

    const seen: number[] = [];
    for (let i = 1; i <= 6; i++) {
      // Each new errorUpdateCount is a distinct failure → counter advances once.
      q.state.errorUpdateCount = i;
      seen.push(poll(q));
    }

    expect(seen[0]).toBe(BASE * 2); // 1 failure  → 6000
    expect(seen[1]).toBe(BASE * 4); // 2 failures → 12000
    expect(seen[2]).toBe(BASE * 8); // 3 failures → 24000
    // From the 4th failure on it relaxes to the capped slow heartbeat.
    expect(seen[3]).toBe(POLL_MAX);
    expect(seen[4]).toBe(POLL_MAX);
    expect(seen[5]).toBe(POLL_MAX);
  });

  it("caps the interval at 60s even with a huge failure count", () => {
    vi.spyOn(Math, "random").mockReturnValue(1);
    const poll = pollingInterval(BASE);
    const q = makeQuery("cap");
    q.state.status = "error";
    for (let i = 1; i <= 50; i++) {
      q.state.errorUpdateCount = i;
      poll(q);
    }
    q.state.errorUpdateCount = 51;
    expect(poll(q)).toBe(POLL_MAX);
  });

  it("relaxes to the slow heartbeat after 4 consecutive failures", () => {
    vi.spyOn(Math, "random").mockReturnValue(1);
    const poll = pollingInterval(BASE);
    const q = makeQuery("relax");
    q.state.status = "error";
    for (let i = 1; i <= 3; i++) {
      q.state.errorUpdateCount = i;
      poll(q);
    }
    // 3rd failure is still exponential (24000), 4th flips to the cap.
    q.state.errorUpdateCount = 4;
    expect(poll(q)).toBe(POLL_MAX);
  });

  it("resets to baseMs on the first successful fetch after failures", () => {
    vi.spyOn(Math, "random").mockReturnValue(1);
    const poll = pollingInterval(BASE);
    const q = makeQuery("recover");

    q.state.status = "error";
    for (let i = 1; i <= 5; i++) {
      q.state.errorUpdateCount = i;
      poll(q);
    }
    expect(poll(q)).toBe(POLL_MAX);

    // Backend recovers → snap straight back to base.
    q.state.status = "success";
    expect(poll(q)).toBe(BASE);

    // A fresh failure after recovery counts from 1 again (backoff, not cap).
    q.state.status = "error";
    q.state.errorUpdateCount = 6;
    expect(poll(q)).toBe(BASE * 2);
  });

  it("counts each failure once regardless of how often the callback runs", () => {
    vi.spyOn(Math, "random").mockReturnValue(1);
    const poll = pollingInterval(BASE);
    const q = makeQuery("dedupe");
    q.state.status = "error";
    q.state.errorUpdateCount = 1;
    // Repeated invocations for the SAME failure must not escalate backoff.
    expect(poll(q)).toBe(BASE * 2);
    expect(poll(q)).toBe(BASE * 2);
    expect(poll(q)).toBe(BASE * 2);
  });

  it("isolates failure state per query hash", () => {
    vi.spyOn(Math, "random").mockReturnValue(1);
    const poll = pollingInterval(BASE);
    const a = makeQuery("query-a");
    const b = makeQuery("query-b");

    a.state.status = "error";
    for (let i = 1; i <= 4; i++) {
      a.state.errorUpdateCount = i;
      poll(a);
    }
    // a is now relaxed; b is still healthy and unaffected.
    a.state.errorUpdateCount = 5;
    expect(poll(a)).toBe(POLL_MAX);
    expect(poll(b)).toBe(BASE);
  });
});
