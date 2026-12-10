import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useDemoMode } from "@/contexts/DemoModeContext";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Network,
  Search,
  Filter,
  Download,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Database,
  Cloud,
  FileSpreadsheet,
  Building2,
  ArrowRight,
  Users,
  Eye,
  Calendar,
  TrendingUp,
  Link2,
  Layers,
  Target,
} from "lucide-react";
import { csvField } from "@shared/csv";

interface ImpactEntry {
  id: string;
  dashboardId: string;
  dashboardName: string;
  department: string;
  viewers: number;
  lastAccessed: string;
  sources: {
    id: string;
    name: string;
    type: "database" | "cloud_app" | "file_source" | "external_provider";
    readiness: "ready" | "gateway_required" | "custom_api" | "not_supported";
    connectionType: string;
    tables: string[];
    qvdFiles: string[];
  }[];
  complexity: "low" | "medium" | "high" | "critical";
  migrationRisk: number;
  estimatedEffort: number;
}

const demoImpactData: ImpactEntry[] = [
  {
    id: "imp-1",
    dashboardId: "dash-1",
    dashboardName: "Patient Census Dashboard",
    department: "Nursing Operations",
    viewers: 342,
    lastAccessed: "2024-01-28",
    sources: [
      {
        id: "src-1",
        name: "Epic Clarity",
        type: "database",
        readiness: "ready",
        connectionType: "SQL Server",
        tables: ["Patient", "Encounter", "Bed_Status"],
        qvdFiles: ["PatientCensus.qvd", "BedManagement.qvd"],
      },
      {
        id: "src-2",
        name: "Epic Caboodle",
        type: "database",
        readiness: "ready",
        connectionType: "SQL Server",
        tables: ["ADT_Events", "Department"],
        qvdFiles: ["ADTEvents.qvd"],
      },
    ],
    complexity: "medium",
    migrationRisk: 25,
    estimatedEffort: 16,
  },
  {
    id: "imp-2",
    dashboardId: "dash-2",
    dashboardName: "Revenue Cycle Analytics",
    department: "Finance",
    viewers: 89,
    lastAccessed: "2024-01-28",
    sources: [
      {
        id: "src-3",
        name: "Claims Data Warehouse",
        type: "database",
        readiness: "gateway_required",
        connectionType: "Oracle",
        tables: ["Claims", "Payments", "Denials", "AR_Aging"],
        qvdFiles: ["Claims_Master.qvd", "Payments.qvd", "Denials.qvd"],
      },
      {
        id: "src-1",
        name: "Epic Clarity",
        type: "database",
        readiness: "ready",
        connectionType: "SQL Server",
        tables: ["Billing", "Charges"],
        qvdFiles: ["Billing.qvd"],
      },
      {
        id: "src-7",
        name: "Finance Excel Drops",
        type: "file_source",
        readiness: "gateway_required",
        connectionType: "Excel Files",
        tables: ["Budget_FY24", "Cost_Centers"],
        qvdFiles: ["Budget.qvd", "CostCenters.qvd"],
      },
    ],
    complexity: "high",
    migrationRisk: 45,
    estimatedEffort: 32,
  },
  {
    id: "imp-3",
    dashboardId: "dash-3",
    dashboardName: "Quality Metrics Dashboard",
    department: "Quality Improvement",
    viewers: 156,
    lastAccessed: "2024-01-27",
    sources: [
      {
        id: "src-8",
        name: "Vizient Clinical Database",
        type: "external_provider",
        readiness: "custom_api",
        connectionType: "SFTP + REST API",
        tables: ["CDB_Mortality", "CDB_LOS", "CDB_Readmissions"],
        qvdFiles: ["Vizient_Quality.qvd", "BenchmarkData.qvd"],
      },
      {
        id: "src-9",
        name: "CMS Quality Reporting",
        type: "external_provider",
        readiness: "custom_api",
        connectionType: "CSV Downloads",
        tables: ["HCAHPS", "VBP_Scores"],
        qvdFiles: ["CMS_Scores.qvd"],
      },
      {
        id: "src-1",
        name: "Epic Clarity",
        type: "database",
        readiness: "ready",
        connectionType: "SQL Server",
        tables: ["Quality_Measures"],
        qvdFiles: ["InternalQuality.qvd"],
      },
    ],
    complexity: "critical",
    migrationRisk: 72,
    estimatedEffort: 56,
  },
  {
    id: "imp-4",
    dashboardId: "dash-4",
    dashboardName: "HR Workforce Analytics",
    department: "Human Resources",
    viewers: 67,
    lastAccessed: "2024-01-25",
    sources: [
      {
        id: "src-5",
        name: "Workday HCM",
        type: "cloud_app",
        readiness: "custom_api",
        connectionType: "REST API",
        tables: ["Workers", "Compensation", "Turnover"],
        qvdFiles: ["Workforce.qvd", "Compensation.qvd"],
      },
      {
        id: "src-7",
        name: "HR Excel Reports",
        type: "file_source",
        readiness: "gateway_required",
        connectionType: "Excel Files",
        tables: ["Training_Records"],
        qvdFiles: ["Training.qvd"],
      },
    ],
    complexity: "medium",
    migrationRisk: 35,
    estimatedEffort: 24,
  },
  {
    id: "imp-5",
    dashboardId: "dash-5",
    dashboardName: "Population Health Dashboard",
    department: "Population Health",
    viewers: 234,
    lastAccessed: "2024-01-28",
    sources: [
      {
        id: "src-4",
        name: "Salesforce Health Cloud",
        type: "cloud_app",
        readiness: "ready",
        connectionType: "OAuth 2.0",
        tables: ["Patients", "CarePrograms", "OutreachCampaigns"],
        qvdFiles: ["PopHealth_Patients.qvd", "CareGaps.qvd"],
      },
      {
        id: "src-1",
        name: "Epic Clarity",
        type: "database",
        readiness: "ready",
        connectionType: "SQL Server",
        tables: ["Patient", "Diagnoses", "Labs"],
        qvdFiles: ["ClinicalData.qvd"],
      },
    ],
    complexity: "low",
    migrationRisk: 15,
    estimatedEffort: 12,
  },
  {
    id: "imp-6",
    dashboardId: "dash-6",
    dashboardName: "Supply Chain Dashboard",
    department: "Supply Chain",
    viewers: 45,
    lastAccessed: "2024-01-26",
    sources: [
      {
        id: "src-10",
        name: "Enterprise Warehouse",
        type: "database",
        readiness: "ready",
        connectionType: "Oracle",
        tables: ["Inventory", "PO_Headers", "Vendors"],
        qvdFiles: ["Inventory.qvd", "PurchaseOrders.qvd"],
      },
      {
        id: "src-7",
        name: "Operations Excel Files",
        type: "file_source",
        readiness: "gateway_required",
        connectionType: "Excel Files",
        tables: ["Price_Book"],
        qvdFiles: ["Pricing.qvd"],
      },
    ],
    complexity: "low",
    migrationRisk: 20,
    estimatedEffort: 8,
  },
];

