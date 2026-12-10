import { useEffect, useRef } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  FileText,
  MoreVertical,
  Download,
  Trash2,
  Eye,
  Clock,
  CheckCircle2,
  XCircle,
  Loader2,
  RefreshCw,
  AlertTriangle,
  Flag,
  BarChart3,
  Server,
  Hourglass,
  RotateCw,
  Ban,
  Upload,
  Sparkles,
} from "lucide-react";
import { Link } from "wouter";
import { cn } from "@/lib/utils";
import type { ConversionJob } from "@shared/schema";
import { formatDistanceToNow } from "date-fns";
import { FavoriteButton } from "./FavoriteButton";

interface ConversionQueueProps {
  jobs: ConversionJob[];
  isLoading: boolean;
  onViewDetails: (job: ConversionJob) => void;
  onDownload: (job: ConversionJob) => void;
  onDelete: (job: ConversionJob) => void;
  onRetry: (job: ConversionJob) => void;
  onDownloadReadme?: (job: ConversionJob) => void;
  onDeploy?: (job: ConversionJob) => void;
  // Sprint #8: admin-only operator actions surfaced in the JobCard menu when
  // canDelete (admin) is true.
  onForceRequeue?: (job: ConversionJob) => void;
  onForceFail?: (job: ConversionJob) => void;
  canEdit?: boolean;
  canDelete?: boolean;
  canExport?: boolean;
  // Task #223 — ids of just-uploaded jobs to visually distinguish + scroll to.
  highlightIds?: Set<string>;
}

interface WorkerConfigPayload {
  staleMs: number;
  maxClaimAttempts: number;
  retryBaseMs: number;
  reapIntervalMs: number;
  pollIntervalMs: number;
}

const DEFAULT_STALE_MS = 15 * 60_000;
const DEFAULT_MAX_ATTEMPTS = 3;

const terminalReasonConfig: Record<string, { label: string; title: string }> = {
  error:     { label: "Input Error",      title: "Conversion threw an exception (bad input or parser bug)" },
  crashed:   { label: "Worker Crashed",   title: "Reaper marked failed because the worker lease expired" },
  exhausted: { label: "Retries Exhausted",title: "Hit max claim attempts — repeatedly crashed a worker" },
  cancelled: { label: "Admin Cancelled",  title: "Force-failed by an administrator" },
};

const statusConfig: Record<string, {
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  color: string;
  badgeVariant: "secondary" | "outline" | "default" | "destructive";
  animate?: boolean;
}> = {
  pending: {
    label: "Pending",
    icon: Clock,
    color: "bg-muted text-muted-foreground",
    badgeVariant: "secondary",
  },
  parsing: {
    label: "Parsing",
    icon: Loader2,
    color: "bg-chart-4/10 text-chart-4",
    badgeVariant: "outline",
    animate: true,
  },
  converting: {
    label: "Converting",
    icon: RefreshCw,
    color: "bg-primary/10 text-primary",
    badgeVariant: "outline",
    animate: true,
  },
  generating: {
    label: "Generating",
    icon: Loader2,
    color: "bg-chart-3/10 text-chart-3",
    badgeVariant: "outline",
    animate: true,
  },
  completed: {
    label: "Completed",
    icon: CheckCircle2,
    color: "bg-accent/10 text-accent",
    badgeVariant: "default",
  },
  completed_unverified: {
    label: "Completed (Unverified)",
    icon: CheckCircle2,
    color: "bg-amber-500/10 text-amber-600",
    badgeVariant: "outline",
  },
  failed: {
    label: "Failed",
    icon: XCircle,
    color: "bg-destructive/10 text-destructive",
    badgeVariant: "destructive",
  },
};

const priorityConfig = {
  critical: {
    label: "Critical",
    icon: AlertTriangle,
    color: "text-destructive",
    bgColor: "bg-destructive/10",
  },
  high: {
    label: "High",
    icon: Flag,
    color: "text-orange-500",
    bgColor: "bg-orange-500/10",
  },
  normal: {
    label: "Normal",
    icon: Flag,
    color: "text-blue-500",
    bgColor: "bg-blue-500/10",
  },
  low: {
    label: "Low",
    icon: Flag,
    color: "text-muted-foreground",
    bgColor: "bg-muted",
  },
};

