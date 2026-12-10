import { useEffect, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { ConversionQueue } from "@/components/ConversionQueue";
import { ConversionReportDialog } from "@/components/ConversionReport";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, pollingInterval } from "@/lib/queryClient";
import { Search, Filter, Upload, RefreshCw, Download, FileText, FolderOpen, Cloud, BarChart3, Loader2, ShieldCheck, CheckCircle2, AlertTriangle, Rocket, Target } from "lucide-react";
import { Link } from "wouter";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import type { ConversionJob, IntegrationConnection, QlikApp, PowerbiWorkspace, TriageResult } from "@shared/schema";
import { PILOT_SCENARIO_VALUES, PILOT_SCENARIO_LABELS, type JobScenarioSummary } from "@shared/pilotCoverage";
import { useDemoMode } from "@/contexts/DemoModeContext";
import { useUserRole } from "@/contexts/UserRoleContext";

type JobWithTriage = ConversionJob & {
  triage?: TriageResult;
  sourceScenarios?: JobScenarioSummary;
};

export default function Queue() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { isDemoMode } = useDemoMode();
  const { canEdit, canDelete, canExport, canManageUsers } = useUserRole();
  const [selectedJob, setSelectedJob] = useState<ConversionJob | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [triageFilter, setTriageFilter] = useState<string>("all");
  const [scenarioFilter, setScenarioFilter] = useState<string>("all");
  // Task #223 — job ids just uploaded, passed via ?highlight=<id,id> when the
  // user clicks "View queue". These are surfaced first and briefly highlighted,
  // then the affordance fades so it stays transient.
  const [highlightIds, setHighlightIds] = useState<Set<string>>(() => {
    const h = new URLSearchParams(window.location.search).get("highlight");
    return h ? new Set(h.split(",").filter(Boolean)) : new Set();
  });

  useEffect(() => {
    const h = new URLSearchParams(window.location.search).get("highlight");
    if (!h) return;
    // Strip the param so a refresh / back-nav doesn't re-trigger the highlight.
    const url = new URL(window.location.href);
    url.searchParams.delete("highlight");
    window.history.replaceState({}, "", url.pathname + (url.search ? url.search : ""));
    // Fade the "just added" affordance after a short while.
    const timer = setTimeout(() => setHighlightIds(new Set()), 12000);
    return () => clearTimeout(timer);
  }, []);
  const { data: autopilotStatus } = useQuery<{ enabled: boolean; target: string; configured: boolean }>({
    queryKey: ["/api/autopilot/status"],
  });
  const autopilotMutation = useMutation({
    mutationFn: async (next: { enabled: boolean; target: string }) => {
      await apiRequest("PUT", "/api/admin/autopilot", next);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/autopilot/status"] });
      toast({ title: "Auto-pilot updated" });
    },
    onError: () => {
      toast({ title: "Failed to update auto-pilot", variant: "destructive" });
    },
  });
  const [priorityFilter, setPriorityFilter] = useState<string>("all");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [groupByCategory, setGroupByCategory] = useState(false);
  const [importDialogOpen, setImportDialogOpen] = useState(false);
  const [deployDialogOpen, setDeployDialogOpen] = useState(false);
  const [selectedQlikConnection, setSelectedQlikConnection] = useState<string>("");
  const [selectedPowerBIConnection, setSelectedPowerBIConnection] = useState<string>("");
  const [selectedWorkspace, setSelectedWorkspace] = useState<string>("");
  const [selectedJobForDeploy, setSelectedJobForDeploy] = useState<ConversionJob | null>(null);
  const [selectedApps, setSelectedApps] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (canEdit) return;
    setImportDialogOpen(false);
    setDeployDialogOpen(false);
    setSelectedQlikConnection("");
    setSelectedPowerBIConnection("");
    setSelectedWorkspace("");
    setSelectedApps(new Set());
    setSelectedJobForDeploy(null);
  }, [canEdit]);

  const { data: rawJobs, isLoading } = useQuery<ConversionJob[]>({
    queryKey: ["/api/jobs"],
    refetchInterval: pollingInterval(3000),
  });
  
  const jobs = rawJobs || [];

  const deleteMutation = useMutation({
    mutationFn: async (jobId: string) => {
      await apiRequest("DELETE", `/api/jobs/${jobId}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/jobs"] });
      queryClient.invalidateQueries({ queryKey: ["/api/stats"] });
      toast({
        title: "Job deleted",
        description: "The conversion job has been removed.",
      });
    },
    onError: () => {
      toast({
        title: "Delete failed",
        description: "Failed to delete the job. Please try again.",
        variant: "destructive",
      });
    },
  });

  const retryMutation = useMutation({
    mutationFn: async (jobId: string) => {
      await apiRequest("POST", `/api/jobs/${jobId}/retry`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/jobs"] });
      toast({
        title: "Retry started",
        description: "The conversion has been restarted.",
      });
    },
    onError: () => {
      toast({
        title: "Retry failed",
        description: "Failed to retry the conversion. Please try again.",
        variant: "destructive",
      });
    },
  });

  const bulkRetryMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/jobs/bulk-retry");
      return res.json();
    },
    onSuccess: (data: { retriedCount: number }) => {
      queryClient.invalidateQueries({ queryKey: ["/api/jobs"] });
      toast({
        title: "Bulk retry started",
        description: `${data.retriedCount} failed jobs are being retried.`,
      });
    },
    onError: () => {
      toast({
        title: "Bulk retry failed",
        description: "Failed to retry jobs. Please try again.",
        variant: "destructive",
      });
    },
  });

  const { data: categoriesData } = useQuery<{ categories: string[]; tags: string[] }>({
    queryKey: ["/api/categories"],
  });

  const { data: integrations = [] } = useQuery<IntegrationConnection[]>({
    queryKey: ["/api/integrations"],
  });

  const qlikConnections = integrations.filter(c => c.type === "qlik_cloud" || c.type === "qlik_sense_enterprise");
  const powerbiConnections = integrations.filter(c => c.type === "power_bi");

  const { data: qlikApps = [] } = useQuery<QlikApp[]>({
    queryKey: ["/api/qlik-apps", selectedQlikConnection],
    enabled: !!selectedQlikConnection,
  });

  const { data: powerbiWorkspaces = [] } = useQuery<PowerbiWorkspace[]>({
    queryKey: ["/api/powerbi-workspaces", selectedPowerBIConnection],
    enabled: !!selectedPowerBIConnection,
  });

  const importFromQlikMutation = useMutation({
    mutationFn: async (appIds: string[]) => {
      if (!canEdit) throw new Error("Edit permission is required");
      const results = [];
      for (const appId of appIds) {
        const app = qlikApps.find(a => a.qlikAppId === appId);
        if (app) {
          const res = await apiRequest("POST", "/api/jobs/import-qlik", {
            connectionId: selectedQlikConnection,
            qlikAppId: appId,
            name: app.name,
          });
          results.push(await res.json());
        }
      }
      return results;
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["/api/jobs"] });
      setImportDialogOpen(false);
      toast({
        title: "Import started",
        description: `${data.length} dashboard(s) queued for conversion.`,
      });
    },
    onError: () => {
      toast({
        title: "Import failed",
        description: "Failed to import from Qlik. Please try again.",
        variant: "destructive",
      });
    },
  });

  const deployToPowerBIMutation = useMutation({
    mutationFn: async ({ jobId, workspaceId }: { jobId: string; workspaceId: string }) => {
      if (!canEdit) throw new Error("Edit permission is required");
      const workspace = powerbiWorkspaces.find(w => w.workspaceId === workspaceId);
      const res = await apiRequest("POST", "/api/deployments", {
        jobId,
        connectionId: selectedPowerBIConnection,
        workspaceId,
        workspaceName: workspace?.name,
        status: "pending",
      });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/deployments"] });
      setDeployDialogOpen(false);
      setSelectedJobForDeploy(null);
      toast({
        title: "Deployment queued",
        description: "Your dashboard will be deployed to Power BI.",
      });
    },
    onError: () => {
      toast({
        title: "Deployment failed",
        description: "Failed to deploy to Power BI. Please try again.",
        variant: "destructive",
      });
    },
  });

  const openDeployDialog = (job: ConversionJob) => {
    if (!canEdit || job.status !== "completed") return;
    setSelectedJobForDeploy(job);
    setSelectedPowerBIConnection("");
    setSelectedWorkspace("");
    setDeployDialogOpen(true);
  };

  const handleViewDetails = (job: ConversionJob) => {
    setSelectedJob(job);
    setReportOpen(true);
  };

  const handleDownload = (job: ConversionJob) => {
    if (job.outputFilePath) {
      window.open(`/api/download/${job.id}`, "_blank");
      toast({
        title: "Download started",
        description: "Your PBIX file is being downloaded.",
      });
    }
  };

  const handleDelete = (job: ConversionJob) => {
    if (confirm(`Are you sure you want to delete "${job.name}"?`)) {
      deleteMutation.mutate(job.id);
    }
  };

  const handleRetry = (job: ConversionJob) => {
    retryMutation.mutate(job.id);
  };

  // Sprint #8 admin actions: bypass the lease/backoff machinery so an operator
  // can intervene without waiting on the reaper.
  const forceRequeueMutation = useMutation({
    mutationFn: async (jobId: string) => {
      await apiRequest("POST", `/api/jobs/${jobId}/force-requeue`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/jobs"] });
      toast({ title: "Job requeued", description: "The job has been forced back to pending." });
    },
    onError: () => {
      toast({ title: "Force requeue failed", description: "Action denied or job not found.", variant: "destructive" });
    },
  });

  const forceFailMutation = useMutation({
    mutationFn: async ({ jobId, reason }: { jobId: string; reason: string }) => {
      await apiRequest("POST", `/api/jobs/${jobId}/force-fail`, { reason });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/jobs"] });
      toast({ title: "Job cancelled", description: "The job has been force-failed (terminal)." });
    },
    onError: () => {
      toast({ title: "Force fail failed", description: "Action denied or job not found.", variant: "destructive" });
    },
  });

  const handleForceRequeue = (job: ConversionJob) => {
    if (confirm(`Force requeue "${job.name}"? This clears the worker lease and resets retry backoff.`)) {
      forceRequeueMutation.mutate(job.id);
    }
  };

  const handleForceFail = (job: ConversionJob) => {
    const reason = prompt(`Reason for cancelling "${job.name}":`, "Cancelled by administrator");
    if (reason !== null) {
      forceFailMutation.mutate({ jobId: job.id, reason });
    }
  };

  const filteredJobsUnsorted = (jobs || []).filter((job) => {
    const matchesSearch =
      job.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      job.sourceFileName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (job.tags || []).some(t => t.toLowerCase().includes(searchQuery.toLowerCase()));
    const matchesStatus = statusFilter === "all" || job.status === statusFilter;
    const matchesPriority = priorityFilter === "all" || job.priority === priorityFilter;
    const matchesCategory = categoryFilter === "all" || job.category === categoryFilter;
    const matchesTriage =
      triageFilter === "all" || (job as JobWithTriage).triage?.verdict === triageFilter;
    const matchesScenario =
      scenarioFilter === "all" ||
      ((job as JobWithTriage).sourceScenarios?.scenarios ?? []).some(
        (s) => s === scenarioFilter,
      );
    return matchesSearch && matchesStatus && matchesPriority && matchesCategory && matchesTriage && matchesScenario;
  });

  // Task #223 — float the just-uploaded jobs to the top of whatever the current
  // filters produced (stable sort preserves the server ordering for everything
  // else). Only reorders while the transient highlight is active.
  const filteredJobs = highlightIds.size > 0
    ? [...filteredJobsUnsorted].sort(
        (a, b) => (highlightIds.has(b.id) ? 1 : 0) - (highlightIds.has(a.id) ? 1 : 0),
      )
    : filteredJobsUnsorted;

  const failedJobsCount = (jobs || []).filter(j => j.status === "failed").length;
  const completedJobsCount = (jobs || []).filter(j => j.status === "completed").length;
  const autoReadyCount = (jobs as JobWithTriage[]).filter(j => j.triage?.verdict === "auto_ready").length;
  const needsReviewCount = (jobs as JobWithTriage[]).filter(j => j.triage?.verdict === "needs_review").length;
  const autoReadyPercent = completedJobsCount > 0 ? Math.round((autoReadyCount / completedJobsCount) * 100) : 0;

  const handleBulkDownload = () => {
    window.open("/api/jobs/bulk-download", "_blank");
    toast({
      title: "Bulk download started",
      description: "All completed PBIX files are being downloaded as a ZIP.",
    });
  };

  const handleDownloadReadme = (job: ConversionJob) => {
    window.open(`/api/jobs/${job.id}/readme`, "_blank");
    toast({
      title: "README downloaded",
      description: `${job.name}_README.md has been downloaded.`,
    });
  };

  const groupedJobs = groupByCategory
    ? filteredJobs.reduce((acc, job) => {
        const cat = job.category || "Uncategorized";
        if (!acc[cat]) acc[cat] = [];
        acc[cat].push(job);
        return acc;
      }, {} as Record<string, ConversionJob[]>)
    : null;

  const clearFilters = () => {
    setSearchQuery("");
    setStatusFilter("all");
    setPriorityFilter("all");
    setCategoryFilter("all");
    setTriageFilter("all");
  };

  // Distinguish a truly-empty queue (first run — handled by ConversionQueue's
  // own empty state with an Upload CTA) from one where filters/search exclude
  // every job, so we don't tell a user with jobs to "upload files to start".
  const noMatches = !isLoading && jobs.length > 0 && filteredJobs.length === 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Conversion Queue</h1>
          <p className="text-muted-foreground">
            Monitor and manage your file conversions
          </p>
        </div>
        <div className="flex gap-2">
          {canEdit && qlikConnections.length > 0 && (
            <Dialog open={canEdit && importDialogOpen} onOpenChange={setImportDialogOpen}>
              <DialogTrigger asChild>
                <Button variant="outline" data-testid="button-import-qlik">
                  <Cloud className="mr-2 h-4 w-4" />
                  Import from Qlik
                </Button>
              </DialogTrigger>
              <DialogContent className="max-w-lg">
                <DialogHeader>
                  <DialogTitle>Import from Qlik</DialogTitle>
                  <DialogDescription>
                    Select a Qlik connection and choose apps to import
                  </DialogDescription>
                </DialogHeader>
                <div className="space-y-4">
                  <div className="space-y-2">
                    <Label>Qlik Connection</Label>
                    <Select value={selectedQlikConnection} onValueChange={setSelectedQlikConnection}>
                      <SelectTrigger data-testid="select-qlik-connection">
                        <SelectValue placeholder="Select a connection" />
                      </SelectTrigger>
                      <SelectContent>
                        {qlikConnections.map(conn => (
                          <SelectItem key={conn.id} value={conn.id}>{conn.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  {selectedQlikConnection && qlikApps.length > 0 && (
                    <div className="space-y-2">
                      <Label>Available Apps ({qlikApps.length}) - {selectedApps.size} selected</Label>
                      <div className="max-h-60 overflow-y-auto space-y-2 border rounded-md p-2">
                        {qlikApps.map(app => (
                          <div key={app.qlikAppId} className="flex items-center gap-2 p-2 hover:bg-muted rounded">
                            <input
                              type="checkbox"
                              id={`app-${app.qlikAppId}`}
                              className="h-4 w-4"
                              checked={selectedApps.has(app.qlikAppId)}
                              onChange={(e) => {
                                const newSet = new Set(selectedApps);
                                if (e.target.checked) {
                                  newSet.add(app.qlikAppId);
                                } else {
                                  newSet.delete(app.qlikAppId);
                                }
                                setSelectedApps(newSet);
                              }}
                              data-testid={`checkbox-app-${app.qlikAppId}`}
                            />
                            <label htmlFor={`app-${app.qlikAppId}`} className="flex-1 cursor-pointer">
                              <div className="font-medium">{app.name}</div>
                              {app.description && (
                                <div className="text-xs text-muted-foreground">{app.description}</div>
                              )}
                            </label>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  {selectedQlikConnection && qlikApps.length === 0 && (
                    <p className="text-sm text-muted-foreground">
                      No apps found. Try syncing the connection first.
                    </p>
                  )}
                </div>
                <DialogFooter>
                  <Button variant="outline" onClick={() => {
                    setImportDialogOpen(false);
                    setSelectedApps(new Set());
                  }}>
                    Cancel
                  </Button>
                  <Button
                    onClick={() => {
                      if (canEdit && selectedApps.size > 0) {
                        importFromQlikMutation.mutate(Array.from(selectedApps));
                        setSelectedApps(new Set());
                      }
                    }}
                    disabled={!canEdit || importFromQlikMutation.isPending || selectedApps.size === 0}
                    data-testid="button-import-selected"
                  >
                    {importFromQlikMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    Import Selected ({selectedApps.size})
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          )}
          {canEdit && (
            <Link href="/upload">
              <Button data-testid="button-upload-new">
                <Upload className="mr-2 h-4 w-4" />
                Upload Files
              </Button>
            </Link>
          )}
        </div>
      </div>

      <div className="flex flex-wrap gap-2 mb-4">
        {failedJobsCount > 0 && canEdit && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => bulkRetryMutation.mutate()}
            disabled={bulkRetryMutation.isPending}
            data-testid="button-bulk-retry"
          >
            <RefreshCw className="mr-2 h-4 w-4" />
            Retry All Failed ({failedJobsCount})
          </Button>
        )}
        {completedJobsCount > 0 && canExport && (
          <Button
            variant="outline"
            size="sm"
            onClick={handleBulkDownload}
            data-testid="button-bulk-download"
          >
            <Download className="mr-2 h-4 w-4" />
            Download All ({completedJobsCount})
          </Button>
        )}
        <Button
          variant={groupByCategory ? "default" : "outline"}
          size="sm"
          onClick={() => setGroupByCategory(!groupByCategory)}
          data-testid="button-group-category"
        >
          <FolderOpen className="mr-2 h-4 w-4" />
          Group by Category
        </Button>
      </div>

      {completedJobsCount > 0 && (
        <div
          className="flex flex-col gap-3 rounded-lg border bg-card p-4 sm:flex-row sm:items-center sm:justify-between"
          data-testid="banner-triage-summary"
        >
          <div className="flex items-center gap-3">
            <ShieldCheck className="h-6 w-6 shrink-0 text-green-600 dark:text-green-500" />
            <div>
              <p className="text-sm font-semibold" data-testid="text-triage-headline">
                {autoReadyCount} of {completedJobsCount} completed conversions are zero-touch ready ({autoReadyPercent}%)
              </p>
              <p className="text-xs text-muted-foreground">
                {needsReviewCount > 0
                  ? `${needsReviewCount} still need manual review before shipping.`
                  : "Everything converted cleanly — no manual review needed."}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant={triageFilter === "auto_ready" ? "default" : "outline"}
              size="sm"
              onClick={() => setTriageFilter(triageFilter === "auto_ready" ? "all" : "auto_ready")}
              data-testid="button-filter-auto-ready"
            >
              <CheckCircle2 className="mr-2 h-4 w-4" />
              Zero-touch ready ({autoReadyCount})
            </Button>
            <Button
              variant={triageFilter === "needs_review" ? "default" : "outline"}
              size="sm"
              onClick={() => setTriageFilter(triageFilter === "needs_review" ? "all" : "needs_review")}
              data-testid="button-filter-needs-review"
            >
              <AlertTriangle className="mr-2 h-4 w-4" />
              Needs review ({needsReviewCount})
            </Button>
            <Link href="/pilot-coverage">
              <Button variant="outline" size="sm" data-testid="button-plan-pilot-set">
                <Target className="mr-2 h-4 w-4" />
                Plan pilot set
              </Button>
            </Link>
          </div>
        </div>
      )}

      {completedJobsCount > 0 && autopilotStatus && (
        <div
          className="flex flex-col gap-2 rounded-lg border border-dashed p-3 sm:flex-row sm:items-center sm:justify-between"
          data-testid="banner-autopilot"
        >
          <div className="flex items-center gap-2">
            <Rocket className="h-5 w-5 shrink-0 text-blue-600 dark:text-blue-500" />
            <div>
              <p className="flex items-center text-sm font-medium" data-testid="text-autopilot-state">
                Auto-pilot {autopilotStatus.enabled ? "is on" : "is off"}
                {autopilotStatus.enabled && (
                  <Badge variant="secondary" className="ml-2" data-testid="badge-autopilot-target">
                    auto-advances to {autopilotStatus.target}
                  </Badge>
                )}
              </p>
              <p className="text-xs text-muted-foreground">
                {autopilotStatus.enabled
                  ? "Zero-touch-ready conversions move into the review queue automatically — final approval stays with an admin."
                  : "Zero-touch-ready conversions wait for a person to move them forward."}
              </p>
            </div>
          </div>
          {canManageUsers && (
            <div className="flex items-center gap-3">
              <Select
                value={autopilotStatus.target}
                onValueChange={(target) =>
                  autopilotMutation.mutate({ enabled: autopilotStatus.enabled, target })
                }
                disabled={!autopilotStatus.enabled || autopilotMutation.isPending}
              >
                <SelectTrigger className="h-8 w-[170px]" data-testid="select-autopilot-target">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="submitted">Advance to submitted</SelectItem>
                  <SelectItem value="reviewed">Advance to reviewed</SelectItem>
                </SelectContent>
              </Select>
              <div className="flex items-center gap-2">
                <Switch
                  checked={autopilotStatus.enabled}
                  onCheckedChange={(enabled) =>
                    autopilotMutation.mutate({ enabled, target: autopilotStatus.target })
                  }
                  disabled={autopilotMutation.isPending}
                  data-testid="switch-autopilot"
                />
                <Label className="text-sm">Enable</Label>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="flex flex-col gap-4 sm:flex-row flex-wrap">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Search by name, filename, or tags..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-9"
            data-testid="input-search"
          />
        </div>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-full sm:w-[150px]" data-testid="select-status-filter">
            <Filter className="mr-2 h-4 w-4" />
            <SelectValue placeholder="Status" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Status</SelectItem>
            <SelectItem value="pending">Pending</SelectItem>
            <SelectItem value="parsing">Parsing</SelectItem>
            <SelectItem value="converting">Converting</SelectItem>
            <SelectItem value="generating">Generating</SelectItem>
            <SelectItem value="completed">Completed</SelectItem>
            <SelectItem value="failed">Failed</SelectItem>
          </SelectContent>
        </Select>
        <Select value={priorityFilter} onValueChange={setPriorityFilter}>
          <SelectTrigger className="w-full sm:w-[140px]" data-testid="select-priority-filter">
            <SelectValue placeholder="Priority" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Priority</SelectItem>
            <SelectItem value="critical">Critical</SelectItem>
            <SelectItem value="high">High</SelectItem>
            <SelectItem value="normal">Normal</SelectItem>
            <SelectItem value="low">Low</SelectItem>
          </SelectContent>
        </Select>
        <Select value={scenarioFilter} onValueChange={setScenarioFilter}>
          <SelectTrigger className="w-full sm:w-[190px]" data-testid="select-scenario-filter">
            <SelectValue placeholder="Source scenario" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Sources</SelectItem>
            {PILOT_SCENARIO_VALUES.map((s) => (
              <SelectItem key={s} value={s}>
                {PILOT_SCENARIO_LABELS[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {categoriesData?.categories && categoriesData.categories.length > 0 && (
          <Select value={categoryFilter} onValueChange={setCategoryFilter}>
            <SelectTrigger className="w-full sm:w-[160px]" data-testid="select-category-filter">
              <SelectValue placeholder="Category" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Categories</SelectItem>
              {categoriesData.categories.map((cat) => (
                <SelectItem key={cat} value={cat}>{cat}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>

      {noMatches ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12 text-center">
            <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-muted">
              <Search className="h-8 w-8 text-muted-foreground" />
            </div>
            <h3 className="mb-1 text-lg font-semibold">No jobs match your filters</h3>
            <p className="mb-4 max-w-sm text-sm text-muted-foreground">
              {jobs.length.toLocaleString()} {jobs.length === 1 ? "conversion is" : "conversions are"} in the queue, but none match your current search or filters.
            </p>
            <Button variant="outline" onClick={clearFilters} data-testid="button-clear-filters">
              Clear filters
            </Button>
          </CardContent>
        </Card>
      ) : groupByCategory && groupedJobs ? (
        Object.entries(groupedJobs).map(([category, categoryJobs]) => (
          <div key={category} className="space-y-4">
            <h3 className="text-lg font-semibold flex items-center gap-2">
              <FolderOpen className="h-5 w-5" />
              {category} ({categoryJobs.length})
            </h3>
            <ConversionQueue
              jobs={categoryJobs}
              isLoading={isLoading}
              onViewDetails={handleViewDetails}
              onDownload={handleDownload}
              onDelete={handleDelete}
              onRetry={handleRetry}
              onDownloadReadme={handleDownloadReadme}
              onDeploy={canEdit && powerbiConnections.length > 0 ? openDeployDialog : undefined}
              onForceRequeue={canDelete ? handleForceRequeue : undefined}
              onForceFail={canDelete ? handleForceFail : undefined}
              canEdit={canEdit}
              canDelete={canDelete}
              canExport={canExport}
              highlightIds={highlightIds}
            />
          </div>
        ))
      ) : (
        <ConversionQueue
          jobs={filteredJobs}
          isLoading={isLoading}
          onViewDetails={handleViewDetails}
          onDownload={handleDownload}
          onDelete={handleDelete}
          onRetry={handleRetry}
          onDownloadReadme={handleDownloadReadme}
          onDeploy={canEdit && powerbiConnections.length > 0 ? openDeployDialog : undefined}
          onForceRequeue={canDelete ? handleForceRequeue : undefined}
          onForceFail={canDelete ? handleForceFail : undefined}
          canEdit={canEdit}
          canDelete={canDelete}
          canExport={canExport}
          highlightIds={highlightIds}
        />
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

      <Dialog open={canEdit && deployDialogOpen} onOpenChange={setDeployDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Deploy to Power BI</DialogTitle>
            <DialogDescription>
              Deploy "{selectedJobForDeploy?.name}" to a Power BI workspace
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Power BI Connection</Label>
              <Select value={selectedPowerBIConnection} onValueChange={(val) => {
                setSelectedPowerBIConnection(val);
                setSelectedWorkspace("");
              }}>
                <SelectTrigger data-testid="select-pbi-connection">
                  <SelectValue placeholder="Select a connection" />
                </SelectTrigger>
                <SelectContent>
                  {powerbiConnections.map(conn => (
                    <SelectItem key={conn.id} value={conn.id}>{conn.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {selectedPowerBIConnection && powerbiWorkspaces.length > 0 && (
              <div className="space-y-2">
                <Label>Target Workspace</Label>
                <Select value={selectedWorkspace} onValueChange={setSelectedWorkspace}>
                  <SelectTrigger data-testid="select-workspace">
                    <SelectValue placeholder="Select a workspace" />
                  </SelectTrigger>
                  <SelectContent>
                    {powerbiWorkspaces.map(ws => (
                      <SelectItem key={ws.workspaceId} value={ws.workspaceId}>{ws.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            {selectedPowerBIConnection && powerbiWorkspaces.length === 0 && (
              <p className="text-sm text-muted-foreground">
                No workspaces found. Try syncing the connection first.
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeployDialogOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                if (canEdit && selectedJobForDeploy && selectedWorkspace) {
                  deployToPowerBIMutation.mutate({
                    jobId: selectedJobForDeploy.id,
                    workspaceId: selectedWorkspace,
                  });
                }
              }}
              disabled={!canEdit || !selectedPowerBIConnection || !selectedWorkspace || deployToPowerBIMutation.isPending}
              data-testid="button-deploy"
            >
              {deployToPowerBIMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              <BarChart3 className="mr-2 h-4 w-4" />
              Deploy
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
