import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Progress } from "@/components/ui/progress";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Cloud,
  Database,
  Layers,
  GitBranch,
  Zap,
  CheckCircle,
  ArrowRight,
  RefreshCw,
  Settings,
  Play,
  FileCode,
  Box,
  Sparkles,
  Lock,
  Globe,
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

interface FabricWorkspace {
  id: string;
  name: string;
  type: "development" | "test" | "production";
  capacity: string;
  items: number;
  status: "connected" | "syncing" | "disconnected";
}

interface OneLakeAsset {
  name: string;
  type: "lakehouse" | "warehouse" | "semantic-model" | "report" | "pipeline";
  status: "deployed" | "pending" | "syncing";
  lastSync: string;
}

interface DeploymentPipeline {
  name: string;
  stages: { name: string; status: "completed" | "in-progress" | "pending" }[];
  lastRun: string;
}

const generateFabricData = (jobs: ConversionJob[], seed: number) => {
  const random = seededRandom(seed);
  
  const workspaces: FabricWorkspace[] = [
    { id: "ws-1", name: "VizShift-Development", type: "development", capacity: "F2", items: 24, status: "connected" },
    { id: "ws-2", name: "VizShift-Test", type: "test", capacity: "F4", items: 18, status: "connected" },
    { id: "ws-3", name: "VizShift-Production", type: "production", capacity: "F8", items: 42, status: "syncing" },
  ];
  
  const oneLakeAssets: OneLakeAsset[] = [
    { name: "Healthcare_Lakehouse", type: "lakehouse", status: "deployed", lastSync: "2 hours ago" },
    { name: "Claims_Warehouse", type: "warehouse", status: "deployed", lastSync: "1 hour ago" },
    { name: "Patient_Analytics_Model", type: "semantic-model", status: "syncing", lastSync: "30 mins ago" },
    { name: "Executive_Dashboard", type: "report", status: "deployed", lastSync: "1 hour ago" },
    { name: "Claims_Summary_Report", type: "report", status: "pending", lastSync: "3 hours ago" },
    { name: "ETL_Pipeline", type: "pipeline", status: "deployed", lastSync: "45 mins ago" },
    { name: "Patient_Intake_Pipeline", type: "pipeline", status: "deployed", lastSync: "2 hours ago" },
  ];
  
  const pipelines: DeploymentPipeline[] = [
    {
      name: "Healthcare Analytics",
      stages: [
        { name: "Development", status: "completed" },
        { name: "Test", status: "completed" },
        { name: "Production", status: "in-progress" },
      ],
      lastRun: "Today at 10:45 AM",
    },
    {
      name: "Claims Processing",
      stages: [
        { name: "Development", status: "completed" },
        { name: "Test", status: "in-progress" },
        { name: "Production", status: "pending" },
      ],
      lastRun: "Yesterday at 3:30 PM",
    },
    {
      name: "Patient Metrics",
      stages: [
        { name: "Development", status: "completed" },
        { name: "Test", status: "completed" },
        { name: "Production", status: "completed" },
      ],
      lastRun: "Today at 8:15 AM",
    },
  ];
  
  return { workspaces, oneLakeAssets, pipelines };
};