const typeIcons = {
  database: Database,
  cloud_app: Cloud,
  file_source: FileSpreadsheet,
  external_provider: Building2,
};

const typeLabels = {
  database: "Database",
  cloud_app: "Cloud App",
  file_source: "File Source",
  external_provider: "External Provider",
};

const readinessColors = {
  ready: "bg-green-500/10 text-green-700 dark:text-green-400",
  gateway_required: "bg-yellow-500/10 text-yellow-700 dark:text-yellow-400",
  custom_api: "bg-orange-500/10 text-orange-700 dark:text-orange-400",
  not_supported: "bg-red-500/10 text-red-700 dark:text-red-400",
};

const readinessLabels = {
  ready: "Ready",
  gateway_required: "Gateway Needed",
  custom_api: "Custom API",
  not_supported: "Not Supported",
};

const complexityColors = {
  low: "bg-green-500/10 text-green-700 dark:text-green-400",
  medium: "bg-yellow-500/10 text-yellow-700 dark:text-yellow-400",
  high: "bg-orange-500/10 text-orange-700 dark:text-orange-400",
  critical: "bg-red-500/10 text-red-700 dark:text-red-400",
};

export default function ImpactMatrix() {
  const { isDemoMode } = useDemoMode();
  const [searchTerm, setSearchTerm] = useState("");
  const [departmentFilter, setDepartmentFilter] = useState<string>("all");
  const [complexityFilter, setComplexityFilter] = useState<string>("all");
  const [expandedRows, setExpandedRows] = useState<Set<string>>(new Set());

  const { data: apiData = [], isLoading } = useQuery<ImpactEntry[]>({
    queryKey: ["/api/impact-matrix"],
  });

  const impactData = isDemoMode ? demoImpactData : apiData;

  const departments = Array.from(new Set(impactData.map((d) => d.department)));

  const handleExportMatrix = () => {
    const headers = ["Dashboard", "Department", "Complexity", "Risk", "Sources", "Migration Effort (days)", "Viewers"];
    const rows = filteredData.map((entry) => [
      entry.dashboardName,
      entry.department,
      entry.complexity,
      entry.migrationRisk,
      entry.sources.map((s) => s.name).join("; "),
      entry.estimatedEffort,
      entry.viewers,
    ]);
    const csvContent = [headers.join(","), ...rows.map((row) => row.map(csvField).join(","))].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `impact-matrix-export-${new Date().toISOString().split("T")[0]}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const filteredData = impactData.filter((entry) => {
    const matchesSearch =
      entry.dashboardName.toLowerCase().includes(searchTerm.toLowerCase()) ||
      entry.sources.some((s) => s.name.toLowerCase().includes(searchTerm.toLowerCase()));
    const matchesDepartment = departmentFilter === "all" || entry.department === departmentFilter;
    const matchesComplexity = complexityFilter === "all" || entry.complexity === complexityFilter;
    return matchesSearch && matchesDepartment && matchesComplexity;
  });

  const toggleRow = (id: string) => {
    const newExpanded = new Set(expandedRows);
    if (newExpanded.has(id)) {
      newExpanded.delete(id);
    } else {
      newExpanded.add(id);
    }
    setExpandedRows(newExpanded);
  };

  const totalDashboards = impactData.length;
  const totalSources = new Set(impactData.flatMap((d) => d.sources.map((s) => s.id))).size;
  const avgRisk = impactData.length ? Math.round(impactData.reduce((sum, d) => sum + d.migrationRisk, 0) / impactData.length) : 0;
  const totalEffort = impactData.reduce((sum, d) => sum + d.estimatedEffort, 0);
  const readySources = new Set(impactData.flatMap((d) => d.sources.filter((s) => s.readiness === "ready").map((s) => s.id))).size;

  if (isLoading) {
    return (
      <div className="p-6 space-y-6">
        <Skeleton className="h-8 w-64" />
        <div className="grid gap-4 md:grid-cols-5">
          {[...Array(5)].map((_, i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
        <Skeleton className="h-96" />
      </div>
    );
  }

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2" data-testid="text-page-title">
            <Target className="h-6 w-6 text-primary" />
            Source-to-Dashboard Impact Matrix
          </h1>
          <p className="text-muted-foreground mt-1">
            Analyze dependencies between source systems and dashboards for migration planning
          </p>
        </div>
        <Button variant="outline" data-testid="button-export-matrix" onClick={handleExportMatrix}>
          <Download className="h-4 w-4 mr-2" />
          Export Matrix
        </Button>
      </div>

      <div className="grid gap-4 md:grid-cols-5">
        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-primary/10">
                <Layers className="h-5 w-5 text-primary" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Dashboards</p>
                <p className="text-2xl font-bold" data-testid="text-total-dashboards">{totalDashboards}</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-blue-500/10">
                <Link2 className="h-5 w-5 text-blue-600" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Unique Sources</p>
                <p className="text-2xl font-bold" data-testid="text-total-sources">{totalSources}</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-green-500/10">
                <CheckCircle2 className="h-5 w-5 text-green-600" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Ready Sources</p>
                <p className="text-2xl font-bold" data-testid="text-ready-sources">{readySources}</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-orange-500/10">
                <AlertTriangle className="h-5 w-5 text-orange-600" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Avg Risk Score</p>
                <p className="text-2xl font-bold" data-testid="text-avg-risk">{avgRisk}%</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-purple-500/10">
                <TrendingUp className="h-5 w-5 text-purple-600" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Total Effort</p>
                <p className="text-2xl font-bold" data-testid="text-total-effort">{totalEffort}h</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <CardTitle className="flex items-center gap-2">
              <Network className="h-5 w-5" />
              Dependency Analysis
            </CardTitle>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="Search dashboards or sources..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="pl-9 w-64"
                  data-testid="input-search-matrix"
                />
              </div>
              <Select value={departmentFilter} onValueChange={setDepartmentFilter}>
                <SelectTrigger className="w-40" data-testid="select-department-filter">
                  <Filter className="h-4 w-4 mr-2" />
                  <SelectValue placeholder="Department" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Departments</SelectItem>
                  {departments.map((dept) => (
                    <SelectItem key={dept} value={dept}>
                      {dept}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={complexityFilter} onValueChange={setComplexityFilter}>
                <SelectTrigger className="w-36" data-testid="select-complexity-filter">
                  <SelectValue placeholder="Complexity" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Levels</SelectItem>
                  <SelectItem value="low">Low</SelectItem>
                  <SelectItem value="medium">Medium</SelectItem>
                  <SelectItem value="high">High</SelectItem>
                  <SelectItem value="critical">Critical</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-[280px]">Dashboard</TableHead>
                <TableHead>Department</TableHead>
                <TableHead>Sources</TableHead>
                <TableHead>Viewers</TableHead>
                <TableHead>Complexity</TableHead>
                <TableHead>Risk</TableHead>
                <TableHead>Effort</TableHead>
                <TableHead className="text-right">Last Access</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredData.map((entry) => {
                const TypeIcon = typeIcons[entry.sources[0]?.type || "database"];
                const isExpanded = expandedRows.has(entry.id);
                return (
                  <>
                    <TableRow
                      key={entry.id}
                      className="cursor-pointer hover-elevate"
                      onClick={() => toggleRow(entry.id)}
                      data-testid={`row-dashboard-${entry.id}`}
                    >
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <Layers className="h-4 w-4 text-muted-foreground" />
                          <span className="font-medium">{entry.dashboardName}</span>
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline">{entry.department}</Badge>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1">
                          {entry.sources.slice(0, 3).map((source) => {
                            const SourceIcon = typeIcons[source.type];
                            return (
                              <Tooltip key={source.id}>
                                <TooltipTrigger asChild>
                                  <div
                                    className={`p-1 rounded ${readinessColors[source.readiness]}`}
                                  >
                                    <SourceIcon className="h-3 w-3" />
                                  </div>
                                </TooltipTrigger>
                                <TooltipContent>
                                  <p className="font-medium">{source.name}</p>
                                  <p className="text-xs text-muted-foreground">
                                    {readinessLabels[source.readiness]}
                                  </p>
                                </TooltipContent>
                              </Tooltip>
                            );
                          })}
                          {entry.sources.length > 3 && (
                            <Badge variant="secondary" className="text-xs">
                              +{entry.sources.length - 3}
                            </Badge>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1">
                          <Users className="h-3 w-3 text-muted-foreground" />
                          <span>{entry.viewers}</span>
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge className={complexityColors[entry.complexity]}>
                          {entry.complexity.charAt(0).toUpperCase() + entry.complexity.slice(1)}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <Progress
                            value={entry.migrationRisk}
                            className="w-16 h-2"
                          />
                          <span className="text-sm">{entry.migrationRisk}%</span>
                        </div>
                      </TableCell>
                      <TableCell>
                        <span className="font-medium">{entry.estimatedEffort}h</span>
                      </TableCell>
                      <TableCell className="text-right text-muted-foreground">
                        <div className="flex items-center justify-end gap-1">
                          <Calendar className="h-3 w-3" />
                          {new Date(entry.lastAccessed).toLocaleDateString()}
                        </div>
                      </TableCell>
                    </TableRow>
                    {isExpanded && (
                      <TableRow key={`${entry.id}-expanded`}>
                        <TableCell colSpan={8} className="bg-muted/30 p-4">
                          <div className="space-y-3">
                            <p className="text-sm font-medium">Connected Sources:</p>
                            <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                              {entry.sources.map((source) => {
                                const SourceIcon = typeIcons[source.type];
                                return (
                                  <Card key={source.id} className="border-dashed">
                                    <CardContent className="p-3">
                                      <div className="flex items-start gap-3">
                                        <div className={`p-2 rounded ${readinessColors[source.readiness]}`}>
                                          <SourceIcon className="h-4 w-4" />
                                        </div>
                                        <div className="flex-1 min-w-0">
                                          <p className="font-medium text-sm">{source.name}</p>
                                          <p className="text-xs text-muted-foreground">
                                            {source.connectionType}
                                          </p>
                                          <Badge
                                            className={`mt-1 text-xs ${readinessColors[source.readiness]}`}
                                          >
                                            {readinessLabels[source.readiness]}
                                          </Badge>
                                          <div className="mt-2 flex flex-wrap gap-1">
                                            {source.tables.slice(0, 3).map((table) => (
                                              <Badge key={table} variant="outline" className="text-xs">
                                                {table}
                                              </Badge>
                                            ))}
                                            {source.tables.length > 3 && (
                                              <Badge variant="secondary" className="text-xs">
                                                +{source.tables.length - 3}
                                              </Badge>
                                            )}
                                          </div>
                                          <div className="mt-1 flex flex-wrap gap-1">
                                            {source.qvdFiles.map((qvd) => (
                                              <Badge key={qvd} variant="secondary" className="text-xs bg-blue-500/10 text-blue-700 dark:text-blue-400">
                                                {qvd}
                                              </Badge>
                                            ))}
                                          </div>
                                        </div>
                                      </div>
                                    </CardContent>
                                  </Card>
                                );
                              })}
                            </div>
                          </div>
                        </TableCell>
                      </TableRow>
                    )}
                  </>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-orange-500" />
              High-Risk Dependencies
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {impactData
                .filter((d) => d.migrationRisk >= 40)
                .sort((a, b) => b.migrationRisk - a.migrationRisk)
                .slice(0, 4)
                .map((entry) => (
                  <div
                    key={entry.id}
                    className="flex items-center justify-between p-3 rounded-lg border"
                  >
                    <div className="flex items-center gap-3">
                      <Layers className="h-4 w-4 text-muted-foreground" />
                      <div>
                        <p className="font-medium text-sm">{entry.dashboardName}</p>
                        <p className="text-xs text-muted-foreground">
                          {entry.sources.length} sources · {entry.viewers} viewers
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Progress value={entry.migrationRisk} className="w-20 h-2" />
                      <span className="text-sm font-medium text-orange-600">
                        {entry.migrationRisk}%
                      </span>
                    </div>
                  </div>
                ))}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <CheckCircle2 className="h-5 w-5 text-green-500" />
              Ready for Migration
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {impactData
                .filter((d) => d.sources.every((s) => s.readiness === "ready"))
                .slice(0, 4)
                .map((entry) => (
                  <div
                    key={entry.id}
                    className="flex items-center justify-between p-3 rounded-lg border"
                  >
                    <div className="flex items-center gap-3">
                      <Layers className="h-4 w-4 text-muted-foreground" />
                      <div>
                        <p className="font-medium text-sm">{entry.dashboardName}</p>
                        <p className="text-xs text-muted-foreground">
                          {entry.sources.length} sources · All ready
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge className="bg-green-500/10 text-green-700 dark:text-green-400">
                        <CheckCircle2 className="h-3 w-3 mr-1" />
                        Ready
                      </Badge>
                    </div>
                  </div>
                ))}
              {impactData.filter((d) => d.sources.every((s) => s.readiness === "ready")).length === 0 && (
                <p className="text-sm text-muted-foreground text-center py-4">
                  No dashboards with all sources ready
                </p>
              )}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
