import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Progress } from "@/components/ui/progress";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { HelpTooltip } from "@/components/HelpTooltip";
import { useDemoMode } from "@/contexts/DemoModeContext";
import { SampleDataBadge } from "@/components/SampleDataBadge";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import {
  Database,
  Cloud,
  FileSpreadsheet,
  ExternalLink,
  Search,
  Plus,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  HelpCircle,
  Server,
  Plug,
  Shield,
  BarChart3,
  Filter,
  Download,
  Network,
  Zap,
} from "lucide-react";
import type { SourceSystem } from "@shared/schema";
import { csvField } from "@shared/csv";

const categoryIcons = {
  database: Database,
  cloud_app: Cloud,
  file_source: FileSpreadsheet,
  external_provider: ExternalLink,
};

const categoryLabels = {
  database: "Databases",
  cloud_app: "Cloud Applications",
  file_source: "File Sources",
  external_provider: "External Providers",
};

const categoryDescriptions = {
  database: "Internal databases like Clinical Data Warehouse, Epic Clarity, SQL Server instances",
  cloud_app: "SaaS applications like Salesforce, Workday, ServiceNow",
  file_source: "Excel files, CSVs, shared folder drops",
  external_provider: "Third-party data providers like Vizient, CMS, claims data",
};

const readinessColors = {
  ready: "bg-green-500/10 text-green-700 border-green-200",
  needs_gateway: "bg-yellow-500/10 text-yellow-700 border-yellow-200",
  needs_development: "bg-orange-500/10 text-orange-700 border-orange-200",
  not_compatible: "bg-red-500/10 text-red-700 border-red-200",
  unknown: "bg-gray-500/10 text-gray-700 border-gray-200",
};

const readinessLabels = {
  ready: "Ready for Migration",
  needs_gateway: "Gateway Required",
  needs_development: "Development Needed",
  not_compatible: "Not Compatible",
  unknown: "Assessment Needed",
};

const connectionMethodLabels = {
  native_connector: "Native Connector",
  gateway_required: "On-Premises Gateway",
  custom_api: "Custom API/Script",
  file_import: "File Import",
  dataflow: "Dataflow",
  not_supported: "Not Supported",
  unknown: "Unknown",
};

