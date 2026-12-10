import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useDemoMode } from "@/contexts/DemoModeContext";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Key,
  Search,
  Filter,
  Download,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Clock,
  Shield,
  Database,
  Cloud,
  FileSpreadsheet,
  Building2,
  Lock,
  Unlock,
  RefreshCw,
  Calendar,
  Users,
  Eye,
  EyeOff,
  Copy,
  Server,
  Wifi,
  Globe,
} from "lucide-react";

interface Credential {
  id: string;
  sourceSystemId: string;
  sourceSystemName: string;
  sourceType: "database" | "cloud_app" | "file_source" | "external_provider";
  credentialType: "service_account" | "oauth" | "api_key" | "connection_string" | "file_share";
  status: "active" | "expiring_soon" | "expired" | "unknown";
  owner: string;
  department: string;
  lastRotated: string;
  expiresAt: string | null;
  usedByDashboards: number;
  powerBiCompatible: boolean;
  gatewayRequired: boolean;
  migrationNotes: string;
  encryptionType: string;
}

const demoCredentials: Credential[] = [
  {
    id: "cred-1",
    sourceSystemId: "src-1",
    sourceSystemName: "Epic Clarity",
    sourceType: "database",
    credentialType: "service_account",
    status: "active",
    owner: "IT Data Services",
    department: "Information Technology",
    lastRotated: "2024-01-15",
    expiresAt: "2024-07-15",
    usedByDashboards: 12,
    powerBiCompatible: true,
    gatewayRequired: true,
    migrationNotes: "Service account can be reused. Configure SQL Server connector in Power BI Gateway.",
    encryptionType: "Windows Authentication",
  },
  {
    id: "cred-2",
    sourceSystemId: "src-2",
    sourceSystemName: "Epic Caboodle",
    sourceType: "database",
    credentialType: "service_account",
    status: "active",
    owner: "IT Data Services",
    department: "Information Technology",
    lastRotated: "2024-01-15",
    expiresAt: "2024-07-15",
    usedByDashboards: 8,
    powerBiCompatible: true,
    gatewayRequired: true,
    migrationNotes: "Same service account as Clarity. Single gateway data source.",
    encryptionType: "Windows Authentication",
  },
  {
    id: "cred-3",
    sourceSystemId: "src-3",
    sourceSystemName: "Claims Data Warehouse",
    sourceType: "database",
    credentialType: "connection_string",
    status: "expiring_soon",
    owner: "Revenue Cycle Analytics",
    department: "Finance",
    lastRotated: "2023-06-20",
    expiresAt: "2024-02-20",
    usedByDashboards: 5,
    powerBiCompatible: true,
    gatewayRequired: true,
    migrationNotes: "Oracle connector available. Requires gateway and TNS configuration.",
    encryptionType: "Oracle Wallet",
  },
  {
    id: "cred-4",
    sourceSystemId: "src-4",
    sourceSystemName: "Salesforce Health Cloud",
    sourceType: "cloud_app",
    credentialType: "oauth",
    status: "active",
    owner: "CRM Team",
    department: "Population Health",
    lastRotated: "2024-01-10",
    expiresAt: null,
    usedByDashboards: 3,
    powerBiCompatible: true,
    gatewayRequired: false,
    migrationNotes: "Native Power BI Salesforce connector. Re-authenticate with same OAuth credentials.",
    encryptionType: "OAuth 2.0",
  },
  {
    id: "cred-5",
    sourceSystemId: "src-5",
    sourceSystemName: "Workday HCM",
    sourceType: "cloud_app",
    credentialType: "api_key",
    status: "active",
    owner: "HR Analytics",
    department: "Human Resources",
    lastRotated: "2024-01-05",
    expiresAt: "2025-01-05",
    usedByDashboards: 4,
    powerBiCompatible: false,
    gatewayRequired: false,
    migrationNotes: "No native connector. Requires custom REST API dataflow or Power Query web connector.",
    encryptionType: "API Key + Secret",
  },
  {
    id: "cred-6",
    sourceSystemId: "src-6",
    sourceSystemName: "Enterprise Warehouse",
    sourceType: "database",
    credentialType: "connection_string",
    status: "active",
    owner: "Supply Chain Analytics",
    department: "Supply Chain",
    lastRotated: "2023-11-01",
    expiresAt: "2024-11-01",
    usedByDashboards: 6,
    powerBiCompatible: true,
    gatewayRequired: true,
    migrationNotes: "Oracle database. Configure gateway with same credentials.",
    encryptionType: "Oracle Native",
  },
  {
    id: "cred-7",
    sourceSystemId: "src-7",
    sourceSystemName: "Finance Excel Drops",
    sourceType: "file_source",
    credentialType: "file_share",
    status: "active",
    owner: "Finance Team",
    department: "Finance",
    lastRotated: "2023-08-15",
    expiresAt: null,
    usedByDashboards: 3,
    powerBiCompatible: true,
    gatewayRequired: true,
    migrationNotes: "File share access via gateway. Ensure service account has read permissions.",
    encryptionType: "Windows NTFS",
  },
  {
    id: "cred-8",
    sourceSystemId: "src-8",
    sourceSystemName: "Vizient Clinical Database",
    sourceType: "external_provider",
    credentialType: "api_key",
    status: "expiring_soon",
    owner: "Quality Analytics",
    department: "Quality Improvement",
    lastRotated: "2023-03-01",
    expiresAt: "2024-03-01",
    usedByDashboards: 2,
    powerBiCompatible: false,
    gatewayRequired: false,
    migrationNotes: "SFTP file download + REST API. Build custom Power Query or use dataflows.",
    encryptionType: "SSH Key + API Token",
  },
  {
    id: "cred-9",
    sourceSystemId: "src-9",
    sourceSystemName: "CMS Quality Reporting",
    sourceType: "external_provider",
    credentialType: "api_key",
    status: "unknown",
    owner: "Quality Analytics",
    department: "Quality Improvement",
    lastRotated: "2023-01-15",
    expiresAt: null,
    usedByDashboards: 1,
    powerBiCompatible: false,
    gatewayRequired: false,
    migrationNotes: "Manual CSV downloads. Consider scheduled file refresh via SharePoint.",
    encryptionType: "Portal Login",
  },
];

