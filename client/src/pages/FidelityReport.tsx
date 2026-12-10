import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "wouter";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  ArrowLeft,
  ListChecks,
  CheckCircle2,
  AlertTriangle,
  Ban,
  Printer,
  Download,
  Loader2,
  FileWarning,
  ShieldAlert,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { humanizeReason, plainReason } from "@shared/reasonLabels";

/**
 * Task #179 — per-dashboard Conversion Fidelity Report (printable).
 *
 * Renders the honest FAITHFUL / NEEDS-REVIEW / REFUSED breakdown the engine
 * already computed, sourced entirely from `GET /api/jobs/:id/fidelity-report`
 * (real persisted data — never fabricated). "Print / Save PDF" uses the
 * browser's own print pipeline; a print stylesheet strips the app chrome so the
 * printed artifact is just the report. CSV export streams from the same
 * endpoint with `?format=csv`.
 *
 * Types mirror the server's `FidelityReport` (server/routes/fidelityReport-pure.ts)
 * — kept as a local declaration so no server-only module is pulled into the
 * client bundle (same pattern as ConversionReport.tsx).
 */

type FidelityBucket = "faithful" | "needs_review" | "refused";

interface FidelityCategoryCounts {
  faithful: number;
  needsReview: number;
  refused: number;
  total: number;
}

interface FidelityExpressionItem {
  original: string;
  translated: string;
  bucket: FidelityBucket;
  confidence: "high" | "medium" | "low";
  reasons: string[];
  storedNotes?: string;
}

interface FidelityDataSourceItem {
  name: string;
  bucket: FidelityBucket;
  fidelity: string;
  reason?: string;
}

interface FidelityVisualItem {
  title: string;
  sheetName: string;
  qlikChartType: string;
  powerbiVisualType: string;
  bucket: FidelityBucket;
  reason?: string;
}

interface FidelityReportResponse {
  jobId: string;
  jobName: string;
  status: string;
  generatedAt: string;
  translatorNote: string;
  categories: {
    expressions: FidelityCategoryCounts;
    visuals: FidelityCategoryCounts;
    visualMeasures: FidelityCategoryCounts;
    dataSources: FidelityCategoryCounts;
    rls: FidelityCategoryCounts;
  };
  overall: {
    faithful: number;
    needsReview: number;
    refused: number;
    total: number;
    coveragePercent: number | null;
  };
  errors: number;
  refusedExpressions: FidelityExpressionItem[];
  reviewExpressions: FidelityExpressionItem[];
  dataSourceItems: FidelityDataSourceItem[];
  visualItems: FidelityVisualItem[];
}

const BUCKET_META: Record<
  FidelityBucket,
  { label: string; className: string; Icon: typeof CheckCircle2 }
> = {
  faithful: {
    label: "Faithful",
    className: "bg-accent/10 text-accent border-accent/20",
    Icon: CheckCircle2,
  },
  needs_review: {
    label: "Needs review",
    className: "bg-chart-4/10 text-chart-4 border-chart-4/20",
    Icon: AlertTriangle,
  },
  refused: {
    label: "Refused",
    className: "bg-destructive/10 text-destructive border-destructive/20",
    Icon: Ban,
  },
};

const CATEGORY_LABELS: Record<string, string> = {
  expressions: "Expressions → DAX",
  visuals: "Visuals",
  visualMeasures: "Visual-driven measures",
  dataSources: "Data model (Power Query)",
  rls: "Section Access → RLS",
};

function BucketBadge({ bucket }: { bucket: FidelityBucket }) {
  const meta = BUCKET_META[bucket];
  return (
    <Badge className={cn("shrink-0 gap-1", meta.className)} data-testid={`badge-bucket-${bucket}`}>
      <meta.Icon className="h-3 w-3" />
      {meta.label}
    </Badge>
  );
}

