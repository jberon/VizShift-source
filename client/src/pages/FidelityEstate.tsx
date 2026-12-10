import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  CheckCircle2,
  AlertTriangle,
  Ban,
  Download,
  Loader2,
  BarChart3,
  ArrowUpRight,
  Globe,
} from "lucide-react";
import {
  DATA_LOCATION_ESTATE_TILE_LABELS,
  type DataLocationEstate,
} from "@shared/dataLocationPosture";
import { cn } from "@/lib/utils";
import { humanizeReason, plainReason } from "@shared/reasonLabels";

/**
 * Task #179 — estate-level Conversion Fidelity roll-up.
 *
 * Aggregates every completed dashboard's honest FAITHFUL / NEEDS-REVIEW /
 * REFUSED breakdown from `GET /api/fidelity/estate` (scope-filtered on the
 * server — a user only ever rolls up dashboards they could read individually).
 * All numbers are real persisted conversion data; the coverage figure hard-caps
 * below 100% while any manual work remains.
 */

type FidelityBucket = "faithful" | "needs_review" | "refused";

interface FidelityCategoryCounts {
  faithful: number;
  needsReview: number;
  refused: number;
  total: number;
}

interface EstateDashboardRow {
  jobId: string;
  jobName: string;
  faithful: number;
  needsReview: number;
  refused: number;
  total: number;
  coveragePercent: number | null;
  errors: number;
}

interface EstateFidelityReport {
  generatedAt: string;
  dashboards: number;
  overall: {
    faithful: number;
    needsReview: number;
    refused: number;
    total: number;
    coveragePercent: number | null;
  };
  categories: {
    expressions: FidelityCategoryCounts;
    visuals: FidelityCategoryCounts;
    visualMeasures: FidelityCategoryCounts;
    dataSources: FidelityCategoryCounts;
    rls: FidelityCategoryCounts;
  };
  perDashboard: EstateDashboardRow[];
  topRefusalReasons: Array<{ reason: string; count: number }>;
  errors: number;
}

const CATEGORY_LABELS: Record<string, string> = {
  expressions: "Expressions → DAX",
  visuals: "Visuals",
  visualMeasures: "Visual-driven measures",
  dataSources: "Data model (Power Query)",
  rls: "Section Access → RLS",
};

function StatCard({
  bucket,
  value,
  testId,
}: {
  bucket: FidelityBucket;
  value: number;
  testId: string;
}) {
  const meta = {
    faithful: { label: "Faithful", className: "bg-accent/10 text-accent border-accent/20", Icon: CheckCircle2 },
    needs_review: { label: "Needs review", className: "bg-chart-4/10 text-chart-4 border-chart-4/20", Icon: AlertTriangle },
    refused: { label: "Refused", className: "bg-destructive/10 text-destructive border-destructive/20", Icon: Ban },
  }[bucket];
  return (
    <div className={cn("rounded-lg border p-4", meta.className)} data-testid={testId}>
      <div className="flex items-center gap-2 text-sm font-medium">
        <meta.Icon className="h-4 w-4" />
        {meta.label}
      </div>
      <div className="mt-1 text-3xl font-bold tabular-nums">{value}</div>
    </div>
  );
}

function CategoryBar({ counts }: { counts: FidelityCategoryCounts }) {
  if (counts.total <= 0) return <span className="text-xs text-muted-foreground">—</span>;
  const pct = (n: number) => `${(n / counts.total) * 100}%`;
  return (
    <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-muted" aria-hidden>
      <div className="bg-accent" style={{ width: pct(counts.faithful) }} />
      <div className="bg-chart-4" style={{ width: pct(counts.needsReview) }} />
      <div className="bg-destructive" style={{ width: pct(counts.refused) }} />
    </div>
  );
}

/**
 * Task #498 — estate "Where your data lives" roll-up card. Numbers come
 * straight from `GET /api/data-location/estate` (scope-filtered, persisted
 * facts + live registry/movement state); the card renders nothing while
 * the endpoint is loading or unavailable rather than showing placeholders.
 */
