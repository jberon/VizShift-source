import { useState, useEffect } from "react";
import { useMutation } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import type { DirectDiscoveryMappingResult, ConnectionMigrationMapping } from "@shared/analytics";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useToast } from "@/hooks/use-toast";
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
  Database,
  ArrowRight,
  Copy,
  Download,
  CheckCircle2,
  AlertTriangle,
  Info,
  Server,
  Zap,
  Settings,
  Shield,
  Clock,
  BarChart3,
  Network,
  RefreshCw,
  HardDrive,
  Link2,
  FileText,
  AlertCircle,
  Gauge,
  Layers,
  Lock,
  Users
} from "lucide-react";

interface Connection {
  id: string;
  name: string;
  type: "Direct Discovery" | "ODBC" | "OLE DB";
  sourceSystem: string;
  status: "active" | "inactive" | "deprecated";
  recommendation: string;
  priority: "high" | "medium" | "low";
}

interface MigrationPattern {
  source: string;
  target: string;
  description: string;
  steps: string[];
  gatewayRequired: boolean;
}

const sampleConnections: Connection[] = [
  {
    id: "1",
    name: "SalesData_DD",
    type: "Direct Discovery",
    sourceSystem: "SQL Server",
    status: "active",
    recommendation: "Convert to DirectQuery with on-premises gateway",
    priority: "high"
  },
  {
    id: "2",
    name: "CustomerDB_ODBC",
    type: "ODBC",
    sourceSystem: "Oracle",
    status: "active",
    recommendation: "Use native Oracle connector with DirectQuery",
    priority: "high"
  },
  {
    id: "3",
    name: "Legacy_OLEDB",
    type: "OLE DB",
    sourceSystem: "DB2",
    status: "deprecated",
    recommendation: "Migrate to Import mode with scheduled refresh",
    priority: "medium"
  },
  {
    id: "4",
    name: "Finance_DD",
    type: "Direct Discovery",
    sourceSystem: "Teradata",
    status: "active",
    recommendation: "DirectQuery with Teradata connector",
    priority: "high"
  },
  {
    id: "5",
    name: "Inventory_ODBC",
    type: "ODBC",
    sourceSystem: "MySQL",
    status: "active",
    recommendation: "Consider Import mode for better performance",
    priority: "low"
  },
  {
    id: "6",
    name: "HR_OLEDB",
    type: "OLE DB",
    sourceSystem: "PostgreSQL",
    status: "inactive",
    recommendation: "Use native PostgreSQL connector",
    priority: "medium"
  }
];

const migrationPatterns: MigrationPattern[] = [
  {
    source: "Direct Discovery",
    target: "Power BI DirectQuery",
    description: "Direct one-to-one migration for real-time data access",
    steps: [
      "Identify source database and connection parameters",
      "Install and configure on-premises data gateway",
      "Create DirectQuery connection in Power BI",
      "Map Qlik expressions to DAX measures",
      "Test query performance and optimize"
    ],
    gatewayRequired: true
  },
  {
    source: "ODBC Connection",
    target: "Power BI Gateway + DirectQuery",
    description: "Route ODBC through gateway for live connections",
    steps: [
      "Document existing ODBC connection string",
      "Install gateway with ODBC driver support",
      "Configure data source in gateway admin",
      "Create connection using ODBC connector",
      "Validate data refresh and query execution"
    ],
    gatewayRequired: true
  },
  {
    source: "OLE DB",
    target: "Modern Native Connector",
    description: "Replace legacy OLE DB with optimized native connectors",
    steps: [
      "Identify database type (SQL Server, Oracle, etc.)",
      "Select appropriate Power BI native connector",
      "Configure authentication method",
      "Test connection and data preview",
      "Choose between Import and DirectQuery mode"
    ],
    gatewayRequired: false
  }
];

const gatewayChecklist = [
  { id: "1", item: "Gateway software installed on on-premises server", category: "Installation" },
  { id: "2", item: "Gateway registered with Power BI service", category: "Installation" },
  { id: "3", item: "Network ports configured (443 outbound)", category: "Network" },
  { id: "4", item: "Firewall rules allow gateway communication", category: "Network" },
  { id: "5", item: "Service account configured with database access", category: "Security" },
  { id: "6", item: "Data source credentials stored securely", category: "Security" },
  { id: "7", item: "High availability cluster configured (optional)", category: "HA" },
  { id: "8", item: "Load balancing between gateway nodes", category: "HA" },
  { id: "9", item: "Monitoring and alerting configured", category: "Operations" },
  { id: "10", item: "Backup and recovery plan documented", category: "Operations" }
];

