import { QueryClient, QueryFunction, type Query } from "@tanstack/react-query";

/**
 * Resilient polling interval for `refetchInterval`.
 *
 * F-04: fixed-interval polls (Queue 3s, NotificationBell/WorkerHealth 5s,
 * Readiness 15s) keep hammering the API during a backend/DB outage, emitting
 * a flood of identical 500s server-side. This returns a `refetchInterval`
 * callback that:
 *   - polls at `baseMs` while healthy (zero consecutive failures),
 *   - applies exponential backoff with full-window jitter on consecutive
 *     failures (avoids a thundering herd of synchronized retries), and
 *   - relaxes to a slow heartbeat (capped at POLL_MAX_INTERVAL_MS) after
 *     POLL_RELAX_AFTER_FAILURES consecutive failures so the UI still
 *     self-heals when the backend recovers, without flooding during the outage.
 *
 * Recovery is automatic: on the first successful fetch the consecutive-failure
 * counter resets to 0 and polling snaps back to `baseMs`.
 *
 * IMPORTANT: we can NOT use `query.state.fetchFailureCount` here. TanStack Query
 * resets that counter to 0 at the start of every fetch (see query-core's
 * `fetchState`), so with polling + `retry: false` it never exceeds 1 and the
 * backoff would never actually escalate. Instead we track consecutive failures
 * ourselves in a module-scoped map keyed by the query's stable hash (survives
 * component re-renders that would otherwise recreate a closure), advancing the
 * counter only when the query's cumulative `errorUpdateCount` changes so each
 * real failure is counted exactly once regardless of how often the callback
 * runs.
 */
const POLL_MAX_INTERVAL_MS = 60_000;
const POLL_RELAX_AFTER_FAILURES = 4;

type PollState = { consecutive: number; lastErrorCount: number };
const pollFailureState = new Map<string, PollState>();

// Exported for tests: reset the module-scoped consecutive-failure tracker.
export function __resetPollingState(): void {
  pollFailureState.clear();
}

// Prevent the tracker from leaking over long-lived sessions: when a query is
// garbage-collected/removed from the cache (unmounted + gcTime elapsed) its
// consecutive-failure entry is no longer reachable, so evict it. Exported for
// tests only.
export function __evictPollingState(hash: string): void {
  pollFailureState.delete(hash);
}

export function pollingInterval(
  baseMs: number,
): (query: Query<any, any, any, any>) => number | false {
  return (query) => {
    const hash = query.queryHash;
    const { status, errorUpdateCount } = query.state;

    let st = pollFailureState.get(hash);
    if (!st) {
      // -1 sentinel ("no error observed yet") so that a query already in the
      // error state on first observation still gets its failure counted.
      st = { consecutive: 0, lastErrorCount: -1 };
      pollFailureState.set(hash, st);
    }

    if (status === "success") {
      st.consecutive = 0;
      st.lastErrorCount = errorUpdateCount;
    } else if (status === "error" && errorUpdateCount !== st.lastErrorCount) {
      // A new, distinct failure since we last looked — count it once.
      st.lastErrorCount = errorUpdateCount;
      st.consecutive += 1;
    }

    const failures = st.consecutive;
    if (failures <= 0) return baseMs;
    const exp = Math.min(baseMs * 2 ** Math.min(failures, 10), POLL_MAX_INTERVAL_MS);
    const target = failures >= POLL_RELAX_AFTER_FAILURES ? POLL_MAX_INTERVAL_MS : exp;
    // full jitter across the top half of the window (0.5–1.0× target)
    return Math.round(target * (0.5 + Math.random() * 0.5));
  };
}

const AUTH_PROBE_PATHS = new Set([
  "/api/auth/me",
  "/api/auth/sso-providers",
]);

function shouldRedirectOn401(url: string): boolean {
  if (typeof window === "undefined") return false;
  if (window.location.pathname === "/login") return false;
  try {
    const path = url.startsWith("http") ? new URL(url).pathname : url.split("?")[0];
    if (AUTH_PROBE_PATHS.has(path)) return false;
    if (path.startsWith("/api/auth/")) return false;
    if (path.startsWith("/api/gate/")) return false;
  } catch {
    // fall through to redirect
  }
  return true;
}

/**
 * The gate-guarded download endpoints return 401 { code: "GATE_LOCKED" }
 * until the visitor enters the shared gate password (gate scoped to
 * downloads only by user decision, 2026-08-14). That is NOT a login
 * problem — redirecting to /login would trap portal visitors, so gate-locked
 * 401s never trigger the login redirect (the gate dialog handles unlock).
 * Reads the body from a clone so downstream error handling still sees it.
 */
