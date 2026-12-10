import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Radar, Server, Cloud, Database, CheckCircle, XCircle, Clock, RefreshCw, Settings, Play, Pause, Download, Shield, Cpu, HardDrive, Wifi, AlertTriangle } from "lucide-react";
import { useDemoMode } from "@/contexts/DemoModeContext";
import type { ConversionJob } from "@shared/schema";

function seededRandom(seed: number) {
  const x = Math.sin(seed++) * 10000;
  return x - Math.floor(x);
}

export default function HarvesterDashboard() {
  const { isDemoMode } = useDemoMode();
  const [selectedEnvironment, setSelectedEnvironment] = useState("all");

  const { data: jobs = [] } = useQuery<ConversionJob[]>({
    queryKey: ["/api/jobs"],
  });

  if (jobs.length === 0) {
    return (
      <div className="p-6">
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center justify-center py-12">
            <Radar className="h-12 w-12 text-muted-foreground mb-4" />
            <h3 className="text-lg font-semibold mb-2">Enable Demo Mode</h3>
            <p className="text-muted-foreground text-center max-w-md">
              Enable demo mode to see the Multi-Environment Harvester Dashboard with sample environment data.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const seed = 11223;

  const environments = [
    {
      id: "qlikview",
      name: "QlikView Enterprise",
      type: "QlikView",
      icon: Server,
      status: "connected",
      lastScan: "2026-01-28 14:30",
      apps: 89,
      scannedApps: 89,
      dataConnections: 34,
      expressions: 1247,
      server: "qv-prod-01.healthcare.local",
      version: "12.70",
    },
    {
      id: "qliksense",
      name: "Qlik Sense Enterprise",
      type: "Qlik Sense",
      icon: Database,
      status: "scanning",
      lastScan: "2026-01-28 16:45",
      apps: 124,
      scannedApps: 98,
      dataConnections: 56,
      expressions: 2134,
      server: "qs-enterprise.healthcare.local",
      version: "February 2024",
    },
    {
      id: "qlikcloud",
      name: "Qlik Cloud Tenant",
      type: "Qlik Cloud",
      icon: Cloud,
      status: "connected",
      lastScan: "2026-01-28 15:00",
      apps: 67,
      scannedApps: 67,
      dataConnections: 28,
      expressions: 892,
      server: "healthcare-analytics.us.qlikcloud.com",
      version: "Cloud",
    },
  ];

  const harvesterLogs = [
    { time: "16:45:23", env: "Qlik Sense", message: "Scanning app: Revenue Analytics Dashboard", status: "info" },
    { time: "16:45:18", env: "Qlik Sense", message: "Extracted 47 expressions from Claims Processing", status: "success" },
    { time: "16:45:12", env: "Qlik Sense", message: "Connecting to data source: SQL_Claims_DB", status: "info" },
    { time: "16:44:58", env: "QlikView", message: "Scan complete: 89 applications processed", status: "success" },
    { time: "16:44:45", env: "Qlik Cloud", message: "API rate limit warning: 80% of quota used", status: "warning" },
    { time: "16:44:30", env: "QlikView", message: "Extracted reload schedule for Financial Reports", status: "info" },
  ];

  const systemHealth = [
    { name: "CPU Usage", value: 42, max: 100, unit: "%" },
    { name: "Memory", value: 6.2, max: 16, unit: "GB" },
    { name: "Disk I/O", value: 125, max: 500, unit: "MB/s" },
    { name: "Network", value: 45, max: 100, unit: "Mbps" },
  ];

  const scanConfigs = [
    { name: "Include reload logs", enabled: true },
    { name: "Extract section access", enabled: true },
    { name: "Capture data lineage", enabled: true },
    { name: "Scan set analysis", enabled: true },
    { name: "Include audit logs", enabled: false },
    { name: "Deep expression analysis", enabled: true },
  ];

  const totalApps = environments.reduce((sum, e) => sum + e.apps, 0);
  const totalScanned = environments.reduce((sum, e) => sum + e.scannedApps, 0);
  const totalExpressions = environments.reduce((sum, e) => sum + e.expressions, 0);
  const totalConnections = environments.reduce((sum, e) => sum + e.dataConnections, 0);

  const getStatusBadge = (status: string) => {
    switch (status) {
      case "connected": return <Badge className="bg-green-500/10 text-green-500">Connected</Badge>;
      case "scanning": return <Badge className="bg-blue-500/10 text-blue-500">Scanning</Badge>;
      case "error": return <Badge variant="destructive">Error</Badge>;
      default: return <Badge variant="secondary">Disconnected</Badge>;
    }
  };

  const getStatusIcon = (status: string) => {
    switch (status) {
      case "connected": return <CheckCircle className="h-5 w-5 text-green-500" />;
      case "scanning": return <RefreshCw className="h-5 w-5 text-blue-500 animate-spin" />;
      case "error": return <XCircle className="h-5 w-5 text-red-500" />;
      default: return <Clock className="h-5 w-5 text-muted-foreground" />;
    }
  };

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Radar className="h-6 w-6 text-primary" />
            Harvester Findings
          </h1>
          <p className="text-muted-foreground">
            Scan and extract metadata from QlikView, Qlik Sense, and Qlik Cloud environments
          </p>
        </div>
        <div className="flex gap-2">
          <Select value={selectedEnvironment} onValueChange={setSelectedEnvironment}>
            <SelectTrigger className="w-48" data-testid="select-environment">
              <SelectValue placeholder="All Environments" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Environments</SelectItem>
              <SelectItem value="qlikview">QlikView</SelectItem>
              <SelectItem value="qliksense">Qlik Sense</SelectItem>
              <SelectItem value="qlikcloud">Qlik Cloud</SelectItem>
            </SelectContent>
          </Select>
          <Button data-testid="button-start-scan">
            <Play className="h-4 w-4 mr-2" />
            Start Scan
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-4 gap-4">
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Environments</p>
                <p className="text-2xl font-bold">{environments.length}</p>
              </div>
              <Server className="h-8 w-8 text-blue-500" />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Applications</p>
                <p className="text-2xl font-bold">{totalApps}</p>
              </div>
              <Database className="h-8 w-8 text-purple-500" />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Expressions</p>
                <p className="text-2xl font-bold">{totalExpressions.toLocaleString()}</p>
              </div>
              <Cpu className="h-8 w-8 text-orange-500" />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Data Connections</p>
                <p className="text-2xl font-bold">{totalConnections}</p>
              </div>
              <Wifi className="h-8 w-8 text-green-500" />
            </div>
          </CardContent>
        </Card>
      </div>

      <Tabs defaultValue="environments" className="space-y-4">
        <TabsList>
          <TabsTrigger value="environments" data-testid="tab-environments">Environments</TabsTrigger>
          <TabsTrigger value="scan-progress" data-testid="tab-scan-progress">Scan Progress</TabsTrigger>
          <TabsTrigger value="logs" data-testid="tab-logs">Live Logs</TabsTrigger>
          <TabsTrigger value="configuration" data-testid="tab-configuration">Configuration</TabsTrigger>
        </TabsList>

        <TabsContent value="environments" className="space-y-4">
          <div className="grid grid-cols-1 gap-4">
            {environments.map((env) => (
              <Card key={env.id} data-testid={`environment-${env.id}`}>
                <CardContent className="pt-6">
                  <div className="flex items-start justify-between">
                    <div className="flex items-start gap-4">
                      <div className="p-3 rounded-lg bg-primary/10">
                        <env.icon className="h-8 w-8 text-primary" />
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <h3 className="font-semibold text-lg">{env.name}</h3>
                          {getStatusBadge(env.status)}
                        </div>
                        <p className="text-sm text-muted-foreground mt-1">{env.server}</p>
                        <div className="flex items-center gap-4 mt-3 text-sm">
                          <span><strong>{env.apps}</strong> apps</span>
                          <span><strong>{env.dataConnections}</strong> connections</span>
                          <span><strong>{env.expressions.toLocaleString()}</strong> expressions</span>
                          <span className="text-muted-foreground">Version: {env.version}</span>
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {getStatusIcon(env.status)}
                      <div className="text-right">
                        <p className="text-sm font-medium">Last Scan</p>
                        <p className="text-xs text-muted-foreground">{env.lastScan}</p>
                      </div>
                      <Button variant="outline" size="icon">
                        <Settings className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                  {env.status === "scanning" && (
                    <div className="mt-4">
                      <div className="flex justify-between text-sm mb-1">
                        <span>Scanning applications...</span>
                        <span>{Math.round((env.scannedApps / env.apps) * 100)}%</span>
                      </div>
                      <Progress value={(env.scannedApps / env.apps) * 100} />
                    </div>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
        </TabsContent>

        <TabsContent value="scan-progress" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Overall Scan Progress</CardTitle>
              <CardDescription>Metadata extraction status across all environments</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-2 mb-6">
                <div className="flex justify-between text-sm">
                  <span>Total Applications Scanned</span>
                  <span className="font-medium">{totalScanned} / {totalApps}</span>
                </div>
                <Progress value={(totalScanned / totalApps) * 100} />
              </div>

              <div className="grid grid-cols-3 gap-4">
                {environments.map((env) => (
                  <Card key={env.id} className="bg-muted/50">
                    <CardContent className="pt-4">
                      <div className="flex items-center gap-2 mb-3">
                        <env.icon className="h-4 w-4" />
                        <span className="font-medium text-sm">{env.type}</span>
                      </div>
                      <div className="space-y-2">
                        <div className="flex justify-between text-xs">
                          <span>Apps</span>
                          <span>{env.scannedApps}/{env.apps}</span>
                        </div>
                        <Progress value={(env.scannedApps / env.apps) * 100} className="h-2" />
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>System Health</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-4 gap-4">
                {systemHealth.map((metric, i) => (
                  <div key={i} className="text-center">
                    <div className="relative inline-flex items-center justify-center w-20 h-20">
                      <svg className="w-20 h-20 transform -rotate-90">
                        <circle cx="40" cy="40" r="35" stroke="currentColor" strokeWidth="6" fill="none" className="text-muted" />
                        <circle cx="40" cy="40" r="35" stroke="currentColor" strokeWidth="6" fill="none" 
                          className="text-primary" 
                          strokeDasharray={`${(metric.value / metric.max) * 220} 220`} 
                        />
                      </svg>
                      <span className="absolute text-sm font-bold">{metric.value}{metric.unit === "%" ? "%" : ""}</span>
                    </div>
                    <p className="text-xs text-muted-foreground mt-2">{metric.name}</p>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="logs" className="space-y-4">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <div>
                <CardTitle>Live Harvester Logs</CardTitle>
                <CardDescription>Real-time scan activity</CardDescription>
              </div>
              <Button variant="outline" size="sm">
                <Download className="h-4 w-4 mr-2" />
                Export Logs
              </Button>
            </CardHeader>
            <CardContent>
              <div className="space-y-2 font-mono text-sm">
                {harvesterLogs.map((log, i) => (
                  <div key={i} className={`flex items-start gap-3 p-2 rounded ${
                    log.status === "warning" ? "bg-yellow-500/10" : 
                    log.status === "success" ? "bg-green-500/10" : "bg-muted/50"
                  }`}>
                    <span className="text-muted-foreground">{log.time}</span>
                    <Badge variant="outline" className="text-xs">{log.env}</Badge>
                    {log.status === "warning" && <AlertTriangle className="h-4 w-4 text-yellow-500 shrink-0" />}
                    {log.status === "success" && <CheckCircle className="h-4 w-4 text-green-500 shrink-0" />}
                    <span className="flex-1">{log.message}</span>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="configuration" className="space-y-4">
          <div className="grid grid-cols-2 gap-6">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Settings className="h-5 w-5" />
                  Scan Configuration
                </CardTitle>
                <CardDescription>Configure what metadata to extract</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-3">
                  {scanConfigs.map((config, i) => (
                    <div key={i} className="flex items-center justify-between p-3 border rounded-lg">
                      <span>{config.name}</span>
                      <Badge variant={config.enabled ? "default" : "secondary"}>
                        {config.enabled ? "Enabled" : "Disabled"}
                      </Badge>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Shield className="h-5 w-5" />
                  Security Settings
                </CardTitle>
                <CardDescription>Encryption and access controls</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-4">
                  <div className="flex items-center justify-between p-3 bg-green-500/10 rounded-lg">
                    <div className="flex items-center gap-2">
                      <Shield className="h-4 w-4 text-green-500" />
                      <span>Metadata Encryption</span>
                    </div>
                    <Badge className="bg-green-500/20 text-green-500">AES-256</Badge>
                  </div>
                  <div className="flex items-center justify-between p-3 bg-green-500/10 rounded-lg">
                    <div className="flex items-center gap-2">
                      <Shield className="h-4 w-4 text-green-500" />
                      <span>Transit Encryption</span>
                    </div>
                    <Badge className="bg-green-500/20 text-green-500">TLS 1.3</Badge>
                  </div>
                  <div className="flex items-center justify-between p-3 border rounded-lg">
                    <span>Auto-delete after</span>
                    <Badge variant="outline">30 days</Badge>
                  </div>
                  <div className="flex items-center justify-between p-3 border rounded-lg">
                    <span>Access logging</span>
                    <Badge variant="outline">Enabled</Badge>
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
