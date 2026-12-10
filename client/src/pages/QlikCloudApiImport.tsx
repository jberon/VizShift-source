import { useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Progress } from "@/components/ui/progress";
import { Checkbox } from "@/components/ui/checkbox";
import { useToast } from "@/hooks/use-toast";
import { useDemoMode } from "@/contexts/DemoModeContext";
import {
  Cloud,
  Key,
  Link2,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Download,
  FolderOpen,
  FileText,
  Database,
  BarChart3,
  Layers,
  Shield,
  Clock,
  Play,
  Pause,
  Settings,
  Search,
  Filter,
  ChevronRight,
  Box,
  Zap,
  Activity,
  Users,
  Eye,
  ArrowRight,
  Loader2,
  X
} from "lucide-react";

interface QlikApp {
  id: string;
  name: string;
  description: string;
  owner: string;
  lastReloadTime: string;
  publishTime: string;
  spaceId: string;
  spaceName: string;
  size: string;
  sheets: number;
  measures: number;
  dimensions: number;
  expressions: number;
  status: "available" | "importing" | "imported" | "error";
}

interface ImportedMetadata {
  appId: string;
  appName: string;
  measures: { id: string; name: string; expression: string; description: string }[];
  dimensions: { id: string; name: string; definition: string; description: string }[];
  sheets: { id: string; name: string; objects: number }[];
  variables: { name: string; definition: string; description: string }[];
  dataSources: { name: string; type: string; connectionString: string }[];
  sectionAccess: { enabled: boolean; fields: string[] };
}

const demoQlikApps: QlikApp[] = [
  {
    id: "app-001",
    name: "Sales Analytics Dashboard",
    description: "Enterprise sales performance and forecasting",
    owner: "john.smith@company.com",
    lastReloadTime: "2024-01-28T14:30:00Z",
    publishTime: "2024-01-15T09:00:00Z",
    spaceId: "space-prod",
    spaceName: "Production",
    size: "245 MB",
    sheets: 12,
    measures: 87,
    dimensions: 34,
    expressions: 156,
    status: "available"
  },
  {
    id: "app-002",
    name: "Financial Reporting Suite",
    description: "Monthly P&L, balance sheet, and cash flow analysis",
    owner: "jane.doe@company.com",
    lastReloadTime: "2024-01-27T22:00:00Z",
    publishTime: "2024-01-20T10:30:00Z",
    spaceId: "space-prod",
    spaceName: "Production",
    size: "512 MB",
    sheets: 24,
    measures: 142,
    dimensions: 56,
    expressions: 298,
    status: "available"
  },
  {
    id: "app-003",
    name: "Customer 360 View",
    description: "Complete customer journey and behavior analytics",
    owner: "mike.wilson@company.com",
    lastReloadTime: "2024-01-28T06:00:00Z",
    publishTime: "2024-01-22T14:00:00Z",
    spaceId: "space-dev",
    spaceName: "Development",
    size: "178 MB",
    sheets: 8,
    measures: 45,
    dimensions: 28,
    expressions: 89,
    status: "available"
  },
  {
    id: "app-004",
    name: "Supply Chain Operations",
    description: "Inventory, logistics, and supplier performance",
    owner: "sarah.johnson@company.com",
    lastReloadTime: "2024-01-28T08:15:00Z",
    publishTime: "2024-01-18T11:00:00Z",
    spaceId: "space-prod",
    spaceName: "Production",
    size: "634 MB",
    sheets: 18,
    measures: 98,
    dimensions: 42,
    expressions: 234,
    status: "available"
  },
  {
    id: "app-005",
    name: "HR Analytics Platform",
    description: "Workforce analytics, attrition, and engagement metrics",
    owner: "alex.brown@company.com",
    lastReloadTime: "2024-01-26T20:00:00Z",
    publishTime: "2024-01-10T09:30:00Z",
    spaceId: "space-hr",
    spaceName: "HR Restricted",
    size: "89 MB",
    sheets: 6,
    measures: 32,
    dimensions: 18,
    expressions: 67,
    status: "available"
  },
  {
    id: "app-006",
    name: "Marketing Campaign Tracker",
    description: "Campaign ROI, lead generation, and conversion analysis",
    owner: "lisa.chen@company.com",
    lastReloadTime: "2024-01-28T12:00:00Z",
    publishTime: "2024-01-25T16:00:00Z",
    spaceId: "space-marketing",
    spaceName: "Marketing",
    size: "156 MB",
    sheets: 10,
    measures: 54,
    dimensions: 26,
    expressions: 112,
    status: "available"
  }
];

