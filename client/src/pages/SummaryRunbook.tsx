import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  FileStack,
  Database,
  Code2,
  BarChart3,
  Layers,
  FileText,
  Download,
  RefreshCw,
  CheckCircle,
  AlertTriangle,
  Clock,
  TrendingUp,
  Users,
  Zap,
  Eye,
  Network,
  PieChart,
} from "lucide-react";
import { useDemoMode } from "@/contexts/DemoModeContext";
import type { ConversionJob, DataSource, Expression } from "@shared/schema";

function seededRandom(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
}

interface SummaryStats {
  totalApps: number;
  totalDataConnections: number;
  totalFields: number;
  totalMeasures: number;
  totalDimensions: number;
  totalSheets: number;
  totalObjects: number;
  totalScriptSections: number;
  totalExpressions: number;
  totalVariables: number;
  complexityBreakdown: {
    low: number;
    medium: number;
    high: number;
  };
  statusBreakdown: {
    completed: number;
    converting: number;
    pending: number;
    failed: number;
  };
  departmentBreakdown: { name: string; count: number; percentage: number }[];
  categoryBreakdown: { name: string; count: number }[];
  avgFieldsPerApp: number;
  avgExpressionsPerApp: number;
  estimatedMigrationHours: number;
  automationRate: number;
}

const generateSummaryStats = (
  jobs: ConversionJob[],
  dataSources: DataSource[],
  expressions: Expression[],
  seed: number
): SummaryStats => {
  const random = seededRandom(seed);
  
  const totalApps = jobs.length;
  const totalDataConnections = dataSources.length;
  const totalExpressions = expressions.length;
  
  const totalFields = jobs.reduce((sum, j) => sum + (j.fieldCount || Math.floor(random() * 30 + 10)), 0);
  const totalMeasures = Math.floor(totalExpressions * 0.6);
  const totalDimensions = Math.floor(totalExpressions * 0.4);
  const totalSheets = jobs.length * Math.floor(random() * 3 + 2);
  const totalObjects = totalSheets * Math.floor(random() * 8 + 5);
  const totalScriptSections = jobs.length * Math.floor(random() * 4 + 2);
  const totalVariables = Math.floor(totalExpressions * 0.3);
  
  const complexityBreakdown = {
    low: Math.floor(totalApps * 0.35),
    medium: Math.floor(totalApps * 0.45),
    high: Math.floor(totalApps * 0.20),
  };
  
  const statusBreakdown = {
    completed: jobs.filter(j => j.status === "completed").length,
    converting: jobs.filter(j => j.status === "converting").length,
    pending: jobs.filter(j => j.status === "pending").length,
    failed: jobs.filter(j => j.status === "failed").length,
  };
  
  const departments = ["Finance", "Operations", "Clinical", "HR", "IT", "Quality", "Research"];
  const departmentBreakdown = departments.map(name => {
    const count = jobs.filter(j => j.department === name).length || Math.floor(random() * 5 + 1);
    return { name, count, percentage: Math.round((count / Math.max(totalApps, 1)) * 100) };
  }).sort((a, b) => b.count - a.count);
  
  const categories = ["Wave 1", "Wave 2", "Wave 3", "Priority", "Archive"];
  const categoryBreakdown = categories.map(name => ({
    name,
    count: jobs.filter(j => j.category === name).length || Math.floor(random() * 8 + 2),
  }));
  
  return {
    totalApps,
    totalDataConnections,
    totalFields,
    totalMeasures,
    totalDimensions,
    totalSheets,
    totalObjects,
    totalScriptSections,
    totalExpressions,
    totalVariables,
    complexityBreakdown,
    statusBreakdown,
    departmentBreakdown,
    categoryBreakdown,
    avgFieldsPerApp: Math.round(totalFields / Math.max(totalApps, 1)),
    avgExpressionsPerApp: Math.round(totalExpressions / Math.max(totalApps, 1)),
    estimatedMigrationHours: Math.round(totalApps * 4.5 + totalExpressions * 0.2),
    automationRate: 72,
  };
};