const performanceConsiderations = {
  directDiscoveryLimitations: [
    "Limited expression support compared to in-memory",
    "Performance dependent on source database",
    "No associative model benefits for DD fields",
    "Network latency affects user experience",
    "Cannot use section access on DD tables"
  ],
  directQueryLimitations: [
    "1 million row limit per query by default",
    "30-minute query timeout for visuals",
    "Limited DAX function support",
    "No calculated tables with DirectQuery",
    "Aggregations not automatically cached"
  ],
  importVsDirectQuery: [
    { scenario: "Data under 1GB, infrequent updates", recommendation: "Import", reason: "Better performance, full DAX support" },
    { scenario: "Real-time data requirements", recommendation: "DirectQuery", reason: "Live connection to source" },
    { scenario: "Large dataset (>10GB)", recommendation: "DirectQuery or Composite", reason: "Memory constraints with Import" },
    { scenario: "Complex calculations needed", recommendation: "Import", reason: "Full DAX and calculated tables" },
    { scenario: "Sensitive data, row-level security", recommendation: "Either", reason: "Both support RLS, DirectQuery uses source RLS" },
    { scenario: "Multiple data sources", recommendation: "Import or Composite", reason: "DirectQuery limited to single source" }
  ],
  cachingStrategies: [
    "Use aggregation tables for frequently queried data",
    "Configure automatic page refresh intervals",
    "Implement user-defined aggregations in model",
    "Consider composite models for hybrid approach",
    "Pre-calculate common measures in source"
  ],
  queryFoldingGuidance: [
    "Prefer native SQL operations over Power Query transforms",
    "Filter early in query steps for better folding",
    "Avoid custom columns that break folding",
    "Use Table.Buffer sparingly - breaks folding",
    "Test folding with View Native Query option"
  ]
};

const connectionStringMappings = [
  { source: "Provider=SQLOLEDB;Data Source=SERVER;Initial Catalog=DB", target: "Server=SERVER;Database=DB", type: "SQL Server" },
  { source: "Driver={Oracle};DBQ=ORCL;UID=user;PWD=pass", target: "oracle://SERVER:1521/ORCL", type: "Oracle" },
  { source: "Provider=MSDASQL;DSN=MyDSN", target: "dsn=MyDSN;database=DB", type: "ODBC" },
  { source: "Provider=DB2OLEDB;Data Source=DB2SRV", target: "Database=DB;Hostname=DB2SRV;Port=50000", type: "DB2" }
];

