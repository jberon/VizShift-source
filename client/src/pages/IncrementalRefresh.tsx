import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import {
  RefreshCw,
  Settings,
  Clock,
  Database,
  Calendar,
  CheckCircle,
  AlertTriangle,
} from "lucide-react";
import type { ConversionJob } from "@shared/schema";

interface RefreshConfig {
  id: string;
  dashboardId: string;
  dashboardName: string;
  enabled: boolean;
  refreshType: "full" | "incremental";
  dateColumn: string;
  retentionDays: number;
  refreshWindow: number;
  schedule: string;
  lastRefresh?: string;
  status: "active" | "paused" | "error";
}

const mockConfigs: RefreshConfig[] = [
  {
    id: "1",
    dashboardId: "job-1",
    dashboardName: "Patient Census Dashboard",
    enabled: true,
    refreshType: "incremental",
    dateColumn: "AdmissionDate",
    retentionDays: 365,
    refreshWindow: 7,
    schedule: "daily",
    lastRefresh: "2026-01-27T06:00:00",
    status: "active",
  },
  {
    id: "2",
    dashboardId: "job-2",
    dashboardName: "ED Wait Times Monitor",
    enabled: true,
    refreshType: "incremental",
    dateColumn: "VisitDate",
    retentionDays: 90,
    refreshWindow: 1,
    schedule: "hourly",
    lastRefresh: "2026-01-27T14:00:00",
    status: "active",
  },
  {
    id: "3",
    dashboardId: "job-3",
    dashboardName: "Revenue Cycle Analytics",
    enabled: false,
    refreshType: "full",
    dateColumn: "TransactionDate",
    retentionDays: 730,
    refreshWindow: 30,
    schedule: "weekly",
    status: "paused",
  },
];

