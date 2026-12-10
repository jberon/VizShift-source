import { useState } from "react";
import { useDemoMode } from "@/contexts/DemoModeContext";
import { SampleDataBadge } from "@/components/SampleDataBadge";
import { DemoModeEmptyState } from "@/components/DemoModeEmptyState";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { 
  FileText, 
  ArrowRight, 
  CheckCircle2,
  AlertCircle,
  XCircle,
  AlertTriangle,
  Clock,
  Calendar,
  Users,
  Settings,
  Zap,
  Info,
  RefreshCw,
  Database,
  Mail,
  FolderOpen,
  Filter,
  Search,
  Play,
  Pause,
  RotateCcw,
  Download,
  Upload,
  Server,
  Gauge,
  Timer,
  HardDrive,
  Layers,
  FileCode,
  BookOpen
} from "lucide-react";

interface PaginatedReport {
  id: string;
  name: string;
  dataSource: string;
  dataSourceType: "SQL Server" | "Azure SQL" | "Power BI Dataset" | "Oracle" | "PostgreSQL";
  schedule: string;
  lastRun: string;
  status: "Active" | "Paused" | "Failed" | "Pending Migration";
  owner: string;
  migrationStatus: "Not Started" | "In Progress" | "Completed" | "N/A";
}

interface FeatureCompatibility {
  feature: string;
  ssrsSupport: "Full" | "Partial" | "None";
  paginatedSupport: "Full" | "Partial" | "None";
  notes: string;
  category: string;
}

interface MigrationIssue {
  issue: string;
  severity: "High" | "Medium" | "Low";
  solution: string;
}

const sampleReports: PaginatedReport[] = [
  { id: "1", name: "Monthly Sales Summary", dataSource: "SalesDB", dataSourceType: "SQL Server", schedule: "Monthly - 1st", lastRun: "2026-01-01 06:00", status: "Active", owner: "John Smith", migrationStatus: "Completed" },
  { id: "2", name: "Daily Inventory Report", dataSource: "InventoryDW", dataSourceType: "Azure SQL", schedule: "Daily - 5:00 AM", lastRun: "2026-01-29 05:00", status: "Active", owner: "Sarah Johnson", migrationStatus: "Completed" },
  { id: "3", name: "Customer Invoice Batch", dataSource: "FinanceDB", dataSourceType: "SQL Server", schedule: "Weekly - Monday", lastRun: "2026-01-27 08:00", status: "Active", owner: "Mike Chen", migrationStatus: "In Progress" },
  { id: "4", name: "HR Compliance Report", dataSource: "HRDB", dataSourceType: "Oracle", schedule: "Quarterly", lastRun: "2026-01-15 12:00", status: "Paused", owner: "Lisa Wong", migrationStatus: "Not Started" },
  { id: "5", name: "Shipping Labels Generator", dataSource: "LogisticsDB", dataSourceType: "PostgreSQL", schedule: "On-Demand", lastRun: "2026-01-28 14:30", status: "Active", owner: "Tom Brown", migrationStatus: "N/A" },
  { id: "6", name: "Financial Statement Pack", dataSource: "FinanceDW", dataSourceType: "Power BI Dataset", schedule: "Monthly - 5th", lastRun: "2026-01-05 09:00", status: "Failed", owner: "Emma Davis", migrationStatus: "Completed" },
  { id: "7", name: "Vendor Payment Summary", dataSource: "APDB", dataSourceType: "SQL Server", schedule: "Bi-Weekly", lastRun: "2026-01-15 07:00", status: "Active", owner: "James Wilson", migrationStatus: "In Progress" },
  { id: "8", name: "Regulatory Filing Report", dataSource: "ComplianceDB", dataSourceType: "Azure SQL", schedule: "Annually", lastRun: "2025-12-31 23:00", status: "Pending Migration", owner: "Anna Martinez", migrationStatus: "Not Started" },
];

const featureCompatibility: FeatureCompatibility[] = [
  { feature: "Tablix Data Regions", ssrsSupport: "Full", paginatedSupport: "Full", notes: "Tables, matrices, and lists fully supported", category: "Data Regions" },
  { feature: "Subreports", ssrsSupport: "Full", paginatedSupport: "Full", notes: "Direct migration supported", category: "Report Items" },
  { feature: "Drill-through Reports", ssrsSupport: "Full", paginatedSupport: "Full", notes: "Use Go to Report actions", category: "Interactivity" },
  { feature: "Parameters", ssrsSupport: "Full", paginatedSupport: "Full", notes: "All parameter types supported", category: "Parameters" },
  { feature: "Expressions", ssrsSupport: "Full", paginatedSupport: "Full", notes: "VB.NET expressions work identically", category: "Expressions" },
  { feature: "Custom Code", ssrsSupport: "Full", paginatedSupport: "Partial", notes: "Embedded code supported; external assemblies limited", category: "Custom Code" },
  { feature: "Report Parts", ssrsSupport: "Full", paginatedSupport: "None", notes: "Not supported; use copy/paste or subreports", category: "Report Items" },
  { feature: "Shared Datasets", ssrsSupport: "Full", paginatedSupport: "Partial", notes: "Use Power BI datasets instead", category: "Data" },
  { feature: "Shared Data Sources", ssrsSupport: "Full", paginatedSupport: "Partial", notes: "Managed via gateway connections", category: "Data" },
  { feature: "Document Map", ssrsSupport: "Full", paginatedSupport: "Full", notes: "Fully supported navigation", category: "Interactivity" },
  { feature: "Interactive Sorting", ssrsSupport: "Full", paginatedSupport: "Full", notes: "Works in online viewing", category: "Interactivity" },
  { feature: "Charts", ssrsSupport: "Full", paginatedSupport: "Full", notes: "All chart types supported", category: "Visualizations" },
  { feature: "Maps", ssrsSupport: "Full", paginatedSupport: "Partial", notes: "Bing Maps integration differs", category: "Visualizations" },
  { feature: "Gauges", ssrsSupport: "Full", paginatedSupport: "Full", notes: "Radial and linear gauges supported", category: "Visualizations" },
  { feature: "Data Alerts", ssrsSupport: "Full", paginatedSupport: "None", notes: "Use Power Automate for alerting", category: "Subscriptions" },
  { feature: "Caching", ssrsSupport: "Full", paginatedSupport: "Partial", notes: "Different caching mechanism in cloud", category: "Performance" },
  { feature: "Snapshots", ssrsSupport: "Full", paginatedSupport: "Partial", notes: "Manual snapshot creation available", category: "Performance" },
  { feature: "Report History", ssrsSupport: "Full", paginatedSupport: "Partial", notes: "Limited history in Power BI service", category: "Management" },
];

