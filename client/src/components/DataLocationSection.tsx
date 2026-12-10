/**
 * Task #498 — "Where your data lives" panel (conversion report dialog).
 *
 * Renders the per-app data-location posture from
 * `GET /api/jobs/:id/data-location`: a one-line verdict with bucket counts,
 * expandable per-source rows (bucket badge + honest evidence sentence +
 * any disclosure note), and deep links into the QVD Source Registry /
 * Data Movement admin pages (admin only) and the QVD conversion guide.
 *
 * Honesty: every string the panel shows is either a shared-module label,
 * a server-built evidence sentence from persisted/verified facts, or a
 * count — the client invents nothing. An all-cloud app renders as a plain
 * positive statement; zero recorded sources is stated, not hidden.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";
import { useSessionCapabilities } from "@/hooks/use-session-capabilities";
import {
  Globe,
  CheckCircle2,
  ChevronDown,
  Building2,
  CloudUpload,
  RefreshCw,
  HelpCircle,
} from "lucide-react";
import {
  DATA_LOCATION_BUCKET_SHORT_LABELS,
  type DataLocationBucket,
  type DataLocationSourceRow,
  type DataLocationSummary,
} from "@shared/dataLocationPosture";

interface DataLocationResponse {
  jobId: string;
  generatedAt: string;
  sources: DataLocationSourceRow[];
  summary: DataLocationSummary;
}

const BUCKET_BADGE_CLASS: Record<DataLocationBucket, string> = {
  cloud: "border-accent/40 text-accent",
  on_prem: "border-foreground/30 text-foreground",
  moved_awaiting_repoint: "border-chart-4/50 text-chart-4",
  repointed_rerun_needed: "border-chart-4/50 text-chart-4",
  unknown: "border-muted-foreground/40 text-muted-foreground",
};

const BUCKET_ICONS: Record<DataLocationBucket, typeof Globe> = {
  cloud: Globe,
  on_prem: Building2,
  moved_awaiting_repoint: CloudUpload,
  repointed_rerun_needed: RefreshCw,
  unknown: HelpCircle,
};

export function DataLocationSection({ jobId, open }: { jobId: string; open: boolean }) {
  const { isAdmin } = useSessionCapabilities();
  const [expanded, setExpanded] = useState(false);

  const q = useQuery<DataLocationResponse>({
    queryKey: ["/api/jobs", jobId, "data-location"],
    enabled: open && !!jobId,
  });
  const d = q.data;
  // Defensive shape guard: render nothing until the real payload arrives
  // (test harnesses stub every query with `{data: []}`).
  if (!d || !Array.isArray(d.sources) || !d.summary || !d.summary.counts) {
    return null;
  }
  const { sources, summary } = d;
  const allCloud = summary.appPosture === "all_cloud";

  const countChips: Array<{ bucket: DataLocationBucket; n: number }> = (
    Object.keys(summary.counts) as DataLocationBucket[]
  )
    .map((bucket) => ({ bucket, n: summary.counts[bucket] }))
    .filter((c) => c.n > 0);

  return (
    <Collapsible open={expanded} onOpenChange={setExpanded}>
      <div
        className={cn(
          "rounded-lg border p-3",
          allCloud ? "border-accent/30 bg-accent/5" : "border-border bg-muted/20",
        )}
        data-testid="section-data-location"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2 text-sm">
            {allCloud ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-accent" />
            ) : (
              <Globe className="h-4 w-4 shrink-0 text-muted-foreground" />
            )}
            <span className="font-medium">Where your data lives</span>
            <span className="text-muted-foreground" data-testid="text-data-location-verdict">
              — {summary.verdict}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            {countChips.map((c) => (
              <Badge
                key={c.bucket}
                variant="outline"
                className={cn("text-xs", BUCKET_BADGE_CLASS[c.bucket])}
                data-testid={`badge-data-location-${c.bucket}`}
              >
                {c.n} {DATA_LOCATION_BUCKET_SHORT_LABELS[c.bucket]}
              </Badge>
            ))}
            {sources.length > 0 && (
              <CollapsibleTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 gap-1 px-2 text-xs"
                  data-testid="button-data-location-toggle"
                >
                  {expanded ? "Hide" : "Details"}
                  <ChevronDown
                    className={cn("h-3.5 w-3.5 transition-transform", expanded && "rotate-180")}
                  />
                </Button>
              </CollapsibleTrigger>
            )}
          </div>
        </div>

        <CollapsibleContent>
          <div className="mt-3 space-y-2">
            {sources.map((s, i) => {
              const Icon = BUCKET_ICONS[s.bucket] ?? HelpCircle;
              return (
                <div
                  key={i}
                  className="rounded-md border bg-background p-2.5"
                  data-testid={`row-data-location-${i}`}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    <span className="text-sm font-medium">{s.displayName}</span>
                    <span className="text-xs text-muted-foreground">{s.kindLabel}</span>
                    <Badge
                      variant="outline"
                      className={cn("text-xs", BUCKET_BADGE_CLASS[s.bucket])}
                    >
                      {s.bucketLabel}
                    </Badge>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">{s.evidence}</p>
                  {s.note && (
                    <p className="mt-1 text-xs text-chart-4" data-testid={`note-data-location-${i}`}>
                      {s.note}
                    </p>
                  )}
                  {(s.isQvdBacked || (isAdmin && s.bucket !== "cloud")) && (
                    <div className="mt-1.5 flex flex-wrap gap-2">
                      {s.isQvdBacked && (
                        <Link
                          href="/qvd-conversion-guide"
                          className="text-xs text-primary hover:underline"
                          data-testid={`link-qvd-guide-${i}`}
                        >
                          How QVDs convert
                        </Link>
                      )}
                      {isAdmin && s.isQvdBacked && s.bucket !== "cloud" && (
                        <Link
                          href="/admin/qvd-registry"
                          className="text-xs text-primary hover:underline"
                          data-testid={`link-qvd-registry-${i}`}
                        >
                          Open QVD Source Registry
                        </Link>
                      )}
                      {isAdmin && s.isQvdBacked && s.bucket === "on_prem" && (
                        <Link
                          href="/admin/data-movement"
                          className="text-xs text-primary hover:underline"
                          data-testid={`link-data-movement-${i}`}
                        >
                          Move data to Fabric
                        </Link>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </CollapsibleContent>
      </div>
    </Collapsible>
  );
}
