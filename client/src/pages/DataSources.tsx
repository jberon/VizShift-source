import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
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
import { Skeleton } from "@/components/ui/skeleton";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import {
  Database,
  Plus,
  Search,
  Server,
  Cloud,
  FileSpreadsheet,
  Link2,
  MoreVertical,
  Eye,
  Trash2,
  CheckCircle,
  Clock,
  AlertTriangle,
  XCircle,
  Plug,
  Loader2,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { DataSource } from "@shared/schema";
import { useDemoMode } from "@/contexts/DemoModeContext";

const sourceTypeIcons: Record<string, typeof Database> = {
  sql_server: Database,
  oracle: Database,
  postgresql: Database,
  mysql: Database,
  rest_api: Cloud,
  odbc: Server,
  qvd_file: FileSpreadsheet,
  excel: FileSpreadsheet,
  sharepoint: Cloud,
  other: Server,
};

const sourceTypeLabels: Record<string, string> = {
  sql_server: "SQL Server",
  oracle: "Oracle",
  postgresql: "PostgreSQL",
  mysql: "MySQL",
  rest_api: "REST API",
  odbc: "ODBC",
  qvd_file: "QVD File",
  excel: "Excel",
  sharepoint: "SharePoint",
  other: "Other",
};

const credentialStatusConfig: Record<string, { icon: typeof CheckCircle; color: string; label: string }> = {
  configured: { icon: CheckCircle, color: "text-green-500", label: "Configured" },
  pending: { icon: Clock, color: "text-yellow-500", label: "Pending" },
  expired: { icon: AlertTriangle, color: "text-orange-500", label: "Expired" },
  not_required: { icon: XCircle, color: "text-muted-foreground", label: "Not Required" },
};

interface DataSourceWithCount extends DataSource {
  linkedDashboardsCount: number;
}

export default function DataSources() {
  const { toast } = useToast();
  const { isDemoMode } = useDemoMode();
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [newSource, setNewSource] = useState({
    name: "",
    type: "sql_server" as const,
    host: "",
    port: "",
    database: "",
    description: "",
    owner: "",
  });

  const { data: rawSources, isLoading, isError, error, refetch, isFetching } = useQuery<DataSourceWithCount[]>({
    queryKey: ["/api/data-sources"],
  });
  
  const sources = rawSources || [];

  const createMutation = useMutation({
    mutationFn: async (data: typeof newSource) => {
      return apiRequest("POST", "/api/data-sources", {
        ...data,
        port: data.port ? parseInt(data.port) : null,
        credentialStatus: "pending",
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/data-sources"] });
      setIsCreateOpen(false);
      setNewSource({ name: "", type: "sql_server", host: "", port: "", database: "", description: "", owner: "" });
      toast({ title: "Data source created successfully" });
    },
    onError: () => {
      toast({ title: "Failed to create data source", variant: "destructive" });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      return apiRequest("DELETE", `/api/data-sources/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/data-sources"] });
      toast({ title: "Data source deleted" });
    },
  });

  const [testingId, setTestingId] = useState<string | null>(null);
  const testConnectionMutation = useMutation({
    mutationFn: async (id: string) => {
      setTestingId(id);
      const response = await apiRequest("POST", `/api/data-sources/${id}/test-connection`);
      return response.json();
    },
    onSuccess: (data: { success: boolean; verified?: boolean; message: string; latency?: number; error?: string }) => {
      setTestingId(null);
      queryClient.invalidateQueries({ queryKey: ["/api/data-sources"] });
      if (data.success) {
        toast({ 
          title: "Connection successful", 
          description: data.latency ? `${data.message} (${data.latency}ms)` : data.message,
        });
      } else if (data.verified === false) {
        toast({ 
          title: "Not verified", 
          description: data.error || data.message,
        });
      } else {
        toast({ 
          title: "Connection failed", 
          description: data.error || data.message,
          variant: "destructive" 
        });
      }
    },
    onError: () => {
      setTestingId(null);
      toast({ title: "Failed to test connection", variant: "destructive" });
    },
  });

  const filteredSources = sources?.filter((source) => {
    const matchesSearch = source.name.toLowerCase().includes(search.toLowerCase()) ||
      source.host?.toLowerCase().includes(search.toLowerCase()) ||
      source.database?.toLowerCase().includes(search.toLowerCase());
    const matchesType = typeFilter === "all" || source.type === typeFilter;
    return matchesSearch && matchesType;
  }) || [];

  const stats = {
    total: sources?.length || 0,
    configured: sources?.filter((s) => s.credentialStatus === "configured").length || 0,
    pending: sources?.filter((s) => s.credentialStatus === "pending").length || 0,
    linked: sources?.filter((s) => s.linkedDashboardsCount > 0).length || 0,
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Data Sources</h1>
          <p className="text-muted-foreground">
            Manage database connections and API endpoints for your Qlik dashboards
          </p>
        </div>
        <Dialog open={isCreateOpen} onOpenChange={setIsCreateOpen}>
          <DialogTrigger asChild>
            <Button data-testid="button-add-source">
              <Plus className="mr-2 h-4 w-4" />
              Add Data Source
            </Button>
          </DialogTrigger>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>Add Data Source</DialogTitle>
            </DialogHeader>
            <div className="space-y-4 pt-4">
              <div>
                <label className="text-sm font-medium">Name</label>
                <Input
                  data-testid="input-source-name"
                  value={newSource.name}
                  onChange={(e) => setNewSource({ ...newSource, name: e.target.value })}
                  placeholder="Production Database"
                />
              </div>
              <div>
                <label className="text-sm font-medium">Type</label>
                <Select
                  value={newSource.type}
                  onValueChange={(val) => setNewSource({ ...newSource, type: val as typeof newSource.type })}
                >
                  <SelectTrigger data-testid="select-source-type">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(sourceTypeLabels).map(([value, label]) => (
                      <SelectItem key={value} value={value}>{label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="text-sm font-medium">Host</label>
                  <Input
                    data-testid="input-source-host"
                    value={newSource.host}
                    onChange={(e) => setNewSource({ ...newSource, host: e.target.value })}
                    placeholder="db.example.com"
                  />
                </div>
                <div>
                  <label className="text-sm font-medium">Port</label>
                  <Input
                    data-testid="input-source-port"
                    value={newSource.port}
                    onChange={(e) => setNewSource({ ...newSource, port: e.target.value })}
                    placeholder="1433"
                  />
                </div>
              </div>
              <div>
                <label className="text-sm font-medium">Database</label>
                <Input
                  data-testid="input-source-database"
                  value={newSource.database}
                  onChange={(e) => setNewSource({ ...newSource, database: e.target.value })}
                  placeholder="ProductionDB"
                />
              </div>
              <div>
                <label className="text-sm font-medium">Owner</label>
                <Input
                  data-testid="input-source-owner"
                  value={newSource.owner}
                  onChange={(e) => setNewSource({ ...newSource, owner: e.target.value })}
                  placeholder="DBA Team"
                />
              </div>
              <div>
                <label className="text-sm font-medium">Description</label>
                <Input
                  data-testid="input-source-description"
                  value={newSource.description}
                  onChange={(e) => setNewSource({ ...newSource, description: e.target.value })}
                  placeholder="Primary patient data warehouse"
                />
              </div>
              <Button
                className="w-full"
                onClick={() => createMutation.mutate(newSource)}
                disabled={!newSource.name || createMutation.isPending}
                data-testid="button-create-source"
              >
                {createMutation.isPending ? "Creating..." : "Create Data Source"}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      {isError && (
        <Alert variant="destructive" data-testid="error-data-sources">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Couldn't load data sources</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <span>{error instanceof Error ? error.message : "Data sources are temporarily unavailable."}</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => refetch()}
              disabled={isFetching}
              data-testid="button-retry-data-sources"
            >
              <Loader2 className={`mr-2 h-4 w-4 ${isFetching ? "animate-spin" : ""}`} />
              Try again
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {(!isError || rawSources !== undefined) && <>
      <div className="grid gap-4 md:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Total Sources</CardTitle>
            <Database className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-total-sources">{stats.total}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Configured</CardTitle>
            <CheckCircle className="h-4 w-4 text-green-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-configured-sources">{stats.configured}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Pending Setup</CardTitle>
            <Clock className="h-4 w-4 text-yellow-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-pending-sources">{stats.pending}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Linked to Dashboards</CardTitle>
            <Link2 className="h-4 w-4 text-primary" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-linked-sources">{stats.linked}</div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-4">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                data-testid="input-search-sources"
                placeholder="Search data sources..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-9"
              />
            </div>
            <Select value={typeFilter} onValueChange={setTypeFilter}>
              <SelectTrigger className="w-48" data-testid="select-type-filter">
                <SelectValue placeholder="Filter by type" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Types</SelectItem>
                {Object.entries(sourceTypeLabels).map(([value, label]) => (
                  <SelectItem key={value} value={value}>{label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="space-y-4">
              {[1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-16 w-full" />
              ))}
            </div>
          ) : filteredSources.length === 0 ? (
            <div className="text-center py-12">
              <Database className="mx-auto h-12 w-12 text-muted-foreground" />
              <h3 className="mt-4 text-lg font-semibold">No data sources found</h3>
              <p className="text-muted-foreground">
                Add your first data source to start tracking dependencies.
              </p>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Connection</TableHead>
                  <TableHead>Credentials</TableHead>
                  <TableHead>Linked Dashboards</TableHead>
                  <TableHead>Owner</TableHead>
                  <TableHead></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredSources.map((source) => {
                  const TypeIcon = sourceTypeIcons[source.type] || Server;
                  const credConfig = credentialStatusConfig[source.credentialStatus];
                  const CredIcon = credConfig?.icon || Clock;
                  return (
                    <TableRow key={source.id} data-testid={`row-source-${source.id}`}>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <TypeIcon className="h-4 w-4 text-muted-foreground" />
                          <span className="font-medium">{source.name}</span>
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline">{sourceTypeLabels[source.type]}</Badge>
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        {source.host && source.database
                          ? `${source.host}${source.port ? `:${source.port}` : ""}/${source.database}`
                          : source.host || "-"}
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1">
                          <CredIcon className={`h-4 w-4 ${credConfig?.color}`} />
                          <span className="text-sm">{credConfig?.label}</span>
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant="secondary">{source.linkedDashboardsCount}</Badge>
                      </TableCell>
                      <TableCell className="text-sm">{source.owner || "-"}</TableCell>
                      <TableCell>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon" data-testid={`button-source-menu-${source.id}`}>
                              <MoreVertical className="h-4 w-4" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem data-testid={`button-view-source-${source.id}`}>
                              <Eye className="mr-2 h-4 w-4" />
                              View Details
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              onClick={() => testConnectionMutation.mutate(source.id)}
                              disabled={testingId === source.id}
                              data-testid={`button-test-source-${source.id}`}
                            >
                              {testingId === source.id ? (
                                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                              ) : (
                                <Plug className="mr-2 h-4 w-4" />
                              )}
                              Test Connection
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              className="text-destructive"
                              onClick={() => deleteMutation.mutate(source.id)}
                              data-testid={`button-delete-source-${source.id}`}
                            >
                              <Trash2 className="mr-2 h-4 w-4" />
                              Delete
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
      </>}
    </div>
  );
}