const demoSourceSystems: SourceSystem[] = [
  {
    id: "ss-1",
    name: "Clinical Data Warehouse",
    category: "database",
    vendor: "Oracle",
    systemType: "Analytics Data Warehouse",
    connectionString: "jdbc:oracle:thin:@cdw-prod.healthcare.local:1521:CDW",
    host: "cdw-prod.healthcare.local",
    port: 1521,
    database: "CDW",
    schema: "ANALYTICS",
    authMethod: "service_account",
    credentialOwner: "Analytics Team",
    credentialExpiry: new Date("2025-12-31"),
    connectionMethod: "gateway_required",
    powerbiConnectorName: "Oracle Database",
    gatewayRequired: 1,
    migrationReadiness: "needs_gateway",
    readinessScore: 75,
    readinessNotes: "Native Oracle connector available. Requires on-premises data gateway.",
    description: "Acme Health Analytics Archive - Primary enterprise data warehouse",
    department: "Enterprise Analytics",
    owner: "John Smith",
    contactEmail: "john.smith@acme-health.example",
    documentationUrl: null,
    dashboardCount: 145,
    lastAccessedAt: new Date("2025-01-28"),
    isActive: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
  },
  {
    id: "ss-2",
    name: "Epic Clarity",
    category: "database",
    vendor: "Epic Systems",
    systemType: "EHR Data Warehouse",
    connectionString: "Server=epic-clarity.acme-health.example;Database=Clarity",
    host: "epic-clarity.acme-health.example",
    port: 1433,
    database: "Clarity",
    schema: "dbo",
    authMethod: "service_account",
    credentialOwner: "Epic Integration Team",
    credentialExpiry: new Date("2025-06-30"),
    connectionMethod: "gateway_required",
    powerbiConnectorName: "SQL Server",
    gatewayRequired: 1,
    migrationReadiness: "needs_gateway",
    readinessScore: 80,
    readinessNotes: "SQL Server native connector. Requires gateway for on-prem access. Data classification required.",
    description: "Epic Clarity reporting database - Patient and clinical data",
    department: "Clinical Informatics",
    owner: "Sarah Johnson",
    contactEmail: "sarah.johnson@acme-health.example",
    documentationUrl: null,
    dashboardCount: 312,
    lastAccessedAt: new Date("2025-01-29"),
    isActive: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
  },
  {
    id: "ss-3",
    name: "Epic Caboodle",
    category: "database",
    vendor: "Epic Systems",
    systemType: "EHR Analytics Platform",
    connectionString: "Server=epic-caboodle.acme-health.example;Database=Caboodle",
    host: "epic-caboodle.acme-health.example",
    port: 1433,
    database: "Caboodle",
    schema: "dbo",
    authMethod: "service_account",
    credentialOwner: "Epic Integration Team",
    credentialExpiry: new Date("2025-06-30"),
    connectionMethod: "gateway_required",
    powerbiConnectorName: "SQL Server",
    gatewayRequired: 1,
    migrationReadiness: "needs_gateway",
    readinessScore: 80,
    readinessNotes: "Pre-built analytics models. Direct Power BI connector available with gateway.",
    description: "Epic Caboodle enterprise data warehouse - Curated analytics layer",
    department: "Clinical Informatics",
    owner: "Sarah Johnson",
    contactEmail: "sarah.johnson@acme-health.example",
    documentationUrl: null,
    dashboardCount: 87,
    lastAccessedAt: new Date("2025-01-29"),
    isActive: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
  },
  {
    id: "ss-4",
    name: "Salesforce Health Cloud",
    category: "cloud_app",
    vendor: "Salesforce",
    systemType: "CRM",
    connectionString: null,
    host: "acme-health.my.salesforce.com",
    port: null,
    database: null,
    schema: null,
    authMethod: "oauth",
    credentialOwner: "CRM Team",
    credentialExpiry: null,
    connectionMethod: "native_connector",
    powerbiConnectorName: "Salesforce Objects / Salesforce Reports",
    gatewayRequired: 0,
    migrationReadiness: "ready",
    readinessScore: 95,
    readinessNotes: "Native Power BI connector available. OAuth authentication supported.",
    description: "Salesforce Health Cloud - Patient engagement and care coordination",
    department: "Patient Experience",
    owner: "Mike Williams",
    contactEmail: "mike.williams@acme-health.example",
    documentationUrl: null,
    dashboardCount: 45,
    lastAccessedAt: new Date("2025-01-28"),
    isActive: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
  },
  {
    id: "ss-5",
    name: "Workday HCM",
    category: "cloud_app",
    vendor: "Workday",
    systemType: "HRIS",
    connectionString: null,
    host: "wd5.myworkday.com/acme-health",
    port: null,
    database: null,
    schema: null,
    authMethod: "oauth",
    credentialOwner: "HR Analytics",
    credentialExpiry: null,
    connectionMethod: "custom_api",
    powerbiConnectorName: null,
    gatewayRequired: 0,
    migrationReadiness: "needs_development",
    readinessScore: 60,
    readinessNotes: "No native connector. Use Workday REST API with Power Query custom connector or Dataflow.",
    description: "Workday Human Capital Management - HR, payroll, and workforce data",
    department: "Human Resources",
    owner: "Lisa Chen",
    contactEmail: "lisa.chen@acme-health.example",
    documentationUrl: null,
    dashboardCount: 28,
    lastAccessedAt: new Date("2025-01-27"),
    isActive: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
  },
  {
    id: "ss-6",
    name: "Finance Excel Drops",
    category: "file_source",
    vendor: "Microsoft",
    systemType: "Excel Files",
    connectionString: null,
    host: null,
    port: null,
    database: null,
    schema: null,
    authMethod: "file_share",
    credentialOwner: "Finance Team",
    credentialExpiry: null,
    connectionMethod: "file_import",
    powerbiConnectorName: "Excel / Folder",
    gatewayRequired: 1,
    migrationReadiness: "needs_gateway",
    readinessScore: 70,
    readinessNotes: "Use SharePoint or OneDrive for cloud-based refresh. Gateway needed for on-prem shares.",
    description: "Finance department Excel files dropped in shared folders",
    department: "Finance",
    owner: "Robert Davis",
    contactEmail: "robert.davis@acme-health.example",
    documentationUrl: null,
    dashboardCount: 34,
    lastAccessedAt: new Date("2025-01-28"),
    isActive: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
  },
  {
    id: "ss-7",
    name: "Operations Excel Reports",
    category: "file_source",
    vendor: "Microsoft",
    systemType: "Excel Files",
    connectionString: null,
    host: null,
    port: null,
    database: null,
    schema: null,
    authMethod: "file_share",
    credentialOwner: "Operations Team",
    credentialExpiry: null,
    connectionMethod: "file_import",
    powerbiConnectorName: "Excel / Folder",
    gatewayRequired: 1,
    migrationReadiness: "needs_gateway",
    readinessScore: 70,
    readinessNotes: "Recommend migrating to SharePoint Online for scheduled refresh capability.",
    description: "Operational reports and metrics in Excel format",
    department: "Operations",
    owner: "Jennifer Brown",
    contactEmail: "jennifer.brown@acme-health.example",
    documentationUrl: null,
    dashboardCount: 22,
    lastAccessedAt: new Date("2025-01-26"),
    isActive: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
  },
  {
    id: "ss-8",
    name: "Vizient Clinical Database",
    category: "external_provider",
    vendor: "Vizient",
    systemType: "Benchmarking",
    connectionString: null,
    host: "analytics.vizientinc.com",
    port: null,
    database: null,
    schema: null,
    authMethod: "api_key",
    credentialOwner: "Quality Team",
    credentialExpiry: new Date("2025-12-31"),
    connectionMethod: "custom_api",
    powerbiConnectorName: null,
    gatewayRequired: 0,
    migrationReadiness: "needs_development",
    readinessScore: 50,
    readinessNotes: "No native connector. Export data to blob storage or use custom API connector.",
    description: "Vizient clinical benchmarking and quality metrics",
    department: "Quality & Safety",
    owner: "Dr. Emily White",
    contactEmail: "emily.white@acme-health.example",
    documentationUrl: null,
    dashboardCount: 18,
    lastAccessedAt: new Date("2025-01-25"),
    isActive: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
  },
  {
    id: "ss-9",
    name: "CMS Quality Reporting",
    category: "external_provider",
    vendor: "CMS",
    systemType: "Regulatory Data",
    connectionString: null,
    host: "data.cms.gov",
    port: null,
    database: null,
    schema: null,
    authMethod: "api_key",
    credentialOwner: "Compliance Team",
    credentialExpiry: null,
    connectionMethod: "custom_api",
    powerbiConnectorName: null,
    gatewayRequired: 0,
    migrationReadiness: "needs_development",
    readinessScore: 45,
    readinessNotes: "Public API available. Recommend staging in Azure Data Lake for scheduled refresh.",
    description: "CMS quality measures and regulatory reporting data",
    department: "Compliance",
    owner: "Mark Thompson",
    contactEmail: "mark.thompson@acme-health.example",
    documentationUrl: null,
    dashboardCount: 12,
    lastAccessedAt: new Date("2025-01-20"),
    isActive: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
  },
  {
    id: "ss-10",
    name: "Claims Data Warehouse",
    category: "database",
    vendor: "Microsoft",
    systemType: "Claims Analytics",
    connectionString: "Server=claims-dw.acme-health.example;Database=ClaimsDW",
    host: "claims-dw.acme-health.example",
    port: 1433,
    database: "ClaimsDW",
    schema: "dbo",
    authMethod: "service_account",
    credentialOwner: "Revenue Cycle",
    credentialExpiry: new Date("2025-09-30"),
    connectionMethod: "gateway_required",
    powerbiConnectorName: "SQL Server",
    gatewayRequired: 1,
    migrationReadiness: "needs_gateway",
    readinessScore: 78,
    readinessNotes: "Standard SQL Server connection. Gateway required for on-premises access.",
    description: "Healthcare claims and revenue cycle data warehouse",
    department: "Revenue Cycle",
    owner: "Patricia Garcia",
    contactEmail: "patricia.garcia@acme-health.example",
    documentationUrl: null,
    dashboardCount: 67,
    lastAccessedAt: new Date("2025-01-29"),
    isActive: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
  },
];