export default function IncrementalRefresh() {
  const { toast } = useToast();
  const [configs, setConfigs] = useState(mockConfigs);
  const [isConfigOpen, setIsConfigOpen] = useState(false);
  const [selectedDashboard, setSelectedDashboard] = useState<string>("");
  const [newConfig, setNewConfig] = useState({
    refreshType: "incremental" as "full" | "incremental",
    dateColumn: "",
    retentionDays: 365,
    refreshWindow: 7,
    schedule: "daily",
  });

  const { data: jobs, isLoading } = useQuery<ConversionJob[]>({
    queryKey: ["/api/jobs"],
  });

  const completedJobs = jobs?.filter((j) => j.status === "completed") || [];
  const unconfiguredJobs = completedJobs.filter(
    (j) => !configs.some((c) => c.dashboardId === j.id)
  );

  const handleSaveConfig = () => {
    const job = jobs?.find((j) => j.id === selectedDashboard);
    if (!job) return;

    const config: RefreshConfig = {
      id: crypto.randomUUID(),
      dashboardId: job.id,
      dashboardName: job.name,
      enabled: true,
      ...newConfig,
      status: "active",
    };

    setConfigs((prev) => [...prev, config]);
    setIsConfigOpen(false);
    setSelectedDashboard("");
    setNewConfig({
      refreshType: "incremental",
      dateColumn: "",
      retentionDays: 365,
      refreshWindow: 7,
      schedule: "daily",
    });
    toast({ title: "Refresh configuration saved" });
  };

  const toggleConfig = (id: string) => {
    setConfigs((prev) =>
      prev.map((c) => (c.id === id ? { ...c, enabled: !c.enabled, status: c.enabled ? "paused" : "active" } : c))
    );
  };

  const activeConfigs = configs.filter((c) => c.enabled).length;
  const incrementalConfigs = configs.filter((c) => c.refreshType === "incremental").length;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-3xl font-bold tracking-tight">Incremental Refresh Configuration</h1>
            <Badge variant="outline" className="bg-amber-500/10 text-amber-600 border-amber-500/20">
              Demo Only
            </Badge>
          </div>
          <p className="text-muted-foreground">
            Configure Power BI incremental refresh policies for migrated dashboards (UI preview - not persisted)
          </p>
        </div>
        <Dialog open={isConfigOpen} onOpenChange={setIsConfigOpen}>
          <DialogTrigger asChild>
            <Button data-testid="button-add-config">
              <Settings className="mr-2 h-4 w-4" />
              Add Configuration
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Configure Incremental Refresh</DialogTitle>
            </DialogHeader>
            <div className="space-y-4 py-4">
              <div className="space-y-2">
                <Label>Dashboard</Label>
                <Select value={selectedDashboard} onValueChange={setSelectedDashboard}>
                  <SelectTrigger data-testid="select-dashboard">
                    <SelectValue placeholder="Select a dashboard" />
                  </SelectTrigger>
                  <SelectContent>
                    {unconfiguredJobs.map((job) => (
                      <SelectItem key={job.id} value={job.id}>{job.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Refresh Type</Label>
                <Select
                  value={newConfig.refreshType}
                  onValueChange={(v: "full" | "incremental") => setNewConfig({ ...newConfig, refreshType: v })}
                >
                  <SelectTrigger data-testid="select-refresh-type">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="incremental">Incremental Refresh</SelectItem>
                    <SelectItem value="full">Full Refresh</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {newConfig.refreshType === "incremental" && (
                <>
                  <div className="space-y-2">
                    <Label>Date/Time Column</Label>
                    <Input
                      placeholder="e.g., CreatedDate, ModifiedDate"
                      value={newConfig.dateColumn}
                      onChange={(e) => setNewConfig({ ...newConfig, dateColumn: e.target.value })}
                      data-testid="input-date-column"
                    />
                    <p className="text-xs text-muted-foreground">
                      The datetime column used to detect new/updated rows
                    </p>
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label>Retention (days)</Label>
                      <Input
                        type="number"
                        value={newConfig.retentionDays}
                        onChange={(e) => setNewConfig({ ...newConfig, retentionDays: parseInt(e.target.value) })}
                        data-testid="input-retention"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>Refresh Window (days)</Label>
                      <Input
                        type="number"
                        value={newConfig.refreshWindow}
                        onChange={(e) => setNewConfig({ ...newConfig, refreshWindow: parseInt(e.target.value) })}
                        data-testid="input-refresh-window"
                      />
                    </div>
                  </div>
                </>
              )}
              <div className="space-y-2">
                <Label>Schedule</Label>
                <Select
                  value={newConfig.schedule}
                  onValueChange={(v) => setNewConfig({ ...newConfig, schedule: v })}
                >
                  <SelectTrigger data-testid="select-schedule">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="hourly">Hourly</SelectItem>
                    <SelectItem value="daily">Daily</SelectItem>
                    <SelectItem value="weekly">Weekly</SelectItem>
                    <SelectItem value="monthly">Monthly</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setIsConfigOpen(false)}>Cancel</Button>
              <Button
                onClick={handleSaveConfig}
                disabled={!selectedDashboard || (newConfig.refreshType === "incremental" && !newConfig.dateColumn)}
                data-testid="button-save-config"
              >
                Save Configuration
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>

      <div className="grid gap-4 md:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">Configured</CardTitle>
            <Settings className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-total-configs">{configs.length}</div>
            <p className="text-xs text-muted-foreground">dashboards</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">Active</CardTitle>
            <RefreshCw className="h-4 w-4 text-green-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-active-configs">{activeConfigs}</div>
            <p className="text-xs text-muted-foreground">refreshing</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">Incremental</CardTitle>
            <Database className="h-4 w-4 text-blue-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-incremental-configs">{incrementalConfigs}</div>
            <p className="text-xs text-muted-foreground">optimized</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">Unconfigured</CardTitle>
            <AlertTriangle className="h-4 w-4 text-yellow-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-unconfigured">{unconfiguredJobs.length}</div>
            <p className="text-xs text-muted-foreground">need setup</p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Refresh Configurations</CardTitle>
          <CardDescription>
            Manage incremental refresh policies for Power BI datasets
          </CardDescription>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="space-y-4">
              {[1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-16 w-full" />
              ))}
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Dashboard</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Date Column</TableHead>
                  <TableHead>Retention</TableHead>
                  <TableHead>Schedule</TableHead>
                  <TableHead>Last Refresh</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {configs.map((config) => (
                  <TableRow key={config.id} data-testid={`row-config-${config.id}`}>
                    <TableCell className="font-medium">{config.dashboardName}</TableCell>
                    <TableCell>
                      <Badge variant={config.refreshType === "incremental" ? "default" : "secondary"}>
                        {config.refreshType}
                      </Badge>
                    </TableCell>
                    <TableCell className="font-mono text-sm">
                      {config.dateColumn || "-"}
                    </TableCell>
                    <TableCell>{config.retentionDays} days</TableCell>
                    <TableCell className="capitalize">{config.schedule}</TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {config.lastRefresh
                        ? new Date(config.lastRefresh).toLocaleString()
                        : "Never"}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={config.status === "active" ? "default" : config.status === "error" ? "destructive" : "secondary"}
                        className={config.status === "active" ? "bg-green-500/10 text-green-600" : ""}
                      >
                        {config.status === "active" && <CheckCircle className="mr-1 h-3 w-3" />}
                        {config.status}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <Switch
                        checked={config.enabled}
                        onCheckedChange={() => toggleConfig(config.id)}
                        data-testid={`switch-config-${config.id}`}
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
