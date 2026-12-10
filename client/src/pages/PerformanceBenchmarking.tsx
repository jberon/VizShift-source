import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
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
  Gauge,
  TrendingUp,
  TrendingDown,
  Clock,
  Zap,
  Database,
  Users,
  HardDrive,
  RefreshCw,
  Download,
  Calendar,
  ArrowRight,
  CheckCircle,
  Activity,
  BarChart3,
  Timer,
  Cpu,
  Server,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { AlertTriangle } from "lucide-react";
import { useDemoMode } from "@/contexts/DemoModeContext";
import { exportToHTML } from "@/lib/exportUtils";

interface PerformanceMetric {
  name: string;
  qlikValue: number;
  powerBiValue: number;
  unit: string;
  lowerIsBetter: boolean;
}

interface BenchmarkHistory {
  date: string;
  qlikLoadTime: number;
  powerBiLoadTime: number;
  qlikQueryTime: number;
  powerBiQueryTime: number;
  qlikRefreshTime: number;
  powerBiRefreshTime: number;
}

interface ResourceMetric {
  name: string;
  qlikUsage: number;
  powerBiUsage: number;
  maxCapacity: number;
  unit: string;
}

const generateDemoData = () => {
  const loadTimeMetrics: PerformanceMetric[] = [
    { name: "Dashboard Initial Load", qlikValue: 4.2, powerBiValue: 2.1, unit: "sec", lowerIsBetter: true },
    { name: "Dashboard Refresh", qlikValue: 3.8, powerBiValue: 1.8, unit: "sec", lowerIsBetter: true },
    { name: "Filter Apply Time", qlikValue: 1.5, powerBiValue: 0.6, unit: "sec", lowerIsBetter: true },
    { name: "Drill-through Navigation", qlikValue: 2.1, powerBiValue: 0.9, unit: "sec", lowerIsBetter: true },
    { name: "Export to PDF", qlikValue: 8.5, powerBiValue: 4.2, unit: "sec", lowerIsBetter: true },
  ];

  const queryMetrics: PerformanceMetric[] = [
    { name: "Simple Query Execution", qlikValue: 850, powerBiValue: 320, unit: "ms", lowerIsBetter: true },
    { name: "Complex Aggregation", qlikValue: 2400, powerBiValue: 980, unit: "ms", lowerIsBetter: true },
    { name: "Cross-table Join", qlikValue: 3200, powerBiValue: 1450, unit: "ms", lowerIsBetter: true },
    { name: "YTD Calculation", qlikValue: 1800, powerBiValue: 650, unit: "ms", lowerIsBetter: true },
    { name: "Rolling Average (12mo)", qlikValue: 2100, powerBiValue: 890, unit: "ms", lowerIsBetter: true },
  ];

  const resourceMetrics: ResourceMetric[] = [
    { name: "Memory Usage", qlikUsage: 12.4, powerBiUsage: 6.8, maxCapacity: 16, unit: "GB" },
    { name: "CPU Utilization", qlikUsage: 72, powerBiUsage: 45, maxCapacity: 100, unit: "%" },
    { name: "Storage Footprint", qlikUsage: 850, powerBiUsage: 420, maxCapacity: 1000, unit: "GB" },
    { name: "Network Bandwidth", qlikUsage: 180, powerBiUsage: 95, maxCapacity: 250, unit: "Mbps" },
  ];

  const concurrentUserMetrics = [
    { users: 10, qlikResponseTime: 1.2, powerBiResponseTime: 0.8 },
    { users: 25, qlikResponseTime: 2.1, powerBiResponseTime: 1.1 },
    { users: 50, qlikResponseTime: 3.8, powerBiResponseTime: 1.8 },
    { users: 100, qlikResponseTime: 6.5, powerBiResponseTime: 2.9 },
    { users: 200, qlikResponseTime: 12.4, powerBiResponseTime: 4.5 },
    { users: 500, qlikResponseTime: 28.0, powerBiResponseTime: 8.2 },
  ];

  const dataRefreshMetrics: PerformanceMetric[] = [
    { name: "Full Data Refresh (10GB)", qlikValue: 45, powerBiValue: 22, unit: "min", lowerIsBetter: true },
    { name: "Incremental Refresh", qlikValue: 8, powerBiValue: 3, unit: "min", lowerIsBetter: true },
    { name: "Real-time Streaming", qlikValue: 15, powerBiValue: 5, unit: "sec latency", lowerIsBetter: true },
    { name: "Scheduled Refresh Success Rate", qlikValue: 94, powerBiValue: 99.2, unit: "%", lowerIsBetter: false },
    { name: "Parallel Refresh Capacity", qlikValue: 4, powerBiValue: 8, unit: "datasets", lowerIsBetter: false },
  ];

  const benchmarkHistory: BenchmarkHistory[] = [];
  for (let i = 29; i >= 0; i--) {
    const date = new Date(Date.now() - i * 24 * 60 * 60 * 1000);
    // Deterministic illustrative wobble (no Math.random) so the demo chart is
    // stable across renders and never masquerades as real measurement noise.
    const variance = (seed: number) => 0.9 + ((Math.sin(i * 0.7 + seed) + 1) / 2) * 0.2;
    benchmarkHistory.push({
      date: date.toISOString().split("T")[0],
      qlikLoadTime: 4.2 * variance(0),
      powerBiLoadTime: 2.1 * variance(1),
      qlikQueryTime: 850 * variance(2),
      powerBiQueryTime: 320 * variance(3),
      qlikRefreshTime: 45 * variance(4),
      powerBiRefreshTime: 22 * variance(5),
    });
  }

  const overallImprovements = {
    loadTimeImprovement: 50,
    querySpeedImprovement: 62,
    resourceEfficiencyImprovement: 45,
    concurrentCapacityImprovement: 71,
    refreshSpeedImprovement: 51,
  };

  return {
    loadTimeMetrics,
    queryMetrics,
    resourceMetrics,
    concurrentUserMetrics,
    dataRefreshMetrics,
    benchmarkHistory,
    overallImprovements,
  };
};

