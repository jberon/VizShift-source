import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { DatabaseZap, WifiOff } from "lucide-react";
import { pollingInterval } from "@/lib/queryClient";

/**
 * F-09: a single app-level "backend unreachable" banner.
 *
 * When the API/DB is down every widget fails independently and shows a silent
 * empty/loading state, leaving users guessing. This polls the public
 * `/api/health` readiness probe (which returns 503 when the DB or storage is
 * down, and rejects entirely when the server is unreachable) and surfaces one
 * honest, non-dismissable banner during an outage. It uses the same resilient
 * jittered backoff as every other poll so the banner's own probe never becomes
 * part of the flood, and it clears automatically the moment health recovers.
 */
/** Error thrown by the health probe, tagged with what kind of outage it is. */
export interface HealthProbeError extends Error {
  /** True when the server responded but reported the database as down. */
  dbOutage?: boolean;
}

async function probeHealth(): Promise<{ status: string }> {
  const res = await fetch("/api/health", { cache: "no-store", credentials: "include" });
  // A 503 (degraded: DB/storage down) is an outage from the user's POV — throw
  // so the query enters the error state and the failure counter advances.
  if (!res.ok) {
    // Distinguish "server up, database down" from "can't reach the server".
    // Two shapes reach us: the health route's own degraded body (checks.db
    // down) and — when the session middleware fails before routing — the
    // global errorHandler's {"code":"DB_UNAVAILABLE"} body.
    let dbOutage = false;
    try {
      const body = (await res.json()) as {
        code?: string;
        checks?: { db?: { status?: string } };
        db?: { status?: string };
      } | null;
      dbOutage =
        body?.code === "DB_UNAVAILABLE" ||
        body?.checks?.db?.status === "down" ||
        body?.db?.status === "down";
    } catch {
      // No JSON body — server likely unreachable entirely; keep generic copy.
    }
    const err: HealthProbeError = new Error(`health-${res.status}`);
    err.dbOutage = dbOutage;
    throw err;
  }
  return (await res.json()) as { status: string };
}

// Require two consecutive failures before alarming, so a single transient blip
// doesn't flash the banner.
const SHOW_AFTER_FAILURES = 2;

export function BackendStatusBanner() {
  // NOTE: TanStack Query resets `fetchFailureCount` to 0 at the start of every
  // fetch, so with polling + `retry: false` it never exceeds 1 and can't be
  // used to detect *consecutive* failures. We track them ourselves off the
  // status + errorUpdatedAt/dataUpdatedAt timestamps instead.
  const { status, error, errorUpdatedAt, dataUpdatedAt } = useQuery({
    queryKey: ["/api/health"],
    queryFn: probeHealth,
    refetchInterval: pollingInterval(10_000),
    staleTime: 0,
    gcTime: Infinity,
    retry: false,
  });

  const consecutiveFailures = useRef(0);
  const lastErrorAt = useRef(0);
  const [unreachable, setUnreachable] = useState(false);

  useEffect(() => {
    if (status === "success") {
      consecutiveFailures.current = 0;
      setUnreachable(false);
      return;
    }
    // Count each distinct error once (guard against React re-invoking the
    // effect for the same failure, e.g. StrictMode double-mount).
    if (status === "error" && errorUpdatedAt !== lastErrorAt.current) {
      lastErrorAt.current = errorUpdatedAt;
      consecutiveFailures.current += 1;
      if (consecutiveFailures.current >= SHOW_AFTER_FAILURES) setUnreachable(true);
    }
  }, [status, errorUpdatedAt, dataUpdatedAt]);

  if (!unreachable) return null;

  // "Server up, database down" (e.g. a routine SQL Server restart) reads very
  // differently from "can't reach the server at all" — be honest about which
  // one is happening.
  const dbOutage = (error as HealthProbeError | null)?.dbOutage === true;

  return (
    <div
      role="alert"
      data-testid="banner-backend-unreachable"
      className="flex items-start gap-3 border-b border-amber-300 bg-amber-50 px-4 py-2.5 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-200"
    >
      {dbOutage ? (
        <DatabaseZap className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      ) : (
        <WifiOff className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      )}
      <div className="flex-1">
        {dbOutage ? (
          <>
            <span className="font-semibold">Database temporarily unavailable.</span>{" "}
            The server is up, but the database can't be reached — usually this
            means it's restarting. We'll reconnect automatically; nothing
            you've saved is lost.
          </>
        ) : (
          <>
            <span className="font-semibold">Can't reach the server.</span>{" "}
            Some data may be missing or out of date while the connection is
            down. We'll keep retrying automatically — no action needed, and
            nothing you've saved is lost.
          </>
        )}
      </div>
    </div>
  );
}
