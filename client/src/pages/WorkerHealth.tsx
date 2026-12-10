import { useQuery } from "@tanstack/react-query";
import { pollingInterval } from "@/lib/queryClient";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Loader2, Server, AlertTriangle, Activity, Clock, ListChecks } from "lucide-react";
import { Link } from "wouter";

/**
 * Sprint #8 worker health dashboard. Lists every worker process currently
 * holding leases plus aggregate queue stats. Pairs with the per-job badges in
 * ConversionQueue (Worker {id}, Stalled, Attempt N/M) to give operators a
 * one-screen view of the conversion pipeline.
 */

interface WorkerRow {
  workerId: string;
  jobCount: number;
  oldestClaimAgeMs: number;
  oldestJobId: string;
}
interface Stats {
  pending: number;
  inFlight: number;
  failed: number;
  completed: number;
  stalled: number;
  activeWorkers: number;
}
interface HealthPayload {
  workers: WorkerRow[];
  stats: Stats;
  staleMs: number;
}

/**
 * Runtime shape guard for the `/api/workers/health` payload. Only the fields
 * actually dereferenced below are checked. A malformed/unexpected response
 * (e.g. an array instead of the object shape) falls through to the graceful
 * "unavailable" card rather than crashing on `data.stats.*` / `data.workers.map`.
 */
function isHealthPayload(d: unknown): d is HealthPayload {
  if (!d || typeof d !== "object") return false;
  const p = d as Partial<HealthPayload>;
  return (
    Array.isArray(p.workers) &&
    typeof p.stats === "object" &&
    p.stats !== null &&
    typeof p.staleMs === "number"
  );
}

function formatAge(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

function StatCard({ label, value, hint, tone = "default" }: {
  label: string;
  value: number;
  hint?: string;
  tone?: "default" | "warn" | "danger";
}) {
  const toneCls =
    tone === "danger" ? "text-destructive" :
    tone === "warn"   ? "text-orange-500"   : "text-primary";
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-xs font-medium text-muted-foreground">{label}</CardTitle>
      </CardHeader>
      <CardContent>
        <div className={`text-3xl font-bold ${toneCls}`} data-testid={`stat-${label.toLowerCase().replace(/\s+/g, "-")}`}>
          {value.toLocaleString()}
        </div>
        {hint && <p className="text-xs text-muted-foreground mt-1">{hint}</p>}
      </CardContent>
    </Card>
  );
}

export default function WorkerHealth() {
  const { data, isLoading, error } = useQuery<HealthPayload>({
    queryKey: ["/api/workers/health"],
    refetchInterval: pollingInterval(5000),
  });

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (error || !isHealthPayload(data)) {
    return (
      <Card>
        <CardContent className="py-12 text-center text-muted-foreground">
          <AlertTriangle className="mx-auto h-8 w-8 mb-2" />
          <div data-testid="worker-health-unavailable">
            Worker health unavailable. You may not have permission to view this page.
          </div>
        </CardContent>
      </Card>
    );
  }

  const { workers, stats, staleMs } = data;
  const staleMins = Math.round(staleMs / 60_000);

  return (
    <div className="space-y-6" data-testid="page-worker-health">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Worker Health</h1>
        <p className="text-muted-foreground">
          Live view of workers currently processing the conversion queue.
          Updates every 5s. Stalled threshold: {staleMins} min.
        </p>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
        <StatCard label="Active Workers"  value={stats.activeWorkers} hint="Distinct worker processes" />
        <StatCard label="In Flight"       value={stats.inFlight}      hint="Claimed/parsing/converting/generating" />
        <StatCard label="Pending"         value={stats.pending}       hint="Eligible to claim" />
        <StatCard label="Stalled"         value={stats.stalled}       hint={`Lease > ${staleMins}m`} tone={stats.stalled > 0 ? "danger" : "default"} />
        <StatCard label="Failed"          value={stats.failed}        tone={stats.failed > 0 ? "warn" : "default"} />
        <StatCard label="Completed"       value={stats.completed} />
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <Server className="h-5 w-5" />
            Active Workers ({workers.length})
          </CardTitle>
        </CardHeader>
        <CardContent>
          {workers.length === 0 ? (
            <div className="py-8 text-center text-muted-foreground">
              <Activity className="mx-auto h-8 w-8 mb-2 opacity-50" />
              No workers currently holding leases. The queue is idle, or workers are between polls.
            </div>
          ) : (
            <div className="space-y-2">
              {workers.map((w) => {
                const stalled = w.oldestClaimAgeMs > staleMs;
                return (
                  <div
                    key={w.workerId}
                    className="flex items-center gap-4 rounded-lg border p-3 hover-elevate"
                    data-testid={`worker-row-${w.workerId}`}
                  >
                    <div className="font-mono text-sm flex-1 truncate" title={w.workerId}>
                      {w.workerId}
                    </div>
                    <Badge variant="outline" className="shrink-0">
                      <ListChecks className="mr-1 h-3 w-3" />
                      {w.jobCount} job{w.jobCount !== 1 ? "s" : ""}
                    </Badge>
                    <Badge
                      variant={stalled ? "destructive" : "outline"}
                      className="shrink-0"
                      title={`Oldest claim age: ${formatAge(w.oldestClaimAgeMs)}`}
                    >
                      <Clock className="mr-1 h-3 w-3" />
                      {formatAge(w.oldestClaimAgeMs)}
                    </Badge>
                    {w.oldestJobId && (
                      <Link
                        href={`/queue?job=${w.oldestJobId}`}
                        className="text-xs text-primary hover:underline shrink-0"
                        data-testid={`link-oldest-job-${w.workerId}`}
                      >
                        oldest →
                      </Link>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Prometheus Metrics</CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground space-y-2">
          <p>
            Scrape <code className="bg-muted px-1.5 py-0.5 rounded">/metrics</code> for Prometheus
            text-format counters and gauges. Recommended scrape interval: 30s.
          </p>
          <p>
            Available series: <code>vizshift_jobs_claimed_total</code>,{" "}
            <code>vizshift_jobs_reaped_(requeued|failed)_total</code>,{" "}
            <code>vizshift_jobs_(completed|failed_terminal)_total</code>,{" "}
            <code>vizshift_jobs_(pending|in_flight|failed|completed|stalled)</code>,{" "}
            <code>vizshift_workers_active</code>.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
