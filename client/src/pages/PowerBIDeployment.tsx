import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription, CardFooter } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { 
  Upload, 
  Link,
  RefreshCw,
  CheckCircle,
  XCircle,
  AlertTriangle,
  Settings,
  Cloud,
  Key,
  Eye,
  EyeOff,
  Play,
  FileText,
  Clock,
  Folder,
  Users,
  Shield,
  Zap,
  Info
} from "lucide-react";
import { useDemoMode } from "@/contexts/DemoModeContext";

interface PowerBIWorkspace {
  id: string;
  name: string;
  type: "personal" | "workspace" | "premium";
  capacityType: "shared" | "premium" | "fabric";
  dashboardCount: number;
  memberCount: number;
}

interface DeploymentJob {
  id: string;
  reportName: string;
  targetWorkspace: string;
  status: "pending" | "deploying" | "deployed" | "failed";
  progress: number;
  startedAt: string;
  completedAt: string | null;
  errorMessage: string | null;
}

const demoWorkspaces: PowerBIWorkspace[] = [
  { id: "1", name: "Healthcare Analytics - Production", type: "workspace", capacityType: "premium", dashboardCount: 12, memberCount: 45 },
  { id: "2", name: "Finance Reports", type: "workspace", capacityType: "premium", dashboardCount: 8, memberCount: 23 },
  { id: "3", name: "Clinical Operations", type: "workspace", capacityType: "fabric", dashboardCount: 15, memberCount: 67 },
  { id: "4", name: "IT Analytics", type: "workspace", capacityType: "shared", dashboardCount: 5, memberCount: 12 },
  { id: "5", name: "Executive Dashboards", type: "workspace", capacityType: "premium", dashboardCount: 6, memberCount: 8 }
];

const demoDeployments: DeploymentJob[] = [
  { id: "1", reportName: "Patient Census Dashboard.pbix", targetWorkspace: "Healthcare Analytics - Production", status: "deployed", progress: 100, startedAt: "2024-01-28T14:00:00Z", completedAt: "2024-01-28T14:02:30Z", errorMessage: null },
  { id: "2", reportName: "Revenue Cycle Analytics.pbix", targetWorkspace: "Finance Reports", status: "deployed", progress: 100, startedAt: "2024-01-28T13:45:00Z", completedAt: "2024-01-28T13:48:15Z", errorMessage: null },
  { id: "3", reportName: "ED Wait Times Monitor.pbix", targetWorkspace: "Clinical Operations", status: "deploying", progress: 65, startedAt: "2024-01-28T14:30:00Z", completedAt: null, errorMessage: null },
  { id: "4", reportName: "Quality Metrics Dashboard.pbix", targetWorkspace: "Healthcare Analytics - Production", status: "pending", progress: 0, startedAt: "2024-01-28T14:35:00Z", completedAt: null, errorMessage: null },
  { id: "5", reportName: "Lab Results Dashboard.pbix", targetWorkspace: "Clinical Operations", status: "failed", progress: 45, startedAt: "2024-01-28T12:00:00Z", completedAt: "2024-01-28T12:05:00Z", errorMessage: "Gateway connection timeout" }
];

const statusColors = {
  pending: "bg-gray-500/10 text-gray-700 dark:text-gray-400",
  deploying: "bg-blue-500/10 text-blue-700 dark:text-blue-400",
  deployed: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  failed: "bg-red-500/10 text-red-700 dark:text-red-400"
};

const capacityColors = {
  shared: "bg-gray-500/10 text-gray-700 dark:text-gray-400",
  premium: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
  fabric: "bg-purple-500/10 text-purple-700 dark:text-purple-400"
};

