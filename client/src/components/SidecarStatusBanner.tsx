/**
 * Task #79 — Conversion Report sidecar liveness banner.
 *
 * Closes assessment gap G6: when a Windows sidecar is offline,
 * analysts must be told that "validated" or "fidelity score"
 * fields on the Conversion Report are stale / heuristic — not
 * silently shown as if the sidecar had run.
 *
 * Polls `/api/sidecar-status` every 60s. Renders nothing when
 * both sidecars are healthy. Renders one alert per offline /
 * stale sidecar otherwise.
 */
import { useQuery } from "@tanstack/react-query";
import { pollingInterval } from "@/lib/queryClient";
import { AlertTriangle } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

interface SidecarQueueSnapshot {
  enabled: boolean;
  queueDepth: number;
  inFlight: number;
  activeWorkers: number;
  lastClaimAt: string | null;
  oldestPendingAgeMs: number | null;
  stale: boolean;
}

interface SidecarStatusSnapshot {
  pbixPostprocess: SidecarQueueSnapshot;
  visualFidelity: SidecarQueueSnapshot;
  thresholds: { warnMs: number; pageMs: number };
}

function formatAge(ms: number | null): string {
  if (ms === null) return "never";
  const min = Math.round(ms / 60_000);
  if (min < 60) return `${min} min ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr} hr ago`;
  return `${Math.round(hr / 24)} days ago`;
}

export function SidecarStatusBanner() {
  const { data } = useQuery<SidecarStatusSnapshot>({
    queryKey: ["/api/sidecar-status"],
    refetchInterval: pollingInterval(60_000),
    staleTime: 30_000,
  });

  if (!data) return null;

  const banners: Array<{ key: string; title: string; body: string }> = [];

  if (data.pbixPostprocess.enabled && data.pbixPostprocess.stale) {
    banners.push({
      key: "postprocess",
      title: "Postprocess sidecar offline",
      body:
        `PBIX files are not being validated for open-ability in Power BI Desktop. ` +
        `${data.pbixPostprocess.queueDepth} job(s) waiting. Last claim: ` +
        formatAge(
          data.pbixPostprocess.lastClaimAt
            ? Date.now() - new Date(data.pbixPostprocess.lastClaimAt).getTime()
            : null,
        ) + ".",
    });
  }

  if (data.visualFidelity.enabled && data.visualFidelity.stale) {
    banners.push({
      key: "visualFidelity",
      title: "Visual-fidelity sidecar offline",
      body:
        `Per-page fidelity scores are heuristic only — no Windows render is comparing ` +
        `the rendered Power BI pages against Qlik baselines. ` +
        `${data.visualFidelity.queueDepth} job(s) waiting. Last claim: ` +
        formatAge(
          data.visualFidelity.lastClaimAt
            ? Date.now() - new Date(data.visualFidelity.lastClaimAt).getTime()
            : null,
        ) + ".",
    });
  }

  if (banners.length === 0) return null;

  return (
    <div className="space-y-2 mb-4" data-testid="sidecar-status-banner">
      {banners.map((b) => (
        <Alert
          key={b.key}
          variant="destructive"
          data-testid={`sidecar-banner-${b.key}`}
        >
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>{b.title}</AlertTitle>
          <AlertDescription>{b.body}</AlertDescription>
        </Alert>
      ))}
    </div>
  );
}
