import { useState, useEffect } from "react";
import { useMutation } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import type { SlaSummaryResult } from "@shared/analytics";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ScrollArea } from "@/components/ui/scroll-area";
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
import {
  Shield,
  TrendingUp,
  TrendingDown,
  Clock,
  AlertTriangle,
  CheckCircle,
  XCircle,
  RefreshCw,
  Download,
  Calendar,
  Activity,
  Zap,
  Users,
  Target,
  AlertCircle,
  FileText,
  Timer,
  Server,
  Bell,
  ArrowUpRight,
  ArrowDownRight,
  Minus,
} from "lucide-react";
import { useDemoMode } from "@/contexts/DemoModeContext";
import { exportToHTML } from "@/lib/exportUtils";

interface SlaMetric {
  id: string;
  name: string;
  target: number;
  actual: number;
  unit: string;
  status: "healthy" | "warning" | "critical";
  trend: "up" | "down" | "stable";
  lastUpdated: string;
}

interface RefreshSla {
  id: string;
  datasetName: string;
  scheduledTime: string;
  actualDuration: number;
  targetDuration: number;
  status: "success" | "warning" | "failed";
  successRate: number;
  lastRefresh: string;
}

interface PerformanceSla {
  id: string;
  metric: string;
  target: number;
  current: number;
  peak: number;
  unit: string;
  status: "healthy" | "warning" | "critical";
}

interface Incident {
  id: string;
  title: string;
  severity: "critical" | "high" | "medium" | "low";
  status: "open" | "investigating" | "resolved" | "closed";
  slaBreached: string;
  detectedAt: string;
  resolvedAt: string | null;
  assignee: string;
  rootCause: string | null;
}

const generateDemoData = () => {
  const slaMetrics: SlaMetric[] = [
    { id: "1", name: "System Uptime", target: 99.9, actual: 99.95, unit: "%", status: "healthy", trend: "up", lastUpdated: "5 min ago" },
    { id: "2", name: "Response Time (P95)", target: 2000, actual: 1850, unit: "ms", status: "healthy", trend: "stable", lastUpdated: "5 min ago" },
    { id: "3", name: "Error Rate", target: 0.1, actual: 0.08, unit: "%", status: "healthy", trend: "down", lastUpdated: "5 min ago" },
    { id: "4", name: "Data Freshness", target: 60, actual: 45, unit: "min", status: "healthy", trend: "stable", lastUpdated: "10 min ago" },
    { id: "5", name: "Query Timeout Rate", target: 0.5, actual: 0.85, unit: "%", status: "warning", trend: "up", lastUpdated: "5 min ago" },
    { id: "6", name: "API Availability", target: 99.5, actual: 99.7, unit: "%", status: "healthy", trend: "stable", lastUpdated: "2 min ago" },
    { id: "7", name: "Report Generation Time", target: 30, actual: 38, unit: "sec", status: "warning", trend: "up", lastUpdated: "15 min ago" },
    { id: "8", name: "Cache Hit Rate", target: 85, actual: 92, unit: "%", status: "healthy", trend: "up", lastUpdated: "5 min ago" },
  ];

  const refreshSlas: RefreshSla[] = [
    { id: "1", datasetName: "Sales Executive Dashboard", scheduledTime: "06:00 AM", actualDuration: 12, targetDuration: 15, status: "success", successRate: 99.2, lastRefresh: "Today 06:12 AM" },
    { id: "2", datasetName: "Finance Monthly Report", scheduledTime: "07:00 AM", actualDuration: 28, targetDuration: 30, status: "success", successRate: 98.5, lastRefresh: "Today 07:28 AM" },
    { id: "3", datasetName: "HR Analytics Portal", scheduledTime: "05:30 AM", actualDuration: 8, targetDuration: 10, status: "success", successRate: 100, lastRefresh: "Today 05:38 AM" },
    { id: "4", datasetName: "Operations KPI Tracker", scheduledTime: "08:00 AM", actualDuration: 45, targetDuration: 25, status: "warning", successRate: 85.3, lastRefresh: "Today 08:45 AM" },
    { id: "5", datasetName: "Marketing Campaign Metrics", scheduledTime: "04:00 AM", actualDuration: 0, targetDuration: 20, status: "failed", successRate: 78.2, lastRefresh: "Failed - Today 04:15 AM" },
    { id: "6", datasetName: "Supply Chain Dashboard", scheduledTime: "09:00 AM", actualDuration: 18, targetDuration: 20, status: "success", successRate: 96.8, lastRefresh: "Today 09:18 AM" },
  ];

  const performanceSlas: PerformanceSla[] = [
    { id: "1", metric: "Query Execution Time", target: 3000, current: 2450, peak: 4200, unit: "ms", status: "healthy" },
    { id: "2", metric: "Dashboard Render Time", target: 5000, current: 4800, peak: 7500, unit: "ms", status: "warning" },
    { id: "3", metric: "Concurrent Users", target: 500, current: 342, peak: 485, unit: "users", status: "healthy" },
    { id: "4", metric: "Memory Utilization", target: 80, current: 65, peak: 78, unit: "%", status: "healthy" },
    { id: "5", metric: "CPU Utilization", target: 75, current: 58, peak: 72, unit: "%", status: "healthy" },
    { id: "6", metric: "Data Transfer Rate", target: 100, current: 85, peak: 125, unit: "MB/s", status: "critical" },
    { id: "7", metric: "Connection Pool Usage", target: 90, current: 72, peak: 88, unit: "%", status: "healthy" },
    { id: "8", metric: "Cache Response Time", target: 50, current: 35, peak: 65, unit: "ms", status: "healthy" },
  ];

  const incidents: Incident[] = [
    { id: "1", title: "Marketing Dataset Refresh Failure", severity: "high", status: "investigating", slaBreached: "Data Freshness SLA", detectedAt: "2026-01-29 04:15 AM", resolvedAt: null, assignee: "John Smith", rootCause: null },
    { id: "2", title: "Elevated Query Response Times", severity: "medium", status: "resolved", slaBreached: "Response Time SLA", detectedAt: "2026-01-28 02:30 PM", resolvedAt: "2026-01-28 03:45 PM", assignee: "Sarah Johnson", rootCause: "Database index optimization needed" },
    { id: "3", title: "Report Generation Timeout", severity: "medium", status: "open", slaBreached: "Report Generation SLA", detectedAt: "2026-01-29 08:20 AM", resolvedAt: null, assignee: "Mike Wilson", rootCause: null },
    { id: "4", title: "API Gateway Latency Spike", severity: "critical", status: "closed", slaBreached: "API Availability SLA", detectedAt: "2026-01-27 11:00 AM", resolvedAt: "2026-01-27 11:45 AM", assignee: "Emily Davis", rootCause: "CDN configuration issue" },
    { id: "5", title: "Cache Hit Rate Degradation", severity: "low", status: "closed", slaBreached: "Cache Hit Rate SLA", detectedAt: "2026-01-26 09:00 AM", resolvedAt: "2026-01-26 10:30 AM", assignee: "Chris Brown", rootCause: "Cache invalidation policy updated" },
  ];

  const overviewStats = {
    healthySlas: 6,
    warningSlas: 2,
    criticalSlas: 0,
    totalSlas: 8,
    uptimePercent: 99.95,
    avgResponseTime: 1850,
    activeIncidents: 2,
    resolvedToday: 1,
  };

  return {
    slaMetrics,
    refreshSlas,
    performanceSlas,
    incidents,
    overviewStats,
  };
};

