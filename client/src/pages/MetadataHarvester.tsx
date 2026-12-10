import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Search,
  Database,
  FileText,
  Code2,
  Network,
  Play,
  CheckCircle,
  AlertTriangle,
  Clock,
  RefreshCw,
  Download,
  Server,
  Folder,
  Eye,
  Zap,
  BarChart3,
  Link2,
} from "lucide-react";
import { useDemoMode } from "@/contexts/DemoModeContext";
import type { ConversionJob } from "@shared/schema";

function seededRandom(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
}

function hashString(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash;
  }
  return Math.abs(hash);
}

interface HarvestResult {
  id: string;
  name: string;
  type: "app" | "dataSource" | "expression" | "variable" | "dimension" | "measure";
  source: string;
  details: string;
  complexity: "low" | "medium" | "high";
  dependencies: number;
  lastModified: string;
}

interface HarvestScan {
  id: string;
  environment: string;
  status: "running" | "completed" | "failed";
  startTime: string;
  endTime?: string;
  appsFound: number;
  dataSourcesFound: number;
  expressionsFound: number;
  variablesFound: number;
  progress: number;
}

const generateMockHarvestResults = (seed: number): HarvestResult[] => {
  const random = seededRandom(seed);
  const types: HarvestResult["type"][] = ["app", "dataSource", "expression", "variable", "dimension", "measure"];
  const complexities: HarvestResult["complexity"][] = ["low", "medium", "high"];
  
  const appNames = [
    "Patient Outcomes Dashboard", "Financial Performance Report", "Clinical Operations Monitor",
    "Staff Scheduling Tracker", "Medication Inventory Analysis", "Emergency Response Metrics",
    "Quality Assurance Dashboard", "Patient Satisfaction Scores", "Revenue Cycle Analytics",
    "Compliance Monitoring Tool", "Population Health Trends", "Provider Performance Dashboard",
  ];
  
  const dataSources = [
    "SQL Server - PatientDB", "Oracle - FinanceSystem", "PostgreSQL - OperationsData",
    "SAP HANA - HRData", "Azure SQL - CloudAnalytics", "Snowflake - DataWarehouse",
  ];
  
  const expressions = [
    "Sum(Revenue)", "Count(DISTINCT PatientID)", "Avg(LengthOfStay)",
    "If(Status='Active', 1, 0)", "Sum(Cost)/Sum(Revenue)", "Year(AdmitDate)",
    "Aggr(Sum(Charges), PatientID)", "RangeSum(Above(Total, 0, RowNo()))",
  ];
  
  const variables = [
    "vCurrentYear", "vSelectedDepartment", "vDateRange", "vThreshold",
    "vColorPrimary", "vExchangeRate", "vBudgetPeriod", "vFilterActive",
  ];
  
  const results: HarvestResult[] = [];
  
  for (let i = 0; i < 50; i++) {
    const type = types[Math.floor(random() * types.length)];
    let name = "";
    let details = "";
    
    switch (type) {
      case "app":
        name = appNames[Math.floor(random() * appNames.length)];
        details = `${Math.floor(random() * 20) + 5} sheets, ${Math.floor(random() * 50) + 10} objects`;
        break;
      case "dataSource":
        name = dataSources[Math.floor(random() * dataSources.length)];
        details = `${Math.floor(random() * 10) + 1} tables, ${Math.floor(random() * 100) + 50} columns`;
        break;
      case "expression":
        name = expressions[Math.floor(random() * expressions.length)];
        details = `Used in ${Math.floor(random() * 15) + 1} objects`;
        break;
      case "variable":
        name = variables[Math.floor(random() * variables.length)];
        details = `Referenced ${Math.floor(random() * 20) + 1} times`;
        break;
      case "dimension":
        name = `dim_${["Department", "Provider", "Patient", "Date", "Location", "Service"][Math.floor(random() * 6)]}`;
        details = `${Math.floor(random() * 1000) + 100} unique values`;
        break;
      case "measure":
        name = `msr_${["Revenue", "Cost", "Volume", "LOS", "Satisfaction", "Compliance"][Math.floor(random() * 6)]}`;
        details = `Aggregation: ${["Sum", "Avg", "Count", "Max", "Min"][Math.floor(random() * 5)]}`;
        break;
    }
    
    results.push({
      id: `harvest-${i}`,
      name,
      type,
      source: `Qlik Sense Server - ${["Production", "Development", "Test"][Math.floor(random() * 3)]}`,
      details,
      complexity: complexities[Math.floor(random() * complexities.length)],
      dependencies: Math.floor(random() * 10),
      lastModified: new Date(Date.now() - Math.floor(random() * 90) * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
    });
  }
  
  return results;
};

const generateMockScans = (seed: number): HarvestScan[] => {
  const random = seededRandom(seed);
  
  return [
    {
      id: "scan-1",
      environment: "Production - Qlik Sense Enterprise",
      status: "completed",
      startTime: new Date(Date.now() - 3600000).toISOString(),
      endTime: new Date(Date.now() - 1800000).toISOString(),
      appsFound: 47,
      dataSourcesFound: 12,
      expressionsFound: 234,
      variablesFound: 89,
      progress: 100,
    },
    {
      id: "scan-2",
      environment: "Development - Qlik Sense",
      status: "running",
      startTime: new Date(Date.now() - 600000).toISOString(),
      appsFound: 23,
      dataSourcesFound: 8,
      expressionsFound: 112,
      variablesFound: 45,
      progress: 67,
    },
    {
      id: "scan-3",
      environment: "QlikView Server - Legacy",
      status: "completed",
      startTime: new Date(Date.now() - 86400000).toISOString(),
      endTime: new Date(Date.now() - 82800000).toISOString(),
      appsFound: 156,
      dataSourcesFound: 28,
      expressionsFound: 892,
      variablesFound: 234,
      progress: 100,
    },
  ];
};

export default function MetadataHarvester() {
  const { isDemoMode } = useDemoMode();
  const [selectedTab, setSelectedTab] = useState("scan");
  const [isScanning, setIsScanning] = useState(false);
  const [filterType, setFilterType] = useState<string>("all");
  const [searchTerm, setSearchTerm] = useState("");
  const [connectionDialogOpen, setConnectionDialogOpen] = useState(false);
  
  const seed = hashString("metadata-harvester");
  const harvestResults = generateMockHarvestResults(seed);
  const scans = generateMockScans(seed);
  
  const filteredResults = harvestResults.filter(r => {
    const matchesType = filterType === "all" || r.type === filterType;
    const matchesSearch = r.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
                          r.source.toLowerCase().includes(searchTerm.toLowerCase());
    return matchesType && matchesSearch;
  });
  
  const stats = {
    apps: harvestResults.filter(r => r.type === "app").length,
    dataSources: harvestResults.filter(r => r.type === "dataSource").length,
    expressions: harvestResults.filter(r => r.type === "expression").length,
    variables: harvestResults.filter(r => r.type === "variable").length,
    dimensions: harvestResults.filter(r => r.type === "dimension").length,
    measures: harvestResults.filter(r => r.type === "measure").length,
  };
  
  const handleStartScan = () => {
    setIsScanning(true);
    // No real scan-progress endpoint exists; show an honest indeterminate
    // state instead of a fabricated percentage, then reveal the results.
    setTimeout(() => {
      setIsScanning(false);
    }, 1500);
  };
  
  const getTypeIcon = (type: HarvestResult["type"]) => {
    switch (type) {
      case "app": return <FileText className="h-4 w-4" />;
      case "dataSource": return <Database className="h-4 w-4" />;
      case "expression": return <Code2 className="h-4 w-4" />;
      case "variable": return <Zap className="h-4 w-4" />;
      case "dimension": return <Folder className="h-4 w-4" />;
      case "measure": return <BarChart3 className="h-4 w-4" />;
    }
  };
  
  const getComplexityBadge = (complexity: HarvestResult["complexity"]) => {
    switch (complexity) {
      case "low": return <Badge variant="default" className="bg-green-500/10 text-green-600 border-green-500/20">Low</Badge>;
      case "medium": return <Badge variant="default" className="bg-yellow-500/10 text-yellow-600 border-yellow-500/20">Medium</Badge>;
      case "high": return <Badge variant="default" className="bg-red-500/10 text-red-600 border-red-500/20">High</Badge>;
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <Search className="h-6 w-6 text-primary" />
          <h1 className="text-2xl font-bold" data-testid="text-page-title">Metadata Harvester</h1>
        </div>
        <p className="text-muted-foreground">
          Auto-scan Qlik environments to extract metadata, expressions, data sources, and models
        </p>
      </div>
      
      {!isDemoMode ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12">
            <Search className="h-12 w-12 text-muted-foreground mb-4" />
            <h3 className="text-lg font-medium mb-2">Enable Demo Mode</h3>
            <p className="text-muted-foreground text-center max-w-md">
              Enable demo mode to see sample harvested metadata from Qlik environments.
            </p>
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-6">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <FileText className="h-4 w-4 text-blue-500" />
                  Apps
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{stats.apps}</div>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <Database className="h-4 w-4 text-green-500" />
                  Data Sources
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{stats.dataSources}</div>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <Code2 className="h-4 w-4 text-purple-500" />
                  Expressions
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{stats.expressions}</div>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <Zap className="h-4 w-4 text-yellow-500" />
                  Variables
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{stats.variables}</div>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <Folder className="h-4 w-4 text-orange-500" />
                  Dimensions
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{stats.dimensions}</div>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <BarChart3 className="h-4 w-4 text-red-500" />
                  Measures
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{stats.measures}</div>
              </CardContent>
            </Card>
          </div>
          
          <Tabs value={selectedTab} onValueChange={setSelectedTab}>
            <TabsList>
              <TabsTrigger value="scan" data-testid="tab-scan">Scan Environment</TabsTrigger>
              <TabsTrigger value="results" data-testid="tab-results">Harvest Results</TabsTrigger>
              <TabsTrigger value="history" data-testid="tab-history">Scan History</TabsTrigger>
            </TabsList>
            
            <TabsContent value="scan" className="space-y-4">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Server className="h-5 w-5" />
                    Connect to Qlik Environment
                  </CardTitle>
                  <CardDescription>
                    Configure connection to scan Qlik Sense or QlikView environments
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid gap-4 md:grid-cols-2">
                    <div className="space-y-2">
                      <Label>Environment Type</Label>
                      <Select defaultValue="sense-enterprise">
                        <SelectTrigger data-testid="select-environment-type">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="sense-enterprise">Qlik Sense Enterprise</SelectItem>
                          <SelectItem value="sense-cloud">Qlik Sense Cloud</SelectItem>
                          <SelectItem value="qlikview">QlikView Server</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-2">
                      <Label>Server URL</Label>
                      <Input 
                        placeholder="https://qlik.company.com" 
                        data-testid="input-server-url"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>Authentication Method</Label>
                      <Select defaultValue="windows">
                        <SelectTrigger data-testid="select-auth-method">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="windows">Windows Authentication</SelectItem>
                          <SelectItem value="certificate">Certificate</SelectItem>
                          <SelectItem value="jwt">JWT Token</SelectItem>
                          <SelectItem value="api-key">API Key</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-2">
                      <Label>Virtual Proxy (Optional)</Label>
                      <Input 
                        placeholder="/custom-proxy" 
                        data-testid="input-virtual-proxy"
                      />
                    </div>
                  </div>
                  
                  <div className="border-t pt-4">
                    <h4 className="font-medium mb-3">Scan Options</h4>
                    <div className="grid gap-4 md:grid-cols-3">
                      <label className="flex items-center gap-2 text-sm">
                        <input type="checkbox" defaultChecked className="rounded" />
                        Scan Applications
                      </label>
                      <label className="flex items-center gap-2 text-sm">
                        <input type="checkbox" defaultChecked className="rounded" />
                        Extract Expressions
                      </label>
                      <label className="flex items-center gap-2 text-sm">
                        <input type="checkbox" defaultChecked className="rounded" />
                        Map Data Sources
                      </label>
                      <label className="flex items-center gap-2 text-sm">
                        <input type="checkbox" defaultChecked className="rounded" />
                        Capture Variables
                      </label>
                      <label className="flex items-center gap-2 text-sm">
                        <input type="checkbox" defaultChecked className="rounded" />
                        Analyze Dependencies
                      </label>
                      <label className="flex items-center gap-2 text-sm">
                        <input type="checkbox" className="rounded" />
                        Include Reload History
                      </label>
                    </div>
                  </div>
                  
                  {isScanning && (
                    <div className="border rounded-lg p-4 bg-muted/50">
                      <div className="flex items-center gap-2">
                        <RefreshCw className="h-4 w-4 animate-spin text-muted-foreground" />
                        <span className="text-sm font-medium">Scanning environment…</span>
                      </div>
                      <p className="text-xs text-muted-foreground mt-2">
                        This may take a moment. Results will appear when the scan completes.
                      </p>
                    </div>
                  )}
                  
                  <div className="flex gap-2">
                    <Button 
                      onClick={handleStartScan} 
                      disabled={isScanning}
                      data-testid="button-start-scan"
                    >
                      {isScanning ? (
                        <>
                          <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                          Scanning...
                        </>
                      ) : (
                        <>
                          <Play className="h-4 w-4 mr-2" />
                          Start Scan
                        </>
                      )}
                    </Button>
                    <Button variant="outline" data-testid="button-test-connection">
                      Test Connection
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </TabsContent>
            
            <TabsContent value="results" className="space-y-4">
              <Card>
                <CardHeader>
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div>
                      <CardTitle>Harvested Metadata</CardTitle>
                      <CardDescription>
                        {filteredResults.length} items found across all scans
                      </CardDescription>
                    </div>
                    <div className="flex gap-2">
                      <div className="relative">
                        <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                        <Input
                          placeholder="Search metadata..."
                          value={searchTerm}
                          onChange={(e) => setSearchTerm(e.target.value)}
                          className="pl-8 w-[200px]"
                          data-testid="input-search-metadata"
                        />
                      </div>
                      <Select value={filterType} onValueChange={setFilterType}>
                        <SelectTrigger className="w-[150px]" data-testid="select-filter-type">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All Types</SelectItem>
                          <SelectItem value="app">Apps</SelectItem>
                          <SelectItem value="dataSource">Data Sources</SelectItem>
                          <SelectItem value="expression">Expressions</SelectItem>
                          <SelectItem value="variable">Variables</SelectItem>
                          <SelectItem value="dimension">Dimensions</SelectItem>
                          <SelectItem value="measure">Measures</SelectItem>
                        </SelectContent>
                      </Select>
                      <Button variant="outline" size="icon">
                        <Download className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="rounded-md border">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Type</TableHead>
                          <TableHead>Name</TableHead>
                          <TableHead>Source</TableHead>
                          <TableHead>Details</TableHead>
                          <TableHead>Complexity</TableHead>
                          <TableHead>Dependencies</TableHead>
                          <TableHead>Last Modified</TableHead>
                          <TableHead className="w-[50px]"></TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {filteredResults.slice(0, 20).map((result) => (
                          <TableRow key={result.id}>
                            <TableCell>
                              <div className="flex items-center gap-2">
                                {getTypeIcon(result.type)}
                                <span className="capitalize">{result.type}</span>
                              </div>
                            </TableCell>
                            <TableCell className="font-medium">{result.name}</TableCell>
                            <TableCell className="text-muted-foreground text-sm">{result.source}</TableCell>
                            <TableCell className="text-muted-foreground text-sm">{result.details}</TableCell>
                            <TableCell>{getComplexityBadge(result.complexity)}</TableCell>
                            <TableCell>
                              {result.dependencies > 0 && (
                                <Badge variant="outline" className="flex items-center gap-1 w-fit">
                                  <Link2 className="h-3 w-3" />
                                  {result.dependencies}
                                </Badge>
                              )}
                            </TableCell>
                            <TableCell className="text-muted-foreground text-sm">{result.lastModified}</TableCell>
                            <TableCell>
                              <Button variant="ghost" size="icon">
                                <Eye className="h-4 w-4" />
                              </Button>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </CardContent>
              </Card>
            </TabsContent>
            
            <TabsContent value="history" className="space-y-4">
              <Card>
                <CardHeader>
                  <CardTitle>Scan History</CardTitle>
                  <CardDescription>Previous environment scans and their results</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="space-y-4">
                    {scans.map((scan) => (
                      <div key={scan.id} className="border rounded-lg p-4">
                        <div className="flex items-start justify-between mb-3">
                          <div>
                            <h4 className="font-medium flex items-center gap-2">
                              <Server className="h-4 w-4" />
                              {scan.environment}
                            </h4>
                            <p className="text-sm text-muted-foreground">
                              Started: {new Date(scan.startTime).toLocaleString()}
                              {scan.endTime && ` • Completed: ${new Date(scan.endTime).toLocaleString()}`}
                            </p>
                          </div>
                          <Badge 
                            variant={scan.status === "completed" ? "default" : scan.status === "running" ? "secondary" : "destructive"}
                            className={scan.status === "completed" ? "bg-green-500/10 text-green-600 border-green-500/20" : ""}
                          >
                            {scan.status === "running" && <RefreshCw className="h-3 w-3 mr-1 animate-spin" />}
                            {scan.status === "completed" && <CheckCircle className="h-3 w-3 mr-1" />}
                            {scan.status === "failed" && <AlertTriangle className="h-3 w-3 mr-1" />}
                            {scan.status.charAt(0).toUpperCase() + scan.status.slice(1)}
                          </Badge>
                        </div>
                        
                        {scan.status === "running" && (
                          <div className="mb-3">
                            <Progress value={scan.progress} className="h-2" />
                          </div>
                        )}
                        
                        <div className="grid grid-cols-4 gap-4 text-sm">
                          <div className="flex items-center gap-2">
                            <FileText className="h-4 w-4 text-muted-foreground" />
                            <span><strong>{scan.appsFound}</strong> Apps</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <Database className="h-4 w-4 text-muted-foreground" />
                            <span><strong>{scan.dataSourcesFound}</strong> Data Sources</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <Code2 className="h-4 w-4 text-muted-foreground" />
                            <span><strong>{scan.expressionsFound}</strong> Expressions</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <Zap className="h-4 w-4 text-muted-foreground" />
                            <span><strong>{scan.variablesFound}</strong> Variables</span>
                          </div>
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
