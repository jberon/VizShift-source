import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Separator } from "@/components/ui/separator";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { useQuery, useMutation } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { usePreferences } from "@/contexts/PreferencesContext";
import { useDemoMode } from "@/contexts/DemoModeContext";
import { useToast } from "@/hooks/use-toast";
import { useDesktopStatus } from "@/hooks/useDesktopStatus";
import {
  Shield,
  Bell,
  Database,
  FileText,
  FlaskConical,
  Trash2,
  Zap,
  CheckCircle2,
  AlertTriangle,
  HelpCircle,
  Loader2,
  Sparkles,
  Server,
  Bot,
  Cpu,
  HardDriveDownload,
  FolderClock,
  Copy,
} from "lucide-react";

/**
 * Shape of the public `GET /api/health` response (see the handler in
 * `server/routes/download.ts`). Every field is optional on the client side so
 * the page degrades gracefully when the probe is mid-flight or the backend is
 * only partially up (the local dev box runs with no SQL Server, so `db` reports
 * `down` and the endpoint returns HTTP 503 — still with a useful body).
 */
interface HealthResponse {
  status?: "ok" | "degraded";
  app?: string;
  version?: string;
  node?: string;
  uptime?: number;
  checks?: {
    db?: { status?: string; error?: string | null };
    storage?: { status?: string; detail?: string | null };
    ai?: { status?: string; provider?: string | null; detail?: string | null };
    sidecars?: { status?: string };
    security?: {
      status?: "hardened" | "operator_action_required";
      environment?: "production" | "development";
      enforced?: Array<{ id: string; title: string }>;
      operatorPending?: Array<{ id: string; title: string }>;
    };
  };
  local?: { mode?: boolean; firstLaunch?: boolean };
}

/** One backup row from GET /api/admin/local-backups. */
interface LocalBackupEntry {
  name: string;
  kind: "directory" | "file";
  sizeBytes: number;
  createdAt: string;
  includesSessionSecret: boolean;
  restoreCommand: string;
}

interface LocalBackupsResponse {
  localMode?: boolean;
  dataDir?: string;
  backupsDir?: string;
  backups?: LocalBackupEntry[];
  retention?: {
    configured?: boolean;
    keepLast?: number;
    updatedAt?: string | null;
    updatedBy?: string | null;
  };
  schedule?: {
    configured?: boolean;
    enabled?: boolean;
    updatedAt?: string | null;
    updatedBy?: string | null;
  };
  autoBackupStatus?: {
    at?: string;
    ok?: boolean;
    error?: string;
    backupDir?: string;
    prunedCount?: number;
  } | null;
}

function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n < 0) return "—";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

type Tone = "ok" | "warn" | "down" | "unknown";

/** Map a raw health status string to a UI tone + human label. */
function statusMeta(status: string | undefined): { tone: Tone; label: string } {
  switch (status) {
    case "ok":
      return { tone: "ok", label: "Operational" };
    case "down":
      return { tone: "down", label: "Down" };
    case "degraded":
      return { tone: "down", label: "Degraded" };
    case "not_configured":
      return { tone: "warn", label: "Not configured" };
    case undefined:
      return { tone: "unknown", label: "Unknown" };
    default:
      return { tone: "warn", label: status };
  }
}

function StatusBadge({
  status,
  loading,
}: {
  status: string | undefined;
  loading: boolean;
}) {
  if (loading) {
    return (
      <Badge variant="secondary" data-testid="badge-status-loading">
        <Loader2 className="mr-1 h-3 w-3 animate-spin" />
        Checking…
      </Badge>
    );
  }
  const { tone, label } = statusMeta(status);
  if (tone === "ok") {
    return (
      <Badge className="bg-accent/10 text-accent">
        <CheckCircle2 className="mr-1 h-3 w-3" />
        {label}
      </Badge>
    );
  }
  if (tone === "down") {
    return (
      <Badge variant="destructive">
        <AlertTriangle className="mr-1 h-3 w-3" />
        {label}
      </Badge>
    );
  }
  if (tone === "warn") {
    return (
      <Badge className="border-amber-500/20 bg-amber-500/10 text-amber-600 dark:text-amber-500">
        <AlertTriangle className="mr-1 h-3 w-3" />
        {label}
      </Badge>
    );
  }
  return (
    <Badge variant="outline">
      <HelpCircle className="mr-1 h-3 w-3" />
      {label}
    </Badge>
  );
}

interface SampleDataJob {
  id: string;
  name: string;
  status: string;
  progress: number | null;
}

