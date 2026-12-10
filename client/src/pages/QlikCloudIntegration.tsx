import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription, CardFooter } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { 
  Cloud, 
  Link,
  RefreshCw,
  CheckCircle,
  XCircle,
  AlertTriangle,
  Download,
  Settings,
  Database,
  Key,
  Eye,
  EyeOff,
  Play,
  FileText,
  Clock,
  Zap
} from "lucide-react";
import { useDemoMode } from "@/contexts/DemoModeContext";

interface QlikTenant {
  id: string;
  name: string;
  region: string;
  status: "connected" | "disconnected" | "error";
  lastSync: string;
  appsCount: number;
  spacesCount: number;
}

interface ImportedApp {
  id: string;
  name: string;
  space: string;
  owner: string;
  size: string;
  lastReload: string;
  importStatus: "pending" | "imported" | "failed";
}

const demoTenants: QlikTenant[] = [
  {
    id: "1",
    name: "Production Tenant",
    region: "us-east-1",
    status: "connected",
    lastSync: "2024-01-28T14:00:00Z",
    appsCount: 156,
    spacesCount: 12
  },
  {
    id: "2",
    name: "Development Tenant",
    region: "us-west-2",
    status: "connected",
    lastSync: "2024-01-28T10:00:00Z",
    appsCount: 43,
    spacesCount: 5
  },
  {
    id: "3",
    name: "UAT Tenant",
    region: "eu-west-1",
    status: "disconnected",
    lastSync: "2024-01-25T08:00:00Z",
    appsCount: 28,
    spacesCount: 3
  }
];

const demoImportedApps: ImportedApp[] = [
  { id: "1", name: "Patient Census Dashboard", space: "Nursing Analytics", owner: "Sarah Chen", size: "4.2 MB", lastReload: "2024-01-28T06:00:00Z", importStatus: "imported" },
  { id: "2", name: "Revenue Cycle Analytics", space: "Finance", owner: "Emily Thompson", size: "8.7 MB", lastReload: "2024-01-28T05:00:00Z", importStatus: "imported" },
  { id: "3", name: "ED Wait Times Monitor", space: "Emergency", owner: "Michael Rodriguez", size: "2.8 MB", lastReload: "2024-01-28T04:00:00Z", importStatus: "imported" },
  { id: "4", name: "Quality Metrics Dashboard", space: "Quality Assurance", owner: "Jennifer Walsh", size: "5.6 MB", lastReload: "2024-01-28T03:00:00Z", importStatus: "pending" },
  { id: "5", name: "Lab Results Dashboard", space: "Laboratory", owner: "David Kim", size: "3.4 MB", lastReload: "2024-01-28T02:00:00Z", importStatus: "pending" },
  { id: "6", name: "Claims Processing Status", space: "Finance", owner: "Robert Chen", size: "6.1 MB", lastReload: "2024-01-27T23:00:00Z", importStatus: "failed" }
];

const statusColors = {
  connected: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  disconnected: "bg-gray-500/10 text-gray-700 dark:text-gray-400",
  error: "bg-red-500/10 text-red-700 dark:text-red-400"
};

const importStatusColors = {
  pending: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
  imported: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  failed: "bg-red-500/10 text-red-700 dark:text-red-400"
};

