import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { HardDrive, X } from "lucide-react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { adoptLegacyLocalStorageKey } from "@/lib/legacyStateImport";

/**
 * Task #318 — first-launch greeting for local (embedded SQLite) installs.
 *
 * A desktop-grade install must not boot into a silently empty app. The
 * server reports `local: { mode, firstLaunch }` on /api/health; firstLaunch
 * is true only for the process that created the database file from scratch.
 * The banner is dismissible and remembers dismissal in localStorage so it
 * never nags after the user has seen it once.
 */
const DISMISS_KEY = "vizshift.localFirstRunBanner.dismissed";
/** Pre-rename (QlikShift-era) key — imported once on upgrade, then removed. */
const LEGACY_DISMISS_KEY = "qlikshift.localFirstRunBanner.dismissed";

interface HealthLocal {
  local?: { mode?: boolean; firstLaunch?: boolean };
}

export function LocalFirstRunBanner() {
  const [dismissed, setDismissed] = useState(() => {
    // One-time upgrade carry-over before the first read; never overwrites
    // an existing VizShift key.
    adoptLegacyLocalStorageKey(DISMISS_KEY, LEGACY_DISMISS_KEY, (raw) => raw === "1");
    return localStorage.getItem(DISMISS_KEY) === "1";
  });

  const { data } = useQuery<HealthLocal>({
    queryKey: ["local-first-run-health"],
    enabled: !dismissed,
    staleTime: Infinity,
    retry: false,
    queryFn: async () => {
      const res = await fetch("/api/health", { credentials: "include" });
      // Degraded (503) still carries a JSON body; anything unparseable → no banner.
      return (await res.json()) as HealthLocal;
    },
  });

  if (dismissed || !data?.local?.mode || !data.local.firstLaunch) return null;

  const dismiss = () => {
    localStorage.setItem(DISMISS_KEY, "1");
    setDismissed(true);
  };

  return (
    <div
      className="flex items-start gap-3 border-b bg-primary/5 px-4 py-3 text-sm"
      data-testid="banner-local-first-run"
      role="status"
    >
      <HardDrive className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
      <div className="flex-1">
        <p className="font-medium">Welcome — your local workspace is ready.</p>
        <p className="text-muted-foreground">
          A new database was created on this computer. This desktop workspace
          keeps its data here by default; optional AI and external connectors
          can send data outside it when configured. Manage verified backups in{" "}
          <Link href="/settings" className="underline underline-offset-2">Settings</Link>.
        </p>
      </div>
      <Button
        variant="ghost"
        size="icon"
        className="h-6 w-6 shrink-0"
        onClick={dismiss}
        aria-label="Dismiss first-launch notice"
        data-testid="button-dismiss-local-first-run"
      >
        <X className="h-4 w-4" />
      </Button>
    </div>
  );
}
