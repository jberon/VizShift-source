import { useQuery } from "@tanstack/react-query";
import { pollingInterval } from "@/lib/queryClient";
import { useSessionCapabilities } from "@/hooks/use-session-capabilities";
import { useLocation, Link } from "wouter";
import { useState } from "react";
import { ShieldAlert, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  adoptLegacyLocalStorageKey,
  isIntegerString,
} from "@/lib/legacyStateImport";

interface ReadinessSummary {
  total: number;
  ready: number;
  blocking: number;
  acknowledged: number;
  environment: "production" | "development";
}

const DISMISS_KEY = "vizshift.readinessBanner.dismissedAt";
/** Pre-rename (QlikShift-era) key — imported once on upgrade, then removed. */
const LEGACY_DISMISS_KEY = "qlikshift.readinessBanner.dismissedAt";
const DISMISS_TTL_MS = 24 * 60 * 60 * 1000; // 1 day

function isDismissed(): boolean {
  try {
    // One-time upgrade carry-over before the first read; never overwrites
    // an existing VizShift key.
    adoptLegacyLocalStorageKey(DISMISS_KEY, LEGACY_DISMISS_KEY, isIntegerString);
    const raw = localStorage.getItem(DISMISS_KEY);
    if (!raw) return false;
    const ts = Number.parseInt(raw, 10);
    if (!Number.isFinite(ts)) return false;
    return Date.now() - ts < DISMISS_TTL_MS;
  } catch {
    return false;
  }
}

export function ReadinessBanner() {
  const [location] = useLocation();
  const [dismissed, setDismissed] = useState<boolean>(isDismissed);
  const { isAdmin } = useSessionCapabilities();

  const { data } = useQuery<ReadinessSummary>({
    queryKey: ["/api/admin/readiness"],
    enabled: isAdmin,
    refetchInterval: pollingInterval(60_000),
    select: (raw: any) => ({
      total: raw.total,
      ready: raw.ready,
      blocking: raw.blocking,
      acknowledged: raw.acknowledged,
      environment: raw.environment === "production" ? "production" : "development",
    }),
  });

  if (!isAdmin) return null;
  if (!data) return null;
  if (data.blocking === 0) return null;

  const isProduction = data.environment === "production";

  // In DEVELOPMENT the warning is advisory: show it once on the Command Center
  // home and let admins dismiss it for a day so it doesn't nag during the build.
  // In PRODUCTION it is inescapable — shown on every authed route and NOT
  // dismissible — because an install with blocking go-live gaps must never let
  // the operator forget they are running unsafely.
  if (!isProduction) {
    if (location !== "/command-center") return null;
    if (dismissed) return null;
  }

  const onDismiss = () => {
    try {
      localStorage.setItem(DISMISS_KEY, String(Date.now()));
    } catch {
      // ignore
    }
    setDismissed(true);
  };

  return (
    <div
      role="alert"
      data-testid="banner-readiness"
      data-environment={data.environment}
      className="mb-4 flex items-start gap-3 rounded-md border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-900 dark:border-rose-700 dark:bg-rose-950/40 dark:text-rose-200"
    >
      <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <div className="flex-1">
        <span className="font-semibold">
          {isProduction ? "Running in production without a green readiness check." : "Production not ready."}
        </span>{" "}
        {data.blocking} {data.blocking === 1 ? "item is" : "items are"} blocking go-live.{" "}
        <Link
          href="/go-live"
          className="underline underline-offset-2 hover:text-rose-700 dark:hover:text-rose-100"
          data-testid="link-readiness-banner"
        >
          Open the Go-Live Cockpit →
        </Link>
      </div>
      {!isProduction && (
        <Button
          variant="ghost"
          size="sm"
          className="-mr-2 -mt-1 h-6 w-6 p-0 text-rose-900 hover:bg-rose-100 dark:text-rose-200 dark:hover:bg-rose-900/40"
          onClick={onDismiss}
          data-testid="button-dismiss-readiness-banner"
          aria-label="Dismiss for 24 hours"
        >
          <X className="h-3.5 w-3.5" />
        </Button>
      )}
    </div>
  );
}