export default function QlikCloudIntegration() {
  const { isDemoMode } = useDemoMode();
  const [showApiKey, setShowApiKey] = useState(false);
  const [tenantUrl, setTenantUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [isSyncing, setIsSyncing] = useState(false);
  const [autoSync, setAutoSync] = useState(true);
  const [selectedTenant, setSelectedTenant] = useState<string | null>("1");

  const tenants = isDemoMode ? demoTenants : [];
  const apps = isDemoMode ? demoImportedApps : [];

  const connectedTenants = tenants.filter(t => t.status === "connected").length;
  const totalApps = tenants.reduce((sum, t) => sum + t.appsCount, 0);
  const importedApps = apps.filter(a => a.importStatus === "imported").length;

  const handleSync = () => {
    setIsSyncing(true);
    setTimeout(() => setIsSyncing(false), 3000);
  };

  const handleConnect = () => {
    if (!tenantUrl || !apiKey) return;
    alert("Connection would be established with: " + tenantUrl);
  };

  return (
    <div className="min-h-screen bg-background p-6 space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-4">
        <div>
          <h1 className="text-3xl font-bold flex items-center gap-3" data-testid="text-page-title">
            <Cloud className="h-8 w-8 text-primary" />
            Qlik Cloud API Integration
          </h1>
          <p className="text-muted-foreground mt-1">
            Connect to Qlik Cloud tenants and auto-import dashboard metadata
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button 
            variant="outline" 
            onClick={handleSync}
            disabled={isSyncing}
            data-testid="button-sync-all"
          >
            {isSyncing ? (
              <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
            ) : (
              <RefreshCw className="h-4 w-4 mr-2" />
            )}
            {isSyncing ? "Syncing..." : "Sync All Tenants"}
          </Button>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-emerald-500/10 rounded-lg">
                <Link className="h-5 w-5 text-emerald-600" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Connected Tenants</p>
                <p className="text-2xl font-bold text-emerald-600">{connectedTenants}</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-blue-500/10 rounded-lg">
                <FileText className="h-5 w-5 text-blue-600" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Total Apps</p>
                <p className="text-2xl font-bold">{totalApps}</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-purple-500/10 rounded-lg">
                <Download className="h-5 w-5 text-purple-600" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Imported</p>
                <p className="text-2xl font-bold text-purple-600">{importedApps}</p>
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
                <p className="text-sm text-muted-foreground">Pending Import</p>
                <p className="text-2xl font-bold text-amber-600">{apps.filter(a => a.importStatus === "pending").length}</p>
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
              Connect New Tenant
            </CardTitle>
            <CardDescription>
              Add a new Qlik Cloud tenant connection
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label>Tenant URL</Label>
              <Input
                placeholder="https://your-tenant.us.qlikcloud.com"
                value={tenantUrl}
                onChange={(e) => setTenantUrl(e.target.value)}
                data-testid="input-tenant-url"
              />
            </div>
            <div className="space-y-2">
              <Label>API Key</Label>
              <div className="relative">
                <Input
                  type={showApiKey ? "text" : "password"}
                  placeholder="Enter your Qlik Cloud API key"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  className="pr-10"
                  data-testid="input-api-key"
                />
                <Button
                  variant="ghost"
                  size="sm"
                  className="absolute right-1 top-1/2 -translate-y-1/2"
                  onClick={() => setShowApiKey(!showApiKey)}
                >
                  {showApiKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                Generate an API key in Qlik Cloud under Management Console → API keys
              </p>
            </div>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Switch 
                  checked={autoSync} 
                  onCheckedChange={setAutoSync}
                  data-testid="switch-auto-sync"
                />
                <Label className="text-sm">Auto-sync daily</Label>
              </div>
            </div>
          </CardContent>
          <CardFooter>
            <Button 
              className="w-full" 
              onClick={handleConnect}
              disabled={!tenantUrl || !apiKey}
              data-testid="button-connect-tenant"
            >
              <Link className="h-4 w-4 mr-2" />
              Connect Tenant
            </Button>
          </CardFooter>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-lg">Connected Tenants</CardTitle>
            <CardDescription>
              Manage your Qlik Cloud tenant connections
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {tenants.map((tenant) => (
                <div 
                  key={tenant.id} 
                  className={`p-4 border rounded-lg cursor-pointer transition-colors ${
                    selectedTenant === tenant.id ? 'border-primary bg-primary/5' : 'hover:bg-muted/50'
                  }`}
                  onClick={() => setSelectedTenant(tenant.id)}
                  data-testid={`tenant-${tenant.id}`}
                >
                  <div className="flex items-start justify-between">
                    <div className="flex items-center gap-3">
                      <div className={`p-2 rounded-lg ${statusColors[tenant.status]}`}>
                        {tenant.status === "connected" ? (
                          <CheckCircle className="h-5 w-5" />
                        ) : tenant.status === "error" ? (
                          <XCircle className="h-5 w-5" />
                        ) : (
                          <AlertTriangle className="h-5 w-5" />
                        )}
                      </div>
                      <div>
                        <h3 className="font-medium">{tenant.name}</h3>
                        <p className="text-sm text-muted-foreground">{tenant.region}</p>
                      </div>
                    </div>
                    <Badge className={statusColors[tenant.status]}>
                      {tenant.status}
                    </Badge>
                  </div>
                  <div className="flex items-center gap-6 mt-3 text-sm text-muted-foreground">
                    <span className="flex items-center gap-1">
                      <FileText className="h-3 w-3" />
                      {tenant.appsCount} apps
                    </span>
                    <span className="flex items-center gap-1">
                      <Database className="h-3 w-3" />
                      {tenant.spacesCount} spaces
                    </span>
                    <span className="flex items-center gap-1">
                      <Clock className="h-3 w-3" />
                      Synced: {new Date(tenant.lastSync).toLocaleDateString()}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>

      {selectedTenant && (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between flex-wrap gap-4">
              <div>
                <CardTitle className="text-lg">Apps from {tenants.find(t => t.id === selectedTenant)?.name}</CardTitle>
                <CardDescription>Select apps to import for migration</CardDescription>
              </div>
              <div className="flex items-center gap-2">
                <Button variant="outline" size="sm" data-testid="button-select-all">
                  Select All
                </Button>
                <Button size="sm" data-testid="button-import-selected">
                  <Download className="h-4 w-4 mr-2" />
                  Import Selected
                </Button>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-12"></TableHead>
                  <TableHead>App Name</TableHead>
                  <TableHead>Space</TableHead>
                  <TableHead>Owner</TableHead>
                  <TableHead>Size</TableHead>
                  <TableHead>Last Reload</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {apps.map((app) => (
                  <TableRow key={app.id} data-testid={`app-${app.id}`}>
                    <TableCell>
                      <input 
                        type="checkbox" 
                        className="rounded border-gray-300"
                        disabled={app.importStatus === "imported"}
                        data-testid={`checkbox-app-${app.id}`}
                      />
                    </TableCell>
                    <TableCell className="font-medium">{app.name}</TableCell>
                    <TableCell className="text-muted-foreground">{app.space}</TableCell>
                    <TableCell className="text-muted-foreground">{app.owner}</TableCell>
                    <TableCell className="font-mono text-sm">{app.size}</TableCell>
                    <TableCell className="text-muted-foreground text-sm">
                      {new Date(app.lastReload).toLocaleString()}
                    </TableCell>
                    <TableCell>
                      <Badge className={importStatusColors[app.importStatus]}>
                        {app.importStatus === "imported" && <CheckCircle className="h-3 w-3 mr-1" />}
                        {app.importStatus === "failed" && <XCircle className="h-3 w-3 mr-1" />}
                        {app.importStatus === "pending" && <Clock className="h-3 w-3 mr-1" />}
                        {app.importStatus}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      {app.importStatus !== "imported" && (
                        <Button variant="ghost" size="sm" data-testid={`button-import-${app.id}`}>
                          <Download className="h-4 w-4" />
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