export default function SummaryRunbook() {
  const { isDemoMode } = useDemoMode();
  const [activeTab, setActiveTab] = useState("overview");
  
  const { data: jobs = [] } = useQuery<ConversionJob[]>({
    queryKey: ["/api/jobs"],
  });
  
  const { data: dataSources = [] } = useQuery<DataSource[]>({
    queryKey: ["/api/data-sources"],
  });
  
  const { data: expressions = [] } = useQuery<Expression[]>({
    queryKey: ["/api/expressions"],
  });
  
  if (!isDemoMode) {
    return (
      <div className="p-6 space-y-6">
        <div className="flex items-center gap-3">
          <FileStack className="h-8 w-8 text-primary" />
          <div>
            <h1 className="text-2xl font-bold">Summary Runbook</h1>
            <p className="text-muted-foreground">Aggregate cross-environment statistics and migration overview</p>
          </div>
        </div>
        
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12">
            <FileStack className="h-12 w-12 text-muted-foreground mb-4" />
            <h3 className="text-lg font-semibold mb-2">Enable Demo Mode</h3>
            <p className="text-muted-foreground text-center max-w-md">
              Enable demo mode to see aggregate statistics across all Qlik applications including total counts, complexity analysis, and migration estimates.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }
  
  const stats = generateSummaryStats(jobs, dataSources, expressions, 54321);
  
  const handleExport = (format: "html" | "pdf" | "csv") => {
    if (format === "html") {
      const htmlContent = `
<!DOCTYPE html>
<html>
<head>
  <title>VizShift Summary Runbook</title>
  <style>
    body { font-family: Arial, sans-serif; padding: 40px; max-width: 1200px; margin: 0 auto; }
    h1 { color: #1e40af; border-bottom: 2px solid #1e40af; padding-bottom: 10px; }
    h2 { color: #374151; margin-top: 30px; }
    .stat-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 20px; margin: 20px 0; }
    .stat-card { background: #f3f4f6; padding: 20px; border-radius: 8px; text-align: center; }
    .stat-value { font-size: 32px; font-weight: bold; color: #1e40af; }
    .stat-label { color: #6b7280; margin-top: 5px; }
    table { width: 100%; border-collapse: collapse; margin: 20px 0; }
    th, td { border: 1px solid #e5e7eb; padding: 12px; text-align: left; }
    th { background: #f9fafb; font-weight: 600; }
    .badge { display: inline-block; padding: 4px 12px; border-radius: 4px; font-size: 12px; }
    .badge-green { background: #d1fae5; color: #065f46; }
    .badge-yellow { background: #fef3c7; color: #92400e; }
    .badge-red { background: #fee2e2; color: #991b1b; }
    .footer { margin-top: 40px; padding-top: 20px; border-top: 1px solid #e5e7eb; color: #6b7280; font-size: 12px; }
  </style>
</head>
<body>
  <h1>VizShift Summary Runbook</h1>
  <p>Generated: ${new Date().toLocaleDateString()} | Environment: Healthcare Enterprise</p>
  
  <h2>Environment Overview</h2>
  <div class="stat-grid">
    <div class="stat-card"><div class="stat-value">${stats.totalApps}</div><div class="stat-label">Total Applications</div></div>
    <div class="stat-card"><div class="stat-value">${stats.totalDataConnections}</div><div class="stat-label">Data Connections</div></div>
    <div class="stat-card"><div class="stat-value">${stats.totalFields.toLocaleString()}</div><div class="stat-label">Total Fields</div></div>
    <div class="stat-card"><div class="stat-value">${stats.totalExpressions}</div><div class="stat-label">Total Expressions</div></div>
  </div>
  
  <div class="stat-grid">
    <div class="stat-card"><div class="stat-value">${stats.totalMeasures}</div><div class="stat-label">Measures</div></div>
    <div class="stat-card"><div class="stat-value">${stats.totalDimensions}</div><div class="stat-label">Dimensions</div></div>
    <div class="stat-card"><div class="stat-value">${stats.totalSheets}</div><div class="stat-label">Sheets</div></div>
    <div class="stat-card"><div class="stat-value">${stats.totalObjects}</div><div class="stat-label">Visual Objects</div></div>
  </div>
  
  <h2>Migration Status</h2>
  <table>
    <tr><th>Status</th><th>Count</th><th>Percentage</th></tr>
    <tr><td><span class="badge badge-green">Completed</span></td><td>${stats.statusBreakdown.completed}</td><td>${Math.round((stats.statusBreakdown.completed / stats.totalApps) * 100)}%</td></tr>
    <tr><td><span class="badge badge-yellow">Converting</span></td><td>${stats.statusBreakdown.converting}</td><td>${Math.round((stats.statusBreakdown.converting / stats.totalApps) * 100)}%</td></tr>
    <tr><td><span class="badge badge-yellow">Pending</span></td><td>${stats.statusBreakdown.pending}</td><td>${Math.round((stats.statusBreakdown.pending / stats.totalApps) * 100)}%</td></tr>
    <tr><td><span class="badge badge-red">Failed</span></td><td>${stats.statusBreakdown.failed}</td><td>${Math.round((stats.statusBreakdown.failed / stats.totalApps) * 100)}%</td></tr>
  </table>
  
  <h2>Complexity Analysis</h2>
  <table>
    <tr><th>Complexity</th><th>Count</th><th>Estimated Hours</th></tr>
    <tr><td><span class="badge badge-green">Low</span></td><td>${stats.complexityBreakdown.low}</td><td>${stats.complexityBreakdown.low * 2}</td></tr>
    <tr><td><span class="badge badge-yellow">Medium</span></td><td>${stats.complexityBreakdown.medium}</td><td>${stats.complexityBreakdown.medium * 5}</td></tr>
    <tr><td><span class="badge badge-red">High</span></td><td>${stats.complexityBreakdown.high}</td><td>${stats.complexityBreakdown.high * 12}</td></tr>
  </table>
  
  <h2>Department Breakdown</h2>
  <table>
    <tr><th>Department</th><th>Applications</th><th>Percentage</th></tr>
    ${stats.departmentBreakdown.map(d => `<tr><td>${d.name}</td><td>${d.count}</td><td>${d.percentage}%</td></tr>`).join("")}
  </table>
  
  <h2>Migration Estimates</h2>
  <table>
    <tr><th>Metric</th><th>Value</th></tr>
    <tr><td>Total Estimated Hours</td><td>${stats.estimatedMigrationHours.toLocaleString()}</td></tr>
    <tr><td>Automation Rate</td><td>${stats.automationRate}%</td></tr>
    <tr><td>Manual Hours Required</td><td>${Math.round(stats.estimatedMigrationHours * (1 - stats.automationRate / 100)).toLocaleString()}</td></tr>
    <tr><td>Average Fields per App</td><td>${stats.avgFieldsPerApp}</td></tr>
    <tr><td>Average Expressions per App</td><td>${stats.avgExpressionsPerApp}</td></tr>
  </table>
  
  <div class="footer">
    <p>Generated by VizShift Enterprise Migration Platform</p>
    <p>This summary runbook provides aggregate statistics across all applications in your Qlik environment.</p>
  </div>
</body>
</html>`;
      const blob = new Blob([htmlContent], { type: "text/html" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "vizshift-summary-runbook.html";
      a.click();
      URL.revokeObjectURL(url);
    }
  };
  
  const completionPercentage = Math.round((stats.statusBreakdown.completed / Math.max(stats.totalApps, 1)) * 100);
  
  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <FileStack className="h-8 w-8 text-primary" />
          <div>
            <h1 className="text-2xl font-bold">Summary Runbook</h1>
            <p className="text-muted-foreground">Aggregate cross-environment statistics and migration overview</p>
          </div>
        </div>
        
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" data-testid="button-refresh">
            <RefreshCw className="h-4 w-4 mr-2" />
            Refresh
          </Button>
          <Button onClick={() => handleExport("html")} data-testid="button-export-html">
            <Download className="h-4 w-4 mr-2" />
            Export HTML
          </Button>
        </div>
      </div>
      
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Total Applications</p>
                <p className="text-3xl font-bold" data-testid="text-total-apps">{stats.totalApps}</p>
              </div>
              <div className="h-12 w-12 rounded-full bg-primary/10 flex items-center justify-center">
                <FileText className="h-6 w-6 text-primary" />
              </div>
            </div>
          </CardContent>
        </Card>
        
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Data Connections</p>
                <p className="text-3xl font-bold" data-testid="text-total-connections">{stats.totalDataConnections}</p>
              </div>
              <div className="h-12 w-12 rounded-full bg-chart-1/10 flex items-center justify-center">
                <Database className="h-6 w-6 text-chart-1" />
              </div>
            </div>
          </CardContent>
        </Card>
        
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Total Fields</p>
                <p className="text-3xl font-bold" data-testid="text-total-fields">{stats.totalFields.toLocaleString()}</p>
              </div>
              <div className="h-12 w-12 rounded-full bg-chart-2/10 flex items-center justify-center">
                <Layers className="h-6 w-6 text-chart-2" />
              </div>
            </div>
          </CardContent>
        </Card>
        
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Expressions</p>
                <p className="text-3xl font-bold" data-testid="text-total-expressions">{stats.totalExpressions}</p>
              </div>
              <div className="h-12 w-12 rounded-full bg-chart-3/10 flex items-center justify-center">
                <Code2 className="h-6 w-6 text-chart-3" />
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
      
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardContent className="pt-6">
            <div className="text-center">
              <p className="text-sm text-muted-foreground mb-1">Measures</p>
              <p className="text-2xl font-bold">{stats.totalMeasures}</p>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <div className="text-center">
              <p className="text-sm text-muted-foreground mb-1">Dimensions</p>
              <p className="text-2xl font-bold">{stats.totalDimensions}</p>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <div className="text-center">
              <p className="text-sm text-muted-foreground mb-1">Sheets</p>
              <p className="text-2xl font-bold">{stats.totalSheets}</p>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <div className="text-center">
              <p className="text-sm text-muted-foreground mb-1">Visual Objects</p>
              <p className="text-2xl font-bold">{stats.totalObjects}</p>
            </div>
          </CardContent>
        </Card>
      </div>
      
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <TrendingUp className="h-5 w-5" />
              Migration Progress
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="text-center">
              <p className="text-4xl font-bold text-primary">{completionPercentage}%</p>
              <p className="text-sm text-muted-foreground">Overall Completion</p>
            </div>
            <Progress value={completionPercentage} className="h-3" />
            <div className="grid grid-cols-2 gap-4 pt-4">
              <div className="flex items-center gap-2">
                <CheckCircle className="h-4 w-4 text-green-500" />
                <span className="text-sm">{stats.statusBreakdown.completed} Completed</span>
              </div>
              <div className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-blue-500" />
                <span className="text-sm">{stats.statusBreakdown.converting} Converting</span>
              </div>
              <div className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-yellow-500" />
                <span className="text-sm">{stats.statusBreakdown.pending} Pending</span>
              </div>
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-red-500" />
                <span className="text-sm">{stats.statusBreakdown.failed} Failed</span>
              </div>
            </div>
          </CardContent>
        </Card>
        
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <BarChart3 className="h-5 w-5" />
              Complexity Distribution
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-3">
              <div>
                <div className="flex justify-between text-sm mb-1">
                  <span className="flex items-center gap-2">
                    <Badge variant="outline" className="bg-green-500/10 text-green-600">Low</Badge>
                    {stats.complexityBreakdown.low} apps
                  </span>
                  <span>{Math.round((stats.complexityBreakdown.low / stats.totalApps) * 100)}%</span>
                </div>
                <Progress value={(stats.complexityBreakdown.low / stats.totalApps) * 100} className="h-2 bg-muted [&>div]:bg-green-500" />
              </div>
              <div>
                <div className="flex justify-between text-sm mb-1">
                  <span className="flex items-center gap-2">
                    <Badge variant="outline" className="bg-yellow-500/10 text-yellow-600">Medium</Badge>
                    {stats.complexityBreakdown.medium} apps
                  </span>
                  <span>{Math.round((stats.complexityBreakdown.medium / stats.totalApps) * 100)}%</span>
                </div>
                <Progress value={(stats.complexityBreakdown.medium / stats.totalApps) * 100} className="h-2 bg-muted [&>div]:bg-yellow-500" />
              </div>
              <div>
                <div className="flex justify-between text-sm mb-1">
                  <span className="flex items-center gap-2">
                    <Badge variant="outline" className="bg-red-500/10 text-red-600">High</Badge>
                    {stats.complexityBreakdown.high} apps
                  </span>
                  <span>{Math.round((stats.complexityBreakdown.high / stats.totalApps) * 100)}%</span>
                </div>
                <Progress value={(stats.complexityBreakdown.high / stats.totalApps) * 100} className="h-2 bg-muted [&>div]:bg-red-500" />
              </div>
            </div>
          </CardContent>
        </Card>
        
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Zap className="h-5 w-5" />
              Migration Estimates
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="text-center p-3 bg-muted/50 rounded-lg">
                <p className="text-2xl font-bold text-primary">{stats.estimatedMigrationHours.toLocaleString()}</p>
                <p className="text-xs text-muted-foreground">Total Hours</p>
              </div>
              <div className="text-center p-3 bg-muted/50 rounded-lg">
                <p className="text-2xl font-bold text-green-600">{stats.automationRate}%</p>
                <p className="text-xs text-muted-foreground">Automation Rate</p>
              </div>
            </div>
            <div className="pt-2 space-y-2">
              <div className="flex justify-between text-sm">
                <span>Manual Hours Required:</span>
                <span className="font-medium">{Math.round(stats.estimatedMigrationHours * (1 - stats.automationRate / 100)).toLocaleString()}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span>Automated Hours:</span>
                <span className="font-medium text-green-600">{Math.round(stats.estimatedMigrationHours * (stats.automationRate / 100)).toLocaleString()}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span>Avg Fields/App:</span>
                <span className="font-medium">{stats.avgFieldsPerApp}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span>Avg Expressions/App:</span>
                <span className="font-medium">{stats.avgExpressionsPerApp}</span>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
      
      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList>
          <TabsTrigger value="overview" data-testid="tab-overview">Overview</TabsTrigger>
          <TabsTrigger value="departments" data-testid="tab-departments">By Department</TabsTrigger>
          <TabsTrigger value="categories" data-testid="tab-categories">By Category</TabsTrigger>
        </TabsList>
        
        <TabsContent value="overview" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle>Environment Summary</CardTitle>
              <CardDescription>Complete inventory of your Qlik environment</CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Metric</TableHead>
                    <TableHead className="text-right">Count</TableHead>
                    <TableHead className="text-right">Per App Average</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  <TableRow>
                    <TableCell className="flex items-center gap-2">
                      <FileText className="h-4 w-4 text-muted-foreground" />
                      Applications
                    </TableCell>
                    <TableCell className="text-right font-medium">{stats.totalApps}</TableCell>
                    <TableCell className="text-right">-</TableCell>
                  </TableRow>
                  <TableRow>
                    <TableCell className="flex items-center gap-2">
                      <Database className="h-4 w-4 text-muted-foreground" />
                      Data Connections
                    </TableCell>
                    <TableCell className="text-right font-medium">{stats.totalDataConnections}</TableCell>
                    <TableCell className="text-right">{(stats.totalDataConnections / Math.max(stats.totalApps, 1)).toFixed(1)}</TableCell>
                  </TableRow>
                  <TableRow>
                    <TableCell className="flex items-center gap-2">
                      <Layers className="h-4 w-4 text-muted-foreground" />
                      Fields
                    </TableCell>
                    <TableCell className="text-right font-medium">{stats.totalFields.toLocaleString()}</TableCell>
                    <TableCell className="text-right">{stats.avgFieldsPerApp}</TableCell>
                  </TableRow>
                  <TableRow>
                    <TableCell className="flex items-center gap-2">
                      <Code2 className="h-4 w-4 text-muted-foreground" />
                      Expressions
                    </TableCell>
                    <TableCell className="text-right font-medium">{stats.totalExpressions}</TableCell>
                    <TableCell className="text-right">{stats.avgExpressionsPerApp}</TableCell>
                  </TableRow>
                  <TableRow>
                    <TableCell className="flex items-center gap-2">
                      <BarChart3 className="h-4 w-4 text-muted-foreground" />
                      Measures
                    </TableCell>
                    <TableCell className="text-right font-medium">{stats.totalMeasures}</TableCell>
                    <TableCell className="text-right">{(stats.totalMeasures / Math.max(stats.totalApps, 1)).toFixed(1)}</TableCell>
                  </TableRow>
                  <TableRow>
                    <TableCell className="flex items-center gap-2">
                      <Network className="h-4 w-4 text-muted-foreground" />
                      Dimensions
                    </TableCell>
                    <TableCell className="text-right font-medium">{stats.totalDimensions}</TableCell>
                    <TableCell className="text-right">{(stats.totalDimensions / Math.max(stats.totalApps, 1)).toFixed(1)}</TableCell>
                  </TableRow>
                  <TableRow>
                    <TableCell className="flex items-center gap-2">
                      <Eye className="h-4 w-4 text-muted-foreground" />
                      Sheets
                    </TableCell>
                    <TableCell className="text-right font-medium">{stats.totalSheets}</TableCell>
                    <TableCell className="text-right">{(stats.totalSheets / Math.max(stats.totalApps, 1)).toFixed(1)}</TableCell>
                  </TableRow>
                  <TableRow>
                    <TableCell className="flex items-center gap-2">
                      <PieChart className="h-4 w-4 text-muted-foreground" />
                      Visual Objects
                    </TableCell>
                    <TableCell className="text-right font-medium">{stats.totalObjects}</TableCell>
                    <TableCell className="text-right">{(stats.totalObjects / Math.max(stats.totalApps, 1)).toFixed(1)}</TableCell>
                  </TableRow>
                  <TableRow>
                    <TableCell className="flex items-center gap-2">
                      <FileStack className="h-4 w-4 text-muted-foreground" />
                      Script Sections
                    </TableCell>
                    <TableCell className="text-right font-medium">{stats.totalScriptSections}</TableCell>
                    <TableCell className="text-right">{(stats.totalScriptSections / Math.max(stats.totalApps, 1)).toFixed(1)}</TableCell>
                  </TableRow>
                  <TableRow>
                    <TableCell className="flex items-center gap-2">
                      <Code2 className="h-4 w-4 text-muted-foreground" />
                      Variables
                    </TableCell>
                    <TableCell className="text-right font-medium">{stats.totalVariables}</TableCell>
                    <TableCell className="text-right">{(stats.totalVariables / Math.max(stats.totalApps, 1)).toFixed(1)}</TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>
        
        <TabsContent value="departments" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Users className="h-5 w-5" />
                Applications by Department
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                {stats.departmentBreakdown.map((dept) => (
                  <div key={dept.name}>
                    <div className="flex justify-between text-sm mb-1">
                      <span className="font-medium">{dept.name}</span>
                      <span>{dept.count} apps ({dept.percentage}%)</span>
                    </div>
                    <Progress value={dept.percentage} className="h-2" />
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </TabsContent>
        
        <TabsContent value="categories" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle>Applications by Migration Wave</CardTitle>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Category</TableHead>
                    <TableHead className="text-right">Applications</TableHead>
                    <TableHead className="text-right">Percentage</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {stats.categoryBreakdown.map((cat) => (
                    <TableRow key={cat.name}>
                      <TableCell>
                        <Badge variant="outline">{cat.name}</Badge>
                      </TableCell>
                      <TableCell className="text-right font-medium">{cat.count}</TableCell>
                      <TableCell className="text-right">
                        {Math.round((cat.count / stats.totalApps) * 100)}%
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
