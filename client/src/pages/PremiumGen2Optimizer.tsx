import { useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Switch } from "@/components/ui/switch";
import { Slider } from "@/components/ui/slider";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Zap,
  Cpu,
  HardDrive,
  Activity,
  TrendingUp,
  TrendingDown,
  AlertTriangle,
  CheckCircle,
  XCircle,
  Database,
  RefreshCw,
  Clock,
  Settings,
  BarChart3,
  Scale,
  Gauge,
  Target,
  Layers,
  ArrowUpRight,
  Info,
  DollarSign,
  Bell,
  Shield,
  FileText
} from "lucide-react";

interface CapacityMetrics {
  memoryUsagePercent: number;
  cpuUsagePercent: number;
  queryDurationMs: number;
  activeDatasets: number;
  totalDatasetsGB: number;
  refreshesPerDay: number;
  peakConcurrentUsers: number;
  autoscaleEvents: number;
}

interface OptimizationItem {
  id: string;
  category: "model" | "query" | "refresh";
  title: string;
  description: string;
  impact: "high" | "medium" | "low";
  implemented: boolean;
  guidance: string;
}

interface MemoryMetric {
  dataset: string;
  sizeGB: number;
  lastAccessed: string;
  evictionPriority: "high" | "medium" | "low";
  isComposite: boolean;
}

interface AutoscaleConfig {
  enabled: boolean;
  minCapacity: number;
  maxCapacity: number;
  scaleUpThreshold: number;
  scaleDownThreshold: number;
  cooldownMinutes: number;
}

const generateDemoMetrics = (): CapacityMetrics => ({
  memoryUsagePercent: 72,
  cpuUsagePercent: 58,
  queryDurationMs: 1250,
  activeDatasets: 45,
  totalDatasetsGB: 156,
  refreshesPerDay: 384,
  peakConcurrentUsers: 125,
  autoscaleEvents: 12,
});

const generateOptimizationItems = (): OptimizationItem[] => [
  {
    id: "model-1",
    category: "model",
    title: "Enable VertiPaq compression",
    description: "Optimize column storage with dictionary encoding and run-length encoding",
    impact: "high",
    implemented: true,
    guidance: "Review column cardinality and data types. Use integer keys instead of text where possible.",
  },
  {
    id: "model-2",
    category: "model",
    title: "Remove unused columns",
    description: "Eliminate columns not used in reports or calculations to reduce memory footprint",
    impact: "high",
    implemented: false,
    guidance: "Use DAX Studio to identify unused columns. Remove from Power Query before loading.",
  },
  {
    id: "model-3",
    category: "model",
    title: "Optimize relationship cardinality",
    description: "Ensure relationships use the most efficient cardinality and cross-filter direction",
    impact: "medium",
    implemented: true,
    guidance: "Review many-to-many relationships. Consider bridge tables for complex scenarios.",
  },
  {
    id: "model-4",
    category: "model",
    title: "Use calculated columns sparingly",
    description: "Replace calculated columns with measures where possible to reduce storage",
    impact: "medium",
    implemented: false,
    guidance: "Calculated columns are stored in memory. Measures are calculated at query time.",
  },
  {
    id: "query-1",
    category: "query",
    title: "Implement aggregations",
    description: "Create aggregation tables for frequently queried large datasets",
    impact: "high",
    implemented: false,
    guidance: "Identify common query patterns. Create summary tables at appropriate grain.",
  },
  {
    id: "query-2",
    category: "query",
    title: "Use composite models",
    description: "Combine DirectQuery and Import modes for optimal performance",
    impact: "high",
    implemented: true,
    guidance: "Use Import for dimension tables, DirectQuery for large fact tables with aggregations.",
  },
  {
    id: "query-3",
    category: "query",
    title: "Optimize DAX measures",
    description: "Review and optimize complex DAX calculations for better performance",
    impact: "medium",
    implemented: false,
    guidance: "Use CALCULATE wisely. Avoid row-by-row operations. Leverage query folding.",
  },
  {
    id: "query-4",
    category: "query",
    title: "Enable query caching",
    description: "Configure query caching for frequently accessed reports",
    impact: "medium",
    implemented: true,
    guidance: "Cache works best for stable datasets. Monitor cache hit rates in Premium metrics.",
  },
  {
    id: "refresh-1",
    category: "refresh",
    title: "Configure incremental refresh",
    description: "Only refresh new and changed data to reduce refresh duration",
    impact: "high",
    implemented: true,
    guidance: "Define range and refresh parameters. Use RangeStart and RangeEnd parameters.",
  },
  {
    id: "refresh-2",
    category: "refresh",
    title: "Implement table partitioning",
    description: "Partition large tables for parallel processing and targeted refreshes",
    impact: "high",
    implemented: false,
    guidance: "Use XMLA endpoint for advanced partitioning. Consider date-based partitions.",
  },
  {
    id: "refresh-3",
    category: "refresh",
    title: "Optimize refresh scheduling",
    description: "Schedule refreshes during low-usage periods to avoid resource contention",
    impact: "medium",
    implemented: true,
    guidance: "Analyze usage patterns. Stagger refresh times across datasets.",
  },
  {
    id: "refresh-4",
    category: "refresh",
    title: "Enable enhanced refresh",
    description: "Use enhanced refresh API for better control and monitoring",
    impact: "low",
    implemented: false,
    guidance: "Provides detailed refresh status. Enables partial refresh and transaction control.",
  },
];