export default function SourceSystemDiscovery() {
  const { isDemoMode } = useDemoMode();
  const { toast } = useToast();
  const [searchTerm, setSearchTerm] = useState("");
  const [activeCategory, setActiveCategory] = useState<string>("all");
  const [addDialogOpen, setAddDialogOpen] = useState(false);

  const { data: sourceSystems, isLoading, isError } = useQuery<SourceSystem[]>({
    queryKey: ["/api/source-systems"],
  });

  const displaySystems = isDemoMode ? demoSourceSystems : (sourceSystems ?? []);

  const filteredSystems = displaySystems.filter((system) => {
    const matchesSearch =
      system.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      system.vendor?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      system.department?.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesCategory = activeCategory === "all" || system.category === activeCategory;
    return matchesSearch && matchesCategory;
  });

  const handleExportInventory = () => {
    const headers = ["Name", "Category", "Vendor", "Type", "Readiness", "Readiness Score", "Connection Method", "Gateway Required", "Department", "Owner"];
    const rows = filteredSystems.map((system) => [
      system.name,
      system.category,
      system.vendor || "",
      system.systemType || "",
      system.migrationReadiness || "",
      system.readinessScore || "",
      system.connectionMethod || "",
      system.gatewayRequired ? "Yes" : "No",
      system.department || "",
      system.owner || "",
    ]);
    const csvContent = [headers.join(","), ...rows.map((row) => row.map(csvField).join(","))].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `source-systems-export-${new Date().toISOString().split("T")[0]}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const categoryCounts = {
    database: displaySystems.filter((s) => s.category === "database").length,
    cloud_app: displaySystems.filter((s) => s.category === "cloud_app").length,
    file_source: displaySystems.filter((s) => s.category === "file_source").length,
    external_provider: displaySystems.filter((s) => s.category === "external_provider").length,
  };

  const readinessSummary = {
    ready: displaySystems.filter((s) => s.migrationReadiness === "ready").length,
    needs_gateway: displaySystems.filter((s) => s.migrationReadiness === "needs_gateway").length,
    needs_development: displaySystems.filter((s) => s.migrationReadiness === "needs_development").length,
    not_compatible: displaySystems.filter((s) => s.migrationReadiness === "not_compatible").length,
    unknown: displaySystems.filter((s) => s.migrationReadiness === "unknown").length,
  };

  const totalDashboards = displaySystems.reduce((sum, s) => sum + (s.dashboardCount || 0), 0);
  const avgReadinessScore = displaySystems.length > 0
    ? Math.round(displaySystems.reduce((sum, s) => sum + (s.readinessScore || 0), 0) / displaySystems.length)
    : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Network className="h-6 w-6 text-primary" />
            Source System Discovery
            <SampleDataBadge />
          </h1>
          <p className="text-muted-foreground mt-1">
            Discover and catalog all data sources feeding your Qlik dashboards
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" data-testid="button-scan-sources">
            <RefreshCw className="h-4 w-4 mr-2" />
            Scan Scripts
          </Button>
          <Button variant="outline" size="sm" data-testid="button-export-inventory" onClick={handleExportInventory}>
            <Download className="h-4 w-4 mr-2" />
            Export
          </Button>
          <Dialog open={addDialogOpen} onOpenChange={setAddDialogOpen}>
            <DialogTrigger asChild>
              <Button size="sm" data-testid="button-add-source-system">
                <Plus className="h-4 w-4 mr-2" />
                Add Source
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-lg">
              <DialogHeader>
                <DialogTitle>Add Source System</DialogTitle>
                <DialogDescription>
                  Manually add a new data source to the inventory
                </DialogDescription>
              </DialogHeader>
              <div className="grid gap-4 py-4">
                <div className="grid gap-2">
                  <Label htmlFor="name">System Name</Label>
                  <Input id="name" placeholder="e.g., Clinical Data Warehouse, Epic Clarity" />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="category">Category</Label>
                  <Select>
                    <SelectTrigger>
                      <SelectValue placeholder="Select category" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="database">Database</SelectItem>
                      <SelectItem value="cloud_app">Cloud Application</SelectItem>
                      <SelectItem value="file_source">File Source</SelectItem>
                      <SelectItem value="external_provider">External Provider</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="vendor">Vendor</Label>
                  <Input id="vendor" placeholder="e.g., Oracle, Microsoft, Salesforce" />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="description">Description</Label>
                  <Textarea id="description" placeholder="Brief description of this data source" />
                </div>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setAddDialogOpen(false)}>Cancel</Button>
                <Button onClick={() => {
                  toast({ title: "Source system added", description: "The source system has been added to the inventory." });
                  setAddDialogOpen(false);
                }}>Add Source</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
            <CardTitle className="text-sm font-medium">Total Sources</CardTitle>
            <Server className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{displaySystems.length}</div>
            <p className="text-xs text-muted-foreground">Across all categories</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
            <CardTitle className="text-sm font-medium">Connected Dashboards</CardTitle>
            <BarChart3 className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{totalDashboards}</div>
            <p className="text-xs text-muted-foreground">Dependent on these sources</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
            <CardTitle className="text-sm font-medium">Migration Ready</CardTitle>
            <CheckCircle2 className="h-4 w-4 text-green-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-green-600">{readinessSummary.ready}</div>
            <p className="text-xs text-muted-foreground">Native Power BI connectors</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
            <CardTitle className="text-sm font-medium">Avg. Readiness Score</CardTitle>
            <Zap className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{avgReadinessScore}%</div>
            <Progress value={avgReadinessScore} className="mt-2" />
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 md:grid-cols-4">
        {(Object.keys(categoryIcons) as Array<keyof typeof categoryIcons>).map((category) => {
          const Icon = categoryIcons[category];
          const count = categoryCounts[category];
          const isActive = activeCategory === category;
          return (
            <Card
              key={category}
              className={`cursor-pointer transition-all hover-elevate ${isActive ? "ring-2 ring-primary" : ""}`}
              onClick={() => setActiveCategory(isActive ? "all" : category)}
              data-testid={`card-category-${category}`}
            >
              <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
                <div className="flex items-center gap-2">
                  <div className={`p-2 rounded-lg ${isActive ? "bg-primary/10" : "bg-muted"}`}>
                    <Icon className={`h-4 w-4 ${isActive ? "text-primary" : "text-muted-foreground"}`} />
                  </div>
                  <div>
                    <CardTitle className="text-sm font-medium">{categoryLabels[category]}</CardTitle>
                    <CardDescription className="text-xs">{categoryDescriptions[category]}</CardDescription>
                  </div>
                </div>
                <Badge variant={isActive ? "default" : "secondary"}>{count}</Badge>
              </CardHeader>
            </Card>
          );
        })}
      </div>

      <Card>
        <CardHeader>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle className="flex items-center gap-2">
                Source System Inventory
                <HelpTooltip content="Complete list of data sources discovered from Qlik load scripts and manual entries" />
                <SampleDataBadge />
              </CardTitle>
              <CardDescription>
                {filteredSystems.length} source{filteredSystems.length !== 1 ? "s" : ""} 
                {activeCategory !== "all" && ` in ${categoryLabels[activeCategory as keyof typeof categoryLabels]}`}
              </CardDescription>
            </div>
            <div className="flex gap-2">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  placeholder="Search sources..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="pl-9 w-64"
                  data-testid="input-search-sources"
                />
              </div>
              {activeCategory !== "all" && (
                <Button variant="ghost" size="sm" onClick={() => setActiveCategory("all")}>
                  <Filter className="h-4 w-4 mr-1" />
                  Clear Filter
                </Button>
              )}
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Source System</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Vendor</TableHead>
                <TableHead>Power BI Connection</TableHead>
                <TableHead>Readiness</TableHead>
                <TableHead className="text-right">Dashboards</TableHead>
                <TableHead>Owner</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredSystems.length === 0 && (
                <TableRow>
                  <TableCell colSpan={7} className="h-24 text-center text-sm text-muted-foreground" data-testid="text-no-source-systems">
                    {isLoading
                      ? "Loading source systems…"
                      : isError && !isDemoMode
                        ? "Couldn't load source systems — the backend is unreachable. Check the connection and retry."
                        : searchTerm || activeCategory !== "all"
                          ? "No source systems match your filters."
                          : "No source systems discovered yet. Scan your Qlik load scripts or add a source to get started."}
                  </TableCell>
                </TableRow>
              )}
              {filteredSystems.map((system) => {
                const CategoryIcon = categoryIcons[system.category as keyof typeof categoryIcons];
                return (
                  <TableRow key={system.id} data-testid={`row-source-${system.id}`}>
                    <TableCell>
                      <div className="flex items-center gap-3">
                        <div className="p-2 rounded-lg bg-muted">
                          <CategoryIcon className="h-4 w-4 text-muted-foreground" />
                        </div>
                        <div>
                          <div className="font-medium">{system.name}</div>
                          <div className="text-xs text-muted-foreground">{system.description?.substring(0, 50)}...</div>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className="text-xs">
                        {system.systemType || "N/A"}
                      </Badge>
                    </TableCell>
                    <TableCell>{system.vendor || "Unknown"}</TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        {system.connectionMethod === "native_connector" && (
                          <Tooltip>
                            <TooltipTrigger>
                              <CheckCircle2 className="h-4 w-4 text-green-500" />
                            </TooltipTrigger>
                            <TooltipContent>Native connector available</TooltipContent>
                          </Tooltip>
                        )}
                        {system.connectionMethod === "gateway_required" && (
                          <Tooltip>
                            <TooltipTrigger>
                              <Plug className="h-4 w-4 text-yellow-500" />
                            </TooltipTrigger>
                            <TooltipContent>Gateway required</TooltipContent>
                          </Tooltip>
                        )}
                        {system.connectionMethod === "custom_api" && (
                          <Tooltip>
                            <TooltipTrigger>
                              <AlertTriangle className="h-4 w-4 text-orange-500" />
                            </TooltipTrigger>
                            <TooltipContent>Custom development needed</TooltipContent>
                          </Tooltip>
                        )}
                        <span className="text-sm">
                          {connectionMethodLabels[system.connectionMethod as keyof typeof connectionMethodLabels]}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <Badge className={readinessColors[system.migrationReadiness as keyof typeof readinessColors]}>
                          {readinessLabels[system.migrationReadiness as keyof typeof readinessLabels]}
                        </Badge>
                        {system.readinessScore && (
                          <span className="text-xs text-muted-foreground">{system.readinessScore}%</span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="text-right font-medium">{system.dashboardCount}</TableCell>
                    <TableCell>
                      <Tooltip>
                        <TooltipTrigger>
                          <span className="text-sm">{system.owner || "Unassigned"}</span>
                        </TooltipTrigger>
                        <TooltipContent>
                          <p>{system.contactEmail || "No email"}</p>
                          <p className="text-xs text-muted-foreground">{system.department}</p>
                        </TooltipContent>
                      </Tooltip>
                    </TableCell>
                  </TableRow>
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
              <Shield className="h-5 w-5 text-primary" />
              Migration Readiness Summary
            </CardTitle>
            <CardDescription>Power BI compatibility assessment</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {(Object.keys(readinessLabels) as Array<keyof typeof readinessLabels>).map((status) => {
              const count = readinessSummary[status];
              const percentage = displaySystems.length > 0 ? Math.round((count / displaySystems.length) * 100) : 0;
              return (
                <div key={status} className="space-y-2">
                  <div className="flex items-center justify-between text-sm">
                    <div className="flex items-center gap-2">
                      <Badge className={readinessColors[status]}>{readinessLabels[status]}</Badge>
                    </div>
                    <span className="text-muted-foreground">{count} sources ({percentage}%)</span>
                  </div>
                  <Progress value={percentage} className="h-2" />
                </div>
              );
            })}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Plug className="h-5 w-5 text-primary" />
              Connection Method Distribution
            </CardTitle>
            <CardDescription>How sources will connect to Power BI</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-green-500" />
                  <span>Native Connectors</span>
                </div>
                <Badge variant="secondary">
                  {displaySystems.filter((s) => s.connectionMethod === "native_connector").length}
                </Badge>
              </div>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Plug className="h-4 w-4 text-yellow-500" />
                  <span>Gateway Required</span>
                </div>
                <Badge variant="secondary">
                  {displaySystems.filter((s) => s.connectionMethod === "gateway_required").length}
                </Badge>
              </div>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 text-orange-500" />
                  <span>Custom API/Development</span>
                </div>
                <Badge variant="secondary">
                  {displaySystems.filter((s) => s.connectionMethod === "custom_api").length}
                </Badge>
              </div>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <FileSpreadsheet className="h-4 w-4 text-blue-500" />
                  <span>File Import</span>
                </div>
                <Badge variant="secondary">
                  {displaySystems.filter((s) => s.connectionMethod === "file_import").length}
                </Badge>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}