function getStatusBadge(status: "healthy" | "warning" | "critical" | "success" | "failed") {
  switch (status) {
    case "healthy":
    case "success":
      return <Badge className="bg-green-500/10 text-green-600 border-green-200"><CheckCircle className="w-3 h-3 mr-1" />Healthy</Badge>;
    case "warning":
      return <Badge className="bg-amber-500/10 text-amber-600 border-amber-200"><AlertTriangle className="w-3 h-3 mr-1" />Warning</Badge>;
    case "critical":
    case "failed":
      return <Badge className="bg-red-500/10 text-red-600 border-red-200"><XCircle className="w-3 h-3 mr-1" />Critical</Badge>;
    default:
      return <Badge variant="secondary">{status}</Badge>;
  }
}

function getSeverityBadge(severity: "critical" | "high" | "medium" | "low") {
  switch (severity) {
    case "critical":
      return <Badge variant="destructive">Critical</Badge>;
    case "high":
      return <Badge className="bg-orange-500 text-white">High</Badge>;
    case "medium":
      return <Badge className="bg-amber-500 text-white">Medium</Badge>;
    case "low":
      return <Badge variant="secondary">Low</Badge>;
  }
}

function getIncidentStatusBadge(status: "open" | "investigating" | "resolved" | "closed") {
  switch (status) {
    case "open":
      return <Badge className="bg-red-500/10 text-red-600">Open</Badge>;
    case "investigating":
      return <Badge className="bg-amber-500/10 text-amber-600">Investigating</Badge>;
    case "resolved":
      return <Badge className="bg-green-500/10 text-green-600">Resolved</Badge>;
    case "closed":
      return <Badge variant="secondary">Closed</Badge>;
  }
}