function StatCard({
  bucket,
  value,
  testId,
}: {
  bucket: FidelityBucket;
  value: number;
  testId: string;
}) {
  const meta = BUCKET_META[bucket];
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

/** Stacked faithful/review/refused bar for one category row. */
function CategoryBar({ counts }: { counts: FidelityCategoryCounts }) {
  if (counts.total <= 0) {
    return <span className="text-xs text-muted-foreground">—</span>;
  }
  const pct = (n: number) => `${(n / counts.total) * 100}%`;
  return (
    <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-muted" aria-hidden>
      <div className="bg-accent" style={{ width: pct(counts.faithful) }} />
      <div className="bg-chart-4" style={{ width: pct(counts.needsReview) }} />
      <div className="bg-destructive" style={{ width: pct(counts.refused) }} />
    </div>
  );
}

function ExpressionList({
  title,
  items,
  emptyIcon,
  accent,
}: {
  title: string;
  items: FidelityExpressionItem[];
  emptyIcon: typeof CheckCircle2;
  accent: FidelityBucket;
}) {
  if (items.length === 0) return null;
  return (
    <Card data-testid={`section-${accent}-expressions`}>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <BucketBadge bucket={accent} />
          {title}
          <span className="text-sm font-normal text-muted-foreground">({items.length})</span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {items.map((item, idx) => (
          <div
            key={idx}
            className="rounded-md border bg-muted/30 p-3"
            data-testid={`item-${accent}-expression-${idx}`}
          >
            <div className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Qlik source
            </div>
            <pre className="mb-2 whitespace-pre-wrap break-words rounded bg-background p-2 font-mono text-xs">
              {item.original}
            </pre>
            <div className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {accent === "refused" ? "Emitted placeholder (non-runnable)" : "Best-effort DAX"}
            </div>
            <pre className="mb-2 whitespace-pre-wrap break-words rounded bg-background p-2 font-mono text-xs">
              {item.translated}
            </pre>
            {item.reasons.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {item.reasons.map((r, i) => (
                  <Badge key={i} variant="outline" className="text-xs font-normal" title={plainReason(r)}>
                    {humanizeReason(r)}
                  </Badge>
                ))}
              </div>
            )}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

export default function FidelityReport() {
  const params = useParams<{ jobId: string }>();
  const jobId = params.jobId;

  const { data, isLoading, isError, error } = useQuery<FidelityReportResponse>({
    queryKey: ["/api/jobs", jobId, "fidelity-report"],
    enabled: !!jobId,
  });

  const handlePrint = () => window.print();
  const handleCsv = () => {
    const a = document.createElement("a");
    a.href = `/api/jobs/${jobId}/fidelity-report?format=csv`;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-24" data-testid="loading-fidelity-report">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (isError || !data) {
    return (
      <Card data-testid="error-fidelity-report">
        <CardContent className="flex flex-col items-center justify-center py-12 text-center">
          <FileWarning className="mb-3 h-10 w-10 text-muted-foreground" />
          <h3 className="mb-1 text-lg font-semibold">Fidelity report unavailable</h3>
          <p className="mb-4 max-w-sm text-sm text-muted-foreground">
            {(error as Error | undefined)?.message ??
              "This dashboard has no persisted conversion data yet."}
          </p>
          <Button asChild variant="outline" size="sm">
            <Link href="/insights?view=reports" data-testid="link-back-reports">
              <ArrowLeft className="mr-2 h-4 w-4" />
              Back to reports
            </Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  const { overall, categories } = data;
  const categoryEntries = Object.entries(categories) as Array<[string, FidelityCategoryCounts]>;

  return (
    <div id="fidelity-print" className="space-y-6" data-testid="page-fidelity-report">
      <style>{`
        @media print {
          body * { visibility: hidden; }
          #fidelity-print, #fidelity-print * { visibility: visible; }
          #fidelity-print { position: absolute; inset: 0; margin: 0; padding: 24px; }
          .no-print { display: none !important; }
        }
      `}</style>

      {/* Header + actions */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="no-print mb-1">
            <Button asChild variant="ghost" size="sm" className="-ml-2 h-7 px-2 text-muted-foreground">
              <Link href="/insights?view=reports" data-testid="link-back-reports">
                <ArrowLeft className="mr-1 h-4 w-4" />
                Reports
              </Link>
            </Button>
          </div>
          <h1 className="text-2xl font-bold tracking-tight" data-testid="text-report-title">
            Conversion Fidelity Report
          </h1>
          <p className="text-muted-foreground" data-testid="text-report-jobname">
            {data.jobName}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Generated {new Date(data.generatedAt).toLocaleString()} · status {data.status}
          </p>
        </div>
        <div className="no-print flex gap-2">
          <Button asChild variant="outline" size="sm" data-testid="link-finish-punchlist">
            <a href={`/api/jobs/${jobId}/punch-list?format=md`} download>
              <ListChecks className="mr-2 h-4 w-4" />
              Finish-in-Power-BI checklist
            </a>
          </Button>
          <Button variant="outline" size="sm" onClick={handleCsv} data-testid="button-export-csv">
            <Download className="mr-2 h-4 w-4" />
            Export CSV
          </Button>
          <Button size="sm" onClick={handlePrint} data-testid="button-print">
            <Printer className="mr-2 h-4 w-4" />
            Print / Save PDF
          </Button>
        </div>
      </div>

      {/* Job-level failure banner — separate from the buckets. */}
      {data.errors > 0 && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive"
          data-testid="banner-errors"
        >
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" />
          <div>
            <div className="font-semibold">
              {data.errors} conversion {data.errors === 1 ? "error" : "errors"} on this job
            </div>
            <div className="text-destructive/80">
              These are hard failures logged during conversion — resolve them before trusting the
              output. They are intentionally excluded from the coverage figure below.
            </div>
          </div>
        </div>
      )}

      {/* Coverage headline + bucket stats */}
      <Card>
        <CardContent className="grid gap-4 p-5 md:grid-cols-4">
          <div className="flex flex-col justify-center rounded-lg border bg-muted/30 p-4" data-testid="panel-coverage">
            <div className="text-sm font-medium text-muted-foreground">Faithful coverage</div>
            <div className="mt-1 text-4xl font-bold tabular-nums" data-testid="text-coverage-percent">
              {overall.coveragePercent === null ? "N/A" : `${overall.coveragePercent}%`}
            </div>
            <div className="mt-1 text-xs text-muted-foreground">
              {overall.faithful} of {overall.total} items auto-converted cleanly
            </div>
          </div>
          <StatCard bucket="faithful" value={overall.faithful} testId="stat-faithful" />
          <StatCard bucket="needs_review" value={overall.needsReview} testId="stat-needs-review" />
          <StatCard bucket="refused" value={overall.refused} testId="stat-refused" />
        </CardContent>
      </Card>

      {/* Per-category breakdown */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Breakdown by category</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <table className="w-full text-sm" data-testid="table-categories">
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
                  <tr key={key} className="border-b last:border-0" data-testid={`row-category-${key}`}>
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

      {/* Drill-downs */}
      <ExpressionList
        title="Refused — hand-port required"
        items={data.refusedExpressions}
        emptyIcon={Ban}
        accent="refused"
      />
      <ExpressionList
        title="Needs review — verify before shipping"
        items={data.reviewExpressions}
        emptyIcon={AlertTriangle}
        accent="needs_review"
      />

      {data.visualItems.length > 0 && (
        <Card data-testid="section-visuals">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <BucketBadge bucket="needs_review" />
              Visuals mapped to a generic Power BI visual
              <span className="text-sm font-normal text-muted-foreground">
                ({data.visualItems.length})
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full text-sm" data-testid="table-visuals">
                <thead>
                  <tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="pb-2 pr-4 font-medium">Sheet</th>
                    <th className="pb-2 pr-4 font-medium">Visual</th>
                    <th className="pb-2 pr-4 font-medium">Qlik type</th>
                    <th className="pb-2 pr-4 font-medium">Power BI type</th>
                    <th className="pb-2 font-medium">Reason</th>
                  </tr>
                </thead>
                <tbody>
                  {data.visualItems.map((v, idx) => (
                    <tr key={idx} className="border-b last:border-0" data-testid={`row-visual-${idx}`}>
                      <td className="py-2 pr-4 text-muted-foreground">{v.sheetName}</td>
                      <td className="py-2 pr-4 font-medium">{v.title}</td>
                      <td className="py-2 pr-4">{v.qlikChartType}</td>
                      <td className="py-2 pr-4">{v.powerbiVisualType}</td>
                      <td className="py-2 text-muted-foreground">{v.reason ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      {data.dataSourceItems.length > 0 && (
        <Card data-testid="section-datasources">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Data model tables needing attention</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full text-sm" data-testid="table-datasources">
                <thead>
                  <tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="pb-2 pr-4 font-medium">Table</th>
                    <th className="pb-2 pr-4 font-medium">Status</th>
                    <th className="pb-2 pr-4 font-medium">Fidelity</th>
                    <th className="pb-2 font-medium">Reason</th>
                  </tr>
                </thead>
                <tbody>
                  {data.dataSourceItems.map((d, idx) => (
                    <tr key={idx} className="border-b last:border-0" data-testid={`row-datasource-${idx}`}>
                      <td className="py-2 pr-4 font-medium">{d.name}</td>
                      <td className="py-2 pr-4">
                        <BucketBadge bucket={d.bucket} />
                      </td>
                      <td className="py-2 pr-4">{d.fidelity}</td>
                      <td className="py-2 text-muted-foreground">{d.reason ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Honesty footnote */}
      <p className="text-xs leading-relaxed text-muted-foreground" data-testid="text-translator-note">
        {data.translatorNote}
      </p>
    </div>
  );
}