function formatFileSize(bytes: number): string {
  if (bytes === 0) return "0 Bytes";
  const k = 1024;
  const sizes = ["Bytes", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + " " + sizes[i];
}

function JobCard({
  job,
  onViewDetails,
  onDownload,
  onDelete,
  onRetry,
  onDownloadReadme,
  onDeploy,
  onForceRequeue,
  onForceFail,
  canEdit = false,
  canDelete = false,
  canExport = false,
  staleMs = DEFAULT_STALE_MS,
  maxAttempts = DEFAULT_MAX_ATTEMPTS,
  isHighlighted = false,
}: {
  job: ConversionJob;
  onViewDetails: () => void;
  onDownload: () => void;
  onDelete: () => void;
  onRetry: () => void;
  onDownloadReadme?: () => void;
  onDeploy?: () => void;
  onForceRequeue?: () => void;
  onForceFail?: () => void;
  canEdit?: boolean;
  canDelete?: boolean;
  canExport?: boolean;
  staleMs?: number;
  maxAttempts?: number;
  isHighlighted?: boolean;
}) {
  const status = statusConfig[job.status] ?? statusConfig.pending;
  const StatusIcon = status.icon;
  const priority = priorityConfig[job.priority || "normal"];
  const PriorityIcon = priority.icon;
  const isProcessing = ["parsing", "converting", "generating"].includes(
    job.status
  );
  // Sprint #7 UI surface: show retry attempts, currently-claimed worker, and
  // a "scheduled" countdown for jobs in backoff. Sprint #8: thresholds come
  // from /api/config so server + UI never drift.
  const attemptCount = job.attemptCount ?? 0;
  const showAttempt = attemptCount > 0 && job.status !== "completed";
  const isClaimed = ["claimed", "parsing", "converting", "generating"].includes(job.status);
  const isStalled = isClaimed && job.claimedAt
    ? Date.now() - new Date(job.claimedAt).getTime() > staleMs
    : false;
  const terminalReason = job.status === "failed" && job.terminalReason
    ? terminalReasonConfig[job.terminalReason]
    : null;
  const backoffWaitMs = job.status === "pending" && job.availableAt
    ? new Date(job.availableAt).getTime() - Date.now()
    : 0;
  const isBackoff = backoffWaitMs > 1000;

  return (
    <div
      className={cn(
        "flex items-center gap-4 rounded-lg border p-4 hover-elevate cursor-pointer",
        isHighlighted &&
          "border-primary/60 ring-2 ring-primary/40 bg-primary/5 animate-in fade-in",
      )}
      data-testid={`job-card-${job.id}`}
      data-job-name={job.name}
      data-highlighted={isHighlighted ? "true" : undefined}
      role="button"
      tabIndex={0}
      onClick={onViewDetails}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          onViewDetails();
        }
      }}
      aria-label={`Open conversion report for ${job.name}`}
    >
      <div
        className={cn(
          "flex h-12 w-12 shrink-0 items-center justify-center rounded-md",
          status.color
        )}
      >
        <FileText className="h-6 w-6" />
      </div>

      <div className="flex-1 min-w-0 space-y-1">
        <div className="flex items-center gap-2 flex-wrap">
          <p className="truncate font-medium">{job.name}</p>
          {isHighlighted && (
            <Badge
              className="shrink-0 border-transparent bg-primary text-primary-foreground"
              title="You just uploaded this file"
              data-testid={`badge-just-added-${job.id}`}
            >
              <Sparkles className="mr-1 h-3 w-3" />
              Just added
            </Badge>
          )}
          {job.priority && job.priority !== "normal" && (
            <Badge variant="outline" className={cn("shrink-0", priority.color)}>
              <PriorityIcon className="mr-1 h-3 w-3" />
              {priority.label}
            </Badge>
          )}
          <Badge
            variant={status.badgeVariant}
            className="shrink-0"
            data-testid={`job-status-${job.status}`}
          >
            <StatusIcon
              className={cn(
                "mr-1 h-3 w-3",
                status.animate && "animate-spin"
              )}
            />
            {status.label}
          </Badge>
          {showAttempt && (
            <Badge
              variant="outline"
              className="shrink-0 text-xs"
              title="Number of times this job has been claimed (max 3 before permanent fail)"
              data-testid={`badge-attempt-${job.id}`}
            >
              <RefreshCw className="mr-1 h-3 w-3" />
              Attempt {attemptCount}/{maxAttempts}
            </Badge>
          )}
          {terminalReason && (
            <Badge
              variant="outline"
              className="shrink-0 text-xs text-destructive"
              title={terminalReason.title}
              data-testid={`badge-terminal-reason-${job.id}`}
            >
              <AlertTriangle className="mr-1 h-3 w-3" />
              {terminalReason.label}
            </Badge>
          )}
          {isClaimed && job.workerId && (
            <Badge
              variant="outline"
              className="shrink-0 text-xs font-mono"
              title={`Owned by worker ${job.workerId}`}
              data-testid={`badge-worker-${job.id}`}
            >
              <Server className="mr-1 h-3 w-3" />
              {job.workerId.length > 14 ? job.workerId.slice(0, 6) + "…" + job.workerId.slice(-4) : job.workerId}
            </Badge>
          )}
          {isStalled && (
            <Badge
              variant="destructive"
              className="shrink-0 text-xs"
              title="Lease older than 15 minutes — worker may have crashed; reaper will requeue."
              data-testid={`badge-stalled-${job.id}`}
            >
              <AlertTriangle className="mr-1 h-3 w-3" />
              Stalled
            </Badge>
          )}
          {isBackoff && (
            <Badge
              variant="outline"
              className="shrink-0 text-xs text-muted-foreground"
              title="Scheduled for retry after backoff delay"
              data-testid={`badge-backoff-${job.id}`}
            >
              <Hourglass className="mr-1 h-3 w-3" />
              Retrying in {Math.ceil(backoffWaitMs / 1000)}s
            </Badge>
          )}
        </div>
        <div className="flex items-center gap-3 text-xs text-muted-foreground flex-wrap">
          <span>{job.sourceFileName}</span>
          <span>{formatFileSize(job.sourceFileSize)}</span>
          {job.department && <span className="text-primary">{job.department}</span>}
          <span>
            {formatDistanceToNow(new Date(job.createdAt), { addSuffix: true })}
          </span>
        </div>
        {isProcessing && (
          <Progress value={job.progress} className="h-1.5 mt-2" />
        )}
        {job.status === "failed" && job.errorMessage && (
          <p className="text-xs text-destructive mt-1 truncate">
            {job.errorMessage}
          </p>
        )}
        {(job.status === "completed" || job.status === "completed_unverified") && job.recordCount && (
          <p className="text-xs text-muted-foreground mt-1">
            {job.recordCount.toLocaleString()} records converted
            {job.fieldCount && ` across ${job.fieldCount} fields`}
          </p>
        )}
      </div>

      <FavoriteButton id={job.id} name={job.name} />

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            data-testid={`button-job-menu-${job.id}`}
            onClick={(e) => e.stopPropagation()}
          >
            <MoreVertical className="h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
          <DropdownMenuItem onClick={onViewDetails} data-testid={`button-view-${job.id}`}>
            <Eye className="mr-2 h-4 w-4" />
            View Details
          </DropdownMenuItem>
          {(job.status === "completed" || job.status === "completed_unverified") && canExport && (
            <>
              <DropdownMenuItem onClick={onDownload} data-testid={`button-download-${job.id}`}>
                <Download className="mr-2 h-4 w-4" />
                Download PBIX
              </DropdownMenuItem>
              {onDownloadReadme && (
                <DropdownMenuItem onClick={onDownloadReadme} data-testid={`button-readme-${job.id}`}>
                  <FileText className="mr-2 h-4 w-4" />
                  Download README
                </DropdownMenuItem>
              )}
              {onDeploy && canEdit && (
                <DropdownMenuItem onClick={onDeploy} data-testid={`button-deploy-${job.id}`}>
                  <BarChart3 className="mr-2 h-4 w-4" />
                  Deploy to Power BI
                </DropdownMenuItem>
              )}
            </>
          )}
          {job.status === "failed" && canEdit && (
            <DropdownMenuItem onClick={onRetry} data-testid={`button-retry-${job.id}`}>
              <RefreshCw className="mr-2 h-4 w-4" />
              Retry Conversion
            </DropdownMenuItem>
          )}
          {/* Sprint #8: admin-only force actions. canDelete maps to role==='admin'. */}
          {canDelete && onForceRequeue && (isStalled || job.status === "failed" || job.status === "pending") && (
            <DropdownMenuItem
              onClick={onForceRequeue}
              data-testid={`button-force-requeue-${job.id}`}
            >
              <RotateCw className="mr-2 h-4 w-4" />
              Force Requeue
            </DropdownMenuItem>
          )}
          {canDelete && onForceFail && (isClaimed || job.status === "pending") && (
            <DropdownMenuItem
              onClick={onForceFail}
              className="text-destructive focus:text-destructive"
              data-testid={`button-force-fail-${job.id}`}
            >
              <Ban className="mr-2 h-4 w-4" />
              Force Fail (Cancel)
            </DropdownMenuItem>
          )}
          {canDelete && (
            <DropdownMenuItem
              onClick={onDelete}
              className="text-destructive focus:text-destructive"
              data-testid={`button-delete-${job.id}`}
            >
              <Trash2 className="mr-2 h-4 w-4" />
              Delete
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

export function ConversionQueue({
  jobs,
  isLoading,
  onViewDetails,
  onDownload,
  onDelete,
  onRetry,
  onDownloadReadme,
  onDeploy,
  onForceRequeue,
  onForceFail,
  canEdit = false,
  canDelete = false,
  canExport = false,
  highlightIds,
}: ConversionQueueProps) {
  // Sprint #8: pull staleMs / maxClaimAttempts from /api/config so the UI never
  // drifts from the server's reaper thresholds. Cached app-wide; no refetch.
  const { data: workerCfg } = useQuery<WorkerConfigPayload>({
    queryKey: ["/api/config"],
    staleTime: 5 * 60_000,
  });
  const staleMs = workerCfg?.staleMs ?? DEFAULT_STALE_MS;
  const maxAttempts = workerCfg?.maxClaimAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const hasHighlights = !!highlightIds && highlightIds.size > 0;
  // Keep hooks stable while a fresh queue changes from loading/empty to jobs.
  const parentRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: jobs.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 100,
    overscan: 5,
  });

  // Highlighted jobs are sorted first upstream; resolve their actual position
  // and wait until the list is mounted before scrolling.
  useEffect(() => {
    if (isLoading || !hasHighlights) return;
    const idx = jobs.findIndex((j) => highlightIds!.has(j.id));
    if (idx >= 0) {
      virtualizer.scrollToIndex(idx, { align: "start" });
    }
  }, [isLoading, hasHighlights, jobs, highlightIds, virtualizer]);

  if (isLoading) {
    return (
      <Card data-testid="queue-loading">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-lg">Conversion Queue</CardTitle>
            <Skeleton className="h-5 w-24 rounded-full" />
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <div className="space-y-2 p-4">
            {Array.from({ length: 5 }).map((_, i) => (
              <div
                key={i}
                className="flex items-center gap-4 rounded-lg border p-4"
                data-testid={`job-card-skeleton-${i}`}
              >
                <Skeleton className="h-12 w-12 shrink-0 rounded-md" />
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex items-center gap-2">
                    <Skeleton className="h-4 w-44 max-w-[70%]" />
                    <Skeleton className="h-5 w-20 rounded-full" />
                  </div>
                  <div className="flex items-center gap-3">
                    <Skeleton className="h-3 w-24" />
                    <Skeleton className="h-3 w-16" />
                    <Skeleton className="h-3 w-20" />
                  </div>
                </div>
                <Skeleton className="h-8 w-8 shrink-0 rounded-md" />
                <Skeleton className="h-8 w-8 shrink-0 rounded-md" />
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    );
  }

  if (jobs.length === 0) {
    return (
      <Card data-testid="queue-empty">
        <CardContent className="flex flex-col items-center justify-center py-12 text-center">
          <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-muted">
            <FileText className="h-8 w-8 text-muted-foreground" />
          </div>
          <h3 className="mb-1 text-lg font-semibold">No conversions yet</h3>
          <p className="mb-4 text-sm text-muted-foreground max-w-sm">
            Upload Qlik files (.qvf, .qvw, .qvd) to start converting them to Power BI format.
          </p>
          {canEdit && (
            <Link href="/upload">
              <Button data-testid="button-empty-upload">
                <Upload className="mr-2 h-4 w-4" />
                Upload Files
              </Button>
            </Link>
          )}
        </CardContent>
      </Card>
    );
  }

  const virtualItems = virtualizer.getVirtualItems();

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="text-lg">Conversion Queue</CardTitle>
          <Badge variant="secondary" className="text-xs">
            {jobs.length.toLocaleString()} {jobs.length === 1 ? 'dashboard' : 'dashboards'}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="p-0">
        <div
          ref={parentRef}
          className="h-[500px] overflow-auto"
          data-testid="queue-virtual-container"
        >
          <div
            style={{
              height: `${virtualizer.getTotalSize()}px`,
              width: '100%',
              position: 'relative',
            }}
          >
            <div
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                transform: `translateY(${virtualItems[0]?.start ?? 0}px)`,
              }}
              className="space-y-2 p-4"
            >
              {virtualItems.map((virtualRow) => {
                const job = jobs[virtualRow.index];
                return (
                  <div
                    key={job.id}
                    data-index={virtualRow.index}
                    ref={virtualizer.measureElement}
                  >
                    <JobCard
                      job={job}
                      onViewDetails={() => onViewDetails(job)}
                      onDownload={() => onDownload(job)}
                      onDelete={() => onDelete(job)}
                      onRetry={() => onRetry(job)}
                      onDownloadReadme={onDownloadReadme ? () => onDownloadReadme(job) : undefined}
                      onDeploy={onDeploy ? () => onDeploy(job) : undefined}
                      onForceRequeue={onForceRequeue ? () => onForceRequeue(job) : undefined}
                      onForceFail={onForceFail ? () => onForceFail(job) : undefined}
                      canEdit={canEdit}
                      canDelete={canDelete}
                      canExport={canExport}
                      staleMs={staleMs}
                      maxAttempts={maxAttempts}
                      isHighlighted={!!highlightIds && highlightIds.has(job.id)}
                    />
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