function getTrendIcon(trend: "up" | "down" | "stable") {
  switch (trend) {
    case "up":
      return <ArrowUpRight className="w-4 h-4 text-green-600" />;
    case "down":
      return <ArrowDownRight className="w-4 h-4 text-red-600" />;
    case "stable":
      return <Minus className="w-4 h-4 text-muted-foreground" />;
  }
}

function getRefreshStatusBadge(status: "success" | "warning" | "failed") {
  switch (status) {
    case "success":
      return <Badge className="bg-green-500/10 text-green-600"><CheckCircle className="w-3 h-3 mr-1" />Success</Badge>;
    case "warning":
      return <Badge className="bg-amber-500/10 text-amber-600"><AlertTriangle className="w-3 h-3 mr-1" />Slow</Badge>;
    case "failed":
      return <Badge className="bg-red-500/10 text-red-600"><XCircle className="w-3 h-3 mr-1" />Failed</Badge>;
  }
}

export default function SlaMonitoringDashboard() {
  const { isDemoMode } = useDemoMode();
  const [selectedTab, setSelectedTab] = useState("overview");
  const [dateRange, setDateRange] = useState("24h");
  const [serverSummary, setServerSummary] = useState<SlaSummaryResult | null>(null);

  const demoData = generateDemoData();

  const summaryMutation = useMutation<SlaSummaryResult, Error, void>({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/analytics/sla-summary", {
        slaMetrics: demoData.slaMetrics.map((m) => ({ id: m.id, name: m.name, status: m.status })),
        refreshSlas: demoData.refreshSlas.map((r) => ({ id: r.id, datasetName: r.datasetName, status: r.status, successRate: r.successRate })),
        incidents: demoData.incidents.map((i) => ({ id: i.id, severity: i.severity, status: i.status, detectedAt: i.detectedAt, resolvedAt: i.resolvedAt })),
      });
      return (await res.json()) as SlaSummaryResult;
    },
    onSuccess: (data) => setServerSummary(data),
  });

  useEffect(() => {
    if (isDemoMode) {
      summaryMutation.mutate();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDemoMode]);

  const handleExportReport = () => {
    if (!demoData) return;

    const content = `
      <div style="font-family: Arial, sans-serif; max-width: 1200px; margin: 0 auto; padding: 40px;">
        <h1 style="color: #1e40af; border-bottom: 3px solid #3b82f6; padding-bottom: 10px;">SLA Monitoring Report</h1>
        <p style="color: #666;">Generated on ${new Date().toLocaleDateString()}</p>
        
        <div style="display: grid; grid-template-columns: repeat(4, 1fr); gap: 20px; margin: 30px 0;">
          <div style="background: #eff6ff; padding: 20px; border-radius: 8px; text-align: center;">
            <div style="font-size: 36px; font-weight: bold; color: #22c55e;">${demoData.overviewStats.healthySlas}</div>
            <div style="color: #666;">Healthy SLAs</div>
          </div>
          <div style="background: #fef3c7; padding: 20px; border-radius: 8px; text-align: center;">
            <div style="font-size: 36px; font-weight: bold; color: #f59e0b;">${demoData.overviewStats.warningSlas}</div>
            <div style="color: #666;">Warning SLAs</div>
          </div>
          <div style="background: #fee2e2; padding: 20px; border-radius: 8px; text-align: center;">
            <div style="font-size: 36px; font-weight: bold; color: #ef4444;">${demoData.overviewStats.criticalSlas}</div>
            <div style="color: #666;">Critical SLAs</div>
          </div>
          <div style="background: #eff6ff; padding: 20px; border-radius: 8px; text-align: center;">
            <div style="font-size: 36px; font-weight: bold; color: #3b82f6;">${demoData.overviewStats.uptimePercent}%</div>
            <div style="color: #666;">System Uptime</div>
          </div>
        </div>

        <h2 style="color: #1e40af; margin-top: 40px;">SLA Metrics</h2>
        <table style="width: 100%; border-collapse: collapse; margin: 20px 0;">
          <thead>
            <tr style="background: #eff6ff;">
              <th style="padding: 12px; text-align: left;">Metric</th>
              <th style="padding: 12px; text-align: right;">Target</th>
              <th style="padding: 12px; text-align: right;">Actual</th>
              <th style="padding: 12px; text-align: right;">Status</th>
            </tr>
          </thead>
          <tbody>
            ${demoData.slaMetrics.map(m => `
              <tr style="border-bottom: 1px solid #e2e8f0;">
                <td style="padding: 12px;">${m.name}</td>
                <td style="padding: 12px; text-align: right;">${m.target} ${m.unit}</td>
                <td style="padding: 12px; text-align: right;">${m.actual} ${m.unit}</td>
                <td style="padding: 12px; text-align: right; color: ${m.status === 'healthy' ? '#22c55e' : m.status === 'warning' ? '#f59e0b' : '#ef4444'};">${m.status.toUpperCase()}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>

        <h2 style="color: #1e40af; margin-top: 40px;">Active Incidents</h2>
        <table style="width: 100%; border-collapse: collapse; margin: 20px 0;">
          <thead>
            <tr style="background: #eff6ff;">
              <th style="padding: 12px; text-align: left;">Title</th>
              <th style="padding: 12px; text-align: left;">Severity</th>
              <th style="padding: 12px; text-align: left;">Status</th>
              <th style="padding: 12px; text-align: left;">Assignee</th>
            </tr>
          </thead>
          <tbody>
            ${demoData.incidents.filter(i => i.status !== 'closed').map(i => `
              <tr style="border-bottom: 1px solid #e2e8f0;">
                <td style="padding: 12px;">${i.title}</td>
                <td style="padding: 12px;">${i.severity.toUpperCase()}</td>
                <td style="padding: 12px;">${i.status.toUpperCase()}</td>
                <td style="padding: 12px;">${i.assignee}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>

        <p style="margin-top: 40px; color: #666; font-size: 12px;">
          This report was generated automatically. SLA metrics are monitored in real-time.
        </p>
      </div>
    `;

    exportToHTML(content, `sla-monitoring-report-${new Date().toISOString().split("T")[0]}.html`);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <Shield className="h-6 w-6 text-blue-500" />
          <h1 className="text-2xl font-bold" data-testid="text-page-title">SLA Monitoring Dashboard</h1>
        </div>
        <p className="text-muted-foreground">
          Monitor service level agreements during and after migration
        </p>
      </div>

      {!isDemoMode || !demoData ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12">
            <Shield className="h-12 w-12 text-muted-foreground mb-4" />
            <h3 className="text-lg font-medium mb-2">No SLA Data Yet</h3>
            <p className="text-muted-foreground text-center max-w-md">
              SLA monitoring and incident data will appear here once VizShift is connected to your environment.
            </p>
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <Select value={dateRange} onValueChange={setDateRange}>
              <SelectTrigger className="w-[150px]" data-testid="select-date-range">
                <Calendar className="h-4 w-4 mr-2" />
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="1h">Last Hour</SelectItem>
                <SelectItem value="24h">Last 24 Hours</SelectItem>
                <SelectItem value="7d">Last 7 Days</SelectItem>
                <SelectItem value="30d">Last 30 Days</SelectItem>
              </SelectContent>
            </Select>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" data-testid="button-refresh">
                <RefreshCw className="h-4 w-4 mr-2" />
                Refresh
              </Button>
              <Button variant="outline" onClick={handleExportReport} data-testid="button-export-report">
                <Download className="h-4 w-4 mr-2" />
                Export Report
              </Button>
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
            <Card className="bg-gradient-to-br from-blue-500/10 to-blue-500/5">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <CheckCircle className="h-4 w-4 text-green-600" />
                  Healthy SLAs
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="flex items-baseline gap-1">
                  <span className="text-3xl font-bold text-green-600" data-testid="text-healthy-slas">{demoData.overviewStats.healthySlas}</span>
                  <span className="text-muted-foreground">/ {demoData.overviewStats.totalSlas}</span>
                </div>
                <p className="text-xs text-muted-foreground mt-1">Meeting targets</p>
              </CardContent>
            </Card>

            <Card className="bg-gradient-to-br from-amber-500/10 to-amber-500/5">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 text-amber-600" />
                  Warning SLAs
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="flex items-baseline gap-1">
                  <span className="text-3xl font-bold text-amber-600" data-testid="text-warning-slas">{demoData.overviewStats.warningSlas}</span>
                </div>
                <p className="text-xs text-muted-foreground mt-1">Approaching threshold</p>
              </CardContent>
            </Card>

            <Card className="bg-gradient-to-br from-blue-500/10 to-blue-500/5">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <Activity className="h-4 w-4 text-blue-600" />
                  System Uptime
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="flex items-baseline gap-1">
                  <span className="text-3xl font-bold text-blue-600" data-testid="text-uptime">{demoData.overviewStats.uptimePercent}%</span>
                </div>
                <p className="text-xs text-muted-foreground mt-1">Target: 99.9%</p>
              </CardContent>
            </Card>

            <Card className="bg-gradient-to-br from-blue-500/10 to-blue-500/5">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <Bell className="h-4 w-4 text-blue-600" />
                  Active Incidents
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="flex items-baseline gap-1">
                  <span className="text-3xl font-bold text-blue-600" data-testid="text-active-incidents">{demoData.overviewStats.activeIncidents}</span>
                </div>
                <p className="text-xs text-muted-foreground mt-1">{demoData.overviewStats.resolvedToday} resolved today</p>
              </CardContent>
            </Card>
          </div>

          <Tabs value={selectedTab} onValueChange={setSelectedTab}>
            <TabsList>
              <TabsTrigger value="overview" data-testid="tab-overview">SLA Overview</TabsTrigger>
              <TabsTrigger value="refresh" data-testid="tab-refresh">Report Refresh SLAs</TabsTrigger>
              <TabsTrigger value="performance" data-testid="tab-performance">Performance SLAs</TabsTrigger>
              <TabsTrigger value="incidents" data-testid="tab-incidents">Incident Management</TabsTrigger>
            </TabsList>

            <TabsContent value="overview" className="space-y-4">
              <div className="grid gap-4 md:grid-cols-2">
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <Target className="h-5 w-5 text-blue-500" />
                      SLA Status Overview
                    </CardTitle>
                    <CardDescription>Current status of all monitored SLAs</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="space-y-4">
                      <div className="flex items-center justify-between p-3 rounded-lg bg-green-500/10">
                        <div className="flex items-center gap-3">
                          <CheckCircle className="h-5 w-5 text-green-600" />
                          <span className="font-medium">Healthy</span>
                        </div>
                        <span className="text-2xl font-bold text-green-600">{demoData.overviewStats.healthySlas}</span>
                      </div>
                      <div className="flex items-center justify-between p-3 rounded-lg bg-amber-500/10">
                        <div className="flex items-center gap-3">
                          <AlertTriangle className="h-5 w-5 text-amber-600" />
                          <span className="font-medium">Warning</span>
                        </div>
                        <span className="text-2xl font-bold text-amber-600">{demoData.overviewStats.warningSlas}</span>
                      </div>
                      <div className="flex items-center justify-between p-3 rounded-lg bg-red-500/10">
                        <div className="flex items-center gap-3">
                          <XCircle className="h-5 w-5 text-red-600" />
                          <span className="font-medium">Critical</span>
                        </div>
                        <span className="text-2xl font-bold text-red-600">{demoData.overviewStats.criticalSlas}</span>
                      </div>
                    </div>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <AlertCircle className="h-5 w-5 text-blue-500" />
                      Alert Thresholds
                    </CardTitle>
                    <CardDescription>Configured alert thresholds for SLAs</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="space-y-3">
                      <div className="flex items-center justify-between py-2 border-b">
                        <span className="text-sm">Uptime Warning</span>
                        <Badge variant="outline">&lt; 99.5%</Badge>
                      </div>
                      <div className="flex items-center justify-between py-2 border-b">
                        <span className="text-sm">Uptime Critical</span>
                        <Badge variant="outline">&lt; 99.0%</Badge>
                      </div>
                      <div className="flex items-center justify-between py-2 border-b">
                        <span className="text-sm">Response Time Warning</span>
                        <Badge variant="outline">&gt; 2500ms</Badge>
                      </div>
                      <div className="flex items-center justify-between py-2 border-b">
                        <span className="text-sm">Response Time Critical</span>
                        <Badge variant="outline">&gt; 5000ms</Badge>
                      </div>
                      <div className="flex items-center justify-between py-2">
                        <span className="text-sm">Error Rate Critical</span>
                        <Badge variant="outline">&gt; 1%</Badge>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </div>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Activity className="h-5 w-5 text-blue-500" />
                    SLA Metrics
                  </CardTitle>
                  <CardDescription>Target vs Actual comparison with trend indicators</CardDescription>
                </CardHeader>
                <CardContent>
                  <ScrollArea className="h-[400px]">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Metric</TableHead>
                          <TableHead className="text-right">Target</TableHead>
                          <TableHead className="text-right">Actual</TableHead>
                          <TableHead className="text-center">Status</TableHead>
                          <TableHead className="text-center">Trend</TableHead>
                          <TableHead className="text-right">Last Updated</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {demoData.slaMetrics.map((metric) => (
                          <TableRow key={metric.id} data-testid={`row-metric-${metric.id}`}>
                            <TableCell className="font-medium">{metric.name}</TableCell>
                            <TableCell className="text-right">{metric.target} {metric.unit}</TableCell>
                            <TableCell className="text-right">{metric.actual} {metric.unit}</TableCell>
                            <TableCell className="text-center">{getStatusBadge(metric.status)}</TableCell>
                            <TableCell className="text-center">{getTrendIcon(metric.trend)}</TableCell>
                            <TableCell className="text-right text-muted-foreground text-sm">{metric.lastUpdated}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </ScrollArea>
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="refresh" className="space-y-4">
              <div className="grid gap-4 md:grid-cols-3">
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm font-medium">Successful Refreshes</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="text-3xl font-bold text-green-600" data-testid="text-successful-refreshes">
                      {demoData.refreshSlas.filter(r => r.status === 'success').length}
                    </div>
                    <p className="text-xs text-muted-foreground">Last 24 hours</p>
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm font-medium">Slow Refreshes</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="text-3xl font-bold text-amber-600" data-testid="text-slow-refreshes">
                      {demoData.refreshSlas.filter(r => r.status === 'warning').length}
                    </div>
                    <p className="text-xs text-muted-foreground">Exceeded target duration</p>
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm font-medium">Failed Refreshes</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="text-3xl font-bold text-red-600" data-testid="text-failed-refreshes">
                      {demoData.refreshSlas.filter(r => r.status === 'failed').length}
                    </div>
                    <p className="text-xs text-muted-foreground">Require attention</p>
                  </CardContent>
                </Card>
              </div>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <RefreshCw className="h-5 w-5 text-blue-500" />
                    Dataset Refresh SLAs
                  </CardTitle>
                  <CardDescription>Monitor refresh duration and success rates</CardDescription>
                </CardHeader>
                <CardContent>
                  <ScrollArea className="h-[400px]">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Dataset</TableHead>
                          <TableHead>Scheduled</TableHead>
                          <TableHead className="text-right">Target</TableHead>
                          <TableHead className="text-right">Actual</TableHead>
                          <TableHead className="text-center">Status</TableHead>
                          <TableHead className="text-right">Success Rate</TableHead>
                          <TableHead>Last Refresh</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {demoData.refreshSlas.map((refresh) => (
                          <TableRow key={refresh.id} data-testid={`row-refresh-${refresh.id}`}>
                            <TableCell className="font-medium">{refresh.datasetName}</TableCell>
                            <TableCell>{refresh.scheduledTime}</TableCell>
                            <TableCell className="text-right">{refresh.targetDuration} min</TableCell>
                            <TableCell className="text-right">
                              {refresh.status === 'failed' ? '-' : `${refresh.actualDuration} min`}
                            </TableCell>
                            <TableCell className="text-center">{getRefreshStatusBadge(refresh.status)}</TableCell>
                            <TableCell className="text-right">
                              <div className="flex items-center justify-end gap-2">
                                <Progress value={refresh.successRate} className="w-16 h-2" />
                                <span className="text-sm">{refresh.successRate}%</span>
                              </div>
                            </TableCell>
                            <TableCell className="text-sm text-muted-foreground">{refresh.lastRefresh}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </ScrollArea>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <AlertTriangle className="h-5 w-5 text-amber-500" />
                    Failure Alerts
                  </CardTitle>
                  <CardDescription>Recent refresh failures requiring attention</CardDescription>
                </CardHeader>
                <CardContent>
                  {demoData.refreshSlas.filter(r => r.status === 'failed').length > 0 ? (
                    <div className="space-y-3">
                      {demoData.refreshSlas.filter(r => r.status === 'failed').map((refresh) => (
                        <div key={refresh.id} className="flex items-center justify-between p-3 rounded-lg border border-red-200 bg-red-500/5" data-testid={`alert-refresh-${refresh.id}`}>
                          <div className="flex items-center gap-3">
                            <XCircle className="h-5 w-5 text-red-600" />
                            <div>
                              <p className="font-medium">{refresh.datasetName}</p>
                              <p className="text-sm text-muted-foreground">{refresh.lastRefresh}</p>
                            </div>
                          </div>
                          <Button size="sm" variant="outline" data-testid={`button-investigate-${refresh.id}`}>
                            Investigate
                          </Button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-center text-muted-foreground py-4">No recent failures</p>
                  )}
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="performance" className="space-y-4">
              <div className="grid gap-4 md:grid-cols-4">
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm font-medium flex items-center gap-2">
                      <Zap className="h-4 w-4 text-blue-500" />
                      Avg Query Time
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="text-2xl font-bold" data-testid="text-avg-query-time">2,450ms</div>
                    <p className="text-xs text-muted-foreground">Target: 3,000ms</p>
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm font-medium flex items-center gap-2">
                      <Clock className="h-4 w-4 text-blue-500" />
                      Avg Render Time
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="text-2xl font-bold" data-testid="text-avg-render-time">4,800ms</div>
                    <p className="text-xs text-muted-foreground">Target: 5,000ms</p>
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm font-medium flex items-center gap-2">
                      <Users className="h-4 w-4 text-blue-500" />
                      Current Users
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="text-2xl font-bold" data-testid="text-current-users">342</div>
                    <p className="text-xs text-muted-foreground">Capacity: 500</p>
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm font-medium flex items-center gap-2">
                      <Server className="h-4 w-4 text-blue-500" />
                      Peak Load
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="text-2xl font-bold" data-testid="text-peak-load">485</div>
                    <p className="text-xs text-muted-foreground">Today's peak</p>
                  </CardContent>
                </Card>
              </div>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Timer className="h-5 w-5 text-blue-500" />
                    Performance SLA Metrics
                  </CardTitle>
                  <CardDescription>Query performance and capacity metrics</CardDescription>
                </CardHeader>
                <CardContent>
                  <ScrollArea className="h-[350px]">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Metric</TableHead>
                          <TableHead className="text-right">Target</TableHead>
                          <TableHead className="text-right">Current</TableHead>
                          <TableHead className="text-right">Peak</TableHead>
                          <TableHead className="text-center">Status</TableHead>
                          <TableHead className="w-[150px]">Utilization</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {demoData.performanceSlas.map((sla) => (
                          <TableRow key={sla.id} data-testid={`row-performance-${sla.id}`}>
                            <TableCell className="font-medium">{sla.metric}</TableCell>
                            <TableCell className="text-right">{sla.target} {sla.unit}</TableCell>
                            <TableCell className="text-right">{sla.current} {sla.unit}</TableCell>
                            <TableCell className="text-right text-muted-foreground">{sla.peak} {sla.unit}</TableCell>
                            <TableCell className="text-center">{getStatusBadge(sla.status)}</TableCell>
                            <TableCell>
                              <Progress 
                                value={(sla.current / sla.target) * 100} 
                                className="h-2" 
                              />
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </ScrollArea>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <AlertTriangle className="h-5 w-5 text-amber-500" />
                    Degradation Alerts
                  </CardTitle>
                  <CardDescription>Performance degradation notifications</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="space-y-3">
                    {demoData.performanceSlas.filter(p => p.status !== 'healthy').map((sla) => (
                      <div key={sla.id} className={`flex items-center justify-between p-3 rounded-lg border ${sla.status === 'critical' ? 'border-red-200 bg-red-500/5' : 'border-amber-200 bg-amber-500/5'}`} data-testid={`alert-performance-${sla.id}`}>
                        <div className="flex items-center gap-3">
                          {sla.status === 'critical' ? (
                            <XCircle className="h-5 w-5 text-red-600" />
                          ) : (
                            <AlertTriangle className="h-5 w-5 text-amber-600" />
                          )}
                          <div>
                            <p className="font-medium">{sla.metric}</p>
                            <p className="text-sm text-muted-foreground">
                              Current: {sla.current} {sla.unit} (Target: {sla.target} {sla.unit})
                            </p>
                          </div>
                        </div>
                        {getStatusBadge(sla.status)}
                      </div>
                    ))}
                    {demoData.performanceSlas.filter(p => p.status !== 'healthy').length === 0 && (
                      <p className="text-center text-muted-foreground py-4">No performance degradation detected</p>
                    )}
                  </div>
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="incidents" className="space-y-4">
              <div className="grid gap-4 md:grid-cols-4">
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm font-medium">Open Incidents</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="text-3xl font-bold text-red-600" data-testid="text-open-incidents">
                      {demoData.incidents.filter(i => i.status === 'open').length}
                    </div>
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm font-medium">Investigating</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="text-3xl font-bold text-amber-600" data-testid="text-investigating-incidents">
                      {demoData.incidents.filter(i => i.status === 'investigating').length}
                    </div>
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm font-medium">Resolved Today</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="text-3xl font-bold text-green-600" data-testid="text-resolved-incidents">
                      {demoData.incidents.filter(i => i.status === 'resolved').length}
                    </div>
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm font-medium">Closed</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="text-3xl font-bold text-muted-foreground" data-testid="text-closed-incidents">
                      {demoData.incidents.filter(i => i.status === 'closed').length}
                    </div>
                  </CardContent>
                </Card>
              </div>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <FileText className="h-5 w-5 text-blue-500" />
                    SLA Breach Log
                  </CardTitle>
                  <CardDescription>All incidents with SLA breaches</CardDescription>
                </CardHeader>
                <CardContent>
                  <ScrollArea className="h-[300px]">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Incident</TableHead>
                          <TableHead>Severity</TableHead>
                          <TableHead>SLA Breached</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead>Assignee</TableHead>
                          <TableHead>Detected</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {demoData.incidents.map((incident) => (
                          <TableRow key={incident.id} data-testid={`row-incident-${incident.id}`}>
                            <TableCell className="font-medium">{incident.title}</TableCell>
                            <TableCell>{getSeverityBadge(incident.severity)}</TableCell>
                            <TableCell>{incident.slaBreached}</TableCell>
                            <TableCell>{getIncidentStatusBadge(incident.status)}</TableCell>
                            <TableCell>{incident.assignee}</TableCell>
                            <TableCell className="text-sm text-muted-foreground">{incident.detectedAt}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </ScrollArea>
                </CardContent>
              </Card>

              <div className="grid gap-4 md:grid-cols-2">
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <Clock className="h-5 w-5 text-blue-500" />
                      Incident Timeline
                    </CardTitle>
                    <CardDescription>Recent incident activity</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <ScrollArea className="h-[250px]">
                      <div className="space-y-4">
                        {demoData.incidents.slice(0, 4).map((incident, index) => (
                          <div key={incident.id} className="flex gap-3" data-testid={`timeline-incident-${incident.id}`}>
                            <div className="flex flex-col items-center">
                              <div className={`w-3 h-3 rounded-full ${
                                incident.status === 'closed' ? 'bg-muted-foreground' :
                                incident.status === 'resolved' ? 'bg-green-500' :
                                incident.status === 'investigating' ? 'bg-amber-500' : 'bg-red-500'
                              }`} />
                              {index < 3 && <div className="w-0.5 h-full bg-border mt-1" />}
                            </div>
                            <div className="pb-4">
                              <p className="font-medium text-sm">{incident.title}</p>
                              <p className="text-xs text-muted-foreground">{incident.detectedAt}</p>
                              {incident.resolvedAt && (
                                <p className="text-xs text-green-600">Resolved: {incident.resolvedAt}</p>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </ScrollArea>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <Bell className="h-5 w-5 text-blue-500" />
                      Escalation Procedures
                    </CardTitle>
                    <CardDescription>Configured escalation paths</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="space-y-3">
                      <div className="flex items-center justify-between p-3 rounded-lg bg-red-500/5 border border-red-200">
                        <div>
                          <p className="font-medium text-sm">Critical (P1)</p>
                          <p className="text-xs text-muted-foreground">Immediate escalation to on-call team</p>
                        </div>
                        <Badge variant="destructive">15 min SLA</Badge>
                      </div>
                      <div className="flex items-center justify-between p-3 rounded-lg bg-orange-500/5 border border-orange-200">
                        <div>
                          <p className="font-medium text-sm">High (P2)</p>
                          <p className="text-xs text-muted-foreground">Escalate to team lead after 30 min</p>
                        </div>
                        <Badge className="bg-orange-500 text-white">1 hour SLA</Badge>
                      </div>
                      <div className="flex items-center justify-between p-3 rounded-lg bg-amber-500/5 border border-amber-200">
                        <div>
                          <p className="font-medium text-sm">Medium (P3)</p>
                          <p className="text-xs text-muted-foreground">Standard support queue</p>
                        </div>
                        <Badge className="bg-amber-500 text-white">4 hour SLA</Badge>
                      </div>
                      <div className="flex items-center justify-between p-3 rounded-lg bg-muted/50">
                        <div>
                          <p className="font-medium text-sm">Low (P4)</p>
                          <p className="text-xs text-muted-foreground">Next business day</p>
                        </div>
                        <Badge variant="secondary">24 hour SLA</Badge>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </div>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <FileText className="h-5 w-5 text-blue-500" />
                    Post-Incident Reports
                  </CardTitle>
                  <CardDescription>Root cause analysis for resolved incidents</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="space-y-3">
                    {demoData.incidents.filter(i => i.rootCause).map((incident) => (
                      <div key={incident.id} className="p-4 rounded-lg border" data-testid={`report-incident-${incident.id}`}>
                        <div className="flex items-center justify-between mb-2">
                          <p className="font-medium">{incident.title}</p>
                          {getIncidentStatusBadge(incident.status)}
                        </div>
                        <p className="text-sm text-muted-foreground mb-2">
                          <span className="font-medium">Root Cause:</span> {incident.rootCause}
                        </p>
                        <div className="flex items-center gap-4 text-xs text-muted-foreground">
                          <span>Detected: {incident.detectedAt}</span>
                          {incident.resolvedAt && <span>Resolved: {incident.resolvedAt}</span>}
                        </div>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>
            </TabsContent>
          </Tabs>
        </>
      )}
    </div>
  );
}