/** Shape of GET /api/seed/status. All optional so the page degrades safely. */
interface SampleDataStatus {
  present?: boolean;
  jobCount?: number;
  jobs?: SampleDataJob[];
}

export default function Settings() {
  const { experimentalTools, setExperimentalTools } = usePreferences();
  const { refresh: refreshDemoMode } = useDemoMode();
  const { toast } = useToast();
  // This is the one private-install surface that deliberately probes desktop
  // status. On shared/public deployments the endpoint quietly resolves null.
  const { data: desktop } = useDesktopStatus(true);
  const copyDesktopDiagnostic = async () => {
    if (!desktop) return;
    const summary = [
      "VizShift desktop diagnostic",
      `version: ${desktop.version}${desktop.revision ? ` (${desktop.revision})` : ""}`,
      `protocol: ${desktop.protocolVersion}`,
      `ready: ${desktop.ready}`,
      `localOnly: ${desktop.privacy.localOnly}`,
      `AI configured: ${desktop.privacy.aiConfigured}`,
      `external connections possible: ${desktop.privacy.externalConnectionsPossible}`,
      "instanceId: [redacted]",
      "workspaceId: [redacted]",
      "paths: [redacted]",
    ].join("\n");
    try {
      await navigator.clipboard.writeText(summary);
      toast({ title: "Diagnostic summary copied", description: "It excludes paths, identifiers, logs, and authentication fields." });
    } catch {
      toast({ variant: "destructive", title: "Couldn't copy diagnostic summary", description: "Please try again." });
    }
  };

  // Sample-data loader state. Polls while any seeded conversion is still
  // running so the presenter sees jobs flip to completed live. The check
  // is inverted (poll while NOT terminal) because in-flight statuses are
  // many (pending/claimed/parsing/converting/generating) and terminal
  // ones are few — matching only "pending" would stop polling early.
  const TERMINAL_JOB_STATUSES = ["completed", "completed_unverified", "failed"];
  const { data: seedStatus } = useQuery<SampleDataStatus>({
    queryKey: ["/api/seed/status"],
    refetchInterval: (query) => {
      const d = query.state.data as SampleDataStatus | undefined;
      const jobs = Array.isArray(d?.jobs) ? d.jobs : [];
      return jobs.some((j) => !TERMINAL_JOB_STATUSES.includes(j.status))
        ? 2_000
        : false;
    },
  });
  const sampleJobs = Array.isArray(seedStatus?.jobs) ? seedStatus.jobs : [];
  const samplePresent = seedStatus?.present === true;

  // Current user role — used only to *hide* admin actions from viewers under
  // real RBAC. If the probe is unavailable (e.g. AUTH_DISABLED dev boxes) the
  // buttons stay visible and the server's admin gate is the enforcement.
  const { data: me } = useQuery<{ role?: string } | null>({
    queryKey: ["/api/auth/me"],
  });
  const meRole = me && typeof me === "object" && !Array.isArray(me) ? me.role : undefined;
  const roleBlocksAdmin = typeof meRole === "string" && meRole !== "admin";

  const invalidateAfterSampleData = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["/api/seed/status"] }),
      queryClient.invalidateQueries({ queryKey: ["/api/jobs"] }),
      queryClient.invalidateQueries({ queryKey: ["/api/stats"] }),
      queryClient.invalidateQueries({ queryKey: ["/api/migration-projects/stats"] }),
      queryClient.invalidateQueries({ queryKey: ["/api/activity-feed"] }),
    ]);
    void refreshDemoMode();
  };

  const loadSampleData = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/seed");
      return (await res.json()) as { alreadySeeded?: boolean };
    },
    onSuccess: async (result) => {
      toast({
        title: result?.alreadySeeded ? "Sample data already loaded" : "Sample data loading",
        description: result?.alreadySeeded
          ? "Remove it first if you want a fresh set."
          : "Conversions are running through the real pipeline — watch them complete in the Command Center.",
      });
      await invalidateAfterSampleData();
    },
    onError: (err: Error) => {
      toast({
        variant: "destructive",
        title: "Couldn't load sample data",
        description: err.message,
      });
    },
  });

  const removeSampleData = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("DELETE", "/api/seed");
      return (await res.json()) as { removed?: number };
    },
    onSuccess: async (result) => {
      toast({
        title: "Sample data removed",
        description: `${result?.removed ?? 0} sample job(s) deleted, including their outputs.`,
      });
      await invalidateAfterSampleData();
    },
    onError: (err: Error) => {
      toast({
        variant: "destructive",
        title: "Couldn't remove sample data",
        description: err.message,
      });
    },
  });

  // Live platform health. Public endpoint (no auth), so it works even under
  // AUTH_DISABLED. A custom queryFn is used deliberately (against the usual
  // "no queryFn" rule) because `/api/health` returns a meaningful JSON body on
  // BOTH 200 (ok) and 503 (degraded) — we want the body either way, and only a
  // network/parse failure should count as an error.
  const {
    data: health,
    isLoading,
    isError,
  } = useQuery<HealthResponse>({
    queryKey: ["/api/health"],
    queryFn: async () => {
      const res = await fetch("/api/health", { credentials: "include" });
      return (await res.json()) as HealthResponse;
    },
    refetchInterval: 30_000,
  });

  const checks = health?.checks;
  const localMode = health?.local?.mode === true;

  // Local backups (sqlite installs only). The endpoint is admin-only, so the
  // list is only fetched when this is a local install and the role probe
  // doesn't say the viewer is a non-admin.
  const { data: backupsData } = useQuery<LocalBackupsResponse>({
    queryKey: ["/api/admin/local-backups"],
    enabled: localMode && !roleBlocksAdmin,
  });
  const backups = Array.isArray(backupsData?.backups) ? backupsData.backups : [];

  const backupNow = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/admin/local-backups");
      return (await res.json()) as {
        backupDir?: string;
        sizeBytes?: number;
        pruned?: string[];
      };
    },
    onSuccess: async (result) => {
      const prunedCount = Array.isArray(result?.pruned) ? result.pruned.length : 0;
      toast({
        title: "Backup complete",
        description: `Verified snapshot saved${
          typeof result?.sizeBytes === "number" ? ` (${formatBytes(result.sizeBytes)})` : ""
        }${result?.backupDir ? ` to ${result.backupDir}` : ""}.${
          prunedCount > 0
            ? ` Cleaned up ${prunedCount} old backup${prunedCount === 1 ? "" : "s"}.`
            : ""
        }`,
      });
      await queryClient.invalidateQueries({ queryKey: ["/api/admin/local-backups"] });
    },
    onError: (err: Error) => {
      toast({
        variant: "destructive",
        title: "Backup failed",
        description: err.message,
      });
    },
  });
  // Retention ("keep the last N backups"). Local draft state so typing
  // doesn't fire a request per keystroke; synced from the server value.
  const serverKeepLast = backupsData?.retention?.keepLast;
  const [keepLastDraft, setKeepLastDraft] = useState<string>("");
  useEffect(() => {
    if (typeof serverKeepLast === "number") {
      setKeepLastDraft(String(serverKeepLast));
    }
  }, [serverKeepLast]);
  const keepLastParsed = Number(keepLastDraft);
  const keepLastValid =
    Number.isInteger(keepLastParsed) &&
    keepLastParsed >= 1 &&
    keepLastParsed <= 200;

  const saveRetention = useMutation({
    mutationFn: async (keepLast: number) => {
      const res = await apiRequest("PUT", "/api/admin/local-backups/retention", {
        keepLast,
      });
      return (await res.json()) as { retention?: { keepLast?: number } };
    },
    onSuccess: async (result) => {
      toast({
        title: "Retention saved",
        description: `Older backups beyond the newest ${
          result?.retention?.keepLast ?? keepLastParsed
        } will be removed after each new backup.`,
      });
      await queryClient.invalidateQueries({ queryKey: ["/api/admin/local-backups"] });
    },
    onError: (err: Error) => {
      toast({
        variant: "destructive",
        title: "Couldn't save retention",
        description: err.message,
      });
    },
  });

  // Automatic daily backups (Task #330). Off by default; runs the same
  // backup + retention path as "Back up now".
  const scheduleEnabled = backupsData?.schedule?.enabled === true;
  const autoStatus = backupsData?.autoBackupStatus ?? null;
  const saveSchedule = useMutation({
    mutationFn: async (enabled: boolean) => {
      const res = await apiRequest("PUT", "/api/admin/local-backups/schedule", {
        enabled,
      });
      return (await res.json()) as { schedule?: { enabled?: boolean } };
    },
    onSuccess: async (result) => {
      toast({
        title:
          result?.schedule?.enabled === true
            ? "Automatic backups on"
            : "Automatic backups off",
        description:
          result?.schedule?.enabled === true
            ? "A backup will be taken automatically once a day while the app is running."
            : "Backups will only run when you click \u201cBack up now\u201d.",
      });
      await queryClient.invalidateQueries({ queryKey: ["/api/admin/local-backups"] });
    },
    onError: (err: Error) => {
      toast({
        variant: "destructive",
        title: "Couldn't update automatic backups",
        description: err.message,
      });
    },
  });

  const deleteBackup = useMutation({
    mutationFn: async (name: string) => {
      await apiRequest(
        "DELETE",
        `/api/admin/local-backups/${encodeURIComponent(name)}`,
      );
      return name;
    },
    onSuccess: async (name) => {
      toast({
        title: "Backup deleted",
        description: `Removed ${name}.`,
      });
      await queryClient.invalidateQueries({ queryKey: ["/api/admin/local-backups"] });
    },
    onError: (err: Error) => {
      toast({
        variant: "destructive",
        title: "Couldn't delete backup",
        description: err.message,
      });
    },
  });

  const security = checks?.security;
  const enforced = security?.enforced ?? [];
  const operatorPending = security?.operatorPending ?? [];
  const loading = isLoading;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Settings</h1>
        <p className="text-muted-foreground">
          Configure platform settings and preferences
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2 space-y-6">
          <Card>
            <CardHeader>
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-md bg-primary/10">
                  <FileText className="h-5 w-5 text-primary" />
                </div>
                <div>
                  <CardTitle className="text-lg">Conversion Settings</CardTitle>
                  <CardDescription>
                    Configure default conversion behavior
                  </CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="flex items-center justify-between">
                <div className="space-y-0.5">
                  <Label>Auto-start conversion</Label>
                  <p className="text-sm text-muted-foreground">
                    Automatically begin conversion after file upload
                  </p>
                </div>
                <Switch defaultChecked data-testid="switch-auto-convert" />
              </div>
              <Separator />
              <div className="flex items-center justify-between">
                <div className="space-y-0.5">
                  <Label>Preserve field names</Label>
                  <p className="text-sm text-muted-foreground">
                    Keep original Qlik field names in Power BI
                  </p>
                </div>
                <Switch defaultChecked data-testid="switch-preserve-names" />
              </div>
              <Separator />
              <div className="flex items-center justify-between">
                <div className="space-y-0.5">
                  <Label>Generate detailed reports</Label>
                  <p className="text-sm text-muted-foreground">
                    Include full mapping details in conversion reports
                  </p>
                </div>
                <Switch defaultChecked data-testid="switch-detailed-reports" />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-md bg-chart-4/10">
                  <Sparkles className="h-5 w-5 text-chart-4" />
                </div>
                <div>
                  <CardTitle className="text-lg">Preview features</CardTitle>
                  <CardDescription>
                    Reveal in-progress tools that are hidden from the default
                    navigation
                  </CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <div className="flex items-center justify-between gap-4">
                <div className="space-y-0.5">
                  <Label htmlFor="switch-experimental-tools">
                    Show experimental tools
                  </Label>
                  <p className="text-sm text-muted-foreground">
                    Adds preview / not-yet-complete screens to the sidebar and
                    command palette. Off by default — turning this on won't
                    affect anyone else.
                  </p>
                </div>
                <Switch
                  id="switch-experimental-tools"
                  checked={experimentalTools}
                  onCheckedChange={setExperimentalTools}
                  data-testid="switch-experimental-tools"
                />
              </div>
            </CardContent>
          </Card>

          <Card data-testid="card-sample-data">
            <CardHeader>
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-md bg-amber-500/10">
                  <FlaskConical className="h-5 w-5 text-amber-600 dark:text-amber-500" />
                </div>
                <div>
                  <CardTitle className="text-lg">Sample data</CardTitle>
                  <CardDescription>
                    Load three synthetic, PHI-free hospital Qlik apps through the
                    real conversion pipeline — for demos, pilots and training
                  </CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div className="space-y-0.5">
                  <Label>Status</Label>
                  <p className="text-sm text-muted-foreground" data-testid="text-sample-data-status">
                    {samplePresent
                      ? `${sampleJobs.length} sample job(s) loaded — tagged "sample-data" and labeled across the app`
                      : "No sample data loaded. Loading creates real conversion jobs from bundled synthetic apps."}
                  </p>
                </div>
                {samplePresent ? (
                  <Badge
                    className="border-amber-500/20 bg-amber-500/10 text-amber-600 dark:text-amber-500"
                    data-testid="badge-sample-data-state"
                  >
                    <FlaskConical className="mr-1 h-3 w-3" />
                    Loaded
                  </Badge>
                ) : (
                  <Badge variant="outline" data-testid="badge-sample-data-state">
                    Not loaded
                  </Badge>
                )}
              </div>

              {sampleJobs.length > 0 && (
                <ul className="space-y-1" data-testid="list-sample-data-jobs">
                  {sampleJobs.map((j) => (
                    <li key={j.id} className="flex items-center justify-between gap-2 text-sm">
                      <span className="truncate">{j.name}</span>
                      {j.status === "completed" ? (
                        <Badge className="bg-accent/10 text-accent shrink-0">
                          <CheckCircle2 className="mr-1 h-3 w-3" />
                          Completed
                        </Badge>
                      ) : j.status === "failed" ? (
                        <Badge variant="destructive" className="shrink-0">
                          <AlertTriangle className="mr-1 h-3 w-3" />
                          Failed
                        </Badge>
                      ) : j.status === "completed_unverified" ? (
                        <Badge variant="secondary" className="shrink-0">
                          <AlertTriangle className="mr-1 h-3 w-3" />
                          Completed (unverified)
                        </Badge>
                      ) : (
                        <Badge variant="secondary" className="shrink-0">
                          <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                          {j.status === "pending" ? "Queued" : "Converting…"}
                        </Badge>
                      )}
                    </li>
                  ))}
                </ul>
              )}

              {roleBlocksAdmin ? (
                <p className="text-sm text-muted-foreground" data-testid="text-sample-data-admin-only">
                  Loading and removing sample data requires an administrator.
                </p>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    onClick={() => loadSampleData.mutate()}
                    disabled={samplePresent || loadSampleData.isPending}
                    data-testid="button-load-sample-data"
                  >
                    {loadSampleData.isPending ? (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    ) : (
                      <FlaskConical className="mr-2 h-4 w-4" />
                    )}
                    Load sample data
                  </Button>
                  <AlertDialog>
                    <AlertDialogTrigger asChild>
                      <Button
                        variant="outline"
                        disabled={!samplePresent || removeSampleData.isPending}
                        data-testid="button-remove-sample-data"
                      >
                        {removeSampleData.isPending ? (
                          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        ) : (
                          <Trash2 className="mr-2 h-4 w-4" />
                        )}
                        Remove sample data
                      </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>Remove all sample data?</AlertDialogTitle>
                        <AlertDialogDescription>
                          This deletes the {sampleJobs.length} conversion job(s) tagged
                          "sample-data" along with their expressions, mappings, validation
                          rules and outputs. Customer data is never touched. The removal is
                          written to the audit log.
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel data-testid="button-cancel-remove-sample-data">
                          Cancel
                        </AlertDialogCancel>
                        <AlertDialogAction
                          onClick={() => removeSampleData.mutate()}
                          data-testid="button-confirm-remove-sample-data"
                        >
                          Remove
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                </div>
              )}

              <p className="text-xs text-muted-foreground">
                Sample apps are synthetic inputs — every confidence score, DAX measure and
                Power Query script you'll see is produced by the actual converter. Both load
                and remove are recorded in the audit log.
              </p>
            </CardContent>
          </Card>

           {desktop && (
             <Card data-testid="card-desktop-workspace">
               <CardHeader>
                 <div className="flex items-center gap-3">
                   <div className="flex h-10 w-10 items-center justify-center rounded-md bg-primary/10">
                     <Server className="h-5 w-5 text-primary" />
                   </div>
                   <div>
                     <CardTitle className="text-lg">This desktop workspace</CardTitle>
                     <CardDescription>Private install details for this computer</CardDescription>
                   </div>
                 </div>
               </CardHeader>
               <CardContent className="space-y-4">
                 <div className="grid gap-3 text-sm sm:grid-cols-3">
                   <div><p className="text-muted-foreground">Version</p><p className="font-medium">{desktop.version}{desktop.revision ? ` · ${desktop.revision}` : ""}</p></div>
                   <div><p className="text-muted-foreground">Data</p><p className="break-all font-mono text-xs">{desktop.paths.data}</p></div>
                   <div><p className="text-muted-foreground">Backups</p><p className="break-all font-mono text-xs">{desktop.paths.backups}</p></div>
                 </div>
                 <p className="text-sm text-muted-foreground">
                   Files stay in this local workspace by default. Optional AI and connector features may send data externally when you configure and use them.
                 </p>
                 <Button variant="outline" onClick={copyDesktopDiagnostic} data-testid="button-copy-desktop-diagnostic">
                   <Copy className="mr-2 h-4 w-4" /> Copy redacted diagnostic summary
                 </Button>
               </CardContent>
             </Card>
           )}

          {localMode && (
             <Card id="local-backups" data-testid="card-local-backups">
              <CardHeader>
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-md bg-primary/10">
                    <HardDriveDownload className="h-5 w-5 text-primary" />
                  </div>
                  <div>
                    <CardTitle className="text-lg">Local data backups</CardTitle>
                    <CardDescription>
                      Take a verified snapshot of this install's database — safe
                      while the app is running
                    </CardDescription>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                {roleBlocksAdmin ? (
                  <p
                    className="text-sm text-muted-foreground"
                    data-testid="text-local-backups-admin-only"
                  >
                    Creating and viewing backups requires an administrator.
                  </p>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="space-y-0.5">
                        <Label>Back up now</Label>
                        <p className="text-sm text-muted-foreground">
                          Snapshots are integrity-checked before they count, and
                          include your session secret so sign-ins survive a
                          restore.
                        </p>
                      </div>
                      <Button
                        onClick={() => backupNow.mutate()}
                        disabled={backupNow.isPending}
                        data-testid="button-backup-now"
                      >
                        {backupNow.isPending ? (
                          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        ) : (
                          <HardDriveDownload className="mr-2 h-4 w-4" />
                        )}
                        {backupNow.isPending ? "Backing up…" : "Back up now"}
                      </Button>
                    </div>

                    <Separator />

                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="space-y-0.5">
                          <Label htmlFor="switch-auto-backup">
                            Automatic daily backups
                          </Label>
                          <p className="text-sm text-muted-foreground">
                            While the app is running, take a backup once a day
                            automatically — same verified snapshot and cleanup
                            as the button above.
                          </p>
                        </div>
                        <Switch
                          id="switch-auto-backup"
                          checked={scheduleEnabled}
                          disabled={saveSchedule.isPending}
                          onCheckedChange={(checked) =>
                            saveSchedule.mutate(checked === true)
                          }
                          data-testid="switch-auto-backup"
                        />
                      </div>
                      {autoStatus && (
                        <p
                          className={`text-sm ${
                            autoStatus.ok
                              ? "text-muted-foreground"
                              : "text-destructive"
                          }`}
                          data-testid="text-auto-backup-status"
                        >
                          {autoStatus.ok
                            ? `Last automatic backup succeeded${
                                autoStatus.at
                                  ? ` on ${new Date(autoStatus.at).toLocaleString()}`
                                  : ""
                              }.`
                            : `Last automatic backup failed${
                                autoStatus.at
                                  ? ` on ${new Date(autoStatus.at).toLocaleString()}`
                                  : ""
                              }${autoStatus.error ? `: ${autoStatus.error}` : "."}`}
                        </p>
                      )}
                    </div>

                    <Separator />

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="space-y-0.5">
                        <Label htmlFor="backup-keep-last">Keep the last</Label>
                        <p className="text-sm text-muted-foreground">
                          After each backup, older snapshots beyond this many
                          are removed automatically. The backup just taken is
                          never removed.
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <Input
                          id="backup-keep-last"
                          type="number"
                          min={1}
                          max={200}
                          step={1}
                          className="w-24"
                          value={keepLastDraft}
                          onChange={(e) => setKeepLastDraft(e.target.value)}
                          data-testid="input-backup-keep-last"
                        />
                        <span className="text-sm text-muted-foreground">
                          backups
                        </span>
                        <Button
                          variant="outline"
                          onClick={() => saveRetention.mutate(keepLastParsed)}
                          disabled={
                            saveRetention.isPending ||
                            !keepLastValid ||
                            keepLastParsed === serverKeepLast
                          }
                          data-testid="button-save-backup-retention"
                        >
                          {saveRetention.isPending ? (
                            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                          ) : null}
                          Save
                        </Button>
                      </div>
                      {!keepLastValid && keepLastDraft !== "" ? (
                        <p
                          className="w-full text-xs text-destructive"
                          data-testid="text-backup-keep-last-error"
                        >
                          Enter a whole number between 1 and 200.
                        </p>
                      ) : null}
                    </div>

                    <Separator />

                    <div className="space-y-1.5">
                      <div className="flex items-center gap-2">
                        <FolderClock className="h-4 w-4 text-muted-foreground" />
                        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                          Existing backups
                          {backupsData?.backupsDir ? (
                            <span className="ml-1 normal-case font-normal font-mono">
                              ({backupsData.backupsDir})
                            </span>
                          ) : null}
                        </p>
                      </div>
                      {backups.length === 0 ? (
                        <p
                          className="text-sm text-muted-foreground"
                          data-testid="text-no-backups"
                        >
                          No backups yet. Take your first one now — it only takes
                          a moment.
                        </p>
                      ) : (
                        <ul className="space-y-1" data-testid="list-local-backups">
                          {backups.map((b) => (
                            <li
                              key={b.name}
                              className="flex items-center justify-between gap-2 text-sm"
                              data-testid={`backup-row-${b.name}`}
                            >
                              <span className="truncate font-mono text-xs">
                                {b.name}
                              </span>
                              <span className="shrink-0 text-xs text-muted-foreground">
                                {new Date(b.createdAt).toLocaleString()} ·{" "}
                                {formatBytes(b.sizeBytes)}
                              </span>
                              <AlertDialog>
                                <AlertDialogTrigger asChild>
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    className="h-7 w-7 shrink-0 text-muted-foreground hover:text-destructive"
                                    disabled={deleteBackup.isPending}
                                    aria-label={`Delete backup ${b.name}`}
                                    data-testid={`button-delete-backup-${b.name}`}
                                  >
                                    <Trash2 className="h-4 w-4" />
                                  </Button>
                                </AlertDialogTrigger>
                                <AlertDialogContent>
                                  <AlertDialogHeader>
                                    <AlertDialogTitle>
                                      Delete this backup?
                                    </AlertDialogTitle>
                                    <AlertDialogDescription>
                                      {b.name === backups[0]?.name
                                        ? "This is your most recent backup. Deleting it means your newest snapshot is gone for good — "
                                        : "Deleting a backup permanently removes that snapshot — "}
                                      it can't be recovered afterwards. The live
                                      database is not affected.
                                    </AlertDialogDescription>
                                  </AlertDialogHeader>
                                  <AlertDialogFooter>
                                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                                    <AlertDialogAction
                                      className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                                      onClick={() => deleteBackup.mutate(b.name)}
                                      data-testid={`button-confirm-delete-backup-${b.name}`}
                                    >
                                      Delete backup
                                    </AlertDialogAction>
                                  </AlertDialogFooter>
                                </AlertDialogContent>
                              </AlertDialog>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <Separator />

                    <div className="space-y-1.5" data-testid="text-restore-instructions">
                      <Label>Restoring a backup</Label>
                      <p className="text-sm text-muted-foreground">
                        Restores replace the live database, so they can't run
                        from this screen while the app is up:
                      </p>
                      <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
                        <li>Stop the VizShift server (and any worker).</li>
                        <li>
                          In a terminal, run{" "}
                          <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">
                            npm run db:restore -- "&lt;backup folder&gt;" --yes
                          </code>{" "}
                          with the folder shown above.
                        </li>
                        <li>Start VizShift again.</li>
                      </ol>
                      <p className="text-xs text-muted-foreground">
                        The restore tool verifies the backup first and saves a
                        safety copy of the current database before replacing
                        anything.
                      </p>
                    </div>
                  </>
                )}
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-md bg-chart-4/10">
                  <Bell className="h-5 w-5 text-chart-4" />
                </div>
                <div>
                  <CardTitle className="text-lg">Notifications</CardTitle>
                  <CardDescription>
                    Configure alert and notification preferences
                  </CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="flex items-center justify-between">
                <div className="space-y-0.5">
                  <Label>Email notifications</Label>
                  <p className="text-sm text-muted-foreground">
                    Receive emails when conversions complete
                  </p>
                </div>
                <Switch data-testid="switch-email-notifications" />
              </div>
              <Separator />
              <div className="flex items-center justify-between">
                <div className="space-y-0.5">
                  <Label>Error alerts</Label>
                  <p className="text-sm text-muted-foreground">
                    Get notified when conversions fail
                  </p>
                </div>
                <Switch defaultChecked data-testid="switch-error-alerts" />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-md bg-accent/10">
                  <Shield className="h-5 w-5 text-accent" />
                </div>
                <div>
                  <CardTitle className="text-lg">Security & Compliance</CardTitle>
                  <CardDescription>
                    Live posture from the server — which controls are enforced and
                    what still needs operator action
                  </CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {loading ? (
                <div
                  className="flex items-center gap-2 text-sm text-muted-foreground"
                  data-testid="text-security-loading"
                >
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Checking security posture…
                </div>
              ) : security ? (
                <>
                  <div className="flex items-center justify-between">
                    <div className="space-y-0.5">
                      <Label>Overall posture</Label>
                      <p className="text-sm text-muted-foreground">
                        {security.status === "hardened"
                          ? "All probed controls are enforced."
                          : "One or more controls still need operator action."}
                      </p>
                    </div>
                    {security.status === "hardened" ? (
                      <Badge
                        className="bg-accent/10 text-accent"
                        data-testid="badge-security-posture"
                      >
                        <CheckCircle2 className="mr-1 h-3 w-3" />
                        Hardened
                      </Badge>
                    ) : (
                      <Badge
                        className="border-amber-500/20 bg-amber-500/10 text-amber-600 dark:text-amber-500"
                        data-testid="badge-security-posture"
                      >
                        <AlertTriangle className="mr-1 h-3 w-3" />
                        Operator action required
                      </Badge>
                    )}
                  </div>

                  {enforced.length > 0 && (
                    <>
                      <Separator />
                      <div className="space-y-1.5">
                        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                          Enforced
                        </p>
                        <ul className="space-y-1" data-testid="list-security-enforced">
                          {enforced.map((item) => (
                            <li
                              key={item.id}
                              className="flex items-center gap-2 text-sm"
                              data-testid={`security-enforced-${item.id}`}
                            >
                              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-accent" />
                              <span>{item.title}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </>
                  )}

                  {operatorPending.length > 0 && (
                    <>
                      <Separator />
                      <div className="space-y-1.5">
                        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                          Operator action pending
                        </p>
                        <ul className="space-y-1" data-testid="list-security-pending">
                          {operatorPending.map((item) => (
                            <li
                              key={item.id}
                              className="flex items-center gap-2 text-sm"
                              data-testid={`security-pending-${item.id}`}
                            >
                              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-500" />
                              <span>{item.title}</span>
                            </li>
                          ))}
                        </ul>
                        <p className="pt-1 text-xs text-muted-foreground">
                          See the{" "}
                          <a href="/go-live" className="underline">
                            Go-Live Cockpit
                          </a>{" "}
                          checklist for the steps to close these.
                        </p>
                      </div>
                    </>
                  )}
                </>
              ) : (
                <p
                  className="text-sm text-muted-foreground"
                  data-testid="text-security-unknown"
                >
                  Security posture is unavailable — the health probe couldn't be
                  reached.
                </p>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-lg">Platform Status</CardTitle>
              <CardDescription>
                Live health from <span className="font-mono text-xs">/api/health</span>
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {isError && (
                <p
                  className="text-sm text-muted-foreground"
                  data-testid="text-health-error"
                >
                  Couldn't reach the health endpoint. Statuses below are unknown.
                </p>
              )}
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Server className="h-4 w-4 text-primary" />
                  <span className="text-sm">Application</span>
                </div>
                <div data-testid="status-application">
                  <StatusBadge status={health?.status} loading={loading} />
                </div>
              </div>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Database className="h-4 w-4 text-primary" />
                  <span className="text-sm">Database</span>
                </div>
                <div data-testid="status-database">
                  <StatusBadge status={checks?.db?.status} loading={loading} />
                </div>
              </div>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Zap className="h-4 w-4 text-chart-4" />
                  <span className="text-sm">Storage</span>
                </div>
                <div data-testid="status-storage">
                  <StatusBadge status={checks?.storage?.status} loading={loading} />
                </div>
              </div>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Bot className="h-4 w-4 text-chart-2" />
                  <span className="text-sm">AI service</span>
                </div>
                <div data-testid="status-ai">
                  <StatusBadge status={checks?.ai?.status} loading={loading} />
                </div>
              </div>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Cpu className="h-4 w-4 text-chart-3" />
                  <span className="text-sm">Background workers</span>
                </div>
                <div data-testid="status-sidecars">
                  <StatusBadge status={checks?.sidecars?.status} loading={loading} />
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-lg">Version Info</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Platform</span>
                <span className="font-mono" data-testid="text-version">
                  {loading ? "…" : health?.version ? `v${health.version}` : "—"}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Node runtime</span>
                <span className="font-mono" data-testid="text-node-version">
                  {loading ? "…" : health?.node ?? "—"}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Environment</span>
                <span className="font-mono" data-testid="text-environment">
                  {loading ? "…" : checks?.security?.environment ?? "—"}
                </span>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