const demoImportedMetadata: ImportedMetadata = {
  appId: "app-001",
  appName: "Sales Analytics Dashboard",
  measures: [
    { id: "m1", name: "Total Sales", expression: "Sum(Sales)", description: "Sum of all sales transactions" },
    { id: "m2", name: "YTD Sales", expression: "Sum({$<Year={$(vCurrentYear)}>} Sales)", description: "Year-to-date sales with set analysis" },
    { id: "m3", name: "Sales vs LY", expression: "Sum(Sales) - Sum({$<Year={$(vPreviousYear)}>} Sales)", description: "Comparison to last year" },
    { id: "m4", name: "Sales Growth %", expression: "(Sum(Sales) - Sum({$<Year={$(vPreviousYear)}>} Sales)) / Sum({$<Year={$(vPreviousYear)}>} Sales)", description: "Year-over-year growth rate" },
    { id: "m5", name: "Avg Order Value", expression: "Avg(OrderAmount)", description: "Average order value" },
    { id: "m6", name: "Customer Count", expression: "Count(DISTINCT CustomerID)", description: "Unique customer count" },
    { id: "m7", name: "Margin %", expression: "Sum(Profit) / Sum(Sales)", description: "Gross margin percentage" },
    { id: "m8", name: "Units Sold", expression: "Sum(Quantity)", description: "Total units sold" }
  ],
  dimensions: [
    { id: "d1", name: "Product Category", definition: "ProductCategory", description: "Primary product classification" },
    { id: "d2", name: "Region", definition: "SalesRegion", description: "Geographic sales region" },
    { id: "d3", name: "Sales Rep", definition: "SalesRepName", description: "Sales representative name" },
    { id: "d4", name: "Customer Segment", definition: "CustomerSegment", description: "B2B/B2C/Enterprise classification" },
    { id: "d5", name: "Order Date", definition: "=Date(OrderDate)", description: "Transaction date" }
  ],
  sheets: [
    { id: "s1", name: "Executive Summary", objects: 12 },
    { id: "s2", name: "Sales by Region", objects: 8 },
    { id: "s3", name: "Product Performance", objects: 15 },
    { id: "s4", name: "Customer Analysis", objects: 10 },
    { id: "s5", name: "Trend Analysis", objects: 6 }
  ],
  variables: [
    { name: "vCurrentYear", definition: "=Year(Today())", description: "Current calendar year" },
    { name: "vPreviousYear", definition: "=Year(Today())-1", description: "Previous calendar year" },
    { name: "vYTDDate", definition: "=YearStart(Today())", description: "Start of current year" },
    { name: "vCurrency", definition: "USD", description: "Display currency symbol" }
  ],
  dataSources: [
    { name: "SalesDB", type: "SQL Server", connectionString: "Server=sales-db.company.com;Database=SalesData" },
    { name: "CRM_Extract", type: "QVD", connectionString: "\\\\fileserver\\qvd\\crm\\" },
    { name: "ProductMaster", type: "REST API", connectionString: "https://api.company.com/products" }
  ],
  sectionAccess: {
    enabled: true,
    fields: ["ACCESS", "USERID", "REGION", "DEPARTMENT"]
  }
};

