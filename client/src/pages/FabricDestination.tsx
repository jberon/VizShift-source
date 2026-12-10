import { useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { 
  Database, 
  Warehouse, 
  BarChart3, 
  Cloud, 
  CheckCircle2, 
  ArrowRight,
  Settings,
  Zap,
  Shield,
  Globe,
  Server,
  Layers
} from "lucide-react";

interface FabricDestination {
  id: string;
  name: string;
  description: string;
  icon: React.ReactNode;
  features: string[];
  useCases: string[];
  recommended: boolean;
}

const fabricDestinations: FabricDestination[] = [
  {
    id: "lakehouse",
    name: "Fabric Lakehouse",
    description: "Unified analytics platform combining data lake flexibility with data warehouse performance. Ideal for large-scale data storage and analytics.",
    icon: <Database className="h-8 w-8" />,
    features: [
      "Delta Lake format storage",
      "ACID transactions",
      "Schema evolution support",
      "Direct query from Power BI",
      "Spark and SQL analytics",
      "Automatic table optimization"
    ],
    useCases: [
      "Large-scale data consolidation",
      "Historical data archival",
      "Multi-format data ingestion",
      "Advanced analytics workloads"
    ],
    recommended: true
  },
  {
    id: "warehouse",
    name: "Fabric Data Warehouse",
    description: "Enterprise-grade SQL data warehouse with automatic scaling and optimization. Best for structured analytics and reporting.",
    icon: <Warehouse className="h-8 w-8" />,
    features: [
      "T-SQL compatibility",
      "Automatic performance tuning",
      "Workload isolation",
      "Cross-database queries",
      "Row-level security",
      "Time travel queries"
    ],
    useCases: [
      "Enterprise reporting",
      "BI semantic layer",
      "Structured data analytics",
      "Departmental data marts"
    ],
    recommended: false
  },
  {
    id: "semantic",
    name: "Semantic Model",
    description: "Power BI semantic models (formerly datasets) for business intelligence. Optimized for interactive reporting and dashboards.",
    icon: <BarChart3 className="h-8 w-8" />,
    features: [
      "DAX calculations",
      "Relationships and hierarchies",
      "Row-level security",
      "Aggregations",
      "Composite models",
      "Direct Lake mode"
    ],
    useCases: [
      "Interactive dashboards",
      "Self-service analytics",
      "Executive reporting",
      "KPI monitoring"
    ],
    recommended: false
  }
];

interface MigrationConfig {
  workspace: string;
  capacity: string;
  enableDirectLake: boolean;
  enableAutoRefresh: boolean;
  refreshSchedule: string;
  enableRls: boolean;
  enableIncrementalRefresh: boolean;
}

export default function FabricDestination() {
  const [selectedDestination, setSelectedDestination] = useState<string>("lakehouse");
  const [config, setConfig] = useState<MigrationConfig>({
    workspace: "",
    capacity: "f2",
    enableDirectLake: true,
    enableAutoRefresh: true,
    refreshSchedule: "daily",
    enableRls: true,
    enableIncrementalRefresh: true
  });

  const selectedDest = fabricDestinations.find(d => d.id === selectedDestination);

  return (
    <div className="container mx-auto p-6 max-w-7xl">
      <div className="mb-8">
        <div className="flex items-center gap-3 mb-2">
          <Cloud className="h-8 w-8 text-primary" />
          <h1 className="text-3xl font-bold" data-testid="text-page-title">Microsoft Fabric Destination</h1>
          <Badge variant="default" className="bg-blue-600">Fabric Ready</Badge>
        </div>
        <p className="text-muted-foreground text-lg">
          Configure your migration target within Microsoft Fabric's unified analytics platform
        </p>
      </div>

      {/* Fabric Overview */}
      <Card className="mb-8 border-blue-200 bg-gradient-to-r from-blue-50 to-purple-50 dark:from-blue-950/30 dark:to-purple-950/30">
        <CardContent className="pt-6">
          <div className="flex items-start gap-4">
            <div className="p-3 bg-blue-600 rounded-lg">
              <Layers className="h-6 w-6 text-white" />
            </div>
            <div className="flex-1">
              <h3 className="text-lg font-semibold mb-2">Why Microsoft Fabric?</h3>
              <p className="text-muted-foreground mb-4">
                Microsoft Fabric is an all-in-one analytics solution that brings together data engineering, 
                data science, real-time analytics, and business intelligence on a single platform. 
                Migrating to Fabric unlocks new capabilities beyond traditional Power BI.
              </p>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <div className="flex items-center gap-2">
                  <Zap className="h-5 w-5 text-yellow-600" />
                  <span className="text-sm">Unified Platform</span>
                </div>
                <div className="flex items-center gap-2">
                  <Shield className="h-5 w-5 text-green-600" />
                  <span className="text-sm">Enterprise Security</span>
                </div>
                <div className="flex items-center gap-2">
                  <Globe className="h-5 w-5 text-blue-600" />
                  <span className="text-sm">OneLake Storage</span>
                </div>
                <div className="flex items-center gap-2">
                  <Server className="h-5 w-5 text-purple-600" />
                  <span className="text-sm">Auto-Scaling</span>
                </div>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-8">
        {/* Destination Selection */}
        <div className="lg:col-span-2">
          <h2 className="text-xl font-semibold mb-4">Select Destination Type</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {fabricDestinations.map((dest) => (
              <Card 
                key={dest.id}
                className={`cursor-pointer transition-all hover-elevate ${
                  selectedDestination === dest.id 
                    ? 'ring-2 ring-primary border-primary' 
                    : ''
                }`}
                onClick={() => setSelectedDestination(dest.id)}
                data-testid={`card-destination-${dest.id}`}
              >
                <CardHeader className="pb-2">
                  <div className="flex items-center justify-between">
                    <div className={`p-2 rounded-lg ${
                      selectedDestination === dest.id 
                        ? 'bg-primary text-primary-foreground' 
                        : 'bg-muted'
                    }`}>
                      {dest.icon}
                    </div>
                    {dest.recommended && (
                      <Badge variant="secondary" className="text-xs">Recommended</Badge>
                    )}
                  </div>
                  <CardTitle className="text-lg mt-2">{dest.name}</CardTitle>
                </CardHeader>
                <CardContent>
                  <p className="text-sm text-muted-foreground">{dest.description}</p>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>

        {/* Migration Stats */}
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Migration Impact</CardTitle>
            <CardDescription>Projected improvements with Fabric</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex justify-between items-center">
              <span className="text-sm text-muted-foreground">Query Performance</span>
              <Badge variant="outline" className="text-green-600" data-testid="stat-query-perf">+45% faster</Badge>
            </div>
            <div className="flex justify-between items-center">
              <span className="text-sm text-muted-foreground">Storage Efficiency</span>
              <Badge variant="outline" className="text-green-600" data-testid="stat-storage">-30% cost</Badge>
            </div>
            <div className="flex justify-between items-center">
              <span className="text-sm text-muted-foreground">Refresh Speed</span>
              <Badge variant="outline" className="text-green-600" data-testid="stat-refresh">+60% faster</Badge>
            </div>
            <div className="flex justify-between items-center">
              <span className="text-sm text-muted-foreground">Data Freshness</span>
              <Badge variant="outline" className="text-blue-600" data-testid="stat-freshness">Near real-time</Badge>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Selected Destination Details */}
      {selectedDest && (
        <Tabs defaultValue="features" className="mb-8">
          <TabsList data-testid="tabs-destination-details">
            <TabsTrigger value="features" data-testid="tab-features">Features</TabsTrigger>
            <TabsTrigger value="configuration" data-testid="tab-configuration">Configuration</TabsTrigger>
            <TabsTrigger value="migration" data-testid="tab-migration">Migration Steps</TabsTrigger>
          </TabsList>

          <TabsContent value="features">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  {selectedDest.icon}
                  {selectedDest.name} Features
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div>
                    <h4 className="font-medium mb-3">Key Capabilities</h4>
                    <ul className="space-y-2">
                      {selectedDest.features.map((feature, idx) => (
                        <li key={idx} className="flex items-center gap-2 text-sm">
                          <CheckCircle2 className="h-4 w-4 text-green-600" />
                          {feature}
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <h4 className="font-medium mb-3">Best For</h4>
                    <ul className="space-y-2">
                      {selectedDest.useCases.map((useCase, idx) => (
                        <li key={idx} className="flex items-center gap-2 text-sm">
                          <ArrowRight className="h-4 w-4 text-blue-600" />
                          {useCase}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="configuration">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Settings className="h-5 w-5" />
                  {selectedDest.name} Configuration
                </CardTitle>
                <CardDescription>Configure your Fabric destination settings</CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div className="space-y-2">
                    <Label htmlFor="workspace">Fabric Workspace</Label>
                    <Input 
                      id="workspace"
                      placeholder="Enter workspace name"
                      value={config.workspace}
                      onChange={(e) => setConfig({...config, workspace: e.target.value})}
                      data-testid="input-workspace"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="capacity">Fabric Capacity</Label>
                    <Select 
                      value={config.capacity} 
                      onValueChange={(v) => setConfig({...config, capacity: v})}
                    >
                      <SelectTrigger id="capacity" data-testid="select-capacity">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="f2">F2 (2 CUs)</SelectItem>
                        <SelectItem value="f4">F4 (4 CUs)</SelectItem>
                        <SelectItem value="f8">F8 (8 CUs)</SelectItem>
                        <SelectItem value="f16">F16 (16 CUs)</SelectItem>
                        <SelectItem value="f32">F32 (32 CUs)</SelectItem>
                        <SelectItem value="f64">F64 (64 CUs)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div className="flex items-center justify-between p-4 border rounded-lg">
                    <div>
                      <Label className="font-medium">Direct Lake Mode</Label>
                      <p className="text-sm text-muted-foreground">Query data directly from OneLake</p>
                    </div>
                    <Switch 
                      checked={config.enableDirectLake}
                      onCheckedChange={(v) => setConfig({...config, enableDirectLake: v})}
                      data-testid="switch-direct-lake"
                    />
                  </div>
                  <div className="flex items-center justify-between p-4 border rounded-lg">
                    <div>
                      <Label className="font-medium">Auto Refresh</Label>
                      <p className="text-sm text-muted-foreground">Enable scheduled data refresh</p>
                    </div>
                    <Switch 
                      checked={config.enableAutoRefresh}
                      onCheckedChange={(v) => setConfig({...config, enableAutoRefresh: v})}
                      data-testid="switch-auto-refresh"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div className="flex items-center justify-between p-4 border rounded-lg">
                    <div>
                      <Label className="font-medium">Row-Level Security</Label>
                      <p className="text-sm text-muted-foreground">Migrate Qlik Section Access to RLS</p>
                    </div>
                    <Switch 
                      checked={config.enableRls}
                      onCheckedChange={(v) => setConfig({...config, enableRls: v})}
                      data-testid="switch-rls"
                    />
                  </div>
                  <div className="flex items-center justify-between p-4 border rounded-lg">
                    <div>
                      <Label className="font-medium">Incremental Refresh</Label>
                      <p className="text-sm text-muted-foreground">Only refresh new/changed data</p>
                    </div>
                    <Switch 
                      checked={config.enableIncrementalRefresh}
                      onCheckedChange={(v) => setConfig({...config, enableIncrementalRefresh: v})}
                      data-testid="switch-incremental"
                    />
                  </div>
                </div>

                {config.enableAutoRefresh && (
                  <div className="space-y-2">
                    <Label htmlFor="schedule">Refresh Schedule</Label>
                    <Select 
                      value={config.refreshSchedule} 
                      onValueChange={(v) => setConfig({...config, refreshSchedule: v})}
                    >
                      <SelectTrigger id="schedule" data-testid="select-schedule">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="hourly">Hourly</SelectItem>
                        <SelectItem value="daily">Daily</SelectItem>
                        <SelectItem value="weekly">Weekly</SelectItem>
                        <SelectItem value="custom">Custom Schedule</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                )}

                <Button className="w-full" data-testid="btn-save-config">
                  Save Configuration
                </Button>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="migration">
            <Card>
              <CardHeader>
                <CardTitle>Migration Steps for {selectedDest.name}</CardTitle>
                <CardDescription>Follow these steps to migrate your Qlik apps to Fabric</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-4">
                  {[
                    { step: 1, title: "Extract Qlik Metadata", description: "Use the Metadata Harvester to scan your Qlik environment and extract app definitions, data models, and expressions." },
                    { step: 2, title: "Convert ETL Scripts", description: "Transform Qlik load scripts into SQL and dbt models using the ETL Script Converter." },
                    { step: 3, title: "Configure Fabric Workspace", description: "Set up your Fabric workspace with appropriate capacity and permissions." },
                    { step: 4, title: "Deploy to Lakehouse/Warehouse", description: "Deploy converted dbt models to your selected Fabric destination." },
                    { step: 5, title: "Generate Semantic Model", description: "Create Power BI semantic models with Direct Lake connectivity to Fabric data." },
                    { step: 6, title: "Export as PBIP", description: "Export Power BI reports in PBIP format for version control and CI/CD integration." },
                    { step: 7, title: "Validate & Test", description: "Run UAT workflows to validate data accuracy and report functionality." }
                  ].map((item) => (
                    <div key={item.step} className="flex gap-4 p-4 border rounded-lg" data-testid={`step-${item.step}`}>
                      <div className="flex-shrink-0 w-8 h-8 bg-primary text-primary-foreground rounded-full flex items-center justify-center font-bold">
                        {item.step}
                      </div>
                      <div>
                        <h4 className="font-medium">{item.title}</h4>
                        <p className="text-sm text-muted-foreground">{item.description}</p>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="mt-6 flex gap-4">
                  <Button className="flex-1" data-testid="btn-start-migration">
                    Start Migration
                  </Button>
                  <Button variant="outline" data-testid="btn-generate-runbook">
                    Generate Runbook
                  </Button>
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      )}

      {/* Fabric vs Power BI Comparison */}
      <Card>
        <CardHeader>
          <CardTitle>Fabric vs Traditional Power BI</CardTitle>
          <CardDescription>Understanding the enhanced capabilities with Microsoft Fabric</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b">
                  <th className="text-left py-3 px-4 font-medium">Capability</th>
                  <th className="text-center py-3 px-4 font-medium">Traditional Power BI</th>
                  <th className="text-center py-3 px-4 font-medium">Power BI + Fabric</th>
                </tr>
              </thead>
              <tbody>
                {[
                  { capability: "Data Storage", traditional: "Import/DirectQuery", fabric: "OneLake (Unified)" },
                  { capability: "Data Processing", traditional: "Power Query only", fabric: "Spark + SQL + Power Query" },
                  { capability: "Real-time Analytics", traditional: "Limited", fabric: "Full Streaming Support" },
                  { capability: "Data Science", traditional: "External tools needed", fabric: "Built-in Notebooks" },
                  { capability: "Governance", traditional: "Per workspace", fabric: "Unified across platform" },
                  { capability: "Scalability", traditional: "Capacity-bound", fabric: "Auto-scaling" },
                  { capability: "Data Lake", traditional: "Not included", fabric: "OneLake included" },
                  { capability: "CI/CD", traditional: "Limited (PBIX)", fabric: "Full support (PBIP)" }
                ].map((row, idx) => (
                  <tr key={idx} className="border-b" data-testid={`comparison-row-${idx}`}>
                    <td className="py-3 px-4 font-medium">{row.capability}</td>
                    <td className="text-center py-3 px-4 text-muted-foreground">{row.traditional}</td>
                    <td className="text-center py-3 px-4 text-green-600 font-medium">{row.fabric}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