function DataLocationEstateCard() {
  const { data } = useQuery<DataLocationEstate>({
    queryKey: ["/api/data-location/estate"],
  });
  // Shape guard (test harnesses stub queries with `{data: []}`).
  if (!data || !data.appCounts || !data.sourceCounts) return null;
  const { appCounts } = data;
  // Labels come from the shared module; the headline (rendered verbatim
  // below) already carries any in-flight movement counts server-side.
  const tiles: Array<{ label: string; value: number; testId: string }> = [
    {
      label: DATA_LOCATION_ESTATE_TILE_LABELS.allCloud,
      value: appCounts.allCloud,
      testId: "stat-location-all-cloud",
    },
    {
      label: DATA_LOCATION_ESTATE_TILE_LABELS.partial,
      value: appCounts.partial,
      testId: "stat-location-partial",
    },
    {
      label: DATA_LOCATION_ESTATE_TILE_LABELS.onPrem,
      value: appCounts.onPrem,
      testId: "stat-location-on-prem",
    },
    {
      label: DATA_LOCATION_ESTATE_TILE_LABELS.unknown,
      value: appCounts.unknown + appCounts.noSources,
      testId: "stat-location-unknown",
    },
  ];
  return (
    <Card data-testid="section-estate-data-location">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Globe className="h-4 w-4 text-muted-foreground" />
          Where estate data lives
        </CardTitle>
      </CardHeader>
      <CardContent>
        <p className="mb-4 text-sm text-muted-foreground" data-testid="text-location-headline">
          {data.headline}
        </p>
        <div className="grid gap-3 sm:grid-cols-4">
          {tiles.map((t) => (
            <div key={t.testId} className="rounded-lg border bg-muted/30 p-3" data-testid={t.testId}>
              <div className="text-xs font-medium text-muted-foreground">{t.label}</div>
              <div className="mt-1 text-2xl font-bold tabular-nums">{t.value}</div>
              <div className="text-xs text-muted-foreground">
                {t.value === 1 ? "app" : "apps"}
              </div>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

export default function FidelityEstate() {
  const { data, isLoading, isError } = useQuery<EstateFidelityReport>({
    queryKey: ["/api/fidelity/estate"],
  });

  const handleCsv = () => {
    const a = document.createElement("a");
    a.href = `/api/fidelity/estate?format=csv`;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-24" data-testid="loading-fidelity-estate">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (isError || !data) {
    return (
      <Card data-testid="error-fidelity-estate">
        <CardContent className="py-12 text-center text-sm text-muted-foreground">
          Estate fidelity roll-up is unavailable right now.
        </CardContent>
      </Card>
    );
  }

  if (data.dashboards === 0) {
    return (
      <Card data-testid="empty-fidelity-estate">
        <CardContent className="flex flex-col items-center justify-center py-12 text-center">
          <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-muted">
            <BarChart3 className="h-8 w-8 text-muted-foreground" />
          </div>
          <h3 className="mb-1 text-lg font-semibold">No completed conversions yet</h3>
          <p className="mb-4 max-w-sm text-sm text-muted-foreground">
            The estate fidelity roll-up appears once at least one dashboard finishes converting.
          </p>
          <Button asChild variant="outline" size="sm">
            <Link href="/upload" data-testid="link-estate-upload">Upload files</Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  const { overall, categories } = data;
  const categoryEntries = Object.entries(categories) as Array<[string, FidelityCategoryCounts]>;

  return (
    <div className="space-y-6" data-testid="page-fidelity-estate">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Estate Fidelity Report</h1>
          <p className="text-muted-foreground">
            Honest conversion fidelity across {data.dashboards}{" "}
            completed {data.dashboards === 1 ? "dashboard" : "dashboards"}
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={handleCsv} data-testid="button-estate-export-csv">
          <Download className="mr-2 h-4 w-4" />
          Export CSV
        </Button>
      </div>

      {/* Coverage headline + bucket stats */}
      <Card>
        <CardContent className="grid gap-4 p-5 md:grid-cols-4">
          <div className="flex flex-col justify-center rounded-lg border bg-muted/30 p-4" data-testid="panel-estate-coverage">
            <div className="text-sm font-medium text-muted-foreground">Faithful coverage</div>
            <div className="mt-1 text-4xl font-bold tabular-nums" data-testid="text-estate-coverage-percent">
              {overall.coveragePercent === null ? "N/A" : `${overall.coveragePercent}%`}
            </div>
            <div className="mt-1 text-xs text-muted-foreground">
              {overall.faithful} of {overall.total} items auto-converted cleanly
            </div>
          </div>
          <StatCard bucket="faithful" value={overall.faithful} testId="stat-estate-faithful" />
          <StatCard bucket="needs_review" value={overall.needsReview} testId="stat-estate-needs-review" />
          <StatCard bucket="refused" value={overall.refused} testId="stat-estate-refused" />
        </CardContent>
      </Card>

      <DataLocationEstateCard />

      {/* Per-category breakdown */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Breakdown by category</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <table className="w-full text-sm" data-testid="table-estate-categories">
              <thead>
                <tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <th className="pb-2 pr-4 font-medium">Category</th>
                  <th className="pb-2 pr-4 text-right font-medium">Faithful</th>
                  <th className="pb-2 pr-4 text-right font-medium">Needs review</th>
                  <th className="pb-2 pr-4 text-right font-medium">Refused</th>
                  <th className="pb-2 pr-4 text-right font-medium">Items</th>
                  <th className="hidden w-40 pb-2 font-medium sm:table-cell">Mix</th>
                </tr>
              </thead>
              <tbody>
                {categoryEntries.map(([key, counts]) => (
                  <tr key={key} className="border-b last:border-0" data-testid={`row-estate-category-${key}`}>
                    <td className="py-2 pr-4 font-medium">{CATEGORY_LABELS[key] ?? key}</td>
                    <td className="py-2 pr-4 text-right tabular-nums text-accent">{counts.faithful}</td>
                    <td className="py-2 pr-4 text-right tabular-nums text-chart-4">{counts.needsReview}</td>
                    <td className="py-2 pr-4 text-right tabular-nums text-destructive">{counts.refused}</td>
                    <td className="py-2 pr-4 text-right tabular-nums font-semibold">{counts.total}</td>
                    <td className="hidden py-2 sm:table-cell">
                      <CategoryBar counts={counts} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* Top refusal reasons */}
      {data.topRefusalReasons.length > 0 && (
        <Card data-testid="section-top-refusals">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Where refusals concentrate</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              {data.topRefusalReasons.slice(0, 8).map((r, idx) => (
                <div key={idx} className="flex items-start justify-between gap-4" data-testid={`row-refusal-${idx}`}>
                  <div className="min-w-0">
                    <div className="text-sm">{humanizeReason(r.reason)}</div>
                    <div className="text-xs text-muted-foreground">{plainReason(r.reason)}</div>
                  </div>
                  <span className="text-sm font-semibold tabular-nums text-destructive shrink-0">{r.count}</span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Per-dashboard table — heaviest manual effort first */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Per-dashboard fidelity</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <table className="w-full text-sm" data-testid="table-per-dashboard">
              <thead>
                <tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <th className="pb-2 pr-4 font-medium">Dashboard</th>
                  <th className="pb-2 pr-4 text-right font-medium">Faithful</th>
                  <th className="pb-2 pr-4 text-right font-medium">Review</th>
                  <th className="pb-2 pr-4 text-right font-medium">Refused</th>
                  <th className="pb-2 pr-4 text-right font-medium">Coverage</th>
                  <th className="pb-2 font-medium"></th>
                </tr>
              </thead>
              <tbody>
                {data.perDashboard.map((d) => (
                  <tr key={d.jobId} className="border-b last:border-0 hover-elevate" data-testid={`row-dashboard-${d.jobId}`}>
                    <td className="py-2 pr-4 font-medium">
                      {d.jobName}
                      {d.errors > 0 && (
                        <span className="ml-2 text-xs text-destructive">({d.errors} err)</span>
                      )}
                    </td>
                    <td className="py-2 pr-4 text-right tabular-nums text-accent">{d.faithful}</td>
                    <td className="py-2 pr-4 text-right tabular-nums text-chart-4">{d.needsReview}</td>
                    <td className="py-2 pr-4 text-right tabular-nums text-destructive">{d.refused}</td>
                    <td className="py-2 pr-4 text-right tabular-nums font-semibold">
                      {d.coveragePercent === null ? "N/A" : `${d.coveragePercent}%`}
                    </td>
                    <td className="py-2 text-right">
                      <Button asChild variant="ghost" size="sm" className="h-7 px-2">
                        <Link href={`/fidelity/${d.jobId}`} data-testid={`link-dashboard-${d.jobId}`}>
                          Open
                          <ArrowUpRight className="ml-1 h-3 w-3" />
                        </Link>
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <p className="text-xs text-muted-foreground" data-testid="text-estate-note">
        Only completed dashboards are included. Coverage is faithful ÷ total items and is capped
        below 100% while any needs-review or refused work remains — an honest figure, never inflated.
      </p>
    </div>
  );
}
