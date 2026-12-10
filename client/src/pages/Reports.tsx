import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { ConversionReportDialog } from "@/components/ConversionReport";
import {
  FileText,
  Search,
  CheckCircle2,
  AlertTriangle,
  Eye,
  Download,
  Loader2,
  BarChart3,
  ShieldCheck,
  RefreshCw,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { ConversionJob } from "@shared/schema";
import { format } from "date-fns";

export default function Reports() {
  const [selectedJob, setSelectedJob] = useState<ConversionJob | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");

  const { data: jobs, isLoading, isError, error, refetch, isFetching } = useQuery<ConversionJob[]>({
    queryKey: ["/api/jobs"],
  });

  const completedJobs = (jobs || []).filter(
    (job) =>
      job.status === "completed" &&
      job.name.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const handleViewReport = (job: ConversionJob) => {
    setSelectedJob(job);
    setReportOpen(true);
  };

  const handleDownload = (job: ConversionJob) => {
    if (job.outputFilePath) {
      window.open(`/api/download/${job.id}`, "_blank");
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Conversion Reports</h1>
        <p className="text-muted-foreground">
          Review detailed conversion reports and download results
        </p>
      </div>

      {isError && (
        <Alert variant="destructive" data-testid="error-reports">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Couldn't load conversion reports</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <span>{error instanceof Error ? error.message : "Reports are temporarily unavailable."}</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => refetch()}
              disabled={isFetching}
              data-testid="button-retry-reports"
            >
              <RefreshCw className={`mr-2 h-4 w-4 ${isFetching ? "animate-spin" : ""}`} />
              Try again
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {jobs !== undefined && <>
      <div className="relative max-w-md">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          placeholder="Search reports..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="pl-9"
          data-testid="input-search-reports"
        />
      </div>

      {completedJobs.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12 text-center">
            <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-muted">
              <BarChart3 className="h-8 w-8 text-muted-foreground" />
            </div>
            <h3 className="mb-1 text-lg font-semibold">No completed conversions yet</h3>
            <p className="mb-4 max-w-sm text-sm text-muted-foreground">
              Reports appear here once a conversion finishes. Track in-progress jobs in the queue,
              or upload new Qlik files to get started.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button asChild size="sm">
                <Link href="/upload" data-testid="link-reports-upload">Upload files</Link>
              </Button>
              <Button asChild variant="outline" size="sm">
                <Link href="/queue" data-testid="link-reports-queue">View queue</Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {completedJobs.map((job) => {
            const report = job.conversionReport as { summary?: { warningsCount?: number } } | null;
            const hasWarnings = (report?.summary?.warningsCount ?? 0) > 0;

            return (
              <Card key={job.id} className="hover-elevate" data-testid={`report-card-${job.id}`}>
                <CardHeader className="pb-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-3">
                      <div className="flex h-10 w-10 items-center justify-center rounded-md bg-accent/10">
                        <FileText className="h-5 w-5 text-accent" />
                      </div>
                      <div className="min-w-0">
                        <CardTitle className="text-base truncate">
                          {job.name}
                        </CardTitle>
                        <p className="text-xs text-muted-foreground">
                          {format(new Date(job.completedAt || job.updatedAt), "MMM d, yyyy")}
                        </p>
                      </div>
                    </div>
                    {hasWarnings ? (
                      <Badge className="bg-chart-4/10 text-chart-4 border-chart-4/20 shrink-0">
                        <AlertTriangle className="mr-1 h-3 w-3" />
                        {report?.summary?.warningsCount ?? 0}
                      </Badge>
                    ) : (
                      <Badge className="bg-accent/10 text-accent border-accent/20 shrink-0">
                        <CheckCircle2 className="mr-1 h-3 w-3" />
                        Success
                      </Badge>
                    )}
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-2 gap-4 text-center">
                    <div className="rounded-md bg-muted/50 p-3">
                      <p className="text-lg font-bold">
                        {job.recordCount?.toLocaleString() || "N/A"}
                      </p>
                      <p className="text-xs text-muted-foreground">Records</p>
                    </div>
                    <div className="rounded-md bg-muted/50 p-3">
                      <p className="text-lg font-bold">{job.fieldCount || "N/A"}</p>
                      <p className="text-xs text-muted-foreground">Fields</p>
                    </div>
                  </div>

                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      className="flex-1"
                      onClick={() => handleViewReport(job)}
                      data-testid={`button-view-report-${job.id}`}
                    >
                      <Eye className="mr-2 h-4 w-4" />
                      View Report
                    </Button>
                    <Button
                      size="sm"
                      className="flex-1"
                      onClick={() => handleDownload(job)}
                      data-testid={`button-download-${job.id}`}
                    >
                      <Download className="mr-2 h-4 w-4" />
                      Download
                    </Button>
                  </div>

                  <Button
                    asChild
                    variant="ghost"
                    size="sm"
                    className="w-full"
                  >
                    <Link href={`/fidelity/${job.id}`} data-testid={`link-fidelity-${job.id}`}>
                      <ShieldCheck className="mr-2 h-4 w-4" />
                      Fidelity report
                    </Link>
                  </Button>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <ConversionReportDialog
        job={selectedJob}
        open={reportOpen}
        onClose={() => {
          setReportOpen(false);
          setSelectedJob(null);
        }}
        onDownload={() => selectedJob && handleDownload(selectedJob)}
      />
      </>}
    </div>
  );
}