export default function DirectDiscoveryMapper() {
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState("inventory");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [checkedItems, setCheckedItems] = useState<Set<string>>(new Set());
  const [serverMappings, setServerMappings] = useState<ConnectionMigrationMapping[]>([]);
  const [serverSummary, setServerSummary] = useState<DirectDiscoveryMappingResult["summary"] | null>(null);

  const mappingMutation = useMutation<DirectDiscoveryMappingResult, Error, Connection[]>({
    mutationFn: async (conns) => {
      const res = await apiRequest("POST", "/api/analytics/direct-discovery-mapping", {
        connections: conns.map((c) => ({
          id: c.id,
          name: c.name,
          type: c.type,
          sourceSystem: c.sourceSystem,
          status: c.status,
        })),
      });
      return (await res.json()) as DirectDiscoveryMappingResult;
    },
    onSuccess: (data) => {
      setServerMappings(data.mappings);
      setServerSummary(data.summary);
    },
  });

  useEffect(() => {
    mappingMutation.mutate(sampleConnections);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const filteredConnections = sampleConnections.filter(conn => 
    typeFilter === "all" || conn.type === typeFilter
  );

  const toggleChecklistItem = (id: string) => {
    const newChecked = new Set(checkedItems);
    if (newChecked.has(id)) {
      newChecked.delete(id);
    } else {
      newChecked.add(id);
    }
    setCheckedItems(newChecked);
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    toast({
      title: "Copied to clipboard",
      description: "Content copied successfully"
    });
  };

  const exportInventory = () => {
    let report = "DIRECT DISCOVERY / ODBC CONNECTION INVENTORY\n";
    report += "=".repeat(50) + "\n\n";
    report += `Total Connections: ${sampleConnections.length}\n`;
    report += `Direct Discovery: ${sampleConnections.filter(c => c.type === "Direct Discovery").length}\n`;
    report += `ODBC: ${sampleConnections.filter(c => c.type === "ODBC").length}\n`;
    report += `OLE DB: ${sampleConnections.filter(c => c.type === "OLE DB").length}\n\n`;
    
    report += "CONNECTION DETAILS\n";
    report += "-".repeat(30) + "\n";
    sampleConnections.forEach((conn, i) => {
      report += `\n${i + 1}. ${conn.name}\n`;
      report += `   Type: ${conn.type}\n`;
      report += `   Source: ${conn.sourceSystem}\n`;
      report += `   Status: ${conn.status}\n`;
      report += `   Recommendation: ${conn.recommendation}\n`;
    });
    
    report += "\n\n" + "=".repeat(50);
    report += "\nGenerated by Qlik-to-Power BI Migration Tool";
    
    const blob = new Blob([report], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "connection_inventory_report.txt";
    a.click();
    URL.revokeObjectURL(url);
    
    toast({
      title: "Report exported",
      description: "Connection inventory report has been downloaded"
    });
  };

  const getStatusBadge = (status: Connection["status"]) => {
    switch (status) {
      case "active":
        return <Badge className="bg-green-500/10 text-green-500 border-green-500/30">Active</Badge>;
      case "inactive":
        return <Badge className="bg-yellow-500/10 text-yellow-500 border-yellow-500/30">Inactive</Badge>;
      case "deprecated":
        return <Badge className="bg-red-500/10 text-red-500 border-red-500/30">Deprecated</Badge>;
    }
  };

  const getPriorityBadge = (priority: Connection["priority"]) => {
    switch (priority) {
      case "high":
        return <Badge variant="outline" className="border-red-500/30 text-red-500">High</Badge>;
      case "medium":
        return <Badge variant="outline" className="border-yellow-500/30 text-yellow-500">Medium</Badge>;
      case "low":
        return <Badge variant="outline" className="border-green-500/30 text-green-500">Low</Badge>;
    }
  };

  const getTypeBadge = (type: Connection["type"]) => {
    switch (type) {
      case "Direct Discovery":
        return <Badge className="bg-violet-500/10 text-violet-500 border-violet-500/30">Direct Discovery</Badge>;
      case "ODBC":
        return <Badge className="bg-blue-500/10 text-blue-500 border-blue-500/30">ODBC</Badge>;
      case "OLE DB":
        return <Badge className="bg-orange-500/10 text-orange-500 border-orange-500/30">OLE DB</Badge>;
    }
  };

  return (
    <div className="container mx-auto p-6 max-w-7xl">
      <div className="mb-8">
        <div className="flex items-center gap-3 mb-2">
          <Database className="h-8 w-8 text-violet-500" />
          <h1 className="text-3xl font-bold" data-testid="text-page-title">Direct Discovery / ODBC Mapper</h1>
          <Badge className="bg-violet-500/10 text-violet-500 border-violet-500/30">Connection Migration</Badge>
        </div>
        <p className="text-muted-foreground text-lg">
          Migrate Qlik Direct Discovery and ODBC live connections to Power BI DirectQuery/Import patterns
        </p>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="mb-6 grid w-full grid-cols-4">
          <TabsTrigger value="inventory" data-testid="tab-inventory" className="flex items-center gap-2">
            <HardDrive className="h-4 w-4" />
            Connection Inventory
          </TabsTrigger>
          <TabsTrigger value="mapping" data-testid="tab-mapping" className="flex items-center gap-2">
            <Link2 className="h-4 w-4" />
            Migration Mapping
          </TabsTrigger>
          <TabsTrigger value="performance" data-testid="tab-performance" className="flex items-center gap-2">
            <Gauge className="h-4 w-4" />
            Performance
          </TabsTrigger>
          <TabsTrigger value="gateway" data-testid="tab-gateway" className="flex items-center gap-2">
            <Server className="h-4 w-4" />
            Gateway Config
          </TabsTrigger>
        </TabsList>

        <TabsContent value="inventory">
          <Card className="mb-6 border-violet-500/20">
            <CardHeader>
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <HardDrive className="h-5 w-5 text-violet-500" />
                    Connection Inventory
                  </CardTitle>
                  <CardDescription>
                    Detected Direct Discovery, ODBC, and OLE DB connections
                  </CardDescription>
                </div>
                <div className="flex items-center gap-2">
                  <Select value={typeFilter} onValueChange={setTypeFilter} data-testid="select-type-filter">
                    <SelectTrigger className="w-48" data-testid="select-type-filter-trigger">
                      <SelectValue placeholder="Filter by type" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Types</SelectItem>
                      <SelectItem value="Direct Discovery">Direct Discovery</SelectItem>
                      <SelectItem value="ODBC">ODBC</SelectItem>
                      <SelectItem value="OLE DB">OLE DB</SelectItem>
                    </SelectContent>
                  </Select>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={exportInventory}
                    className="border-violet-500/30 text-violet-500"
                    data-testid="button-export-inventory"
                  >
                    <Download className="h-4 w-4 mr-2" />
                    Export
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-3 gap-4 mb-6">
                <Card className="bg-violet-500/10 border-violet-500/20">
                  <CardContent className="p-4 text-center">
                    <div className="text-3xl font-bold text-violet-500" data-testid="text-dd-count">
                      {sampleConnections.filter(c => c.type === "Direct Discovery").length}
                    </div>
                    <div className="text-sm text-muted-foreground">Direct Discovery</div>
                  </CardContent>
                </Card>
                <Card className="bg-blue-500/10 border-blue-500/20">
                  <CardContent className="p-4 text-center">
                    <div className="text-3xl font-bold text-blue-500" data-testid="text-odbc-count">
                      {sampleConnections.filter(c => c.type === "ODBC").length}
                    </div>
                    <div className="text-sm text-muted-foreground">ODBC Connections</div>
                  </CardContent>
                </Card>
                <Card className="bg-orange-500/10 border-orange-500/20">
                  <CardContent className="p-4 text-center">
                    <div className="text-3xl font-bold text-orange-500" data-testid="text-oledb-count">
                      {sampleConnections.filter(c => c.type === "OLE DB").length}
                    </div>
                    <div className="text-sm text-muted-foreground">OLE DB Connections</div>
                  </CardContent>
                </Card>
              </div>

              <ScrollArea className="h-[400px]">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Connection Name</TableHead>
                      <TableHead>Type</TableHead>
                      <TableHead>Source System</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Priority</TableHead>
                      <TableHead>Recommendation</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredConnections.map((conn) => (
                      <TableRow key={conn.id} data-testid={`row-connection-${conn.id}`}>
                        <TableCell className="font-medium">{conn.name}</TableCell>
                        <TableCell>{getTypeBadge(conn.type)}</TableCell>
                        <TableCell>{conn.sourceSystem}</TableCell>
                        <TableCell>{getStatusBadge(conn.status)}</TableCell>
                        <TableCell>{getPriorityBadge(conn.priority)}</TableCell>
                        <TableCell className="text-sm text-muted-foreground max-w-xs truncate">
                          {conn.recommendation}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </ScrollArea>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="mapping">
          <div className="space-y-6">
            <Card className="border-violet-500/20">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <ArrowRight className="h-5 w-5 text-violet-500" />
                  Conversion Patterns
                </CardTitle>
                <CardDescription>
                  Recommended migration paths for each connection type
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-4">
                  {migrationPatterns.map((pattern, idx) => (
                    <Card key={idx} className="border-violet-500/10" data-testid={`card-pattern-${idx + 1}`}>
                      <CardContent className="p-4">
                        <div className="flex items-center gap-4 mb-4">
                          <Badge className="bg-violet-500/10 text-violet-500 border-violet-500/30">
                            {pattern.source}
                          </Badge>
                          <ArrowRight className="h-4 w-4 text-muted-foreground" />
                          <Badge className="bg-green-500/10 text-green-500 border-green-500/30">
                            {pattern.target}
                          </Badge>
                          {pattern.gatewayRequired && (
                            <Badge variant="outline" className="border-orange-500/30 text-orange-500">
                              <Server className="h-3 w-3 mr-1" />
                              Gateway Required
                            </Badge>
                          )}
                        </div>
                        <p className="text-sm text-muted-foreground mb-3">{pattern.description}</p>
                        <div className="bg-muted p-3 rounded">
                          <h4 className="text-sm font-medium mb-2">Migration Steps:</h4>
                          <ol className="text-sm space-y-1 list-decimal list-inside">
                            {pattern.steps.map((step, i) => (
                              <li key={i} className="text-muted-foreground">{step}</li>
                            ))}
                          </ol>
                        </div>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              </CardContent>
            </Card>

            <Card className="border-violet-500/20">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Layers className="h-5 w-5 text-violet-500" />
                  Import vs DirectQuery Decision Tree
                </CardTitle>
                <CardDescription>
                  Choose the right mode based on your requirements
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <Card className="bg-green-500/5 border-green-500/20">
                    <CardHeader className="pb-2">
                      <CardTitle className="text-base flex items-center gap-2">
                        <Download className="h-4 w-4 text-green-500" />
                        Choose Import When
                      </CardTitle>
                    </CardHeader>
                    <CardContent>
                      <ul className="space-y-2 text-sm">
                        <li className="flex items-start gap-2">
                          <CheckCircle2 className="h-4 w-4 text-green-500 mt-0.5 shrink-0" />
                          <span>Data size under 1GB compressed</span>
                        </li>
                        <li className="flex items-start gap-2">
                          <CheckCircle2 className="h-4 w-4 text-green-500 mt-0.5 shrink-0" />
                          <span>Complex DAX calculations needed</span>
                        </li>
                        <li className="flex items-start gap-2">
                          <CheckCircle2 className="h-4 w-4 text-green-500 mt-0.5 shrink-0" />
                          <span>Multiple data sources to combine</span>
                        </li>
                        <li className="flex items-start gap-2">
                          <CheckCircle2 className="h-4 w-4 text-green-500 mt-0.5 shrink-0" />
                          <span>Optimal performance required</span>
                        </li>
                        <li className="flex items-start gap-2">
                          <CheckCircle2 className="h-4 w-4 text-green-500 mt-0.5 shrink-0" />
                          <span>Scheduled refresh is acceptable</span>
                        </li>
                      </ul>
                    </CardContent>
                  </Card>

                  <Card className="bg-blue-500/5 border-blue-500/20">
                    <CardHeader className="pb-2">
                      <CardTitle className="text-base flex items-center gap-2">
                        <Zap className="h-4 w-4 text-blue-500" />
                        Choose DirectQuery When
                      </CardTitle>
                    </CardHeader>
                    <CardContent>
                      <ul className="space-y-2 text-sm">
                        <li className="flex items-start gap-2">
                          <CheckCircle2 className="h-4 w-4 text-blue-500 mt-0.5 shrink-0" />
                          <span>Real-time data is required</span>
                        </li>
                        <li className="flex items-start gap-2">
                          <CheckCircle2 className="h-4 w-4 text-blue-500 mt-0.5 shrink-0" />
                          <span>Data exceeds memory limits</span>
                        </li>
                        <li className="flex items-start gap-2">
                          <CheckCircle2 className="h-4 w-4 text-blue-500 mt-0.5 shrink-0" />
                          <span>Source has optimized query engine</span>
                        </li>
                        <li className="flex items-start gap-2">
                          <CheckCircle2 className="h-4 w-4 text-blue-500 mt-0.5 shrink-0" />
                          <span>RLS managed at source level</span>
                        </li>
                        <li className="flex items-start gap-2">
                          <CheckCircle2 className="h-4 w-4 text-blue-500 mt-0.5 shrink-0" />
                          <span>Simple aggregations only</span>
                        </li>
                      </ul>
                    </CardContent>
                  </Card>
                </div>
              </CardContent>
            </Card>

            <Card className="border-violet-500/20">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <CheckCircle2 className="h-5 w-5 text-violet-500" />
                  Gateway Requirements Checklist
                </CardTitle>
                <CardDescription>
                  Essential items for on-premises data gateway deployment
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {gatewayChecklist.map((item) => (
                    <div
                      key={item.id}
                      className={`flex items-center gap-3 p-3 rounded border cursor-pointer transition-colors ${
                        checkedItems.has(item.id)
                          ? "bg-green-500/10 border-green-500/30"
                          : "bg-muted/50 border-border hover:border-violet-500/30"
                      }`}
                      onClick={() => toggleChecklistItem(item.id)}
                      data-testid={`checkbox-gateway-${item.id}`}
                    >
                      <div className={`w-5 h-5 rounded border-2 flex items-center justify-center ${
                        checkedItems.has(item.id)
                          ? "bg-green-500 border-green-500"
                          : "border-muted-foreground/50"
                      }`}>
                        {checkedItems.has(item.id) && (
                          <CheckCircle2 className="h-3 w-3 text-white" />
                        )}
                      </div>
                      <div className="flex-1">
                        <span className="text-sm">{item.item}</span>
                        <Badge variant="outline" className="ml-2 text-xs">
                          {item.category}
                        </Badge>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="mt-4 p-3 bg-muted rounded">
                  <div className="flex items-center justify-between">
                    <span className="text-sm text-muted-foreground">
                      Progress: {checkedItems.size} / {gatewayChecklist.length} items completed
                    </span>
                    <div className="w-32 h-2 bg-muted-foreground/20 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-violet-500 transition-all"
                        style={{ width: `${(checkedItems.size / gatewayChecklist.length) * 100}%` }}
                      />
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="performance">
          <div className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <Card className="border-violet-500/20">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <AlertTriangle className="h-5 w-5 text-violet-500" />
                    Direct Discovery Limitations (Qlik)
                  </CardTitle>
                  <CardDescription>
                    Constraints when using Direct Discovery in Qlik
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <ul className="space-y-3">
                    {performanceConsiderations.directDiscoveryLimitations.map((item, idx) => (
                      <li key={idx} className="flex items-start gap-2 text-sm">
                        <AlertCircle className="h-4 w-4 text-orange-500 mt-0.5 shrink-0" />
                        <span className="text-muted-foreground">{item}</span>
                      </li>
                    ))}
                  </ul>
                </CardContent>
              </Card>

              <Card className="border-violet-500/20">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <AlertTriangle className="h-5 w-5 text-violet-500" />
                    DirectQuery Limitations (Power BI)
                  </CardTitle>
                  <CardDescription>
                    Constraints when using DirectQuery in Power BI
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <ul className="space-y-3">
                    {performanceConsiderations.directQueryLimitations.map((item, idx) => (
                      <li key={idx} className="flex items-start gap-2 text-sm">
                        <AlertCircle className="h-4 w-4 text-blue-500 mt-0.5 shrink-0" />
                        <span className="text-muted-foreground">{item}</span>
                      </li>
                    ))}
                  </ul>
                </CardContent>
              </Card>
            </div>

            <Card className="border-violet-500/20">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <BarChart3 className="h-5 w-5 text-violet-500" />
                  Import vs DirectQuery Scenarios
                </CardTitle>
                <CardDescription>
                  Decision guide based on common scenarios
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Scenario</TableHead>
                      <TableHead>Recommendation</TableHead>
                      <TableHead>Reason</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {performanceConsiderations.importVsDirectQuery.map((item, idx) => (
                      <TableRow key={idx} data-testid={`row-scenario-${idx + 1}`}>
                        <TableCell className="font-medium">{item.scenario}</TableCell>
                        <TableCell>
                          <Badge className={
                            item.recommendation === "Import"
                              ? "bg-green-500/10 text-green-500 border-green-500/30"
                              : item.recommendation === "DirectQuery"
                              ? "bg-blue-500/10 text-blue-500 border-blue-500/30"
                              : "bg-purple-500/10 text-purple-500 border-purple-500/30"
                          }>
                            {item.recommendation}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-muted-foreground">{item.reason}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <Card className="border-violet-500/20">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Clock className="h-5 w-5 text-violet-500" />
                    Caching Strategies
                  </CardTitle>
                  <CardDescription>
                    Optimize performance with proper caching
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <ul className="space-y-3">
                    {performanceConsiderations.cachingStrategies.map((item, idx) => (
                      <li key={idx} className="flex items-start gap-2 text-sm">
                        <CheckCircle2 className="h-4 w-4 text-green-500 mt-0.5 shrink-0" />
                        <span className="text-muted-foreground">{item}</span>
                      </li>
                    ))}
                  </ul>
                </CardContent>
              </Card>

              <Card className="border-violet-500/20">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <RefreshCw className="h-5 w-5 text-violet-500" />
                    Query Folding Guidance
                  </CardTitle>
                  <CardDescription>
                    Maximize query folding for better performance
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <ul className="space-y-3">
                    {performanceConsiderations.queryFoldingGuidance.map((item, idx) => (
                      <li key={idx} className="flex items-start gap-2 text-sm">
                        <Info className="h-4 w-4 text-violet-500 mt-0.5 shrink-0" />
                        <span className="text-muted-foreground">{item}</span>
                      </li>
                    ))}
                  </ul>
                </CardContent>
              </Card>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="gateway">
          <div className="space-y-6">
            <Card className="border-violet-500/20">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Server className="h-5 w-5 text-violet-500" />
                  On-Premises Data Gateway Setup
                </CardTitle>
                <CardDescription>
                  Step-by-step guide for gateway installation and configuration
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <Card className="bg-violet-500/5 border-violet-500/20">
                      <CardContent className="p-4">
                        <div className="flex items-center gap-3 mb-3">
                          <div className="w-8 h-8 rounded-full bg-violet-500 text-white flex items-center justify-center font-bold">
                            1
                          </div>
                          <h4 className="font-medium">Download & Install</h4>
                        </div>
                        <ul className="text-sm text-muted-foreground space-y-2">
                          <li>Download from Power BI service</li>
                          <li>Run installer on on-premises server</li>
                          <li>Choose Standard mode for sharing</li>
                          <li>Sign in with Power BI account</li>
                        </ul>
                      </CardContent>
                    </Card>

                    <Card className="bg-violet-500/5 border-violet-500/20">
                      <CardContent className="p-4">
                        <div className="flex items-center gap-3 mb-3">
                          <div className="w-8 h-8 rounded-full bg-violet-500 text-white flex items-center justify-center font-bold">
                            2
                          </div>
                          <h4 className="font-medium">Configure Data Sources</h4>
                        </div>
                        <ul className="text-sm text-muted-foreground space-y-2">
                          <li>Open gateway settings in service</li>
                          <li>Add new data source connection</li>
                          <li>Configure authentication</li>
                          <li>Test connection</li>
                        </ul>
                      </CardContent>
                    </Card>

                    <Card className="bg-violet-500/5 border-violet-500/20">
                      <CardContent className="p-4">
                        <div className="flex items-center gap-3 mb-3">
                          <div className="w-8 h-8 rounded-full bg-violet-500 text-white flex items-center justify-center font-bold">
                            3
                          </div>
                          <h4 className="font-medium">Assign to Datasets</h4>
                        </div>
                        <ul className="text-sm text-muted-foreground space-y-2">
                          <li>Open dataset settings</li>
                          <li>Select gateway connection</li>
                          <li>Map credentials</li>
                          <li>Configure refresh schedule</li>
                        </ul>
                      </CardContent>
                    </Card>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card className="border-violet-500/20">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <FileText className="h-5 w-5 text-violet-500" />
                  Connection String Mapping
                </CardTitle>
                <CardDescription>
                  Convert Qlik connection strings to Power BI format
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Database Type</TableHead>
                      <TableHead>Qlik/ODBC Format</TableHead>
                      <TableHead>Power BI Format</TableHead>
                      <TableHead>Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {connectionStringMappings.map((mapping, idx) => (
                      <TableRow key={idx} data-testid={`row-connstring-${idx + 1}`}>
                        <TableCell>
                          <Badge className="bg-violet-500/10 text-violet-500 border-violet-500/30">
                            {mapping.type}
                          </Badge>
                        </TableCell>
                        <TableCell className="font-mono text-xs max-w-xs truncate">
                          {mapping.source}
                        </TableCell>
                        <TableCell className="font-mono text-xs max-w-xs truncate">
                          {mapping.target}
                        </TableCell>
                        <TableCell>
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => copyToClipboard(mapping.target)}
                            data-testid={`button-copy-connstring-${idx + 1}`}
                          >
                            <Copy className="h-4 w-4" />
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <Card className="border-violet-500/20">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Lock className="h-5 w-5 text-violet-500" />
                    Credential Management
                  </CardTitle>
                  <CardDescription>
                    Best practices for secure credential storage
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <ul className="space-y-3">
                    <li className="flex items-start gap-2 text-sm">
                      <Shield className="h-4 w-4 text-green-500 mt-0.5 shrink-0" />
                      <span className="text-muted-foreground">Use Windows authentication when possible</span>
                    </li>
                    <li className="flex items-start gap-2 text-sm">
                      <Shield className="h-4 w-4 text-green-500 mt-0.5 shrink-0" />
                      <span className="text-muted-foreground">Store credentials encrypted in gateway</span>
                    </li>
                    <li className="flex items-start gap-2 text-sm">
                      <Shield className="h-4 w-4 text-green-500 mt-0.5 shrink-0" />
                      <span className="text-muted-foreground">Use service accounts with minimal privileges</span>
                    </li>
                    <li className="flex items-start gap-2 text-sm">
                      <Shield className="h-4 w-4 text-green-500 mt-0.5 shrink-0" />
                      <span className="text-muted-foreground">Enable Kerberos for SSO scenarios</span>
                    </li>
                    <li className="flex items-start gap-2 text-sm">
                      <Shield className="h-4 w-4 text-green-500 mt-0.5 shrink-0" />
                      <span className="text-muted-foreground">Rotate credentials on regular schedule</span>
                    </li>
                  </ul>
                </CardContent>
              </Card>

              <Card className="border-violet-500/20">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Users className="h-5 w-5 text-violet-500" />
                    High Availability Cluster
                  </CardTitle>
                  <CardDescription>
                    Configure gateway cluster for redundancy
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <ul className="space-y-3">
                    <li className="flex items-start gap-2 text-sm">
                      <Network className="h-4 w-4 text-violet-500 mt-0.5 shrink-0" />
                      <span className="text-muted-foreground">Install gateway on multiple servers</span>
                    </li>
                    <li className="flex items-start gap-2 text-sm">
                      <Network className="h-4 w-4 text-violet-500 mt-0.5 shrink-0" />
                      <span className="text-muted-foreground">Join additional gateways to cluster</span>
                    </li>
                    <li className="flex items-start gap-2 text-sm">
                      <Network className="h-4 w-4 text-violet-500 mt-0.5 shrink-0" />
                      <span className="text-muted-foreground">Configure load balancing preferences</span>
                    </li>
                    <li className="flex items-start gap-2 text-sm">
                      <Network className="h-4 w-4 text-violet-500 mt-0.5 shrink-0" />
                      <span className="text-muted-foreground">Monitor cluster health in admin portal</span>
                    </li>
                    <li className="flex items-start gap-2 text-sm">
                      <Network className="h-4 w-4 text-violet-500 mt-0.5 shrink-0" />
                      <span className="text-muted-foreground">Set up failover alerting</span>
                    </li>
                  </ul>
                </CardContent>
              </Card>
            </div>

            <Card className="border-orange-500/20 bg-orange-500/5">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <AlertTriangle className="h-5 w-5 text-orange-500" />
                  Important Gateway Considerations
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                  <div className="space-y-2">
                    <h4 className="font-medium">Network Requirements</h4>
                    <ul className="text-muted-foreground space-y-1">
                      <li>• Outbound HTTPS (port 443) required</li>
                      <li>• No inbound ports needed</li>
                      <li>• Azure Service Bus connectivity</li>
                      <li>• DNS resolution for Power BI endpoints</li>
                    </ul>
                  </div>
                  <div className="space-y-2">
                    <h4 className="font-medium">Server Requirements</h4>
                    <ul className="text-muted-foreground space-y-1">
                      <li>• Windows Server 2012 R2 or later</li>
                      <li>• 8 GB RAM minimum (16 GB recommended)</li>
                      <li>• 8 core CPU minimum</li>
                      <li>• SSD storage for temp files</li>
                    </ul>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