const migrationIssues: MigrationIssue[] = [
  { issue: "Custom assemblies referencing external DLLs", severity: "High", solution: "Convert logic to embedded code or move calculations to DAX in the dataset" },
  { issue: "SSRS-specific folder security", severity: "High", solution: "Recreate permissions using Power BI workspace roles and row-level security" },
  { issue: "Data-driven subscriptions with complex queries", severity: "Medium", solution: "Migrate subscription data to Power BI dataset or use Power Automate for complex scenarios" },
  { issue: "Report Parts referenced across multiple reports", severity: "Medium", solution: "Consolidate into subreports or duplicate the content in each report" },
  { issue: "Linked reports with different parameters", severity: "Medium", solution: "Create separate report files with pre-configured default parameters" },
  { issue: "Custom authentication for data sources", severity: "High", solution: "Configure equivalent authentication in On-premises data gateway" },
  { issue: "SSRS specific URL access parameters", severity: "Low", solution: "Update integration code to use Power BI REST API for report rendering" },
  { issue: "Report execution timeout settings", severity: "Low", solution: "Optimize queries; Premium capacity offers extended timeouts" },
];

const migrationSteps = [
  { step: 1, title: "Assessment & Inventory", description: "Catalog all SSRS reports, identify data sources, and document subscriptions", icon: Search },
  { step: 2, title: "Compatibility Analysis", description: "Run RDL files through compatibility analyzer, flag unsupported features", icon: FileCode },
  { step: 3, title: "Data Source Migration", description: "Set up Power BI datasets or configure gateway connections for on-premises sources", icon: Database },
  { step: 4, title: "Report Conversion", description: "Open RDL in Power BI Report Builder, update data source references", icon: RefreshCw },
  { step: 5, title: "Testing & Validation", description: "Compare output with original SSRS reports, validate calculations and formatting", icon: CheckCircle2 },
  { step: 6, title: "Subscription Recreation", description: "Set up Power BI subscriptions or Power Automate flows for distribution", icon: Mail },
  { step: 7, title: "User Training & Cutover", description: "Train users on Power BI service, redirect bookmarks, decommission SSRS", icon: Users },
];

const rdlChecklist = [
  { id: "datasource", label: "Data source connections are compatible", description: "SQL Server, Azure SQL, Oracle, and others supported via gateway" },
  { id: "expressions", label: "Expressions use supported VB.NET functions", description: "Most built-in functions work; custom code needs review" },
  { id: "customcode", label: "Custom code doesn't reference external assemblies", description: "Embedded code works; external DLLs need alternative approach" },
  { id: "subreports", label: "Subreports are self-contained", description: "Subreports migrate along with parent report" },
  { id: "parameters", label: "Parameters use supported data types", description: "All standard types supported including multi-value" },
  { id: "images", label: "Images use embedded or accessible external URLs", description: "Database images and HTTP URLs work" },
  { id: "fonts", label: "Fonts are standard or can be embedded", description: "PDF rendering may require font substitution" },
  { id: "drillthrough", label: "Drill-through targets exist in destination workspace", description: "Migrate related reports together" },
];