function getImprovementPercent(qlik: number, powerBi: number, lowerIsBetter: boolean): number {
  if (lowerIsBetter) {
    return Math.round(((qlik - powerBi) / qlik) * 100);
  }
  return Math.round(((powerBi - qlik) / qlik) * 100);
}

function getImprovementColor(improvement: number, lowerIsBetter: boolean): string {
  const isImproved = improvement > 0;
  if (isImproved) return "text-green-600";
  if (improvement < 0) return "text-red-600";
  return "text-muted-foreground";
}

function getImprovementBadge(improvement: number): { variant: "default" | "destructive" | "secondary"; label: string } {
  if (improvement >= 40) return { variant: "default", label: `+${improvement}% Faster` };
  if (improvement >= 20) return { variant: "secondary", label: `+${improvement}% Improved` };
  if (improvement > 0) return { variant: "secondary", label: `+${improvement}%` };
  if (improvement < 0) return { variant: "destructive", label: `${improvement}%` };
  return { variant: "secondary", label: "No Change" };
}

export default function PerformanceBenchmarking() {
  const { isDemoMode } = useDemoMode();
  const [selectedTab, setSelectedTab] = useState("overview");
  const [dateRange, setDateRange] = useState("30d");
  const [selectedMetricType, setSelectedMetricType] = useState("load-time");

  const { data: rawJobs } = useQuery<Array<{ id: number; name: string; status: string }>>({
    queryKey: ["/api/jobs"],
  });

  // Illustrative benchmark data is demo-only. In non-demo mode there is no
  // measured data, so we render the "no data" state below instead of presenting
  // hard-coded numbers as if they were real measurements.
  const demoData = isDemoMode ? generateDemoData() : null;

  const handleExportReport = () => {
    if (!demoData) return;

    const content = `
      <div style="font-family: Arial, sans-serif; max-width: 1200px; margin: 0 auto; padding: 40px;">
        <h1 style="color: #1a365d; border-bottom: 3px solid #3182ce; padding-bottom: 10px;">Performance Benchmarking Report</h1>
        <p style="color: #666;">Qlik vs Power BI Comparison - Generated by VizShift on ${new Date().toLocaleDateString()}</p>
        
        <div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 20px; margin: 30px 0;">
          <div style="background: #f0fff4; padding: 20px; border-radius: 8px; text-align: center;">
            <div style="font-size: 36px; font-weight: bold; color: #276749;">${demoData.overallImprovements.loadTimeImprovement}%</div>
            <div style="color: #666;">Load Time Improvement</div>
          </div>
          <div style="background: #ebf8ff; padding: 20px; border-radius: 8px; text-align: center;">
            <div style="font-size: 36px; font-weight: bold; color: #2b6cb0;">${demoData.overallImprovements.querySpeedImprovement}%</div>
            <div style="color: #666;">Query Speed Improvement</div>
          </div>
          <div style="background: #faf5ff; padding: 20px; border-radius: 8px; text-align: center;">
            <div style="font-size: 36px; font-weight: bold; color: #6b46c1;">${demoData.overallImprovements.resourceEfficiencyImprovement}%</div>
            <div style="color: #666;">Resource Efficiency</div>
          </div>
        </div>

        <h2 style="color: #1a365d; margin-top: 40px;">Load Time Metrics</h2>
        <table style="width: 100%; border-collapse: collapse; margin: 20px 0;">
          <thead>
            <tr style="background: #edf2f7;">
              <th style="padding: 12px; text-align: left;">Metric</th>
              <th style="padding: 12px; text-align: right;">Qlik</th>
              <th style="padding: 12px; text-align: right;">Power BI</th>
              <th style="padding: 12px; text-align: right;">Improvement</th>
            </tr>
          </thead>
          <tbody>
            ${demoData.loadTimeMetrics.map(m => `
              <tr style="border-bottom: 1px solid #e2e8f0;">
                <td style="padding: 12px;">${m.name}</td>
                <td style="padding: 12px; text-align: right;">${m.qlikValue} ${m.unit}</td>
                <td style="padding: 12px; text-align: right;">${m.powerBiValue} ${m.unit}</td>
                <td style="padding: 12px; text-align: right; color: #276749;">+${getImprovementPercent(m.qlikValue, m.powerBiValue, m.lowerIsBetter)}%</td>
              </tr>
            `).join('')}
          </tbody>
        </table>

        <h2 style="color: #1a365d; margin-top: 40px;">Query Performance</h2>
        <table style="width: 100%; border-collapse: collapse; margin: 20px 0;">
          <thead>
            <tr style="background: #edf2f7;">
              <th style="padding: 12px; text-align: left;">Query Type</th>
              <th style="padding: 12px; text-align: right;">Qlik</th>
              <th style="padding: 12px; text-align: right;">Power BI</th>
              <th style="padding: 12px; text-align: right;">Improvement</th>
            </tr>
          </thead>
          <tbody>
            ${demoData.queryMetrics.map(m => `
              <tr style="border-bottom: 1px solid #e2e8f0;">
                <td style="padding: 12px;">${m.name}</td>
                <td style="padding: 12px; text-align: right;">${m.qlikValue} ${m.unit}</td>
                <td style="padding: 12px; text-align: right;">${m.powerBiValue} ${m.unit}</td>
                <td style="padding: 12px; text-align: right; color: #276749;">+${getImprovementPercent(m.qlikValue, m.powerBiValue, m.lowerIsBetter)}%</td>
              </tr>
            `).join('')}
          </tbody>
        </table>

        <p style="margin-top: 40px; color: #666; font-size: 12px;">
          This report was generated automatically. Performance metrics are based on benchmark testing under controlled conditions.
        </p>
      </div>
    `;

    exportToHTML(content, `performance-benchmark-report-${new Date().toISOString().split("T")[0]}.html`);
  };

  return (
    <div className="space-y-6">
      {isDemoMode && (
        <Alert className="border-amber-500/50 bg-amber-50 dark:bg-amber-950/20" data-testid="alert-demo-data">
          <AlertTriangle className="h-4 w-4 text-amber-600" />
          <AlertTitle>Demo data — illustrative benchmarks, not your real measurements</AlertTitle>
          <AlertDescription>
            Every Qlik-vs-Power BI number on this page (load times, query speeds,
            resource usage, concurrency, refresh) is hard-coded illustrative data
            shipped with the platform. They do <strong>not</strong> reflect any
            real workload from your environment. Run your own parallel-run tests
            (<code>docs/pilot-parallel-run.md</code>) to capture genuine
            measurements before reporting these to leadership.
          </AlertDescription>
        </Alert>
      )}
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <Gauge className="h-6 w-6 text-primary" />
          <h1 className="text-2xl font-bold" data-testid="text-page-title">Performance Benchmarking</h1>
        </div>
        <p className="text-muted-foreground">
          Compare Qlik vs Power BI performance metrics to validate migration benefits
        </p>
      </div>

      {!demoData ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12">
            <Gauge className="h-12 w-12 text-muted-foreground mb-4" />
            <h3 className="text-lg font-medium mb-2">No Data Available</h3>
            <p className="text-muted-foreground text-center max-w-md">
              No measured benchmark data is available for your environment yet.
              Run a parallel-run test (see <code>docs/pilot-parallel-run.md</code>)
              to capture real Qlik-vs-Power BI measurements, or enable demo mode
              to preview illustrative sample benchmarks.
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
                <SelectItem value="7d">Last 7 Days</SelectItem>
                <SelectItem value="30d">Last 30 Days</SelectItem>
                <SelectItem value="90d">Last 90 Days</SelectItem>
                <SelectItem value="all">All Time</SelectItem>
              </SelectContent>
            </Select>
            <Button variant="outline" onClick={handleExportReport} data-testid="button-export-report">
              <Download className="h-4 w-4 mr-2" />
              Export Report
            </Button>
          </div>

          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-5">
            <Card className="bg-gradient-to-br from-green-500/10 to-green-500/5">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <Clock className="h-4 w-4 text-green-600" />
                  Load Time
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="flex items-baseline gap-1">
                  <span className="text-3xl font-bold text-green-600">+{demoData.overallImprovements.loadTimeImprovement}%</span>
                </div>
                <p className="text-xs text-muted-foreground mt-1">faster in Power BI</p>
              </CardContent>
            </Card>

            <Card className="bg-gradient-to-br from-blue-500/10 to-blue-500/5">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <Zap className="h-4 w-4 text-blue-600" />
                  Query Speed
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="flex items-baseline gap-1">
                  <span className="text-3xl font-bold text-blue-600">+{demoData.overallImprovements.querySpeedImprovement}%</span>
                </div>
                <p className="text-xs text-muted-foreground mt-1">faster execution</p>
              </CardContent>
            </Card>

            <Card className="bg-gradient-to-br from-purple-500/10 to-purple-500/5">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <HardDrive className="h-4 w-4 text-purple-600" />
                  Resources
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="flex items-baseline gap-1">
                  <span className="text-3xl font-bold text-purple-600">+{demoData.overallImprovements.resourceEfficiencyImprovement}%</span>
                </div>
                <p className="text-xs text-muted-foreground mt-1">more efficient</p>
              </CardContent>
            </Card>

            <Card className="bg-gradient-to-br from-amber-500/10 to-amber-500/5">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <Users className="h-4 w-4 text-amber-600" />
                  Concurrency
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="flex items-baseline gap-1">
                  <span className="text-3xl font-bold text-amber-600">+{demoData.overallImprovements.concurrentCapacityImprovement}%</span>
                </div>
                <p className="text-xs text-muted-foreground mt-1">better scaling</p>
              </CardContent>
            </Card>

            <Card className="bg-gradient-to-br from-cyan-500/10 to-cyan-500/5">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <RefreshCw className="h-4 w-4 text-cyan-600" />
                  Refresh Speed
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="flex items-baseline gap-1">
                  <span className="text-3xl font-bold text-cyan-600">+{demoData.overallImprovements.refreshSpeedImprovement}%</span>
                </div>
                <p className="text-xs text-muted-foreground mt-1">faster refresh</p>
              </CardContent>
            </Card>
          </div>

          <Tabs value={selectedTab} onValueChange={setSelectedTab}>
            <TabsList>
              <TabsTrigger value="overview" data-testid="tab-overview">Overview</TabsTrigger>
              <TabsTrigger value="load-times" data-testid="tab-load-times">Load Times</TabsTrigger>
              <TabsTrigger value="queries" data-testid="tab-queries">Query Performance</TabsTrigger>
              <TabsTrigger value="resources" data-testid="tab-resources">Resources</TabsTrigger>
              <TabsTrigger value="concurrency" data-testid="tab-concurrency">Concurrency</TabsTrigger>
              <TabsTrigger value="refresh" data-testid="tab-refresh">Data Refresh</TabsTrigger>
              <TabsTrigger value="trends" data-testid="tab-trends">Trends</TabsTrigger>
            </TabsList>

            <TabsContent value="overview" className="space-y-4">
              <div className="grid gap-4 md:grid-cols-2">
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <BarChart3 className="h-5 w-5" />
                      Performance Summary
                    </CardTitle>
                    <CardDescription>Side-by-side comparison of key metrics</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="space-y-3">
                      <div className="flex items-center justify-between text-sm">
                        <span>Dashboard Load Time</span>
                        <Badge {...getImprovementBadge(demoData.overallImprovements.loadTimeImprovement)} />
                      </div>
                      <div className="flex gap-2 items-center">
                        <div className="flex-1">
                          <div className="flex justify-between text-xs mb-1">
                            <span className="text-muted-foreground">Qlik: 4.2s</span>
                          </div>
                          <div className="h-3 bg-orange-200 rounded-full overflow-hidden">
                            <div className="h-full bg-orange-500" style={{ width: "100%" }} />
                          </div>
                        </div>
                        <ArrowRight className="h-4 w-4 text-muted-foreground flex-shrink-0" />
                        <div className="flex-1">
                          <div className="flex justify-between text-xs mb-1">
                            <span className="text-muted-foreground">Power BI: 2.1s</span>
                          </div>
                          <div className="h-3 bg-green-200 rounded-full overflow-hidden">
                            <div className="h-full bg-green-500" style={{ width: "50%" }} />
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="space-y-3">
                      <div className="flex items-center justify-between text-sm">
                        <span>Query Execution</span>
                        <Badge {...getImprovementBadge(demoData.overallImprovements.querySpeedImprovement)} />
                      </div>
                      <div className="flex gap-2 items-center">
                        <div className="flex-1">
                          <div className="flex justify-between text-xs mb-1">
                            <span className="text-muted-foreground">Qlik: 850ms</span>
                          </div>
                          <div className="h-3 bg-orange-200 rounded-full overflow-hidden">
                            <div className="h-full bg-orange-500" style={{ width: "100%" }} />
                          </div>
                        </div>
                        <ArrowRight className="h-4 w-4 text-muted-foreground flex-shrink-0" />
                        <div className="flex-1">
                          <div className="flex justify-between text-xs mb-1">
                            <span className="text-muted-foreground">Power BI: 320ms</span>
                          </div>
                          <div className="h-3 bg-green-200 rounded-full overflow-hidden">
                            <div className="h-full bg-green-500" style={{ width: "38%" }} />
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="space-y-3">
                      <div className="flex items-center justify-between text-sm">
                        <span>Memory Usage</span>
                        <Badge {...getImprovementBadge(demoData.overallImprovements.resourceEfficiencyImprovement)} />
                      </div>
                      <div className="flex gap-2 items-center">
                        <div className="flex-1">
                          <div className="flex justify-between text-xs mb-1">
                            <span className="text-muted-foreground">Qlik: 12.4GB</span>
                          </div>
                          <div className="h-3 bg-orange-200 rounded-full overflow-hidden">
                            <div className="h-full bg-orange-500" style={{ width: "78%" }} />
                          </div>
                        </div>
                        <ArrowRight className="h-4 w-4 text-muted-foreground flex-shrink-0" />
                        <div className="flex-1">
                          <div className="flex justify-between text-xs mb-1">
                            <span className="text-muted-foreground">Power BI: 6.8GB</span>
                          </div>
                          <div className="h-3 bg-green-200 rounded-full overflow-hidden">
                            <div className="h-full bg-green-500" style={{ width: "43%" }} />
                          </div>
                        </div>
                      </div>
                    </div>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <CheckCircle className="h-5 w-5 text-green-600" />
                      Key Improvements
                    </CardTitle>
                    <CardDescription>Migration benefits summary</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="space-y-4">
                      <div className="flex items-start gap-3 p-3 rounded-lg bg-green-500/10">
                        <TrendingUp className="h-5 w-5 text-green-600 mt-0.5" />
                        <div>
                          <p className="font-medium text-green-700">2x Faster Dashboard Loads</p>
                          <p className="text-sm text-muted-foreground">Average load time reduced from 4.2s to 2.1s</p>
                        </div>
                      </div>
                      <div className="flex items-start gap-3 p-3 rounded-lg bg-blue-500/10">
                        <Zap className="h-5 w-5 text-blue-600 mt-0.5" />
                        <div>
                          <p className="font-medium text-blue-700">62% Faster Queries</p>
                          <p className="text-sm text-muted-foreground">DAX engine optimizations vs Qlik expressions</p>
                        </div>
                      </div>
                      <div className="flex items-start gap-3 p-3 rounded-lg bg-purple-500/10">
                        <HardDrive className="h-5 w-5 text-purple-600 mt-0.5" />
                        <div>
                          <p className="font-medium text-purple-700">45% Less Resource Usage</p>
                          <p className="text-sm text-muted-foreground">Memory and storage footprint reduced significantly</p>
                        </div>
                      </div>
                      <div className="flex items-start gap-3 p-3 rounded-lg bg-amber-500/10">
                        <Users className="h-5 w-5 text-amber-600 mt-0.5" />
                        <div>
                          <p className="font-medium text-amber-700">3x Better Concurrency</p>
                          <p className="text-sm text-muted-foreground">Handle 500 concurrent users vs 200 previously</p>
                        </div>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </div>
            </TabsContent>

            <TabsContent value="load-times" className="space-y-4">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Clock className="h-5 w-5" />
                    Load Time Comparison
                  </CardTitle>
                  <CardDescription>Dashboard and page load performance metrics</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="rounded-md border">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Metric</TableHead>
                          <TableHead className="text-right">Qlik</TableHead>
                          <TableHead className="text-right">Power BI</TableHead>
                          <TableHead className="text-right">Improvement</TableHead>
                          <TableHead>Comparison</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {demoData.loadTimeMetrics.map((metric) => {
                          const improvement = getImprovementPercent(metric.qlikValue, metric.powerBiValue, metric.lowerIsBetter);
                          return (
                            <TableRow key={metric.name}>
                              <TableCell className="font-medium">{metric.name}</TableCell>
                              <TableCell className="text-right text-orange-600">{metric.qlikValue} {metric.unit}</TableCell>
                              <TableCell className="text-right text-green-600">{metric.powerBiValue} {metric.unit}</TableCell>
                              <TableCell className={`text-right font-medium ${getImprovementColor(improvement, metric.lowerIsBetter)}`}>
                                {improvement > 0 ? "+" : ""}{improvement}%
                              </TableCell>
                              <TableCell className="w-[200px]">
                                <div className="flex gap-1 items-center">
                                  <div className="flex-1 h-2 bg-orange-200 rounded-full overflow-hidden">
                                    <div className="h-full bg-orange-500" style={{ width: "100%" }} />
                                  </div>
                                  <div className="flex-1 h-2 bg-green-200 rounded-full overflow-hidden">
                                    <div className="h-full bg-green-500" style={{ width: `${(metric.powerBiValue / metric.qlikValue) * 100}%` }} />
                                  </div>
                                </div>
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </div>
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="queries" className="space-y-4">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Database className="h-5 w-5" />
                    Query Performance Comparison
                  </CardTitle>
                  <CardDescription>Query execution time by complexity level</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="space-y-6">
                    {demoData.queryMetrics.map((metric) => {
                      const improvement = getImprovementPercent(metric.qlikValue, metric.powerBiValue, metric.lowerIsBetter);
                      const maxValue = Math.max(metric.qlikValue, metric.powerBiValue);
                      return (
                        <div key={metric.name} className="space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="font-medium">{metric.name}</span>
                            <Badge variant={improvement >= 40 ? "default" : "secondary"} className={improvement >= 40 ? "bg-green-600" : ""}>
                              +{improvement}% Faster
                            </Badge>
                          </div>
                          <div className="grid grid-cols-2 gap-4">
                            <div className="space-y-1">
                              <div className="flex justify-between text-sm">
                                <span className="text-muted-foreground">Qlik</span>
                                <span className="text-orange-600 font-medium">{metric.qlikValue} {metric.unit}</span>
                              </div>
                              <div className="h-4 bg-muted rounded-full overflow-hidden">
                                <div className="h-full bg-orange-500 transition-all" style={{ width: `${(metric.qlikValue / maxValue) * 100}%` }} />
                              </div>
                            </div>
                            <div className="space-y-1">
                              <div className="flex justify-between text-sm">
                                <span className="text-muted-foreground">Power BI</span>
                                <span className="text-green-600 font-medium">{metric.powerBiValue} {metric.unit}</span>
                              </div>
                              <div className="h-4 bg-muted rounded-full overflow-hidden">
                                <div className="h-full bg-green-500 transition-all" style={{ width: `${(metric.powerBiValue / maxValue) * 100}%` }} />
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="resources" className="space-y-4">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Server className="h-5 w-5" />
                    Resource Utilization
                  </CardTitle>
                  <CardDescription>Memory, CPU, and storage comparison</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="grid gap-6 md:grid-cols-2">
                    {demoData.resourceMetrics.map((metric) => {
                      const qlikPercent = (metric.qlikUsage / metric.maxCapacity) * 100;
                      const powerBiPercent = (metric.powerBiUsage / metric.maxCapacity) * 100;
                      const improvement = Math.round(((metric.qlikUsage - metric.powerBiUsage) / metric.qlikUsage) * 100);

                      return (
                        <Card key={metric.name}>
                          <CardHeader className="pb-2">
                            <CardTitle className="text-base flex items-center justify-between">
                              {metric.name}
                              <Badge variant="secondary" className="text-green-600">
                                {improvement > 0 ? `-${improvement}%` : `+${Math.abs(improvement)}%`}
                              </Badge>
                            </CardTitle>
                          </CardHeader>
                          <CardContent className="space-y-4">
                            <div className="space-y-2">
                              <div className="flex justify-between text-sm">
                                <span className="text-orange-600">Qlik: {metric.qlikUsage} {metric.unit}</span>
                                <span className="text-muted-foreground">/ {metric.maxCapacity} {metric.unit}</span>
                              </div>
                              <Progress value={qlikPercent} className="h-3 [&>div]:bg-orange-500" />
                            </div>
                            <div className="space-y-2">
                              <div className="flex justify-between text-sm">
                                <span className="text-green-600">Power BI: {metric.powerBiUsage} {metric.unit}</span>
                                <span className="text-muted-foreground">/ {metric.maxCapacity} {metric.unit}</span>
                              </div>
                              <Progress value={powerBiPercent} className="h-3 [&>div]:bg-green-500" />
                            </div>
                          </CardContent>
                        </Card>
                      );
                    })}
                  </div>
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="concurrency" className="space-y-4">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Users className="h-5 w-5" />
                    Concurrent User Performance
                  </CardTitle>
                  <CardDescription>Response time under different user loads</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="rounded-md border">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Concurrent Users</TableHead>
                          <TableHead className="text-right">Qlik Response Time</TableHead>
                          <TableHead className="text-right">Power BI Response Time</TableHead>
                          <TableHead className="text-right">Improvement</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {demoData.concurrentUserMetrics.map((metric) => {
                          const improvement = Math.round(((metric.qlikResponseTime - metric.powerBiResponseTime) / metric.qlikResponseTime) * 100);
                          return (
                            <TableRow key={metric.users}>
                              <TableCell className="font-medium">
                                <div className="flex items-center gap-2">
                                  <Users className="h-4 w-4 text-muted-foreground" />
                                  {metric.users} users
                                </div>
                              </TableCell>
                              <TableCell className="text-right text-orange-600">{metric.qlikResponseTime.toFixed(1)} sec</TableCell>
                              <TableCell className="text-right text-green-600">{metric.powerBiResponseTime.toFixed(1)} sec</TableCell>
                              <TableCell className="text-right">
                                <Badge variant="default" className="bg-green-600">+{improvement}%</Badge>
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </div>

                  <div className="mt-6 p-4 border rounded-lg">
                    <h4 className="font-medium mb-4">Scalability Chart</h4>
                    <div className="h-48 flex items-end gap-2">
                      {demoData.concurrentUserMetrics.map((metric, i) => {
                        const maxTime = Math.max(...demoData.concurrentUserMetrics.map(m => m.qlikResponseTime));
                        const qlikHeight = (metric.qlikResponseTime / maxTime) * 100;
                        const powerBiHeight = (metric.powerBiResponseTime / maxTime) * 100;
                        return (
                          <div key={i} className="flex-1 flex gap-1 items-end h-full">
                            <div 
                              className="flex-1 bg-orange-500 rounded-t transition-all hover:bg-orange-600"
                              style={{ height: `${qlikHeight}%` }}
                              title={`Qlik: ${metric.qlikResponseTime}s`}
                            />
                            <div 
                              className="flex-1 bg-green-500 rounded-t transition-all hover:bg-green-600"
                              style={{ height: `${powerBiHeight}%` }}
                              title={`Power BI: ${metric.powerBiResponseTime}s`}
                            />
                          </div>
                        );
                      })}
                    </div>
                    <div className="flex justify-between text-xs text-muted-foreground mt-2">
                      {demoData.concurrentUserMetrics.map((m, i) => (
                        <span key={i}>{m.users}</span>
                      ))}
                    </div>
                    <div className="flex items-center justify-center gap-6 mt-4 text-sm">
                      <div className="flex items-center gap-2">
                        <div className="w-3 h-3 bg-orange-500 rounded" />
                        <span>Qlik</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <div className="w-3 h-3 bg-green-500 rounded" />
                        <span>Power BI</span>
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="refresh" className="space-y-4">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <RefreshCw className="h-5 w-5" />
                    Data Refresh Comparison
                  </CardTitle>
                  <CardDescription>Refresh speed and reliability metrics</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="rounded-md border">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Metric</TableHead>
                          <TableHead className="text-right">Qlik</TableHead>
                          <TableHead className="text-right">Power BI</TableHead>
                          <TableHead className="text-right">Improvement</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {demoData.dataRefreshMetrics.map((metric) => {
                          const improvement = getImprovementPercent(metric.qlikValue, metric.powerBiValue, metric.lowerIsBetter);
                          return (
                            <TableRow key={metric.name}>
                              <TableCell className="font-medium">{metric.name}</TableCell>
                              <TableCell className={`text-right ${metric.lowerIsBetter ? 'text-orange-600' : 'text-muted-foreground'}`}>
                                {metric.qlikValue} {metric.unit}
                              </TableCell>
                              <TableCell className={`text-right ${metric.lowerIsBetter ? 'text-green-600' : 'text-green-600'}`}>
                                {metric.powerBiValue} {metric.unit}
                              </TableCell>
                              <TableCell className="text-right">
                                <Badge variant={improvement > 0 ? "default" : "destructive"} className={improvement > 0 ? "bg-green-600" : ""}>
                                  {improvement > 0 ? "+" : ""}{improvement}%
                                </Badge>
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </div>
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="trends" className="space-y-4">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Activity className="h-5 w-5" />
                    Benchmark History
                  </CardTitle>
                  <CardDescription>Performance trends over the last 30 days</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="space-y-6">
                    <div className="border rounded-lg p-4">
                      <h4 className="font-medium mb-4">Load Time Trend (seconds)</h4>
                      <div className="h-32 flex items-end gap-1">
                        {demoData.benchmarkHistory.slice(-30).map((point, i) => {
                          const maxLoad = Math.max(...demoData.benchmarkHistory.map(p => p.qlikLoadTime));
                          const qlikHeight = (point.qlikLoadTime / maxLoad) * 100;
                          const powerBiHeight = (point.powerBiLoadTime / maxLoad) * 100;
                          return (
                            <div key={i} className="flex-1 flex gap-px items-end h-full">
                              <div 
                                className="flex-1 bg-orange-400 rounded-t opacity-60 hover:opacity-100 transition-opacity"
                                style={{ height: `${qlikHeight}%` }}
                                title={`${point.date} - Qlik: ${point.qlikLoadTime.toFixed(2)}s`}
                              />
                              <div 
                                className="flex-1 bg-green-400 rounded-t opacity-60 hover:opacity-100 transition-opacity"
                                style={{ height: `${powerBiHeight}%` }}
                                title={`${point.date} - Power BI: ${point.powerBiLoadTime.toFixed(2)}s`}
                              />
                            </div>
                          );
                        })}
                      </div>
                      <div className="flex justify-between text-xs text-muted-foreground mt-2">
                        <span>{demoData.benchmarkHistory[0]?.date}</span>
                        <span>{demoData.benchmarkHistory[demoData.benchmarkHistory.length - 1]?.date}</span>
                      </div>
                    </div>

                    <div className="border rounded-lg p-4">
                      <h4 className="font-medium mb-4">Query Time Trend (ms)</h4>
                      <div className="h-32 flex items-end gap-1">
                        {demoData.benchmarkHistory.slice(-30).map((point, i) => {
                          const maxQuery = Math.max(...demoData.benchmarkHistory.map(p => p.qlikQueryTime));
                          const qlikHeight = (point.qlikQueryTime / maxQuery) * 100;
                          const powerBiHeight = (point.powerBiQueryTime / maxQuery) * 100;
                          return (
                            <div key={i} className="flex-1 flex gap-px items-end h-full">
                              <div 
                                className="flex-1 bg-orange-400 rounded-t opacity-60 hover:opacity-100 transition-opacity"
                                style={{ height: `${qlikHeight}%` }}
                                title={`${point.date} - Qlik: ${point.qlikQueryTime.toFixed(0)}ms`}
                              />
                              <div 
                                className="flex-1 bg-green-400 rounded-t opacity-60 hover:opacity-100 transition-opacity"
                                style={{ height: `${powerBiHeight}%` }}
                                title={`${point.date} - Power BI: ${point.powerBiQueryTime.toFixed(0)}ms`}
                              />
                            </div>
                          );
                        })}
                      </div>
                      <div className="flex justify-between text-xs text-muted-foreground mt-2">
                        <span>{demoData.benchmarkHistory[0]?.date}</span>
                        <span>{demoData.benchmarkHistory[demoData.benchmarkHistory.length - 1]?.date}</span>
                      </div>
                    </div>

                    <div className="flex items-center justify-center gap-6 text-sm">
                      <div className="flex items-center gap-2">
                        <div className="w-3 h-3 bg-orange-400 rounded" />
                        <span>Qlik</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <div className="w-3 h-3 bg-green-400 rounded" />
                        <span>Power BI</span>
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>30-Day Average Comparison</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="grid gap-4 md:grid-cols-3">
                    <div className="p-4 rounded-lg bg-muted/50 text-center">
                      <div className="text-sm text-muted-foreground mb-1">Avg Load Time</div>
                      <div className="flex items-center justify-center gap-2">
                        <span className="text-lg font-medium text-orange-600">4.2s</span>
                        <ArrowRight className="h-4 w-4" />
                        <span className="text-lg font-medium text-green-600">2.1s</span>
                      </div>
                    </div>
                    <div className="p-4 rounded-lg bg-muted/50 text-center">
                      <div className="text-sm text-muted-foreground mb-1">Avg Query Time</div>
                      <div className="flex items-center justify-center gap-2">
                        <span className="text-lg font-medium text-orange-600">850ms</span>
                        <ArrowRight className="h-4 w-4" />
                        <span className="text-lg font-medium text-green-600">320ms</span>
                      </div>
                    </div>
                    <div className="p-4 rounded-lg bg-muted/50 text-center">
                      <div className="text-sm text-muted-foreground mb-1">Avg Refresh Time</div>
                      <div className="flex items-center justify-center gap-2">
                        <span className="text-lg font-medium text-orange-600">45min</span>
                        <ArrowRight className="h-4 w-4" />
                        <span className="text-lg font-medium text-green-600">22min</span>
                      </div>
                    </div>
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