const typeIcons = {
  database: Database,
  cloud_app: Cloud,
  file_source: FileSpreadsheet,
  external_provider: Building2,
};

const credTypeIcons = {
  service_account: Users,
  oauth: Globe,
  api_key: Key,
  connection_string: Server,
  file_share: Wifi,
};

const credTypeLabels = {
  service_account: "Service Account",
  oauth: "OAuth",
  api_key: "API Key",
  connection_string: "Connection String",
  file_share: "File Share",
};

const statusColors = {
  active: "bg-green-500/10 text-green-700 dark:text-green-400",
  expiring_soon: "bg-yellow-500/10 text-yellow-700 dark:text-yellow-400",
  expired: "bg-red-500/10 text-red-700 dark:text-red-400",
  unknown: "bg-gray-500/10 text-gray-700 dark:text-gray-400",
};

const statusIcons = {
  active: CheckCircle2,
  expiring_soon: AlertTriangle,
  expired: XCircle,
  unknown: Clock,
};

export default function CredentialInventory() {
  const { isDemoMode } = useDemoMode();
  const [searchTerm, setSearchTerm] = useState("");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");

  const { data: apiData = [], isLoading } = useQuery<Credential[]>({
    queryKey: ["/api/credential-inventory"],
  });

  const credentials = isDemoMode ? demoCredentials : apiData;

  const filteredCredentials = credentials.filter((cred) => {
    const matchesSearch =
      cred.sourceSystemName.toLowerCase().includes(searchTerm.toLowerCase()) ||
      cred.owner.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesType = typeFilter === "all" || cred.sourceType === typeFilter;
    const matchesStatus = statusFilter === "all" || cred.status === statusFilter;
    return matchesSearch && matchesType && matchesStatus;
  });

  const totalCredentials = credentials.length;
  const activeCount = credentials.filter((c) => c.status === "active").length;
  const expiringCount = credentials.filter((c) => c.status === "expiring_soon").length;
  const powerBiReadyCount = credentials.filter((c) => c.powerBiCompatible).length;
  const gatewayRequiredCount = credentials.filter((c) => c.gatewayRequired).length;

  if (isLoading) {
    return (
      <div className="p-6 space-y-6">
        <Skeleton className="h-8 w-64" />
        <div className="grid gap-4 md:grid-cols-5">
          {[...Array(5)].map((_, i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
        <Skeleton className="h-96" />
      </div>
    );
  }

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2" data-testid="text-page-title">
            <Key className="h-6 w-6 text-primary" />
            Connection Credential Inventory
          </h1>
          <p className="text-muted-foreground mt-1">
            Track and plan credential migration for Power BI data source recreation
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" data-testid="button-export-credentials">
            <Download className="h-4 w-4 mr-2" />
            Export Inventory
          </Button>
          <Button data-testid="button-scan-credentials">
            <RefreshCw className="h-4 w-4 mr-2" />
            Scan Sources
          </Button>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-5">
        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-primary/10">
                <Key className="h-5 w-5 text-primary" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Total Credentials</p>
                <p className="text-2xl font-bold" data-testid="text-total-credentials">{totalCredentials}</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-green-500/10">
                <CheckCircle2 className="h-5 w-5 text-green-600" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Active</p>
                <p className="text-2xl font-bold" data-testid="text-active-count">{activeCount}</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-yellow-500/10">
                <AlertTriangle className="h-5 w-5 text-yellow-600" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Expiring Soon</p>
                <p className="text-2xl font-bold" data-testid="text-expiring-count">{expiringCount}</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-blue-500/10">
                <CheckCircle2 className="h-5 w-5 text-blue-600" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Power BI Ready</p>
                <p className="text-2xl font-bold" data-testid="text-pbi-ready">{powerBiReadyCount}</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-orange-500/10">
                <Server className="h-5 w-5 text-orange-600" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Gateway Required</p>
                <p className="text-2xl font-bold" data-testid="text-gateway-count">{gatewayRequiredCount}</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <CardTitle className="flex items-center gap-2">
              <Shield className="h-5 w-5" />
              Credential Details
            </CardTitle>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="Search sources or owners..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="pl-9 w-64"
                  data-testid="input-search-credentials"
                />
              </div>
              <Select value={typeFilter} onValueChange={setTypeFilter}>
                <SelectTrigger className="w-40" data-testid="select-type-filter">
                  <Filter className="h-4 w-4 mr-2" />
                  <SelectValue placeholder="Source Type" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Types</SelectItem>
                  <SelectItem value="database">Database</SelectItem>
                  <SelectItem value="cloud_app">Cloud App</SelectItem>
                  <SelectItem value="file_source">File Source</SelectItem>
                  <SelectItem value="external_provider">External Provider</SelectItem>
                </SelectContent>
              </Select>
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="w-36" data-testid="select-status-filter">
                  <SelectValue placeholder="Status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Status</SelectItem>
                  <SelectItem value="active">Active</SelectItem>
                  <SelectItem value="expiring_soon">Expiring Soon</SelectItem>
                  <SelectItem value="expired">Expired</SelectItem>
                  <SelectItem value="unknown">Unknown</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-[220px]">Source System</TableHead>
                <TableHead>Credential Type</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Owner</TableHead>
                <TableHead>Last Rotated</TableHead>
                <TableHead>Expires</TableHead>
                <TableHead>Power BI</TableHead>
                <TableHead className="text-right">Dashboards</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredCredentials.map((cred) => {
                const TypeIcon = typeIcons[cred.sourceType];
                const CredIcon = credTypeIcons[cred.credentialType];
                const StatusIcon = statusIcons[cred.status];
                return (
                  <TableRow key={cred.id} data-testid={`row-credential-${cred.id}`}>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <TypeIcon className="h-4 w-4 text-muted-foreground" />
                        <span className="font-medium">{cred.sourceSystemName}</span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <CredIcon className="h-4 w-4 text-muted-foreground" />
                        <span>{credTypeLabels[cred.credentialType]}</span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge className={statusColors[cred.status]}>
                        <StatusIcon className="h-3 w-3 mr-1" />
                        {cred.status === "expiring_soon" ? "Expiring" : cred.status.charAt(0).toUpperCase() + cred.status.slice(1)}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <span className="text-sm">{cred.owner}</span>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1 text-sm text-muted-foreground">
                        <Calendar className="h-3 w-3" />
                        {new Date(cred.lastRotated).toLocaleDateString()}
                      </div>
                    </TableCell>
                    <TableCell>
                      {cred.expiresAt ? (
                        <div className="flex items-center gap-1 text-sm">
                          <Clock className="h-3 w-3 text-muted-foreground" />
                          {new Date(cred.expiresAt).toLocaleDateString()}
                        </div>
                      ) : (
                        <span className="text-sm text-muted-foreground">No expiry</span>
                      )}
                    </TableCell>
                    <TableCell>
                      {cred.powerBiCompatible ? (
                        <Badge className="bg-green-500/10 text-green-700 dark:text-green-400">
                          <CheckCircle2 className="h-3 w-3 mr-1" />
                          Ready
                        </Badge>
                      ) : (
                        <Badge className="bg-orange-500/10 text-orange-700 dark:text-orange-400">
                          <AlertTriangle className="h-3 w-3 mr-1" />
                          Custom
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      <Badge variant="secondary">{cred.usedByDashboards}</Badge>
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
              <AlertTriangle className="h-5 w-5 text-yellow-500" />
              Credentials Requiring Action
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {credentials
                .filter((c) => c.status === "expiring_soon" || c.status === "expired" || !c.powerBiCompatible)
                .slice(0, 5)
                .map((cred) => {
                  const TypeIcon = typeIcons[cred.sourceType];
                  return (
                    <div
                      key={cred.id}
                      className="flex items-start justify-between p-3 rounded-lg border"
                    >
                      <div className="flex items-start gap-3">
                        <TypeIcon className="h-4 w-4 mt-1 text-muted-foreground" />
                        <div>
                          <p className="font-medium text-sm">{cred.sourceSystemName}</p>
                          <p className="text-xs text-muted-foreground mt-1">
                            {cred.migrationNotes}
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-col items-end gap-1">
                        <Badge className={statusColors[cred.status]}>
                          {cred.status === "expiring_soon" ? "Expiring" : cred.status}
                        </Badge>
                        {!cred.powerBiCompatible && (
                          <Badge variant="outline" className="text-xs">
                            Custom connector needed
                          </Badge>
                        )}
                      </div>
                    </div>
                  );
                })}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Server className="h-5 w-5 text-primary" />
              Gateway Planning
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-sm text-muted-foreground">Sources requiring gateway</span>
                <span className="font-bold">{gatewayRequiredCount}</span>
              </div>
              <Progress value={(gatewayRequiredCount / totalCredentials) * 100} className="h-2" />
              <div className="space-y-2 mt-4">
                {credentials
                  .filter((c) => c.gatewayRequired)
                  .slice(0, 4)
                  .map((cred) => {
                    const TypeIcon = typeIcons[cred.sourceType];
                    return (
                      <div
                        key={cred.id}
                        className="flex items-center justify-between p-2 rounded border"
                      >
                        <div className="flex items-center gap-2">
                          <TypeIcon className="h-4 w-4 text-muted-foreground" />
                          <span className="text-sm">{cred.sourceSystemName}</span>
                        </div>
                        <Badge variant="outline" className="text-xs">
                          {cred.encryptionType}
                        </Badge>
                      </div>
                    );
                  })}
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