async function is401GateLocked(res: Response): Promise<boolean> {
  try {
    const body = (await res.clone().json()) as { code?: unknown } | null;
    if (body?.code === "GATE_LOCKED") {
      notifyGateLocked();
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Gate-locked notifications: the app shell subscribes so it can open the
 * shared-password dialog the moment a request fails with GATE_LOCKED. The
 * gate guards only the download endpoints (user decision 2026-08-14), so in
 * practice this fires exclusively for download attempts. Returns an
 * unsubscribe fn.
 */
type GateLockedListener = () => void;
const gateLockedListeners = new Set<GateLockedListener>();
export function onGateLocked(listener: GateLockedListener): () => void {
  gateLockedListeners.add(listener);
  return () => gateLockedListeners.delete(listener);
}
function notifyGateLocked(): void {
  gateLockedListeners.forEach((listener) => listener());
}

function redirectToLogin(): void {
  if (typeof window === "undefined") return;
  if (window.location.pathname === "/login") return;
  // Revoke client-side affordances before navigation. A protected endpoint's
  // 401 is authoritative evidence that any cached /api/auth/me user is stale.
  queryClient.setQueryData(["/api/auth/me"], null);
  const returnTo = encodeURIComponent(window.location.pathname + window.location.search);
  window.location.assign(`/login?returnTo=${returnTo}`);
}

/**
 * Errors thrown by the fetch layer carry the HTTP status and, when the server
 * returned structured JSON (e.g. `{"error":"...","code":"DB_UNAVAILABLE"}`),
 * the machine-readable `code` — so error UI can branch on the cause instead
 * of string-matching the message. The message format ("<status>: <body>")
 * is unchanged for backward compatibility.
 */
export interface ApiError extends Error {
  status?: number;
  code?: string;
  /** Parsed JSON error payload, when supplied by the API. */
  body?: unknown;
}

// Read recovery defaults are deliberately finite: operational data may be
// reused briefly, but it must eventually be revalidated and garbage-collected.
export const READ_STALE_TIME_MS = 30_000;
export const READ_GC_TIME_MS = 5 * 60_000;
export const READ_MAX_RETRIES = 2;
export const READ_MAX_RETRY_DELAY_MS = 10_000;

/**
 * Retry transient GET failures only. The default queryFn below always performs
 * an idempotent GET; mutations have their own explicit retry:false default.
 * Authentication/authorization and ordinary client errors need user action,
 * so retrying them would only add traffic (and can repeat a 401 redirect).
 */
export function shouldRetryRead(failureCount: number, error: unknown): boolean {
  if (failureCount >= READ_MAX_RETRIES) return false;
  const status =
    typeof error === "object" && error !== null && "status" in error
      ? (error as ApiError).status
      : undefined;
  if (typeof status !== "number") return true;
  if (status >= 400 && status < 500) {
    return status === 408 || status === 429;
  }
  return status >= 500;
}

export function readRetryDelay(attemptIndex: number): number {
  return Math.min(1_000 * 2 ** attemptIndex, READ_MAX_RETRY_DELAY_MS);
}

async function throwIfResNotOk(res: Response) {
  if (!res.ok) {
    const text = (await res.text()) || res.statusText;
    const err = new Error(`${res.status}: ${text}`) as ApiError;
    err.status = res.status;
    try {
      const body: unknown = JSON.parse(text);
      err.body = body;
      const code = (body as { code?: unknown } | null)?.code;
      if (typeof code === "string") err.code = code;
    } catch {
      // non-JSON body — no structured code available
    }
    throw err;
  }
}

export async function apiRequest(
  method: string,
  url: string,
  data?: unknown | undefined,
): Promise<Response> {
  const headers: Record<string, string> = { "X-Requested-With": "XMLHttpRequest" };
  if (data) {
    headers["Content-Type"] = "application/json";
  }
  const res = await fetch(url, {
    method,
    headers,
    body: data ? JSON.stringify(data) : undefined,
    credentials: "include",
  });

  if (res.status === 401 && shouldRedirectOn401(url) && !(await is401GateLocked(res))) {
    redirectToLogin();
  }

  await throwIfResNotOk(res);
  return res;
}

type UnauthorizedBehavior = "returnNull" | "throw";
export const getQueryFn: <T>(options: {
  on401: UnauthorizedBehavior;
}) => QueryFunction<T> =
  ({ on401: unauthorizedBehavior }) =>
  async ({ queryKey, signal }) => {
    const url = queryKey.join("/") as string;
    const res = await fetch(url, {
      credentials: "include",
      // Forward TanStack Query's abort signal so unmounted/cancelled queries
      // release their slot in the browser's per-origin connection pool
      // instead of holding it until the server-side timeout.
      signal,
    });

    if (res.status === 401) {
      if (unauthorizedBehavior === "returnNull") {
        return null;
      }
      if (shouldRedirectOn401(url) && !(await is401GateLocked(res))) {
        redirectToLogin();
      }
    }

    await throwIfResNotOk(res);
    return await res.json();
  };

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      queryFn: getQueryFn({ on401: "throw" }),
      refetchInterval: false,
      refetchOnWindowFocus: true,
      refetchOnReconnect: true,
      staleTime: READ_STALE_TIME_MS,
      gcTime: READ_GC_TIME_MS,
      retry: shouldRetryRead,
      retryDelay: readRetryDelay,
    },
    mutations: {
      retry: false,
    },
  },
});

// Evict a query's consecutive-failure tracker entry once the query is removed
// from the cache (unmounted + gcTime elapsed). Without this, pollFailureState
// grows unbounded over long-lived sessions with many distinct query keys.
queryClient.getQueryCache().subscribe((event) => {
  if (event.type === "removed") {
    __evictPollingState(event.query.queryHash);
  }
});