const generateMemoryMetrics = (): MemoryMetric[] => [
  { dataset: "Sales Analytics", sizeGB: 24.5, lastAccessed: "5 mins ago", evictionPriority: "low", isComposite: false },
  { dataset: "Customer 360", sizeGB: 18.2, lastAccessed: "12 mins ago", evictionPriority: "low", isComposite: true },
  { dataset: "Inventory Tracker", sizeGB: 15.8, lastAccessed: "45 mins ago", evictionPriority: "medium", isComposite: false },
  { dataset: "Financial Reporting", sizeGB: 12.4, lastAccessed: "2 hours ago", evictionPriority: "medium", isComposite: false },
  { dataset: "HR Dashboard", sizeGB: 8.6, lastAccessed: "4 hours ago", evictionPriority: "high", isComposite: false },
  { dataset: "Marketing Metrics", sizeGB: 6.2, lastAccessed: "8 hours ago", evictionPriority: "high", isComposite: true },
  { dataset: "Operations KPIs", sizeGB: 5.1, lastAccessed: "1 day ago", evictionPriority: "high", isComposite: false },
];

function getImpactBadgeVariant(impact: "high" | "medium" | "low"): "default" | "secondary" | "outline" {
  switch (impact) {
    case "high": return "default";
    case "medium": return "secondary";
    case "low": return "outline";
  }
}

function getEvictionBadgeVariant(priority: "high" | "medium" | "low"): "destructive" | "secondary" | "outline" {
  switch (priority) {
    case "high": return "destructive";
    case "medium": return "secondary";
    case "low": return "outline";
  }
}

function getStatusColor(percent: number): string {
  if (percent >= 85) return "text-red-500";
  if (percent >= 70) return "text-orange-500";
  return "text-green-500";
}

function getProgressColor(percent: number): string {
  if (percent >= 85) return "bg-red-500";
  if (percent >= 70) return "bg-orange-500";
  return "bg-green-500";
}