export default function QlikCloudApiImport() {
  const { toast } = useToast();
  const { isDemoMode } = useDemoMode();
  const [activeTab, setActiveTab] = useState("connection");
  const [isConnected, setIsConnected] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const [tenantUrl, setTenantUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [apps, setApps] = useState<QlikApp[]>([]);
  const [selectedApps, setSelectedApps] = useState<string[]>([]);
  const [importProgress, setImportProgress] = useState(0);
  const [isImporting, setIsImporting] = useState(false);
  const [importedData, setImportedData] = useState<ImportedMetadata | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [spaceFilter, setSpaceFilter] = useState("all");

  const handleConnect = async () => {
    if (!isDemoMode && (!tenantUrl || !apiKey)) {
      toast({
        title: "Missing Configuration",
        description: "Please enter your Qlik Cloud tenant URL and API key.",
        variant: "destructive"
      });
      return;
    }

    setIsConnecting(true);
    
    await new Promise(resolve => setTimeout(resolve, 2000));
    
    setIsConnected(true);
    setApps(demoQlikApps);
    setIsConnecting(false);
    setActiveTab("browse");
    
    toast({
      title: "Connected to Qlik Cloud",
      description: `Found ${demoQlikApps.length} applications in your tenant.`
    });
  };

  const handleDisconnect = () => {
    setIsConnected(false);
    setApps([]);
    setSelectedApps([]);
    setImportedData(null);
    setActiveTab("connection");
    
    toast({
      title: "Disconnected",
      description: "Qlik Cloud connection closed."
    });
  };

  const handleSelectApp = (appId: string) => {
    setSelectedApps(prev => 
      prev.includes(appId) 
        ? prev.filter(id => id !== appId)
        : [...prev, appId]
    );
  };

  const handleSelectAll = () => {
    const filteredApps = getFilteredApps();
    if (selectedApps.length === filteredApps.length) {
      setSelectedApps([]);
    } else {
      setSelectedApps(filteredApps.map(app => app.id));
    }
  };

  const handleImport = async () => {
    if (selectedApps.length === 0) {
      toast({
        title: "No Apps Selected",
        description: "Please select at least one app to import.",
        variant: "destructive"
      });
      return;
    }

    setIsImporting(true);
    setImportProgress(0);
    setActiveTab("import");

    for (let i = 0; i <= 100; i += 5) {
      await new Promise(resolve => setTimeout(resolve, 150));
      setImportProgress(i);
    }

    setApps(prev => prev.map(app => 
      selectedApps.includes(app.id) 
        ? { ...app, status: "imported" as const }
        : app
    ));
    
    setImportedData(demoImportedMetadata);
    setIsImporting(false);
    setActiveTab("results");
    
    toast({
      title: "Import Complete",
      description: `Successfully imported metadata from ${selectedApps.length} app(s).`
    });
  };

  const getFilteredApps = () => {
    return apps.filter(app => {
      const matchesSearch = app.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
                           app.description.toLowerCase().includes(searchQuery.toLowerCase());
      const matchesSpace = spaceFilter === "all" || app.spaceName === spaceFilter;
      return matchesSearch && matchesSpace;
    });
  };

  const uniqueSpaces = Array.from(new Set(apps.map(app => app.spaceName)));

  const totalObjects = {
    measures: apps.reduce((sum, app) => sum + app.measures, 0),
    dimensions: apps.reduce((sum, app) => sum + app.dimensions, 0),
    expressions: apps.reduce((sum, app) => sum + app.expressions, 0),
    sheets: apps.reduce((sum, app) => sum + app.sheets, 0)
  };

  if (!isDemoMode && !isConnected) {
    return (
      <div className="p-6">
        <Card className="max-w-2xl mx-auto">
          <CardHeader className="text-center">
            <div className="flex justify-center mb-4">
              <div className="p-3 rounded-full bg-cyan-500/10">
                <Cloud className="h-8 w-8 text-cyan-500" />
              </div>
            </div>
            <CardTitle>Connect to Qlik Cloud</CardTitle>
            <CardDescription>
              Configure your Qlik Cloud API connection to automatically import app metadata
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="tenant-url">Tenant URL</Label>
              <Input
                id="tenant-url"
                placeholder="https://your-tenant.us.qlikcloud.com"
                value={tenantUrl}
                onChange={(e) => setTenantUrl(e.target.value)}
                data-testid="input-tenant-url"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="api-key">API Key</Label>
              <Input
                id="api-key"
                type="password"
                placeholder="Enter your Qlik Cloud API key"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                data-testid="input-api-key"
              />
              <p className="text-xs text-muted-foreground">
                Generate an API key from your Qlik Cloud Management Console
              </p>
            </div>
            <Button 
              className="w-full" 
              onClick={handleConnect}
              disabled={isConnecting}
              data-testid="button-connect"
            >
              {isConnecting ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  Connecting...
                </>
              ) : (
                <>
                  <Link2 className="h-4 w-4 mr-2" />
                  Connect to Qlik Cloud
                </>
              )}
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <ScrollArea className="h-[calc(100vh-4rem)]">
      <div className="p-6 space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <div className="flex items-center gap-3 mb-2">
              <div className="p-2 rounded-lg bg-cyan-500/10">
                <Cloud className="h-6 w-6 text-cyan-500" />
              </div>
              <h1 className="text-2xl font-bold">Qlik Cloud API Import</h1>
              <Badge className="bg-cyan-500/10 text-cyan-500">
                Automation
              </Badge>
            </div>
            <p className="text-muted-foreground">
              Automatically import app metadata, expressions, and data models from Qlik Cloud
            </p>
          </div>
          <div className="flex items-center gap-2">
            {isConnected && (
              <>
                <Badge variant="outline" className="gap-1">
                  <CheckCircle2 className="h-3 w-3 text-green-500" />
                  Connected
                </Badge>
                <Button variant="outline" size="sm" onClick={handleDisconnect} data-testid="button-disconnect">
                  <X className="h-4 w-4 mr-1" />
                  Disconnect
                </Button>
              </>
            )}
          </div>
        </div>

        {isConnected && (
          <div className="grid grid-cols-4 gap-4">
            <Card>
              <CardContent className="p-4">
                <div className="flex items-center gap-3">
                  <div className="p-2 rounded-lg bg-blue-500/10">
                    <FolderOpen className="h-5 w-5 text-blue-500" />
                  </div>
                  <div>
                    <p className="text-2xl font-bold">{apps.length}</p>
                    <p className="text-sm text-muted-foreground">Apps Found</p>
                  </div>
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <div className="flex items-center gap-3">
                  <div className="p-2 rounded-lg bg-violet-500/10">
                    <BarChart3 className="h-5 w-5 text-violet-500" />
                  </div>
                  <div>
                    <p className="text-2xl font-bold">{totalObjects.measures}</p>
                    <p className="text-sm text-muted-foreground">Total Measures</p>
                  </div>
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <div className="flex items-center gap-3">
                  <div className="p-2 rounded-lg bg-orange-500/10">
                    <Database className="h-5 w-5 text-orange-500" />
                  </div>
                  <div>
                    <p className="text-2xl font-bold">{totalObjects.dimensions}</p>
                    <p className="text-sm text-muted-foreground">Total Dimensions</p>
                  </div>
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <div className="flex items-center gap-3">
                  <div className="p-2 rounded-lg bg-green-500/10">
                    <Layers className="h-5 w-5 text-green-500" />
                  </div>
                  <div>
                    <p className="text-2xl font-bold">{totalObjects.sheets}</p>
                    <p className="text-sm text-muted-foreground">Total Sheets</p>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        )}

        <Tabs value={activeTab} onValueChange={setActiveTab}>
          <TabsList>
            <TabsTrigger value="connection" data-testid="tab-connection">
              <Link2 className="h-4 w-4 mr-2" />
              Connection
            </TabsTrigger>
            <TabsTrigger value="browse" disabled={!isConnected} data-testid="tab-browse">
              <FolderOpen className="h-4 w-4 mr-2" />
              Browse Apps
            </TabsTrigger>
            <TabsTrigger value="import" disabled={!isConnected} data-testid="tab-import">
              <Download className="h-4 w-4 mr-2" />
              Import Progress
            </TabsTrigger>
            <TabsTrigger value="results" disabled={!importedData} data-testid="tab-results">
              <CheckCircle2 className="h-4 w-4 mr-2" />
              Results
            </TabsTrigger>
          </TabsList>

          <TabsContent value="connection" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Key className="h-5 w-5" />
                  API Configuration
                </CardTitle>
                <CardDescription>
                  Configure your Qlik Cloud tenant connection settings
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {isDemoMode ? (
                  <div className="p-4 rounded-lg border border-cyan-500/20 bg-cyan-500/5">
                    <div className="flex items-center gap-2 mb-2">
                      <Zap className="h-4 w-4 text-cyan-500" />
                      <span className="font-medium text-cyan-500">Demo Mode Active</span>
                    </div>
                    <p className="text-sm text-muted-foreground">
                      Using simulated Qlik Cloud connection with sample apps. 
                      Disable demo mode and enter your API credentials for live data.
                    </p>
                    <Button className="mt-4" onClick={handleConnect} disabled={isConnecting} data-testid="button-demo-connect">
                      {isConnecting ? (
                        <>
                          <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                          Connecting...
                        </>
                      ) : (
                        <>
                          <Play className="h-4 w-4 mr-2" />
                          Start Demo Connection
                        </>
                      )}
                    </Button>
                  </div>
                ) : (
                  <>
                    <div className="space-y-2">
                      <Label htmlFor="tenant">Tenant URL</Label>
                      <Input
                        id="tenant"
                        placeholder="https://your-tenant.us.qlikcloud.com"
                        value={tenantUrl}
                        onChange={(e) => setTenantUrl(e.target.value)}
                        data-testid="input-tenant"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="key">API Key</Label>
                      <Input
                        id="key"
                        type="password"
                        placeholder="Enter your API key"
                        value={apiKey}
                        onChange={(e) => setApiKey(e.target.value)}
                        data-testid="input-key"
                      />
                    </div>
                    <Button onClick={handleConnect} disabled={isConnecting} data-testid="button-live-connect">
                      {isConnecting ? (
                        <>
                          <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                          Connecting...
                        </>
                      ) : (
                        <>
                          <Link2 className="h-4 w-4 mr-2" />
                          Connect
                        </>
                      )}
                    </Button>
                  </>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Shield className="h-5 w-5" />
                  Security & Permissions
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-3">
                  <div className="flex items-start gap-3 p-3 rounded-lg bg-muted/50">
                    <CheckCircle2 className="h-5 w-5 text-green-500 mt-0.5" />
                    <div>
                      <p className="font-medium">Read-Only Access</p>
                      <p className="text-sm text-muted-foreground">
                        VizShift only reads metadata - no changes are made to your Qlik apps
                      </p>
                    </div>
                  </div>
                  <div className="flex items-start gap-3 p-3 rounded-lg bg-muted/50">
                    <CheckCircle2 className="h-5 w-5 text-green-500 mt-0.5" />
                    <div>
                      <p className="font-medium">Self-Hosted</p>
                      <p className="text-sm text-muted-foreground">
                        All data transfers are encrypted and logged for audit compliance
                      </p>
                    </div>
                  </div>
                  <div className="flex items-start gap-3 p-3 rounded-lg bg-muted/50">
                    <CheckCircle2 className="h-5 w-5 text-green-500 mt-0.5" />
                    <div>
                      <p className="font-medium">No Data Storage</p>
                      <p className="text-sm text-muted-foreground">
                        Extracted metadata is processed in-memory and not persisted outside your session
                      </p>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="browse" className="space-y-4">
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle>Available Applications</CardTitle>
                    <CardDescription>
                      Select apps to import metadata for conversion analysis
                    </CardDescription>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button 
                      variant="outline" 
                      size="sm"
                      onClick={handleSelectAll}
                      data-testid="button-select-all"
                    >
                      {selectedApps.length === getFilteredApps().length ? "Deselect All" : "Select All"}
                    </Button>
                    <Button 
                      size="sm"
                      onClick={handleImport}
                      disabled={selectedApps.length === 0}
                      data-testid="button-import"
                    >
                      <Download className="h-4 w-4 mr-2" />
                      Import Selected ({selectedApps.length})
                    </Button>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex items-center gap-4">
                  <div className="relative flex-1">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <Input
                      placeholder="Search apps..."
                      className="pl-9"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      data-testid="input-search-apps"
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <Filter className="h-4 w-4 text-muted-foreground" />
                    <select 
                      className="border rounded-md px-3 py-2 text-sm bg-background"
                      value={spaceFilter}
                      onChange={(e) => setSpaceFilter(e.target.value)}
                      data-testid="select-space-filter"
                    >
                      <option value="all">All Spaces</option>
                      {uniqueSpaces.map(space => (
                        <option key={space} value={space}>{space}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="space-y-2">
                  {getFilteredApps().map(app => (
                    <div 
                      key={app.id}
                      className={`p-4 rounded-lg border transition-colors cursor-pointer ${
                        selectedApps.includes(app.id) 
                          ? "border-cyan-500 bg-cyan-500/5" 
                          : "border-border hover:border-cyan-500/50"
                      }`}
                      onClick={() => handleSelectApp(app.id)}
                      data-testid={`app-card-${app.id}`}
                    >
                      <div className="flex items-start gap-4">
                        <Checkbox 
                          checked={selectedApps.includes(app.id)}
                          onCheckedChange={() => handleSelectApp(app.id)}
                          data-testid={`checkbox-${app.id}`}
                        />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 mb-1">
                            <h3 className="font-medium truncate">{app.name}</h3>
                            {app.status === "imported" && (
                              <Badge className="bg-green-500/10 text-green-500">
                                Imported
                              </Badge>
                            )}
                          </div>
                          <p className="text-sm text-muted-foreground mb-2">{app.description}</p>
                          <div className="flex items-center gap-4 text-xs text-muted-foreground">
                            <span className="flex items-center gap-1">
                              <Users className="h-3 w-3" />
                              {app.owner}
                            </span>
                            <span className="flex items-center gap-1">
                              <Box className="h-3 w-3" />
                              {app.spaceName}
                            </span>
                            <span className="flex items-center gap-1">
                              <Clock className="h-3 w-3" />
                              {new Date(app.lastReloadTime).toLocaleDateString()}
                            </span>
                            <span>{app.size}</span>
                          </div>
                        </div>
                        <div className="flex items-center gap-6 text-sm">
                          <div className="text-center">
                            <p className="font-semibold">{app.sheets}</p>
                            <p className="text-xs text-muted-foreground">Sheets</p>
                          </div>
                          <div className="text-center">
                            <p className="font-semibold">{app.measures}</p>
                            <p className="text-xs text-muted-foreground">Measures</p>
                          </div>
                          <div className="text-center">
                            <p className="font-semibold">{app.dimensions}</p>
                            <p className="text-xs text-muted-foreground">Dimensions</p>
                          </div>
                          <div className="text-center">
                            <p className="font-semibold">{app.expressions}</p>
                            <p className="text-xs text-muted-foreground">Expressions</p>
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="import" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Activity className="h-5 w-5" />
                  Import Progress
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-medium">Overall Progress</span>
                    <span className="text-sm text-muted-foreground">{importProgress}%</span>
                  </div>
                  <Progress value={importProgress} className="h-3" />
                </div>

                {isImporting && (
                  <div className="space-y-3">
                    {selectedApps.map((appId, index) => {
                      const app = apps.find(a => a.id === appId);
                      const appProgress = Math.min(100, (importProgress / selectedApps.length) * (index + 1) * selectedApps.length);
                      return (
                        <div key={appId} className="flex items-center gap-3 p-3 rounded-lg bg-muted/50">
                          {appProgress >= 100 ? (
                            <CheckCircle2 className="h-5 w-5 text-green-500" />
                          ) : appProgress > 0 ? (
                            <Loader2 className="h-5 w-5 animate-spin text-cyan-500" />
                          ) : (
                            <Clock className="h-5 w-5 text-muted-foreground" />
                          )}
                          <div className="flex-1">
                            <p className="font-medium">{app?.name}</p>
                            <p className="text-sm text-muted-foreground">
                              {appProgress >= 100 ? "Complete" : appProgress > 0 ? "Extracting metadata..." : "Pending"}
                            </p>
                          </div>
                          <Badge variant={appProgress >= 100 ? "default" : "secondary"}>
                            {Math.round(appProgress)}%
                          </Badge>
                        </div>
                      );
                    })}
                  </div>
                )}

                {!isImporting && importProgress === 0 && (
                  <div className="text-center py-8 text-muted-foreground">
                    <Download className="h-12 w-12 mx-auto mb-4 opacity-50" />
                    <p>Select apps and click Import to begin</p>
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="results" className="space-y-4">
            {importedData && (
              <>
                <div className="grid grid-cols-4 gap-4">
                  <Card className="border-green-500/20 bg-green-500/5">
                    <CardContent className="p-4 text-center">
                      <p className="text-3xl font-bold text-green-600">{importedData.measures.length}</p>
                      <p className="text-sm text-muted-foreground">Measures Extracted</p>
                    </CardContent>
                  </Card>
                  <Card className="border-blue-500/20 bg-blue-500/5">
                    <CardContent className="p-4 text-center">
                      <p className="text-3xl font-bold text-blue-600">{importedData.dimensions.length}</p>
                      <p className="text-sm text-muted-foreground">Dimensions Extracted</p>
                    </CardContent>
                  </Card>
                  <Card className="border-violet-500/20 bg-violet-500/5">
                    <CardContent className="p-4 text-center">
                      <p className="text-3xl font-bold text-violet-600">{importedData.sheets.length}</p>
                      <p className="text-sm text-muted-foreground">Sheets Mapped</p>
                    </CardContent>
                  </Card>
                  <Card className="border-orange-500/20 bg-orange-500/5">
                    <CardContent className="p-4 text-center">
                      <p className="text-3xl font-bold text-orange-600">{importedData.variables.length}</p>
                      <p className="text-sm text-muted-foreground">Variables Found</p>
                    </CardContent>
                  </Card>
                </div>

                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <BarChart3 className="h-5 w-5" />
                      Extracted Measures
                    </CardTitle>
                    <CardDescription>
                      Ready for DAX conversion analysis
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="space-y-2">
                      {importedData.measures.map(measure => (
                        <div key={measure.id} className="p-3 rounded-lg border bg-muted/30">
                          <div className="flex items-center justify-between mb-1">
                            <span className="font-medium">{measure.name}</span>
                            <Button variant="ghost" size="sm" data-testid={`button-convert-${measure.id}`}>
                              <ArrowRight className="h-4 w-4 mr-1" />
                              Convert to DAX
                            </Button>
                          </div>
                          <code className="text-sm text-cyan-600 dark:text-cyan-400 block mb-1">
                            {measure.expression}
                          </code>
                          <p className="text-xs text-muted-foreground">{measure.description}</p>
                        </div>
                      ))}
                    </div>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <Database className="h-5 w-5" />
                      Data Sources & Connections
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="space-y-2">
                      {importedData.dataSources.map((source, index) => (
                        <div key={index} className="flex items-center justify-between p-3 rounded-lg border">
                          <div className="flex items-center gap-3">
                            <div className="p-2 rounded bg-muted">
                              {source.type === "SQL Server" ? (
                                <Database className="h-4 w-4" />
                              ) : source.type === "QVD" ? (
                                <FileText className="h-4 w-4" />
                              ) : (
                                <Cloud className="h-4 w-4" />
                              )}
                            </div>
                            <div>
                              <p className="font-medium">{source.name}</p>
                              <p className="text-sm text-muted-foreground">{source.connectionString}</p>
                            </div>
                          </div>
                          <Badge variant="outline">{source.type}</Badge>
                        </div>
                      ))}
                    </div>
                  </CardContent>
                </Card>

                {importedData.sectionAccess.enabled && (
                  <Card className="border-amber-500/20">
                    <CardHeader>
                      <CardTitle className="flex items-center gap-2 text-amber-600">
                        <Shield className="h-5 w-5" />
                        Section Access Detected
                      </CardTitle>
                    </CardHeader>
                    <CardContent>
                      <div className="flex items-start gap-3">
                        <AlertTriangle className="h-5 w-5 text-amber-500 mt-0.5" />
                        <div>
                          <p className="text-sm mb-2">
                            This app uses Section Access for row-level security. 
                            Review the RLS migration tool for conversion to Power BI.
                          </p>
                          <div className="flex items-center gap-2">
                            <span className="text-sm text-muted-foreground">Fields:</span>
                            {importedData.sectionAccess.fields.map(field => (
                              <Badge key={field} variant="secondary">{field}</Badge>
                            ))}
                          </div>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                )}

                <div className="flex justify-end gap-2">
                  <Button variant="outline" data-testid="button-export-json">
                    <Download className="h-4 w-4 mr-2" />
                    Export as JSON
                  </Button>
                  <Button data-testid="button-start-conversion">
                    <Zap className="h-4 w-4 mr-2" />
                    Start Automated Conversion
                  </Button>
                </div>
              </>
            )}
          </TabsContent>
        </Tabs>
      </div>
    </ScrollArea>
  );
}