export default function PowerBIDeployment() {
  const { isDemoMode } = useDemoMode();
  const [showClientSecret, setShowClientSecret] = useState(false);
  const [tenantId, setTenantId] = useState("");
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [isConnecting, setIsConnecting] = useState(false);
  const [isConnected, setIsConnected] = useState(false);
  const [selectedWorkspace, setSelectedWorkspace] = useState<string>("1");
  const [selectedReports, setSelectedReports] = useState<Set<string>>(new Set());

  const workspaces = isConnected ? demoWorkspaces : [];
  const deployments = isConnected ? demoDeployments : [];

  const deployedCount = deployments.filter(d => d.status === "deployed").length;
  const pendingCount = deployments.filter(d => d.status === "pending" || d.status === "deploying").length;
  const failedCount = deployments.filter(d => d.status === "failed").length;

  const handleConnect = () => {
    if (!tenantId || !clientId || !clientSecret) return;
    setIsConnecting(true);
    setTimeout(() => {
      setIsConnecting(false);
      setIsConnected(true);
    }, 2000);
  };

  const handleDeploy = () => {
    alert("Deployment would start for selected reports");
  };

  const toggleReport = (id: string) => {
    const newSelected = new Set(selectedReports);
    if (newSelected.has(id)) {
      newSelected.delete(id);
    } else {
      newSelected.add(id);
    }
    setSelectedReports(newSelected);
  };

  return (
    <div className="min-h-screen bg-background p-6 space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-4">
        <div>
          <h1 className="text-3xl font-bold flex items-center gap-3" data-testid="text-page-title">
            <Upload className="h-8 w-8 text-primary" />
            Power BI Service Deployment
          </h1>
          <p className="text-muted-foreground mt-1">
            One-click publish converted PBIX files to Power BI workspaces
          </p>
        </div>
        {isConnected && (
          <Badge className="bg-emerald-500/10 text-emerald-700 text-sm py-1">
            <CheckCircle className="h-4 w-4 mr-1" />
            Connected to Power BI Service
          </Badge>
        )}
      </div>

      <div
        className="flex items-start gap-3 rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200"
        data-testid="banner-deployment-preview"
      >
        <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        <p>
          <span className="font-semibold">Preview.</span> This console demonstrates the
          publish-to-Power BI workflow. Connecting loads sample workspaces and deployments to
          illustrate the experience — it does not yet call a live Power BI tenant, so any figures
          shown after connecting are illustrative, not your real data.
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-blue-500/10 rounded-lg">
                <Folder className="h-5 w-5 text-blue-600" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Workspaces</p>
                <p className="text-2xl font-bold">{workspaces.length}</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-emerald-500/10 rounded-lg">
                <CheckCircle className="h-5 w-5 text-emerald-600" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Deployed</p>
                <p className="text-2xl font-bold text-emerald-600">{deployedCount}</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-amber-500/10 rounded-lg">
                <Clock className="h-5 w-5 text-amber-600" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">In Progress</p>
                <p className="text-2xl font-bold text-amber-600">{pendingCount}</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-red-500/10 rounded-lg">
                <XCircle className="h-5 w-5 text-red-600" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Failed</p>
                <p className="text-2xl font-bold text-red-600">{failedCount}</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle className="text-lg flex items-center gap-2">
              <Settings className="h-5 w-5" />
              Service Principal Configuration
            </CardTitle>
            <CardDescription>
              Connect using Azure AD app registration
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label>Azure Tenant ID</Label>
              <Input
                placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                value={tenantId}
                onChange={(e) => setTenantId(e.target.value)}
                data-testid="input-tenant-id"
              />
            </div>
            <div className="space-y-2">
              <Label>Application (Client) ID</Label>
              <Input
                placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                data-testid="input-client-id"
              />
            </div>
            <div className="space-y-2">
              <Label>Client Secret</Label>
              <div className="relative">
                <Input
                  type={showClientSecret ? "text" : "password"}
                  placeholder="Enter client secret"
                  value={clientSecret}
                  onChange={(e) => setClientSecret(e.target.value)}
                  className="pr-10"
                  data-testid="input-client-secret"
                />
                <Button
                  variant="ghost"
                  size="sm"
                  className="absolute right-1 top-1/2 -translate-y-1/2"
                  onClick={() => setShowClientSecret(!showClientSecret)}
                >
                  {showClientSecret ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </Button>
              </div>
            </div>
            <div className="p-3 bg-muted/50 rounded-lg text-sm text-muted-foreground">
              <p className="font-medium mb-1">Required API Permissions:</p>
              <ul className="list-disc list-inside space-y-1 text-xs">
                <li>Dataset.ReadWrite.All</li>
                <li>Report.ReadWrite.All</li>
                <li>Workspace.ReadWrite.All</li>
              </ul>
            </div>
          </CardContent>
          <CardFooter>
            <Button 
              className="w-full" 
              onClick={handleConnect}
              disabled={isConnecting || (!tenantId || !clientId || !clientSecret)}
              data-testid="button-connect-pbi"
            >
              {isConnecting ? (
                <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
              ) : (
                <Link className="h-4 w-4 mr-2" />
              )}
              {isConnecting ? "Connecting..." : "Connect to Power BI"}
            </Button>
          </CardFooter>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-lg">Target Workspaces</CardTitle>
            <CardDescription>
              Select a workspace to deploy reports
            </CardDescription>
          </CardHeader>
          <CardContent>
            {workspaces.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-10 text-center" data-testid="empty-workspaces">
                <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-muted">
                  <Folder className="h-6 w-6 text-muted-foreground" />
                </div>
                <p className="text-sm font-medium">No workspaces connected</p>
                <p className="mt-1 max-w-xs text-sm text-muted-foreground">
                  Connect to the Power BI Service to load your target workspaces.
                </p>
              </div>
            ) : (
            <div className="space-y-3">
              {workspaces.map((workspace) => (
                <div 
                  key={workspace.id} 
                  className={`p-4 border rounded-lg cursor-pointer transition-colors ${
                    selectedWorkspace === workspace.id ? 'border-primary bg-primary/5' : 'hover:bg-muted/50'
                  }`}
                  onClick={() => setSelectedWorkspace(workspace.id)}
                  data-testid={`workspace-${workspace.id}`}
                >
                  <div className="flex items-start justify-between">
                    <div className="flex items-center gap-3">
                      <div className="p-2 bg-primary/10 rounded-lg">
                        <Folder className="h-5 w-5 text-primary" />
                      </div>
                      <div>
                        <h3 className="font-medium">{workspace.name}</h3>
                        <div className="flex items-center gap-2 mt-1">
                          <Badge className={capacityColors[workspace.capacityType]} variant="outline">
                            {workspace.capacityType}
                          </Badge>
                        </div>
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-6 mt-3 text-sm text-muted-foreground">
                    <span className="flex items-center gap-1">
                      <FileText className="h-3 w-3" />
                      {workspace.dashboardCount} reports
                    </span>
                    <span className="flex items-center gap-1">
                      <Users className="h-3 w-3" />
                      {workspace.memberCount} members
                    </span>
                  </div>
                </div>
              ))}
            </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between flex-wrap gap-4">
            <div>
              <CardTitle className="text-lg">Deployment Queue</CardTitle>
              <CardDescription>Track deployment status and history</CardDescription>
            </div>
            <div className="flex items-center gap-2">
              <Button 
                onClick={handleDeploy}
                disabled={selectedReports.size === 0}
                data-testid="button-deploy-selected"
              >
                <Upload className="h-4 w-4 mr-2" />
                Deploy to {workspaces.find(w => w.id === selectedWorkspace)?.name ?? "workspace"}
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-12"></TableHead>
                <TableHead>Report Name</TableHead>
                <TableHead>Target Workspace</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Progress</TableHead>
                <TableHead>Started</TableHead>
                <TableHead>Completed</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {deployments.length === 0 && (
                <TableRow>
                  <TableCell colSpan={7} className="py-10 text-center text-sm text-muted-foreground" data-testid="empty-deployments">
                    No deployments yet. Connect to Power BI and select converted reports to publish.
                  </TableCell>
                </TableRow>
              )}
              {deployments.map((job) => (
                <TableRow key={job.id} data-testid={`deployment-${job.id}`}>
                  <TableCell>
                    <Checkbox
                      checked={selectedReports.has(job.id)}
                      onCheckedChange={() => toggleReport(job.id)}
                      disabled={job.status === "deployed" || job.status === "deploying"}
                      data-testid={`checkbox-deployment-${job.id}`}
                    />
                  </TableCell>
                  <TableCell className="font-medium">
                    <div className="flex items-center gap-2">
                      <FileText className="h-4 w-4 text-muted-foreground" />
                      {job.reportName}
                    </div>
                  </TableCell>
                  <TableCell className="text-muted-foreground">{job.targetWorkspace}</TableCell>
                  <TableCell>
                    <Badge className={statusColors[job.status]}>
                      {job.status === "deployed" && <CheckCircle className="h-3 w-3 mr-1" />}
                      {job.status === "deploying" && <RefreshCw className="h-3 w-3 mr-1 animate-spin" />}
                      {job.status === "failed" && <XCircle className="h-3 w-3 mr-1" />}
                      {job.status === "pending" && <Clock className="h-3 w-3 mr-1" />}
                      {job.status}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <Progress value={job.progress} className="w-20 h-2" />
                      <span className="text-sm text-muted-foreground">{job.progress}%</span>
                    </div>
                  </TableCell>
                  <TableCell className="text-muted-foreground text-sm">
                    {new Date(job.startedAt).toLocaleTimeString()}
                  </TableCell>
                  <TableCell className="text-muted-foreground text-sm">
                    {job.completedAt ? new Date(job.completedAt).toLocaleTimeString() : "-"}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {deployments.some(d => d.status === "failed") && (
        <Card className="border-red-500/30 bg-red-500/5">
          <CardHeader>
            <CardTitle className="text-lg flex items-center gap-2 text-red-700 dark:text-red-400">
              <AlertTriangle className="h-5 w-5" />
              Failed Deployments
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              {deployments.filter(d => d.status === "failed").map((job) => (
                <div key={job.id} className="p-3 border border-red-500/30 rounded-lg">
                  <div className="flex items-center justify-between">
                    <span className="font-medium">{job.reportName}</span>
                    <Button variant="outline" size="sm" data-testid={`button-retry-${job.id}`}>
                      <RefreshCw className="h-4 w-4 mr-1" />
                      Retry
                    </Button>
                  </div>
                  <p className="text-sm text-red-600 mt-1">{job.errorMessage}</p>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