export default function PremiumGen2Optimizer() {
  const [metrics] = useState<CapacityMetrics>(generateDemoMetrics);
  const [optimizations, setOptimizations] = useState<OptimizationItem[]>(generateOptimizationItems);
  const [memoryMetrics] = useState<MemoryMetric[]>(generateMemoryMetrics);
  const [autoscaleConfig, setAutoscaleConfig] = useState<AutoscaleConfig>({
    enabled: true,
    minCapacity: 1,
    maxCapacity: 4,
    scaleUpThreshold: 80,
    scaleDownThreshold: 30,
    cooldownMinutes: 15,
  });
  const [categoryFilter, setCategoryFilter] = useState<"all" | "model" | "query" | "refresh">("all");

  const toggleOptimization = (id: string) => {
    setOptimizations(prev =>
      prev.map(item =>
        item.id === id ? { ...item, implemented: !item.implemented } : item
      )
    );
  };

  const filteredOptimizations = categoryFilter === "all"
    ? optimizations
    : optimizations.filter(item => item.category === categoryFilter);

  const implementedCount = optimizations.filter(item => item.implemented).length;
  const totalMemoryGB = memoryMetrics.reduce((sum, m) => sum + m.sizeGB, 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div>
          <h1 className="text-2xl md:text-3xl font-bold flex items-center gap-2" data-testid="text-page-title">
            <Zap className="h-7 w-7 text-orange-500" />
            Premium Gen2 Optimization Tool
          </h1>
          <p className="text-sm md:text-base text-muted-foreground">
            Optimize Power BI Premium Gen2 capacity for performance and cost efficiency
          </p>
        </div>
        <Badge variant="outline" className="bg-orange-500/10 text-orange-500 border-orange-500/30" data-testid="badge-gen2">
          Premium Gen2
        </Badge>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <Card className="border-orange-500/30 bg-orange-500/5" data-testid="card-memory-usage">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">Memory Usage</CardTitle>
            <HardDrive className="h-4 w-4 text-orange-500" />
          </CardHeader>
          <CardContent>
            <div className={`text-2xl font-bold ${getStatusColor(metrics.memoryUsagePercent)}`} data-testid="text-memory-usage">
              {metrics.memoryUsagePercent}%
            </div>
            <Progress value={metrics.memoryUsagePercent} className="mt-2" data-testid="progress-memory" />
            <p className="text-xs text-muted-foreground mt-1">
              {totalMemoryGB.toFixed(1)} GB in use
            </p>
          </CardContent>
        </Card>

        <Card data-testid="card-cpu-usage">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">CPU Utilization</CardTitle>
            <Cpu className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className={`text-2xl font-bold ${getStatusColor(metrics.cpuUsagePercent)}`} data-testid="text-cpu-usage">
              {metrics.cpuUsagePercent}%
            </div>
            <Progress value={metrics.cpuUsagePercent} className="mt-2" data-testid="progress-cpu" />
            <p className="text-xs text-muted-foreground mt-1">
              {metrics.activeDatasets} active datasets
            </p>
          </CardContent>
        </Card>

        <Card data-testid="card-query-performance">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">Avg Query Duration</CardTitle>
            <Clock className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-query-duration">
              {(metrics.queryDurationMs / 1000).toFixed(2)}s
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              {metrics.refreshesPerDay} refreshes/day
            </p>
          </CardContent>
        </Card>

        <Card className={autoscaleConfig.enabled ? "border-green-500/30 bg-green-500/5" : ""} data-testid="card-autoscale">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
            <CardTitle className="text-sm font-medium">Autoscale</CardTitle>
            <Scale className="h-4 w-4 text-green-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-green-600" data-testid="text-autoscale-status">
              {autoscaleConfig.enabled ? "Active" : "Disabled"}
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              {metrics.autoscaleEvents} scale events this month
            </p>
          </CardContent>
        </Card>
      </div>

      <Tabs defaultValue="assessment" className="space-y-4">
        <TabsList className="flex-wrap" data-testid="tabs-optimizer">
          <TabsTrigger value="assessment" data-testid="tab-assessment">
            <Gauge className="h-4 w-4 mr-2" />
            Capacity Assessment
          </TabsTrigger>
          <TabsTrigger value="optimization" data-testid="tab-optimization">
            <Target className="h-4 w-4 mr-2" />
            Optimization
          </TabsTrigger>
          <TabsTrigger value="memory" data-testid="tab-memory">
            <Database className="h-4 w-4 mr-2" />
            Memory Management
          </TabsTrigger>
          <TabsTrigger value="autoscale" data-testid="tab-autoscale">
            <Settings className="h-4 w-4 mr-2" />
            Autoscale Config
          </TabsTrigger>
        </TabsList>

        <TabsContent value="assessment" className="space-y-4">
          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Activity className="h-5 w-5 text-orange-500" />
                  Current Usage Metrics
                </CardTitle>
                <CardDescription>Real-time capacity utilization simulator</CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="space-y-4">
                  <div className="space-y-2">
                    <div className="flex justify-between text-sm">
                      <span>Memory Utilization</span>
                      <span className={getStatusColor(metrics.memoryUsagePercent)} data-testid="text-mem-util">{metrics.memoryUsagePercent}%</span>
                    </div>
                    <Progress value={metrics.memoryUsagePercent} className="h-3" data-testid="progress-mem-util" />
                    <div className="flex justify-between text-xs text-muted-foreground">
                      <span>0 GB</span>
                      <span>Target: 75%</span>
                      <span>100 GB</span>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="flex justify-between text-sm">
                      <span>CPU Usage Pattern</span>
                      <span className={getStatusColor(metrics.cpuUsagePercent)} data-testid="text-cpu-pattern">{metrics.cpuUsagePercent}%</span>
                    </div>
                    <Progress value={metrics.cpuUsagePercent} className="h-3" data-testid="progress-cpu-pattern" />
                    <div className="flex justify-between text-xs text-muted-foreground">
                      <span>Idle</span>
                      <span>Target: 60%</span>
                      <span>Max</span>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="flex justify-between text-sm">
                      <span>Query Performance Baseline</span>
                      <span data-testid="text-query-baseline">{metrics.queryDurationMs}ms avg</span>
                    </div>
                    <Progress value={Math.min(100, (1500 / metrics.queryDurationMs) * 50)} className="h-3" data-testid="progress-query-baseline" />
                    <div className="flex justify-between text-xs text-muted-foreground">
                      <span>Target: &lt;1s</span>
                      <span>Current: {(metrics.queryDurationMs / 1000).toFixed(2)}s</span>
                      <span>Threshold: 3s</span>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <TrendingUp className="h-5 w-5 text-orange-500" />
                  Autoscale Recommendations
                </CardTitle>
                <CardDescription>AI-powered scaling suggestions</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-4">
                  <div className="flex items-start gap-3 p-3 rounded-md bg-orange-500/10">
                    <AlertTriangle className="h-5 w-5 text-orange-500 mt-0.5" />
                    <div>
                      <p className="font-medium text-sm">Peak Hours Detected</p>
                      <p className="text-xs text-muted-foreground">
                        Memory usage exceeds 70% between 9-11 AM. Consider enabling proactive scaling.
                      </p>
                    </div>
                  </div>

                  <div className="flex items-start gap-3 p-3 rounded-md bg-green-500/10">
                    <CheckCircle className="h-5 w-5 text-green-500 mt-0.5" />
                    <div>
                      <p className="font-medium text-sm">Off-Peak Optimization</p>
                      <p className="text-xs text-muted-foreground">
                        CPU usage drops below 20% after 8 PM. Scale-down configured correctly.
                      </p>
                    </div>
                  </div>

                  <div className="flex items-start gap-3 p-3 rounded-md bg-blue-500/10">
                    <Info className="h-5 w-5 text-blue-500 mt-0.5" />
                    <div>
                      <p className="font-medium text-sm">Refresh Window Suggestion</p>
                      <p className="text-xs text-muted-foreground">
                        Stagger dataset refreshes to avoid memory spikes. Current overlap: 8 datasets at 6 AM.
                      </p>
                    </div>
                  </div>

                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Time Period</TableHead>
                        <TableHead>Recommended vCores</TableHead>
                        <TableHead>Est. Cost Impact</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      <TableRow>
                        <TableCell>Peak (9 AM - 5 PM)</TableCell>
                        <TableCell>4 vCores</TableCell>
                        <TableCell className="text-orange-500">+15%</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell>Off-Peak (5 PM - 9 AM)</TableCell>
                        <TableCell>1 vCore</TableCell>
                        <TableCell className="text-green-500">-40%</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell>Weekend</TableCell>
                        <TableCell>1 vCore</TableCell>
                        <TableCell className="text-green-500">-60%</TableCell>
                      </TableRow>
                    </TableBody>
                  </Table>
                </div>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <BarChart3 className="h-5 w-5 text-orange-500" />
                Capacity Metrics Summary
              </CardTitle>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Metric</TableHead>
                    <TableHead>Current Value</TableHead>
                    <TableHead>Target</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Trend</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  <TableRow>
                    <TableCell className="font-medium">Memory Utilization</TableCell>
                    <TableCell>{metrics.memoryUsagePercent}%</TableCell>
                    <TableCell>&lt;75%</TableCell>
                    <TableCell>
                      <Badge variant={metrics.memoryUsagePercent <= 75 ? "secondary" : "destructive"} data-testid="badge-mem-status">
                        {metrics.memoryUsagePercent <= 75 ? "Healthy" : "Warning"}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <TrendingUp className="h-4 w-4 text-orange-500" />
                    </TableCell>
                  </TableRow>
                  <TableRow>
                    <TableCell className="font-medium">CPU Utilization</TableCell>
                    <TableCell>{metrics.cpuUsagePercent}%</TableCell>
                    <TableCell>&lt;60%</TableCell>
                    <TableCell>
                      <Badge variant={metrics.cpuUsagePercent <= 60 ? "secondary" : "destructive"} data-testid="badge-cpu-status">
                        {metrics.cpuUsagePercent <= 60 ? "Healthy" : "Warning"}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <TrendingDown className="h-4 w-4 text-green-500" />
                    </TableCell>
                  </TableRow>
                  <TableRow>
                    <TableCell className="font-medium">Query Duration</TableCell>
                    <TableCell>{metrics.queryDurationMs}ms</TableCell>
                    <TableCell>&lt;1000ms</TableCell>
                    <TableCell>
                      <Badge variant={metrics.queryDurationMs <= 1000 ? "secondary" : "destructive"} data-testid="badge-query-status">
                        {metrics.queryDurationMs <= 1000 ? "Healthy" : "Needs Improvement"}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <TrendingDown className="h-4 w-4 text-green-500" />
                    </TableCell>
                  </TableRow>
                  <TableRow>
                    <TableCell className="font-medium">Concurrent Users</TableCell>
                    <TableCell>{metrics.peakConcurrentUsers}</TableCell>
                    <TableCell>&lt;150</TableCell>
                    <TableCell>
                      <Badge variant="secondary" data-testid="badge-users-status">Healthy</Badge>
                    </TableCell>
                    <TableCell>
                      <TrendingUp className="h-4 w-4 text-orange-500" />
                    </TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="optimization" className="space-y-4">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="flex items-center gap-2">
              <span className="text-sm text-muted-foreground">Filter by category:</span>
              <Select value={categoryFilter} onValueChange={(v) => setCategoryFilter(v as typeof categoryFilter)}>
                <SelectTrigger className="w-40" data-testid="select-category-filter">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Categories</SelectItem>
                  <SelectItem value="model">Model Optimization</SelectItem>
                  <SelectItem value="query">Query Optimization</SelectItem>
                  <SelectItem value="refresh">Refresh Optimization</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center gap-2">
              <Badge variant="outline" className="bg-orange-500/10 text-orange-500" data-testid="badge-progress">
                {implementedCount}/{optimizations.length} Implemented
              </Badge>
              <Progress value={(implementedCount / optimizations.length) * 100} className="w-24" data-testid="progress-implemented" />
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Layers className="h-4 w-4 text-orange-500" />
                  Model Optimization
                </CardTitle>
                <CardDescription>Compression, relationships, calculations</CardDescription>
              </CardHeader>
              <CardContent>
                <ScrollArea className="h-64">
                  <div className="space-y-3">
                    {filteredOptimizations.filter(o => o.category === "model").map((item) => (
                      <div key={item.id} className="flex items-start gap-3 p-3 rounded-md border" data-testid={`opt-item-${item.id}`}>
                        <Checkbox
                          checked={item.implemented}
                          onCheckedChange={() => toggleOptimization(item.id)}
                          data-testid={`checkbox-${item.id}`}
                        />
                        <div className="flex-1 space-y-1">
                          <div className="flex items-center gap-2">
                            <span className={`text-sm font-medium ${item.implemented ? "line-through text-muted-foreground" : ""}`}>
                              {item.title}
                            </span>
                            <Badge variant={getImpactBadgeVariant(item.impact)} data-testid={`badge-impact-${item.id}`}>
                              {item.impact}
                            </Badge>
                          </div>
                          <p className="text-xs text-muted-foreground">{item.description}</p>
                          <p className="text-xs text-orange-500">{item.guidance}</p>
                        </div>
                      </div>
                    ))}
                    {filteredOptimizations.filter(o => o.category === "model").length === 0 && (
                      <p className="text-sm text-muted-foreground text-center py-4">No items in this category</p>
                    )}
                  </div>
                </ScrollArea>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Zap className="h-4 w-4 text-orange-500" />
                  Query Optimization
                </CardTitle>
                <CardDescription>Aggregations, composite models</CardDescription>
              </CardHeader>
              <CardContent>
                <ScrollArea className="h-64">
                  <div className="space-y-3">
                    {filteredOptimizations.filter(o => o.category === "query").map((item) => (
                      <div key={item.id} className="flex items-start gap-3 p-3 rounded-md border" data-testid={`opt-item-${item.id}`}>
                        <Checkbox
                          checked={item.implemented}
                          onCheckedChange={() => toggleOptimization(item.id)}
                          data-testid={`checkbox-${item.id}`}
                        />
                        <div className="flex-1 space-y-1">
                          <div className="flex items-center gap-2">
                            <span className={`text-sm font-medium ${item.implemented ? "line-through text-muted-foreground" : ""}`}>
                              {item.title}
                            </span>
                            <Badge variant={getImpactBadgeVariant(item.impact)} data-testid={`badge-impact-${item.id}`}>
                              {item.impact}
                            </Badge>
                          </div>
                          <p className="text-xs text-muted-foreground">{item.description}</p>
                          <p className="text-xs text-orange-500">{item.guidance}</p>
                        </div>
                      </div>
                    ))}
                    {filteredOptimizations.filter(o => o.category === "query").length === 0 && (
                      <p className="text-sm text-muted-foreground text-center py-4">No items in this category</p>
                    )}
                  </div>
                </ScrollArea>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-base">
                  <RefreshCw className="h-4 w-4 text-orange-500" />
                  Refresh Optimization
                </CardTitle>
                <CardDescription>Incremental refresh, partitioning</CardDescription>
              </CardHeader>
              <CardContent>
                <ScrollArea className="h-64">
                  <div className="space-y-3">
                    {filteredOptimizations.filter(o => o.category === "refresh").map((item) => (
                      <div key={item.id} className="flex items-start gap-3 p-3 rounded-md border" data-testid={`opt-item-${item.id}`}>
                        <Checkbox
                          checked={item.implemented}
                          onCheckedChange={() => toggleOptimization(item.id)}
                          data-testid={`checkbox-${item.id}`}
                        />
                        <div className="flex-1 space-y-1">
                          <div className="flex items-center gap-2">
                            <span className={`text-sm font-medium ${item.implemented ? "line-through text-muted-foreground" : ""}`}>
                              {item.title}
                            </span>
                            <Badge variant={getImpactBadgeVariant(item.impact)} data-testid={`badge-impact-${item.id}`}>
                              {item.impact}
                            </Badge>
                          </div>
                          <p className="text-xs text-muted-foreground">{item.description}</p>
                          <p className="text-xs text-orange-500">{item.guidance}</p>
                        </div>
                      </div>
                    ))}
                    {filteredOptimizations.filter(o => o.category === "refresh").length === 0 && (
                      <p className="text-sm text-muted-foreground text-center py-4">No items in this category</p>
                    )}
                  </div>
                </ScrollArea>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <FileText className="h-5 w-5 text-orange-500" />
                Implementation Summary
              </CardTitle>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Category</TableHead>
                    <TableHead>Implemented</TableHead>
                    <TableHead>Pending</TableHead>
                    <TableHead>High Impact Pending</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(["model", "query", "refresh"] as const).map((category) => {
                    const items = optimizations.filter(o => o.category === category);
                    const implemented = items.filter(o => o.implemented).length;
                    const pending = items.filter(o => !o.implemented).length;
                    const highImpactPending = items.filter(o => !o.implemented && o.impact === "high").length;
                    return (
                      <TableRow key={category}>
                        <TableCell className="font-medium capitalize">{category} Optimization</TableCell>
                        <TableCell>
                          <Badge variant="secondary">{implemented}</Badge>
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline">{pending}</Badge>
                        </TableCell>
                        <TableCell>
                          {highImpactPending > 0 ? (
                            <Badge variant="destructive">{highImpactPending}</Badge>
                          ) : (
                            <Badge variant="secondary">0</Badge>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="memory" className="space-y-4">
          <div className="grid gap-4 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Database className="h-5 w-5 text-orange-500" />
                  Dataset Memory Allocation
                </CardTitle>
                <CardDescription>Current memory distribution across datasets</CardDescription>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Dataset</TableHead>
                      <TableHead>Size (GB)</TableHead>
                      <TableHead>Last Accessed</TableHead>
                      <TableHead>Eviction Priority</TableHead>
                      <TableHead>Type</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {memoryMetrics.map((metric, index) => (
                      <TableRow key={index} data-testid={`memory-row-${index}`}>
                        <TableCell className="font-medium">{metric.dataset}</TableCell>
                        <TableCell>{metric.sizeGB.toFixed(1)} GB</TableCell>
                        <TableCell className="text-muted-foreground">{metric.lastAccessed}</TableCell>
                        <TableCell>
                          <Badge variant={getEvictionBadgeVariant(metric.evictionPriority)} data-testid={`badge-eviction-${index}`}>
                            {metric.evictionPriority}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          {metric.isComposite ? (
                            <Badge variant="outline" className="bg-orange-500/10 text-orange-500">Composite</Badge>
                          ) : (
                            <Badge variant="secondary">Import</Badge>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Gauge className="h-5 w-5 text-orange-500" />
                  Memory Pressure
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="space-y-2">
                  <div className="flex justify-between text-sm">
                    <span>Current Pressure</span>
                    <span className="text-orange-500 font-medium" data-testid="text-pressure-level">Moderate</span>
                  </div>
                  <Progress value={65} className="h-4" data-testid="progress-pressure" />
                  <div className="flex justify-between text-xs text-muted-foreground">
                    <span>Low</span>
                    <span>Moderate</span>
                    <span>High</span>
                  </div>
                </div>

                <div className="space-y-3">
                  <h4 className="font-medium text-sm">Eviction Policies</h4>
                  <div className="space-y-2 text-sm">
                    <div className="flex items-center justify-between p-2 rounded-md bg-muted/50">
                      <span>LRU (Least Recently Used)</span>
                      <Badge variant="secondary">Active</Badge>
                    </div>
                    <div className="flex items-center justify-between p-2 rounded-md bg-muted/50">
                      <span>Size-based threshold</span>
                      <Badge variant="outline">Configured</Badge>
                    </div>
                    <div className="flex items-center justify-between p-2 rounded-md bg-muted/50">
                      <span>Priority-based</span>
                      <Badge variant="outline">Available</Badge>
                    </div>
                  </div>
                </div>

                <div className="space-y-3">
                  <h4 className="font-medium text-sm">Large Dataset Handling</h4>
                  <div className="text-xs text-muted-foreground space-y-1">
                    <p>Datasets &gt;10GB: {memoryMetrics.filter(m => m.sizeGB > 10).length}</p>
                    <p>Composite models: {memoryMetrics.filter(m => m.isComposite).length}</p>
                    <p>Total memory footprint: {totalMemoryGB.toFixed(1)} GB</p>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Layers className="h-5 w-5 text-orange-500" />
                Composite Model Memory Patterns
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
                <div className="space-y-2 p-4 rounded-lg bg-orange-500/10">
                  <div className="flex items-center gap-2">
                    <ArrowUpRight className="h-4 w-4 text-orange-500" />
                    <span className="font-medium text-sm">DirectQuery Cache</span>
                  </div>
                  <p className="text-2xl font-bold text-orange-500">12.4 GB</p>
                  <p className="text-xs text-muted-foreground">Cached aggregation results</p>
                </div>

                <div className="space-y-2 p-4 rounded-lg bg-blue-500/10">
                  <div className="flex items-center gap-2">
                    <Database className="h-4 w-4 text-blue-500" />
                    <span className="font-medium text-sm">Import Tables</span>
                  </div>
                  <p className="text-2xl font-bold text-blue-500">45.2 GB</p>
                  <p className="text-xs text-muted-foreground">Dimension and lookup tables</p>
                </div>

                <div className="space-y-2 p-4 rounded-lg bg-purple-500/10">
                  <div className="flex items-center gap-2">
                    <Zap className="h-4 w-4 text-purple-500" />
                    <span className="font-medium text-sm">Aggregations</span>
                  </div>
                  <p className="text-2xl font-bold text-purple-500">8.6 GB</p>
                  <p className="text-xs text-muted-foreground">Pre-computed summaries</p>
                </div>

                <div className="space-y-2 p-4 rounded-lg bg-green-500/10">
                  <div className="flex items-center gap-2">
                    <RefreshCw className="h-4 w-4 text-green-500" />
                    <span className="font-medium text-sm">Refresh Buffer</span>
                  </div>
                  <p className="text-2xl font-bold text-green-500">5.2 GB</p>
                  <p className="text-xs text-muted-foreground">Incremental refresh staging</p>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="autoscale" className="space-y-4">
          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Settings className="h-5 w-5 text-orange-500" />
                  Autoscale Setup Guide
                </CardTitle>
                <CardDescription>Configure automatic capacity scaling</CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="flex items-center justify-between">
                  <div className="space-y-0.5">
                    <Label className="text-base">Enable Autoscale</Label>
                    <p className="text-sm text-muted-foreground">
                      Automatically adjust capacity based on usage
                    </p>
                  </div>
                  <Switch
                    checked={autoscaleConfig.enabled}
                    onCheckedChange={(checked) => setAutoscaleConfig(prev => ({ ...prev, enabled: checked }))}
                    data-testid="switch-autoscale"
                  />
                </div>

                <div className="space-y-4">
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <Label>Minimum Capacity (vCores)</Label>
                      <span className="font-mono text-sm" data-testid="text-min-capacity">{autoscaleConfig.minCapacity}</span>
                    </div>
                    <Slider
                      value={[autoscaleConfig.minCapacity]}
                      onValueChange={(v) => setAutoscaleConfig(prev => ({ ...prev, minCapacity: v[0] }))}
                      min={1}
                      max={8}
                      step={1}
                      disabled={!autoscaleConfig.enabled}
                      data-testid="slider-min-capacity"
                    />
                  </div>

                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <Label>Maximum Capacity (vCores)</Label>
                      <span className="font-mono text-sm" data-testid="text-max-capacity">{autoscaleConfig.maxCapacity}</span>
                    </div>
                    <Slider
                      value={[autoscaleConfig.maxCapacity]}
                      onValueChange={(v) => setAutoscaleConfig(prev => ({ ...prev, maxCapacity: v[0] }))}
                      min={1}
                      max={16}
                      step={1}
                      disabled={!autoscaleConfig.enabled}
                      data-testid="slider-max-capacity"
                    />
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Target className="h-5 w-5 text-orange-500" />
                  Scale Triggers & Thresholds
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <Label>Scale-Up Threshold (CPU %)</Label>
                    <span className="font-mono text-sm text-orange-500" data-testid="text-scaleup-threshold">{autoscaleConfig.scaleUpThreshold}%</span>
                  </div>
                  <Slider
                    value={[autoscaleConfig.scaleUpThreshold]}
                    onValueChange={(v) => setAutoscaleConfig(prev => ({ ...prev, scaleUpThreshold: v[0] }))}
                    min={50}
                    max={95}
                    step={5}
                    disabled={!autoscaleConfig.enabled}
                    data-testid="slider-scaleup-threshold"
                  />
                </div>

                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <Label>Scale-Down Threshold (CPU %)</Label>
                    <span className="font-mono text-sm text-green-500" data-testid="text-scaledown-threshold">{autoscaleConfig.scaleDownThreshold}%</span>
                  </div>
                  <Slider
                    value={[autoscaleConfig.scaleDownThreshold]}
                    onValueChange={(v) => setAutoscaleConfig(prev => ({ ...prev, scaleDownThreshold: v[0] }))}
                    min={10}
                    max={50}
                    step={5}
                    disabled={!autoscaleConfig.enabled}
                    data-testid="slider-scaledown-threshold"
                  />
                </div>

                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <Label>Cooldown Period (minutes)</Label>
                    <span className="font-mono text-sm" data-testid="text-cooldown">{autoscaleConfig.cooldownMinutes} min</span>
                  </div>
                  <Slider
                    value={[autoscaleConfig.cooldownMinutes]}
                    onValueChange={(v) => setAutoscaleConfig(prev => ({ ...prev, cooldownMinutes: v[0] }))}
                    min={5}
                    max={60}
                    step={5}
                    disabled={!autoscaleConfig.enabled}
                    data-testid="slider-cooldown"
                  />
                </div>
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <DollarSign className="h-5 w-5 text-orange-500" />
                  Cost Optimization Strategies
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-4">
                  <div className="flex items-start gap-3 p-3 rounded-md border">
                    <CheckCircle className="h-5 w-5 text-green-500 mt-0.5" />
                    <div>
                      <p className="font-medium text-sm">Schedule-Based Scaling</p>
                      <p className="text-xs text-muted-foreground">
                        Pre-scale before known peak hours (e.g., 8:45 AM before 9 AM standup)
                      </p>
                    </div>
                  </div>

                  <div className="flex items-start gap-3 p-3 rounded-md border">
                    <CheckCircle className="h-5 w-5 text-green-500 mt-0.5" />
                    <div>
                      <p className="font-medium text-sm">Aggressive Scale-Down</p>
                      <p className="text-xs text-muted-foreground">
                        Configure lower scale-down threshold during weekends and holidays
                      </p>
                    </div>
                  </div>

                  <div className="flex items-start gap-3 p-3 rounded-md border">
                    <CheckCircle className="h-5 w-5 text-green-500 mt-0.5" />
                    <div>
                      <p className="font-medium text-sm">Refresh Window Optimization</p>
                      <p className="text-xs text-muted-foreground">
                        Schedule heavy refreshes during off-peak to minimize scale-up events
                      </p>
                    </div>
                  </div>

                  <div className="flex items-start gap-3 p-3 rounded-md border">
                    <Info className="h-5 w-5 text-blue-500 mt-0.5" />
                    <div>
                      <p className="font-medium text-sm">Reserved Instance Consideration</p>
                      <p className="text-xs text-muted-foreground">
                        If min capacity is consistently used, consider reserved pricing
                      </p>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Bell className="h-5 w-5 text-orange-500" />
                  Monitoring & Alerts
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-4">
                  <div className="flex items-center justify-between p-3 rounded-md border">
                    <div className="flex items-center gap-2">
                      <AlertTriangle className="h-4 w-4 text-orange-500" />
                      <span className="text-sm">High Memory Pressure</span>
                    </div>
                    <Badge variant="secondary">Enabled</Badge>
                  </div>

                  <div className="flex items-center justify-between p-3 rounded-md border">
                    <div className="flex items-center gap-2">
                      <Cpu className="h-4 w-4 text-orange-500" />
                      <span className="text-sm">CPU Threshold Exceeded</span>
                    </div>
                    <Badge variant="secondary">Enabled</Badge>
                  </div>

                  <div className="flex items-center justify-between p-3 rounded-md border">
                    <div className="flex items-center gap-2">
                      <Scale className="h-4 w-4 text-orange-500" />
                      <span className="text-sm">Scale Event Notification</span>
                    </div>
                    <Badge variant="secondary">Enabled</Badge>
                  </div>

                  <div className="flex items-center justify-between p-3 rounded-md border">
                    <div className="flex items-center gap-2">
                      <XCircle className="h-4 w-4 text-red-500" />
                      <span className="text-sm">Failed Refresh Alert</span>
                    </div>
                    <Badge variant="secondary">Enabled</Badge>
                  </div>

                  <Button variant="outline" className="w-full" data-testid="button-configure-alerts">
                    <Settings className="h-4 w-4 mr-2" />
                    Configure Alert Settings
                  </Button>
                </div>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Shield className="h-5 w-5 text-orange-500" />
                Best Practices
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                <div className="space-y-2 p-4 rounded-lg bg-muted/50">
                  <h4 className="font-medium text-sm">Start Conservative</h4>
                  <p className="text-xs text-muted-foreground">
                    Begin with higher thresholds and gradually optimize based on actual usage patterns.
                  </p>
                </div>

                <div className="space-y-2 p-4 rounded-lg bg-muted/50">
                  <h4 className="font-medium text-sm">Monitor Cooldown Impact</h4>
                  <p className="text-xs text-muted-foreground">
                    Too short cooldown may cause thrashing. Too long may leave capacity under-utilized.
                  </p>
                </div>

                <div className="space-y-2 p-4 rounded-lg bg-muted/50">
                  <h4 className="font-medium text-sm">Test During Low Usage</h4>
                  <p className="text-xs text-muted-foreground">
                    Validate autoscale configuration during off-peak hours before production rollout.
                  </p>
                </div>

                <div className="space-y-2 p-4 rounded-lg bg-muted/50">
                  <h4 className="font-medium text-sm">Review Weekly</h4>
                  <p className="text-xs text-muted-foreground">
                    Usage patterns change. Review and adjust thresholds based on capacity metrics app.
                  </p>
                </div>

                <div className="space-y-2 p-4 rounded-lg bg-muted/50">
                  <h4 className="font-medium text-sm">Set Realistic Bounds</h4>
                  <p className="text-xs text-muted-foreground">
                    Max capacity should handle unexpected spikes. Min should cover baseline operations.
                  </p>
                </div>

                <div className="space-y-2 p-4 rounded-lg bg-muted/50">
                  <h4 className="font-medium text-sm">Correlate with Costs</h4>
                  <p className="text-xs text-muted-foreground">
                    Track autoscale events against Azure billing to optimize cost-performance balance.
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