export default function PaginatedReportsManager() {
  const { isDemoMode } = useDemoMode();
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [dataSourceFilter, setDataSourceFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [checkedItems, setCheckedItems] = useState<Record<string, boolean>>({});

  const reports = isDemoMode ? sampleReports : [];

  const filteredReports = reports.filter(report => {
    const matchesStatus = statusFilter === "all" || report.status === statusFilter;
    const matchesDataSource = dataSourceFilter === "all" || report.dataSourceType === dataSourceFilter;
    const matchesSearch = report.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
                          report.owner.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesStatus && matchesDataSource && matchesSearch;
  });

  const getStatusBadge = (status: string) => {
    switch (status) {
      case "Active":
        return <Badge className="bg-green-600" data-testid={`badge-status-${status.toLowerCase()}`}><CheckCircle2 className="h-3 w-3 mr-1" />Active</Badge>;
      case "Paused":
        return <Badge className="bg-yellow-600" data-testid={`badge-status-${status.toLowerCase()}`}><Pause className="h-3 w-3 mr-1" />Paused</Badge>;
      case "Failed":
        return <Badge variant="destructive" data-testid={`badge-status-${status.toLowerCase()}`}><XCircle className="h-3 w-3 mr-1" />Failed</Badge>;
      case "Pending Migration":
        return <Badge className="bg-blue-600" data-testid={`badge-status-${status.toLowerCase()}`}><RotateCcw className="h-3 w-3 mr-1" />Pending</Badge>;
      default:
        return <Badge variant="outline">{status}</Badge>;
    }
  };

  const getMigrationBadge = (status: string) => {
    switch (status) {
      case "Completed":
        return <Badge className="bg-green-600" data-testid={`badge-migration-${status.toLowerCase()}`}><CheckCircle2 className="h-3 w-3 mr-1" />Completed</Badge>;
      case "In Progress":
        return <Badge className="bg-orange-600" data-testid={`badge-migration-${status.toLowerCase().replace(" ", "-")}`}><RefreshCw className="h-3 w-3 mr-1" />In Progress</Badge>;
      case "Not Started":
        return <Badge variant="outline" data-testid={`badge-migration-${status.toLowerCase().replace(" ", "-")}`}><Clock className="h-3 w-3 mr-1" />Not Started</Badge>;
      default:
        return <Badge variant="secondary" data-testid={`badge-migration-na`}>N/A</Badge>;
    }
  };

  const getSupportBadge = (level: string) => {
    switch (level) {
      case "Full":
        return <Badge className="bg-green-600" data-testid={`badge-support-${level.toLowerCase()}`}><CheckCircle2 className="h-3 w-3 mr-1" />Full</Badge>;
      case "Partial":
        return <Badge className="bg-yellow-600" data-testid={`badge-support-${level.toLowerCase()}`}><AlertTriangle className="h-3 w-3 mr-1" />Partial</Badge>;
      case "None":
        return <Badge variant="destructive" data-testid={`badge-support-${level.toLowerCase()}`}><XCircle className="h-3 w-3 mr-1" />None</Badge>;
      default:
        return null;
    }
  };

  const getSeverityBadge = (severity: string) => {
    switch (severity) {
      case "High":
        return <Badge variant="destructive" data-testid={`badge-severity-${severity.toLowerCase()}`}><AlertCircle className="h-3 w-3 mr-1" />High</Badge>;
      case "Medium":
        return <Badge className="bg-yellow-600" data-testid={`badge-severity-${severity.toLowerCase()}`}><AlertTriangle className="h-3 w-3 mr-1" />Medium</Badge>;
      case "Low":
        return <Badge className="bg-blue-600" data-testid={`badge-severity-${severity.toLowerCase()}`}><Info className="h-3 w-3 mr-1" />Low</Badge>;
      default:
        return null;
    }
  };

  const toggleChecklistItem = (id: string) => {
    setCheckedItems(prev => ({ ...prev, [id]: !prev[id] }));
  };

  const checkedCount = Object.values(checkedItems).filter(Boolean).length;

  return (
    <div className="container mx-auto p-6 max-w-7xl">
      <div className="mb-8">
        <div className="flex items-center gap-3 mb-2">
          <FileText className="h-8 w-8 text-orange-500" />
          <h1 className="text-3xl font-bold" data-testid="text-page-title">Paginated Reports Lifecycle Manager</h1>
          <Badge className="bg-orange-500">Power BI Tool</Badge>
        </div>
        <p className="text-muted-foreground text-lg">
          Manage Power BI Paginated Reports throughout their lifecycle - from SSRS migration to optimization
        </p>
      </div>

      <Tabs defaultValue="inventory" className="space-y-6">
        <TabsList data-testid="tabs-main">
          <TabsTrigger value="inventory" data-testid="tab-inventory">Report Inventory</TabsTrigger>
          <TabsTrigger value="migration" data-testid="tab-migration">SSRS Migration</TabsTrigger>
          <TabsTrigger value="subscriptions" data-testid="tab-subscriptions">Subscription Management</TabsTrigger>
          <TabsTrigger value="performance" data-testid="tab-performance">Performance Optimization</TabsTrigger>
        </TabsList>

        <TabsContent value="inventory" className="space-y-6">
          {!isDemoMode ? (
            <DemoModeEmptyState
              title="No paginated reports to show"
              description="Sample data for this workflow appears only in demo mode. Enable demo mode to explore the inventory with illustrative reports."
            />
          ) : (
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between gap-4 flex-wrap">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <Layers className="h-5 w-5 text-orange-500" />
                    Paginated Reports Inventory
                  </CardTitle>
                  <CardDescription>Manage and monitor all paginated reports in your environment</CardDescription>
                </div>
                <div className="flex items-center gap-2">
                  <SampleDataBadge />
                  <Badge variant="outline" className="bg-orange-500/10 text-orange-500">{filteredReports.length} reports</Badge>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap gap-4">
                <div className="flex-1 min-w-[200px]">
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <Input
                      placeholder="Search reports or owners..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      className="pl-10"
                      data-testid="input-search-reports"
                    />
                  </div>
                </div>
                <Select value={statusFilter} onValueChange={setStatusFilter}>
                  <SelectTrigger className="w-[180px]" data-testid="select-status-filter">
                    <Filter className="h-4 w-4 mr-2" />
                    <SelectValue placeholder="Filter by status" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Statuses</SelectItem>
                    <SelectItem value="Active">Active</SelectItem>
                    <SelectItem value="Paused">Paused</SelectItem>
                    <SelectItem value="Failed">Failed</SelectItem>
                    <SelectItem value="Pending Migration">Pending Migration</SelectItem>
                  </SelectContent>
                </Select>
                <Select value={dataSourceFilter} onValueChange={setDataSourceFilter}>
                  <SelectTrigger className="w-[180px]" data-testid="select-datasource-filter">
                    <Database className="h-4 w-4 mr-2" />
                    <SelectValue placeholder="Filter by data source" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Data Sources</SelectItem>
                    <SelectItem value="SQL Server">SQL Server</SelectItem>
                    <SelectItem value="Azure SQL">Azure SQL</SelectItem>
                    <SelectItem value="Power BI Dataset">Power BI Dataset</SelectItem>
                    <SelectItem value="Oracle">Oracle</SelectItem>
                    <SelectItem value="PostgreSQL">PostgreSQL</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <ScrollArea className="h-[500px]">
                <div className="rounded-md border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Report Name</TableHead>
                        <TableHead>Data Source</TableHead>
                        <TableHead>Schedule</TableHead>
                        <TableHead>Last Run</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead>Owner</TableHead>
                        <TableHead>Migration Status</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredReports.map((report) => (
                        <TableRow key={report.id} data-testid={`row-report-${report.id}`}>
                          <TableCell className="font-medium">
                            <div className="flex items-center gap-2">
                              <FileText className="h-4 w-4 text-orange-500" />
                              {report.name}
                            </div>
                          </TableCell>
                          <TableCell>
                            <div className="flex flex-col">
                              <span>{report.dataSource}</span>
                              <span className="text-xs text-muted-foreground">{report.dataSourceType}</span>
                            </div>
                          </TableCell>
                          <TableCell>
                            <div className="flex items-center gap-1">
                              <Calendar className="h-3 w-3 text-muted-foreground" />
                              {report.schedule}
                            </div>
                          </TableCell>
                          <TableCell>
                            <div className="flex items-center gap-1">
                              <Clock className="h-3 w-3 text-muted-foreground" />
                              {report.lastRun}
                            </div>
                          </TableCell>
                          <TableCell>{getStatusBadge(report.status)}</TableCell>
                          <TableCell>
                            <div className="flex items-center gap-1">
                              <Users className="h-3 w-3 text-muted-foreground" />
                              {report.owner}
                            </div>
                          </TableCell>
                          <TableCell>{getMigrationBadge(report.migrationStatus)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </ScrollArea>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-4 pt-4">
                <Card className="bg-green-500/10 border-green-500/20">
                  <CardContent className="pt-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-2xl font-bold text-green-600" data-testid="text-active-count">{reports.filter(r => r.status === "Active").length}</p>
                        <p className="text-sm text-muted-foreground">Active Reports</p>
                      </div>
                      <CheckCircle2 className="h-8 w-8 text-green-600" />
                    </div>
                  </CardContent>
                </Card>
                <Card className="bg-yellow-500/10 border-yellow-500/20">
                  <CardContent className="pt-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-2xl font-bold text-yellow-600" data-testid="text-paused-count">{reports.filter(r => r.status === "Paused").length}</p>
                        <p className="text-sm text-muted-foreground">Paused Reports</p>
                      </div>
                      <Pause className="h-8 w-8 text-yellow-600" />
                    </div>
                  </CardContent>
                </Card>
                <Card className="bg-red-500/10 border-red-500/20">
                  <CardContent className="pt-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-2xl font-bold text-red-600" data-testid="text-failed-count">{reports.filter(r => r.status === "Failed").length}</p>
                        <p className="text-sm text-muted-foreground">Failed Reports</p>
                      </div>
                      <XCircle className="h-8 w-8 text-red-600" />
                    </div>
                  </CardContent>
                </Card>
                <Card className="bg-orange-500/10 border-orange-500/20">
                  <CardContent className="pt-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-2xl font-bold text-orange-600" data-testid="text-migration-count">{reports.filter(r => r.migrationStatus === "In Progress").length}</p>
                        <p className="text-sm text-muted-foreground">Migrating</p>
                      </div>
                      <RefreshCw className="h-8 w-8 text-orange-600" />
                    </div>
                  </CardContent>
                </Card>
              </div>
            </CardContent>
          </Card>
          )}
        </TabsContent>

        <TabsContent value="migration" className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <ArrowRight className="h-5 w-5 text-orange-500" />
                  SSRS to Power BI Migration Workflow
                </CardTitle>
                <CardDescription>Step-by-step process for migrating SSRS reports</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-4">
                  {migrationSteps.map((step) => (
                    <div key={step.step} className="flex items-start gap-4 p-3 rounded-lg bg-orange-500/5 border border-orange-500/10" data-testid={`step-migration-${step.step}`}>
                      <div className="flex-shrink-0 w-8 h-8 rounded-full bg-orange-500 flex items-center justify-center text-white font-bold">
                        {step.step}
                      </div>
                      <div className="flex-1">
                        <div className="flex items-center gap-2">
                          <step.icon className="h-4 w-4 text-orange-500" />
                          <h4 className="font-semibold">{step.title}</h4>
                        </div>
                        <p className="text-sm text-muted-foreground mt-1">{step.description}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <FileCode className="h-5 w-5 text-orange-500" />
                  RDL File Analysis Checklist
                </CardTitle>
                <CardDescription>Verify report compatibility before migration ({checkedCount}/{rdlChecklist.length} checked)</CardDescription>
              </CardHeader>
              <CardContent>
                <ScrollArea className="h-[400px]">
                  <div className="space-y-3">
                    {rdlChecklist.map((item) => (
                      <div 
                        key={item.id} 
                        className="flex items-start gap-3 p-3 rounded-lg border hover-elevate cursor-pointer"
                        onClick={() => toggleChecklistItem(item.id)}
                        data-testid={`checkbox-rdl-${item.id}`}
                      >
                        <Checkbox 
                          checked={checkedItems[item.id] || false}
                          onCheckedChange={() => toggleChecklistItem(item.id)}
                        />
                        <div className="flex-1">
                          <p className={`font-medium ${checkedItems[item.id] ? "line-through text-muted-foreground" : ""}`}>
                            {item.label}
                          </p>
                          <p className="text-sm text-muted-foreground">{item.description}</p>
                        </div>
                        {checkedItems[item.id] && <CheckCircle2 className="h-5 w-5 text-green-600" />}
                      </div>
                    ))}
                  </div>
                </ScrollArea>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Settings className="h-5 w-5 text-orange-500" />
                Feature Compatibility Matrix
              </CardTitle>
              <CardDescription>Compare SSRS and Power BI Paginated Reports feature support</CardDescription>
            </CardHeader>
            <CardContent>
              <ScrollArea className="h-[400px]">
                <div className="rounded-md border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Category</TableHead>
                        <TableHead>Feature</TableHead>
                        <TableHead>SSRS Support</TableHead>
                        <TableHead>Paginated Support</TableHead>
                        <TableHead>Notes</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {featureCompatibility.map((feature, idx) => (
                        <TableRow key={idx} data-testid={`row-compatibility-${idx}`}>
                          <TableCell>
                            <Badge variant="outline">{feature.category}</Badge>
                          </TableCell>
                          <TableCell className="font-medium">{feature.feature}</TableCell>
                          <TableCell>{getSupportBadge(feature.ssrsSupport)}</TableCell>
                          <TableCell>{getSupportBadge(feature.paginatedSupport)}</TableCell>
                          <TableCell className="text-sm text-muted-foreground max-w-xs">{feature.notes}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </ScrollArea>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <AlertTriangle className="h-5 w-5 text-orange-500" />
                Common Migration Issues & Solutions
              </CardTitle>
              <CardDescription>Known challenges and recommended approaches</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {migrationIssues.map((issue, idx) => (
                  <Card key={idx} className="bg-muted/50" data-testid={`card-issue-${idx}`}>
                    <CardContent className="pt-4">
                      <div className="flex items-start justify-between gap-2 mb-2">
                        <h4 className="font-medium">{issue.issue}</h4>
                        {getSeverityBadge(issue.severity)}
                      </div>
                      <div className="flex items-start gap-2 mt-3 p-2 bg-green-500/10 rounded-md">
                        <Zap className="h-4 w-4 text-green-600 mt-0.5 flex-shrink-0" />
                        <p className="text-sm">{issue.solution}</p>
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="subscriptions" className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Mail className="h-5 w-5 text-orange-500" />
                  Email Delivery Configuration
                </CardTitle>
                <CardDescription>Set up email subscriptions for paginated reports</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="p-4 bg-orange-500/10 rounded-lg border border-orange-500/20">
                  <h4 className="font-semibold flex items-center gap-2 mb-3">
                    <Settings className="h-4 w-4" />
                    Subscription Settings
                  </h4>
                  <ul className="space-y-2 text-sm">
                    <li className="flex items-start gap-2">
                      <CheckCircle2 className="h-4 w-4 text-green-600 mt-0.5" />
                      <span><strong>Recipients:</strong> Individual emails, Microsoft 365 groups, or distribution lists</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle2 className="h-4 w-4 text-green-600 mt-0.5" />
                      <span><strong>Formats:</strong> PDF, Excel, Word, PowerPoint, CSV, MHTML, XML</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle2 className="h-4 w-4 text-green-600 mt-0.5" />
                      <span><strong>Attachment:</strong> Inline or as attachment (size limits apply)</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle2 className="h-4 w-4 text-green-600 mt-0.5" />
                      <span><strong>Subject Line:</strong> Customizable with report name and timestamp</span>
                    </li>
                  </ul>
                </div>
                <div className="p-4 bg-blue-500/10 rounded-lg border border-blue-500/20">
                  <h4 className="font-semibold flex items-center gap-2 mb-3">
                    <Info className="h-4 w-4 text-blue-600" />
                    Requirements
                  </h4>
                  <ul className="space-y-2 text-sm text-muted-foreground">
                    <li className="flex items-center gap-2">
                      <span className="w-1.5 h-1.5 bg-blue-600 rounded-full" />
                      Power BI Pro or Premium Per User license for each recipient
                    </li>
                    <li className="flex items-center gap-2">
                      <span className="w-1.5 h-1.5 bg-blue-600 rounded-full" />
                      Report must be published to a Premium or PPU workspace
                    </li>
                    <li className="flex items-center gap-2">
                      <span className="w-1.5 h-1.5 bg-blue-600 rounded-full" />
                      Maximum 24 subscription runs per day per report
                    </li>
                  </ul>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <FolderOpen className="h-5 w-5 text-orange-500" />
                  File Share Delivery (Premium)
                </CardTitle>
                <CardDescription>Configure file-based report distribution</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="p-4 bg-orange-500/10 rounded-lg border border-orange-500/20">
                  <h4 className="font-semibold flex items-center gap-2 mb-3">
                    <HardDrive className="h-4 w-4" />
                    Supported Destinations
                  </h4>
                  <ul className="space-y-2 text-sm">
                    <li className="flex items-start gap-2">
                      <CheckCircle2 className="h-4 w-4 text-green-600 mt-0.5" />
                      <span><strong>SharePoint Online:</strong> Direct integration with document libraries</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle2 className="h-4 w-4 text-green-600 mt-0.5" />
                      <span><strong>OneDrive for Business:</strong> Personal or shared folders</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <AlertTriangle className="h-4 w-4 text-yellow-600 mt-0.5" />
                      <span><strong>Network Shares:</strong> Requires Power Automate with on-premises gateway</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle2 className="h-4 w-4 text-green-600 mt-0.5" />
                      <span><strong>Azure Blob Storage:</strong> Via Power Automate connectors</span>
                    </li>
                  </ul>
                </div>
                <div className="p-4 bg-purple-500/10 rounded-lg border border-purple-500/20">
                  <h4 className="font-semibold flex items-center gap-2 mb-3">
                    <Zap className="h-4 w-4 text-purple-600" />
                    Power Automate Integration
                  </h4>
                  <p className="text-sm text-muted-foreground mb-2">
                    For advanced file distribution scenarios, use Power Automate flows:
                  </p>
                  <ul className="space-y-1 text-sm text-muted-foreground">
                    <li className="flex items-center gap-2">
                      <span className="w-1.5 h-1.5 bg-purple-600 rounded-full" />
                      Export Paginated Report action
                    </li>
                    <li className="flex items-center gap-2">
                      <span className="w-1.5 h-1.5 bg-purple-600 rounded-full" />
                      Dynamic file naming with timestamps
                    </li>
                    <li className="flex items-center gap-2">
                      <span className="w-1.5 h-1.5 bg-purple-600 rounded-full" />
                      Conditional distribution based on data
                    </li>
                  </ul>
                </div>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Database className="h-5 w-5 text-orange-500" />
                Data-Driven Subscriptions
              </CardTitle>
              <CardDescription>Personalized report delivery based on recipient data</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="p-4 bg-muted rounded-lg">
                  <h4 className="font-semibold mb-3 flex items-center gap-2">
                    <Server className="h-4 w-4 text-orange-500" />
                    How It Works
                  </h4>
                  <ol className="space-y-2 text-sm">
                    <li className="flex items-start gap-2">
                      <span className="w-5 h-5 rounded-full bg-orange-500 text-white text-xs flex items-center justify-center flex-shrink-0">1</span>
                      <span>Create a subscription table with recipient details and parameter values</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="w-5 h-5 rounded-full bg-orange-500 text-white text-xs flex items-center justify-center flex-shrink-0">2</span>
                      <span>Configure Power BI to read from the subscription dataset</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="w-5 h-5 rounded-full bg-orange-500 text-white text-xs flex items-center justify-center flex-shrink-0">3</span>
                      <span>Map columns to report parameters and delivery options</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="w-5 h-5 rounded-full bg-orange-500 text-white text-xs flex items-center justify-center flex-shrink-0">4</span>
                      <span>Each recipient gets a personalized report version</span>
                    </li>
                  </ol>
                </div>
                <div className="p-4 bg-muted rounded-lg">
                  <h4 className="font-semibold mb-3 flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-green-600" />
                    Benefits
                  </h4>
                  <ul className="space-y-2 text-sm">
                    <li className="flex items-start gap-2">
                      <Zap className="h-4 w-4 text-orange-500 mt-0.5" />
                      <span>Automated personalization at scale</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <Zap className="h-4 w-4 text-orange-500 mt-0.5" />
                      <span>Each user sees only their data</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <Zap className="h-4 w-4 text-orange-500 mt-0.5" />
                      <span>Centralized subscription management</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <Zap className="h-4 w-4 text-orange-500 mt-0.5" />
                      <span>Different formats per recipient</span>
                    </li>
                  </ul>
                </div>
                <div className="p-4 bg-muted rounded-lg">
                  <h4 className="font-semibold mb-3 flex items-center gap-2">
                    <AlertCircle className="h-4 w-4 text-yellow-600" />
                    Requirements
                  </h4>
                  <ul className="space-y-2 text-sm text-muted-foreground">
                    <li className="flex items-center gap-2">
                      <span className="w-1.5 h-1.5 bg-orange-500 rounded-full" />
                      Premium or Premium Per User capacity
                    </li>
                    <li className="flex items-center gap-2">
                      <span className="w-1.5 h-1.5 bg-orange-500 rounded-full" />
                      Power BI dataset with subscription data
                    </li>
                    <li className="flex items-center gap-2">
                      <span className="w-1.5 h-1.5 bg-orange-500 rounded-full" />
                      Report parameters matching data columns
                    </li>
                    <li className="flex items-center gap-2">
                      <span className="w-1.5 h-1.5 bg-orange-500 rounded-full" />
                      Valid email addresses in dataset
                    </li>
                  </ul>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Calendar className="h-5 w-5 text-orange-500" />
                Schedule Management
              </CardTitle>
              <CardDescription>Configure report delivery schedules</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="p-4 bg-orange-500/10 rounded-lg border border-orange-500/20">
                  <h4 className="font-semibold mb-2 flex items-center gap-2">
                    <Clock className="h-4 w-4" />
                    Frequency Options
                  </h4>
                  <ul className="space-y-1 text-sm text-muted-foreground">
                    <li>Daily (specific time)</li>
                    <li>Weekly (select days)</li>
                    <li>Monthly (date or ordinal)</li>
                    <li>Once (specific date/time)</li>
                  </ul>
                </div>
                <div className="p-4 bg-orange-500/10 rounded-lg border border-orange-500/20">
                  <h4 className="font-semibold mb-2 flex items-center gap-2">
                    <Timer className="h-4 w-4" />
                    Time Windows
                  </h4>
                  <ul className="space-y-1 text-sm text-muted-foreground">
                    <li>Start and end dates</li>
                    <li>Timezone configuration</li>
                    <li>After data refresh option</li>
                    <li>Business hours only</li>
                  </ul>
                </div>
                <div className="p-4 bg-orange-500/10 rounded-lg border border-orange-500/20">
                  <h4 className="font-semibold mb-2 flex items-center gap-2">
                    <RefreshCw className="h-4 w-4" />
                    Retry Settings
                  </h4>
                  <ul className="space-y-1 text-sm text-muted-foreground">
                    <li>Automatic retry on failure</li>
                    <li>Configurable retry count</li>
                    <li>Exponential backoff</li>
                    <li>Failure notifications</li>
                  </ul>
                </div>
                <div className="p-4 bg-orange-500/10 rounded-lg border border-orange-500/20">
                  <h4 className="font-semibold mb-2 flex items-center gap-2">
                    <Gauge className="h-4 w-4" />
                    Limits
                  </h4>
                  <ul className="space-y-1 text-sm text-muted-foreground">
                    <li>24 runs per report per day</li>
                    <li>Max attachment size: 25MB</li>
                    <li>Rendering timeout: 1 hour</li>
                    <li>1000 pages per export</li>
                  </ul>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="performance" className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Gauge className="h-5 w-5 text-orange-500" />
                  Report Rendering Performance Tips
                </CardTitle>
                <CardDescription>Optimize report generation speed</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-4">
                  {[
                    { title: "Limit Data Volume", description: "Use parameters to filter data at the source; avoid retrieving unnecessary rows", icon: Filter },
                    { title: "Optimize Queries", description: "Use indexed columns in WHERE clauses; avoid SELECT * patterns", icon: Database },
                    { title: "Reduce Subreport Usage", description: "Subreports execute separate queries; consolidate where possible", icon: Layers },
                    { title: "Simplify Expressions", description: "Move complex calculations to the dataset; avoid repeated calculations", icon: Zap },
                    { title: "Use Efficient Data Types", description: "Numeric comparisons are faster than string; use appropriate types", icon: Server },
                    { title: "Minimize Report Items", description: "Fewer items = faster rendering; combine where logical", icon: FileText },
                  ].map((tip, idx) => (
                    <div key={idx} className="flex items-start gap-3 p-3 rounded-lg bg-orange-500/5 border border-orange-500/10" data-testid={`tip-rendering-${idx}`}>
                      <tip.icon className="h-5 w-5 text-orange-500 mt-0.5" />
                      <div>
                        <h4 className="font-medium">{tip.title}</h4>
                        <p className="text-sm text-muted-foreground">{tip.description}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Database className="h-5 w-5 text-orange-500" />
                  Data Source Optimization
                </CardTitle>
                <CardDescription>Configure data sources for best performance</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-4">
                  <div className="p-4 bg-green-500/10 rounded-lg border border-green-500/20">
                    <h4 className="font-semibold flex items-center gap-2 mb-2 text-green-700 dark:text-green-400">
                      <CheckCircle2 className="h-4 w-4" />
                      Best Practices
                    </h4>
                    <ul className="space-y-2 text-sm">
                      <li className="flex items-start gap-2">
                        <span className="w-1.5 h-1.5 bg-green-600 rounded-full mt-2" />
                        Use stored procedures instead of inline SQL for complex queries
                      </li>
                      <li className="flex items-start gap-2">
                        <span className="w-1.5 h-1.5 bg-green-600 rounded-full mt-2" />
                        Configure connection pooling on the gateway
                      </li>
                      <li className="flex items-start gap-2">
                        <span className="w-1.5 h-1.5 bg-green-600 rounded-full mt-2" />
                        Use Power BI datasets for frequently accessed data
                      </li>
                      <li className="flex items-start gap-2">
                        <span className="w-1.5 h-1.5 bg-green-600 rounded-full mt-2" />
                        Place gateway near the data source geographically
                      </li>
                    </ul>
                  </div>
                  <div className="p-4 bg-red-500/10 rounded-lg border border-red-500/20">
                    <h4 className="font-semibold flex items-center gap-2 mb-2 text-red-700 dark:text-red-400">
                      <XCircle className="h-4 w-4" />
                      Anti-Patterns to Avoid
                    </h4>
                    <ul className="space-y-2 text-sm">
                      <li className="flex items-start gap-2">
                        <span className="w-1.5 h-1.5 bg-red-600 rounded-full mt-2" />
                        Querying entire tables without WHERE clauses
                      </li>
                      <li className="flex items-start gap-2">
                        <span className="w-1.5 h-1.5 bg-red-600 rounded-full mt-2" />
                        Using views with multiple joins as data sources
                      </li>
                      <li className="flex items-start gap-2">
                        <span className="w-1.5 h-1.5 bg-red-600 rounded-full mt-2" />
                        Cross-database queries through linked servers
                      </li>
                      <li className="flex items-start gap-2">
                        <span className="w-1.5 h-1.5 bg-red-600 rounded-full mt-2" />
                        Dynamic SQL that prevents query plan caching
                      </li>
                    </ul>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <HardDrive className="h-5 w-5 text-orange-500" />
                Parameter Caching & Snapshots
              </CardTitle>
              <CardDescription>Reduce query load with intelligent caching</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div>
                  <h4 className="font-semibold mb-3 flex items-center gap-2">
                    <Settings className="h-4 w-4 text-orange-500" />
                    Parameter Value Caching
                  </h4>
                  <div className="space-y-3 text-sm">
                    <p className="text-muted-foreground">
                      When report parameters have available values from queries, caching prevents repeated database calls:
                    </p>
                    <ul className="space-y-2">
                      <li className="flex items-start gap-2 p-2 bg-muted rounded">
                        <CheckCircle2 className="h-4 w-4 text-green-600 mt-0.5" />
                        <span>Use static lists for stable parameter values</span>
                      </li>
                      <li className="flex items-start gap-2 p-2 bg-muted rounded">
                        <CheckCircle2 className="h-4 w-4 text-green-600 mt-0.5" />
                        <span>Cache dataset results for parameter dropdowns</span>
                      </li>
                      <li className="flex items-start gap-2 p-2 bg-muted rounded">
                        <CheckCircle2 className="h-4 w-4 text-green-600 mt-0.5" />
                        <span>Set refresh schedules for parameter data</span>
                      </li>
                      <li className="flex items-start gap-2 p-2 bg-muted rounded">
                        <CheckCircle2 className="h-4 w-4 text-green-600 mt-0.5" />
                        <span>Use cascading parameters to limit options</span>
                      </li>
                    </ul>
                  </div>
                </div>
                <div>
                  <h4 className="font-semibold mb-3 flex items-center gap-2">
                    <HardDrive className="h-4 w-4 text-orange-500" />
                    Report Snapshots
                  </h4>
                  <div className="space-y-3 text-sm">
                    <p className="text-muted-foreground">
                      Pre-render reports for instant delivery without query execution:
                    </p>
                    <ul className="space-y-2">
                      <li className="flex items-start gap-2 p-2 bg-muted rounded">
                        <Zap className="h-4 w-4 text-orange-500 mt-0.5" />
                        <span>Schedule snapshots after data refresh</span>
                      </li>
                      <li className="flex items-start gap-2 p-2 bg-muted rounded">
                        <Zap className="h-4 w-4 text-orange-500 mt-0.5" />
                        <span>Use for high-traffic reports with stable data</span>
                      </li>
                      <li className="flex items-start gap-2 p-2 bg-muted rounded">
                        <Zap className="h-4 w-4 text-orange-500 mt-0.5" />
                        <span>Configure retention for historical access</span>
                      </li>
                      <li className="flex items-start gap-2 p-2 bg-muted rounded">
                        <Zap className="h-4 w-4 text-orange-500 mt-0.5" />
                        <span>Premium capacity required for server-side snapshots</span>
                      </li>
                    </ul>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Layers className="h-5 w-5 text-orange-500" />
                Large Report Handling
              </CardTitle>
              <CardDescription>Strategies for reports with high data volumes or many pages</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="p-4 bg-orange-500/10 rounded-lg border border-orange-500/20">
                  <h4 className="font-semibold mb-3 flex items-center gap-2">
                    <BookOpen className="h-4 w-4" />
                    Pagination Strategies
                  </h4>
                  <ul className="space-y-2 text-sm">
                    <li className="flex items-start gap-2">
                      <span className="w-1.5 h-1.5 bg-orange-500 rounded-full mt-2" />
                      Use page breaks to control document structure
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="w-1.5 h-1.5 bg-orange-500 rounded-full mt-2" />
                      Implement "Keep Together" property wisely
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="w-1.5 h-1.5 bg-orange-500 rounded-full mt-2" />
                      Consider splitting into multiple reports
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="w-1.5 h-1.5 bg-orange-500 rounded-full mt-2" />
                      Use parameters to filter large datasets
                    </li>
                  </ul>
                </div>
                <div className="p-4 bg-orange-500/10 rounded-lg border border-orange-500/20">
                  <h4 className="font-semibold mb-3 flex items-center gap-2">
                    <Download className="h-4 w-4" />
                    Export Considerations
                  </h4>
                  <ul className="space-y-2 text-sm">
                    <li className="flex items-start gap-2">
                      <span className="w-1.5 h-1.5 bg-orange-500 rounded-full mt-2" />
                      1000 page limit for PDF/Word exports
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="w-1.5 h-1.5 bg-orange-500 rounded-full mt-2" />
                      Excel has row limits per sheet (~1M rows)
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="w-1.5 h-1.5 bg-orange-500 rounded-full mt-2" />
                      Use CSV for unlimited row exports
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="w-1.5 h-1.5 bg-orange-500 rounded-full mt-2" />
                      Compress output files when possible
                    </li>
                  </ul>
                </div>
                <div className="p-4 bg-orange-500/10 rounded-lg border border-orange-500/20">
                  <h4 className="font-semibold mb-3 flex items-center gap-2">
                    <Timer className="h-4 w-4" />
                    Timeout Management
                  </h4>
                  <ul className="space-y-2 text-sm">
                    <li className="flex items-start gap-2">
                      <span className="w-1.5 h-1.5 bg-orange-500 rounded-full mt-2" />
                      Default timeout: 10 minutes (Pro)
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="w-1.5 h-1.5 bg-orange-500 rounded-full mt-2" />
                      Extended timeout: 60 minutes (Premium)
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="w-1.5 h-1.5 bg-orange-500 rounded-full mt-2" />
                      Optimize queries to stay within limits
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="w-1.5 h-1.5 bg-orange-500 rounded-full mt-2" />
                      Schedule during off-peak hours
                    </li>
                  </ul>
                </div>
              </div>

              <div className="mt-6 p-4 bg-blue-500/10 rounded-lg border border-blue-500/20">
                <h4 className="font-semibold flex items-center gap-2 mb-3">
                  <Info className="h-4 w-4 text-blue-600" />
                  Premium Capacity Benefits for Large Reports
                </h4>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 text-sm">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-green-600" />
                    <span>Extended rendering timeouts</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-green-600" />
                    <span>Higher memory allocation</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-green-600" />
                    <span>Dedicated compute resources</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-green-600" />
                    <span>Parallel subscription processing</span>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