export default function FabricIntegration() {
  const { isDemoMode } = useDemoMode();
  const [activeTab, setActiveTab] = useState("overview");
  
  const { data: jobs = [] } = useQuery<ConversionJob[]>({
    queryKey: ["/api/jobs"],
  });
  
  if (!isDemoMode) {
    return (
      <div className="p-6 space-y-6">
        <div className="flex items-center gap-3">
          <Cloud className="h-8 w-8 text-primary" />
          <div>
            <h1 className="text-2xl font-bold">Microsoft Fabric Integration</h1>
            <p className="text-muted-foreground">Deploy converted assets to Microsoft Fabric and OneLake</p>
          </div>
        </div>
        
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12">
            <Cloud className="h-12 w-12 text-muted-foreground mb-4" />
            <h3 className="text-lg font-semibold mb-2">Enable Demo Mode</h3>
            <p className="text-muted-foreground text-center max-w-md">
              Enable demo mode to see Microsoft Fabric integration options and deployment pipelines.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }
  
  const { workspaces, oneLakeAssets, pipelines } = generateFabricData(jobs, 44444);
  
  const deployedAssets = oneLakeAssets.filter(a => a.status === "deployed").length;
  const syncingAssets = oneLakeAssets.filter(a => a.status === "syncing").length;
  
  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Cloud className="h-8 w-8 text-primary" />
          <div>
            <h1 className="text-2xl font-bold">Microsoft Fabric Integration</h1>
            <p className="text-muted-foreground">Deploy converted assets to Microsoft Fabric and OneLake</p>
          </div>
        </div>
        
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" data-testid="button-sync">
            <RefreshCw className="h-4 w-4 mr-2" />
            Sync All
          </Button>
          <Button size="sm" data-testid="button-deploy">
            <Play className="h-4 w-4 mr-2" />
            Deploy to Fabric
          </Button>
        </div>
      </div>
      
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Workspaces</p>
                <p className="text-3xl font-bold" data-testid="text-workspaces">{workspaces.length}</p>
              </div>
              <div className="h-12 w-12 rounded-full bg-primary/10 flex items-center justify-center">
                <Layers className="h-6 w-6 text-primary" />
              </div>
            </div>
          </CardContent>
        </Card>
        
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">OneLake Assets</p>
                <p className="text-3xl font-bold">{oneLakeAssets.length}</p>
              </div>
              <div className="h-12 w-12 rounded-full bg-blue-500/10 flex items-center justify-center">
                <Database className="h-6 w-6 text-blue-600" />
              </div>
            </div>
          </CardContent>
        </Card>
        
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Deployed</p>
                <p className="text-3xl font-bold text-green-600">{deployedAssets}</p>
              </div>
              <div className="h-12 w-12 rounded-full bg-green-500/10 flex items-center justify-center">
                <CheckCircle className="h-6 w-6 text-green-600" />
              </div>
            </div>
          </CardContent>
        </Card>
        
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Syncing</p>
                <p className="text-3xl font-bold text-amber-600">{syncingAssets}</p>
              </div>
              <div className="h-12 w-12 rounded-full bg-amber-500/10 flex items-center justify-center">
                <RefreshCw className="h-6 w-6 text-amber-600" />
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
      
      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList>
          <TabsTrigger value="overview" data-testid="tab-overview">Overview</TabsTrigger>
          <TabsTrigger value="workspaces" data-testid="tab-workspaces">Workspaces</TabsTrigger>
          <TabsTrigger value="onelake" data-testid="tab-onelake">OneLake Assets</TabsTrigger>
          <TabsTrigger value="pipelines" data-testid="tab-pipelines">Deployment Pipelines</TabsTrigger>
        </TabsList>
        
        <TabsContent value="overview" className="mt-4 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Sparkles className="h-5 w-5 text-purple-600" />
                  Fabric Capabilities
                </CardTitle>
                <CardDescription>Available Microsoft Fabric features</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex items-start gap-3 p-3 border rounded-lg">
                  <Database className="h-5 w-5 text-blue-600 mt-0.5" />
                  <div>
                    <h4 className="font-medium">OneLake Storage</h4>
                    <p className="text-sm text-muted-foreground">Unified data lake for all analytics assets</p>
                  </div>
                  <Badge className="bg-green-500/10 text-green-600 ml-auto">Active</Badge>
                </div>
                <div className="flex items-start gap-3 p-3 border rounded-lg">
                  <Box className="h-5 w-5 text-purple-600 mt-0.5" />
                  <div>
                    <h4 className="font-medium">Semantic Models</h4>
                    <p className="text-sm text-muted-foreground">Migrated Power BI datasets as semantic models</p>
                  </div>
                  <Badge className="bg-green-500/10 text-green-600 ml-auto">Active</Badge>
                </div>
                <div className="flex items-start gap-3 p-3 border rounded-lg">
                  <GitBranch className="h-5 w-5 text-green-600 mt-0.5" />
                  <div>
                    <h4 className="font-medium">Git Integration</h4>
                    <p className="text-sm text-muted-foreground">Version control with Azure DevOps or GitHub</p>
                  </div>
                  <Badge className="bg-green-500/10 text-green-600 ml-auto">Active</Badge>
                </div>
                <div className="flex items-start gap-3 p-3 border rounded-lg">
                  <Zap className="h-5 w-5 text-amber-600 mt-0.5" />
                  <div>
                    <h4 className="font-medium">Real-time Analytics</h4>
                    <p className="text-sm text-muted-foreground">Stream processing and real-time dashboards</p>
                  </div>
                  <Badge className="bg-amber-500/10 text-amber-600 ml-auto">Available</Badge>
                </div>
              </CardContent>
            </Card>
            
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <ArrowRight className="h-5 w-5" />
                  Migration Path
                </CardTitle>
                <CardDescription>Qlik to Fabric transformation flow</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-4">
                  <div className="flex items-center gap-4">
                    <div className="w-32 p-3 bg-muted rounded-lg text-center">
                      <div className="font-medium">Qlik</div>
                      <div className="text-xs text-muted-foreground">Load Scripts</div>
                    </div>
                    <ArrowRight className="h-4 w-4 text-muted-foreground" />
                    <div className="w-32 p-3 bg-blue-100 dark:bg-blue-900/30 rounded-lg text-center border border-blue-200 dark:border-blue-800">
                      <div className="font-medium">dbt/SQL</div>
                      <div className="text-xs text-muted-foreground">Transformations</div>
                    </div>
                    <ArrowRight className="h-4 w-4 text-muted-foreground" />
                    <div className="w-32 p-3 bg-purple-100 dark:bg-purple-900/30 rounded-lg text-center border border-purple-200 dark:border-purple-800">
                      <div className="font-medium">Fabric</div>
                      <div className="text-xs text-muted-foreground">Lakehouse/WH</div>
                    </div>
                  </div>
                  
                  <div className="flex items-center gap-4">
                    <div className="w-32 p-3 bg-muted rounded-lg text-center">
                      <div className="font-medium">Qlik</div>
                      <div className="text-xs text-muted-foreground">Data Models</div>
                    </div>
                    <ArrowRight className="h-4 w-4 text-muted-foreground" />
                    <div className="w-32 p-3 bg-green-100 dark:bg-green-900/30 rounded-lg text-center border border-green-200 dark:border-green-800">
                      <div className="font-medium">Power BI</div>
                      <div className="text-xs text-muted-foreground">Semantic Model</div>
                    </div>
                    <ArrowRight className="h-4 w-4 text-muted-foreground" />
                    <div className="w-32 p-3 bg-purple-100 dark:bg-purple-900/30 rounded-lg text-center border border-purple-200 dark:border-purple-800">
                      <div className="font-medium">Fabric</div>
                      <div className="text-xs text-muted-foreground">OneLake</div>
                    </div>
                  </div>
                  
                  <div className="flex items-center gap-4">
                    <div className="w-32 p-3 bg-muted rounded-lg text-center">
                      <div className="font-medium">Qlik</div>
                      <div className="text-xs text-muted-foreground">Dashboards</div>
                    </div>
                    <ArrowRight className="h-4 w-4 text-muted-foreground" />
                    <div className="w-32 p-3 bg-green-100 dark:bg-green-900/30 rounded-lg text-center border border-green-200 dark:border-green-800">
                      <div className="font-medium">Power BI</div>
                      <div className="text-xs text-muted-foreground">Reports</div>
                    </div>
                    <ArrowRight className="h-4 w-4 text-muted-foreground" />
                    <div className="w-32 p-3 bg-purple-100 dark:bg-purple-900/30 rounded-lg text-center border border-purple-200 dark:border-purple-800">
                      <div className="font-medium">Fabric</div>
                      <div className="text-xs text-muted-foreground">Workspace</div>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>
        
        <TabsContent value="workspaces" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle>Fabric Workspaces</CardTitle>
              <CardDescription>Connected Microsoft Fabric workspaces</CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Workspace</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Capacity</TableHead>
                    <TableHead>Items</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {workspaces.map((ws) => (
                    <TableRow key={ws.id}>
                      <TableCell className="font-medium">{ws.name}</TableCell>
                      <TableCell>
                        <Badge variant="outline" className="capitalize">{ws.type}</Badge>
                      </TableCell>
                      <TableCell>{ws.capacity}</TableCell>
                      <TableCell>{ws.items}</TableCell>
                      <TableCell>
                        {ws.status === "connected" ? (
                          <Badge className="bg-green-500/10 text-green-600">Connected</Badge>
                        ) : ws.status === "syncing" ? (
                          <Badge className="bg-amber-500/10 text-amber-600">Syncing</Badge>
                        ) : (
                          <Badge variant="secondary">Disconnected</Badge>
                        )}
                      </TableCell>
                      <TableCell>
                        <Button variant="ghost" size="sm">
                          <Settings className="h-4 w-4" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>
        
        <TabsContent value="onelake" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle>OneLake Assets</CardTitle>
              <CardDescription>Deployed assets in OneLake storage</CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Asset Name</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Last Sync</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {oneLakeAssets.map((asset) => (
                    <TableRow key={asset.name}>
                      <TableCell className="font-medium">{asset.name}</TableCell>
                      <TableCell>
                        <Badge variant="outline" className="capitalize">
                          {asset.type === "semantic-model" ? "Semantic Model" : asset.type}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        {asset.status === "deployed" ? (
                          <Badge className="bg-green-500/10 text-green-600">
                            <CheckCircle className="h-3 w-3 mr-1" />
                            Deployed
                          </Badge>
                        ) : asset.status === "syncing" ? (
                          <Badge className="bg-amber-500/10 text-amber-600">
                            <RefreshCw className="h-3 w-3 mr-1" />
                            Syncing
                          </Badge>
                        ) : (
                          <Badge variant="secondary">Pending</Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-muted-foreground">{asset.lastSync}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>
        
        <TabsContent value="pipelines" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle>Deployment Pipelines</CardTitle>
              <CardDescription>CI/CD pipelines for Fabric deployments</CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              {pipelines.map((pipeline) => (
                <div key={pipeline.name} className="border rounded-lg p-4">
                  <div className="flex items-center justify-between mb-4">
                    <div>
                      <h4 className="font-semibold">{pipeline.name}</h4>
                      <p className="text-sm text-muted-foreground">Last run: {pipeline.lastRun}</p>
                    </div>
                    <Button variant="outline" size="sm">
                      <Play className="h-4 w-4 mr-2" />
                      Run
                    </Button>
                  </div>
                  <div className="flex items-center gap-4">
                    {pipeline.stages.map((stage, i) => (
                      <div key={stage.name} className="flex items-center">
                        <div className={`px-4 py-2 rounded-lg text-sm font-medium ${
                          stage.status === "completed" ? "bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-300 border border-green-200 dark:border-green-800" :
                          stage.status === "in-progress" ? "bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800" :
                          "bg-muted border"
                        }`}>
                          {stage.status === "completed" && <CheckCircle className="h-3 w-3 inline mr-1" />}
                          {stage.status === "in-progress" && <RefreshCw className="h-3 w-3 inline mr-1 animate-spin" />}
                          {stage.name}
                        </div>
                        {i < pipeline.stages.length - 1 && (
                          <ArrowRight className="h-4 w-4 mx-2 text-muted-foreground" />
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
