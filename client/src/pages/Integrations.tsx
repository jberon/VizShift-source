import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { Cloud, Server, BarChart3, Plus, CheckCircle2, XCircle, RefreshCw, Trash2, Link2, ExternalLink, Eye, EyeOff, Loader2, AlertCircle } from "lucide-react";
import type { IntegrationConnection, QlikApp, PowerbiWorkspace } from "@shared/schema";

export default function Integrations() {
  const { toast } = useToast();
  const [qlikDialogOpen, setQlikDialogOpen] = useState(false);
  const [powerbiDialogOpen, setPowerbiDialogOpen] = useState(false);
  const [showSecrets, setShowSecrets] = useState<Record<string, boolean>>({});
  
  const [qlikForm, setQlikForm] = useState({
    name: "",
    type: "qlik_cloud" as "qlik_cloud" | "qlik_sense_enterprise",
    qlikTenantUrl: "",
    qlikApiKey: "",
  });
  
  const [powerbiForm, setPowerbiForm] = useState({
    name: "",
    powerbiTenantId: "",
    powerbiClientId: "",
    powerbiClientSecret: "",
  });

  const {
    data: connectionsData,
    isLoading,
    isError,
    error,
    refetch,
    isFetching,
  } = useQuery<IntegrationConnection[]>({
    queryKey: ["/api/integrations"],
  });
  const connections = connectionsData ?? [];

  const qlikConnections = connections.filter(c => c.type === "qlik_cloud" || c.type === "qlik_sense_enterprise");
  const powerbiConnections = connections.filter(c => c.type === "power_bi");

  const createConnectionMutation = useMutation({
    mutationFn: async (data: Record<string, string>) => {
      const res = await apiRequest("POST", "/api/integrations", data);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/integrations"] });
      toast({ title: "Connection created", description: "Your integration has been added successfully." });
      setQlikDialogOpen(false);
      setPowerbiDialogOpen(false);
      setQlikForm({ name: "", type: "qlik_cloud", qlikTenantUrl: "", qlikApiKey: "" });
      setPowerbiForm({ name: "", powerbiTenantId: "", powerbiClientId: "", powerbiClientSecret: "" });
    },
    onError: (error: Error) => {
      toast({ title: "Error", description: error.message || "Failed to create connection", variant: "destructive" });
    },
  });

  const testConnectionMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest("POST", `/api/integrations/${id}/test`);
      return res.json();
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["/api/integrations"] });
      if (data.success) {
        toast({ title: "Connection successful", description: "Your integration is working correctly." });
      } else {
        toast({ title: "Connection failed", description: data.error || "Failed to connect", variant: "destructive" });
      }
    },
    onError: (error: Error) => {
      toast({ title: "Error", description: error.message || "Failed to test connection", variant: "destructive" });
    },
  });

  const syncMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest("POST", `/api/integrations/${id}/sync`);
      return res.json();
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["/api/integrations"] });
      queryClient.invalidateQueries({ queryKey: ["/api/qlik-apps"] });
      queryClient.invalidateQueries({ queryKey: ["/api/powerbi-workspaces"] });
      toast({ title: "Sync complete", description: `Synchronized ${data.count || 0} items.` });
    },
    onError: (error: Error) => {
      toast({ title: "Error", description: error.message || "Failed to sync", variant: "destructive" });
    },
  });

  const deleteConnectionMutation = useMutation({
    mutationFn: async (id: string) => {
      await apiRequest("DELETE", `/api/integrations/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/integrations"] });
      toast({ title: "Connection deleted", description: "The integration has been removed." });
    },
    onError: (error: Error) => {
      toast({ title: "Error", description: error.message || "Failed to delete connection", variant: "destructive" });
    },
  });

  const handleCreateQlik = () => {
    createConnectionMutation.mutate({
      name: qlikForm.name,
      type: qlikForm.type,
      qlikTenantUrl: qlikForm.qlikTenantUrl,
      qlikApiKey: qlikForm.qlikApiKey,
    });
  };

  const handleCreatePowerBI = () => {
    createConnectionMutation.mutate({
      name: powerbiForm.name,
      type: "power_bi",
      powerbiTenantId: powerbiForm.powerbiTenantId,
      powerbiClientId: powerbiForm.powerbiClientId,
      powerbiClientSecret: powerbiForm.powerbiClientSecret,
    });
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case "connected":
        return <Badge className="bg-green-600"><CheckCircle2 className="h-3 w-3 mr-1" />Connected</Badge>;
      case "error":
        return <Badge variant="destructive"><XCircle className="h-3 w-3 mr-1" />Error</Badge>;
      case "testing":
        return <Badge variant="secondary"><RefreshCw className="h-3 w-3 mr-1 animate-spin" />Testing</Badge>;
      default:
        return <Badge variant="outline">Disconnected</Badge>;
    }
  };

  const toggleSecretVisibility = (id: string) => {
    setShowSecrets(prev => ({ ...prev, [id]: !prev[id] }));
  };

  const maskSecret = (secret: string | null) => {
    if (!secret) return "Not configured";
    return "••••••••" + secret.slice(-4);
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Integrations</h1>
        <p className="text-muted-foreground">
          Connect to your Qlik and Power BI environments for direct import and deployment
        </p>
      </div>

      {isError && (
        <Alert variant="destructive" data-testid="error-integrations">
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>Couldn't load integrations</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <span>{error instanceof Error ? error.message : "The integrations service is unavailable."}</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => refetch()}
              disabled={isFetching}
              data-testid="button-retry-integrations"
            >
              <RefreshCw className={`mr-2 h-4 w-4 ${isFetching ? "animate-spin" : ""}`} />
              Try again
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {connectionsData !== undefined && <Tabs defaultValue="qlik" className="space-y-4">
        <TabsList>
          <TabsTrigger value="qlik" data-testid="tab-qlik" className="gap-2">
            <Cloud className="h-4 w-4" />
            Qlik Connections
          </TabsTrigger>
          <TabsTrigger value="powerbi" data-testid="tab-powerbi" className="gap-2">
            <BarChart3 className="h-4 w-4" />
            Power BI Connections
          </TabsTrigger>
        </TabsList>

        <TabsContent value="qlik" className="space-y-4">
          <div className="flex justify-between items-center">
            <div>
              <h2 className="text-lg font-semibold">Qlik Environments</h2>
              <p className="text-sm text-muted-foreground">
                Connect to Qlik Cloud or Qlik Sense Enterprise to import dashboards directly
              </p>
            </div>
            <Dialog open={qlikDialogOpen} onOpenChange={setQlikDialogOpen}>
              <DialogTrigger asChild>
                <Button data-testid="button-add-qlik">
                  <Plus className="h-4 w-4 mr-2" />
                  Add Qlik Connection
                </Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Connect to Qlik</DialogTitle>
                  <DialogDescription>
                    Add your Qlik Cloud or Sense Enterprise credentials to import dashboards
                  </DialogDescription>
                </DialogHeader>
                <div className="space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="qlik-name">Connection Name</Label>
                    <Input
                      id="qlik-name"
                      data-testid="input-qlik-name"
                      placeholder="Production Qlik Cloud"
                      value={qlikForm.name}
                      onChange={(e) => setQlikForm({ ...qlikForm, name: e.target.value })}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="qlik-type">Environment Type</Label>
                    <Select
                      value={qlikForm.type}
                      onValueChange={(value: "qlik_cloud" | "qlik_sense_enterprise") => setQlikForm({ ...qlikForm, type: value })}
                    >
                      <SelectTrigger id="qlik-type" data-testid="select-qlik-type">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="qlik_cloud">Qlik Cloud</SelectItem>
                        <SelectItem value="qlik_sense_enterprise">Qlik Sense Enterprise</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="qlik-url">Tenant URL</Label>
                    <Input
                      id="qlik-url"
                      data-testid="input-qlik-url"
                      placeholder="https://your-tenant.us.qlikcloud.com"
                      value={qlikForm.qlikTenantUrl}
                      onChange={(e) => setQlikForm({ ...qlikForm, qlikTenantUrl: e.target.value })}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="qlik-api-key">API Key</Label>
                    <Input
                      id="qlik-api-key"
                      data-testid="input-qlik-api-key"
                      type="password"
                      placeholder="Enter your Qlik API key"
                      value={qlikForm.qlikApiKey}
                      onChange={(e) => setQlikForm({ ...qlikForm, qlikApiKey: e.target.value })}
                    />
                  </div>
                </div>
                <DialogFooter>
                  <Button variant="outline" onClick={() => setQlikDialogOpen(false)}>
                    Cancel
                  </Button>
                  <Button
                    onClick={handleCreateQlik}
                    disabled={!qlikForm.name || !qlikForm.qlikTenantUrl || !qlikForm.qlikApiKey || createConnectionMutation.isPending}
                    data-testid="button-save-qlik"
                  >
                    {createConnectionMutation.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                    Save Connection
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </div>

          {qlikConnections.length === 0 ? (
            <Card>
              <CardContent className="flex flex-col items-center justify-center py-12">
                <Cloud className="h-12 w-12 text-muted-foreground mb-4" />
                <h3 className="font-semibold mb-2">No Qlik Connections</h3>
                <p className="text-sm text-muted-foreground text-center max-w-md mb-4">
                  Connect to your Qlik Cloud or Sense Enterprise environment to import dashboards directly
                </p>
                <Button variant="outline" onClick={() => setQlikDialogOpen(true)}>
                  <Plus className="h-4 w-4 mr-2" />
                  Add Your First Connection
                </Button>
              </CardContent>
            </Card>
          ) : (
            <div className="grid gap-4">
              {qlikConnections.map((connection) => (
                <Card key={connection.id} data-testid={`card-qlik-${connection.id}`}>
                  <CardHeader className="flex flex-row items-center justify-between space-y-0 gap-4 pb-2">
                    <div className="flex items-center gap-3">
                      {connection.type === "qlik_cloud" ? (
                        <Cloud className="h-8 w-8 text-primary" />
                      ) : (
                        <Server className="h-8 w-8 text-primary" />
                      )}
                      <div>
                        <CardTitle className="text-lg">{connection.name}</CardTitle>
                        <CardDescription>
                          {connection.type === "qlik_cloud" ? "Qlik Cloud" : "Qlik Sense Enterprise"}
                        </CardDescription>
                      </div>
                    </div>
                    {getStatusBadge(connection.status)}
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="grid grid-cols-2 gap-4 text-sm">
                      <div>
                        <span className="text-muted-foreground">Tenant URL:</span>
                        <p className="font-medium truncate">{connection.qlikTenantUrl || "Not configured"}</p>
                      </div>
                      <div>
                        <span className="text-muted-foreground">API Key:</span>
                        <div className="flex items-center gap-2">
                          <p className="font-medium">
                            {showSecrets[connection.id] ? connection.qlikApiKey : maskSecret(connection.qlikApiKey)}
                          </p>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-6 w-6"
                            onClick={() => toggleSecretVisibility(connection.id)}
                          >
                            {showSecrets[connection.id] ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                          </Button>
                        </div>
                      </div>
                      <div>
                        <span className="text-muted-foreground">Last Connected:</span>
                        <p className="font-medium">
                          {connection.lastConnectedAt
                            ? new Date(connection.lastConnectedAt).toLocaleString()
                            : "Never"}
                        </p>
                      </div>
                      {connection.lastError && (
                        <div>
                          <span className="text-muted-foreground">Last Error:</span>
                          <p className="font-medium text-destructive text-xs">{connection.lastError}</p>
                        </div>
                      )}
                    </div>
                    <div className="flex gap-2 pt-2 border-t">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => testConnectionMutation.mutate(connection.id)}
                        disabled={testConnectionMutation.isPending}
                        data-testid={`button-test-${connection.id}`}
                      >
                        <Link2 className="h-4 w-4 mr-2" />
                        Test Connection
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => syncMutation.mutate(connection.id)}
                        disabled={syncMutation.isPending}
                        data-testid={`button-sync-${connection.id}`}
                      >
                        <RefreshCw className="h-4 w-4 mr-2" />
                        Sync Apps
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        asChild
                      >
                        <a href={connection.qlikTenantUrl || "#"} target="_blank" rel="noopener noreferrer">
                          <ExternalLink className="h-4 w-4 mr-2" />
                          Open Qlik
                        </a>
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="ml-auto text-destructive hover:text-destructive"
                        onClick={() => deleteConnectionMutation.mutate(connection.id)}
                        disabled={deleteConnectionMutation.isPending}
                        data-testid={`button-delete-${connection.id}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>

        <TabsContent value="powerbi" className="space-y-4">
          <div className="flex justify-between items-center">
            <div>
              <h2 className="text-lg font-semibold">Power BI Environments</h2>
              <p className="text-sm text-muted-foreground">
                Connect to Power BI to deploy converted dashboards directly to workspaces
              </p>
            </div>
            <Dialog open={powerbiDialogOpen} onOpenChange={setPowerbiDialogOpen}>
              <DialogTrigger asChild>
                <Button data-testid="button-add-powerbi">
                  <Plus className="h-4 w-4 mr-2" />
                  Add Power BI Connection
                </Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Connect to Power BI</DialogTitle>
                  <DialogDescription>
                    Add your Azure AD app credentials to deploy PBIX files to Power BI
                  </DialogDescription>
                </DialogHeader>
                <div className="space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="pbi-name">Connection Name</Label>
                    <Input
                      id="pbi-name"
                      data-testid="input-pbi-name"
                      placeholder="Production Power BI"
                      value={powerbiForm.name}
                      onChange={(e) => setPowerbiForm({ ...powerbiForm, name: e.target.value })}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="pbi-tenant">Azure AD Tenant ID</Label>
                    <Input
                      id="pbi-tenant"
                      data-testid="input-pbi-tenant"
                      placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                      value={powerbiForm.powerbiTenantId}
                      onChange={(e) => setPowerbiForm({ ...powerbiForm, powerbiTenantId: e.target.value })}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="pbi-client">Client ID</Label>
                    <Input
                      id="pbi-client"
                      data-testid="input-pbi-client"
                      placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                      value={powerbiForm.powerbiClientId}
                      onChange={(e) => setPowerbiForm({ ...powerbiForm, powerbiClientId: e.target.value })}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="pbi-secret">Client Secret</Label>
                    <Input
                      id="pbi-secret"
                      data-testid="input-pbi-secret"
                      type="password"
                      placeholder="Enter your client secret"
                      value={powerbiForm.powerbiClientSecret}
                      onChange={(e) => setPowerbiForm({ ...powerbiForm, powerbiClientSecret: e.target.value })}
                    />
                  </div>
                </div>
                <DialogFooter>
                  <Button variant="outline" onClick={() => setPowerbiDialogOpen(false)}>
                    Cancel
                  </Button>
                  <Button
                    onClick={handleCreatePowerBI}
                    disabled={!powerbiForm.name || !powerbiForm.powerbiTenantId || !powerbiForm.powerbiClientId || !powerbiForm.powerbiClientSecret || createConnectionMutation.isPending}
                    data-testid="button-save-pbi"
                  >
                    {createConnectionMutation.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                    Save Connection
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </div>

          {powerbiConnections.length === 0 ? (
            <Card>
              <CardContent className="flex flex-col items-center justify-center py-12">
                <BarChart3 className="h-12 w-12 text-muted-foreground mb-4" />
                <h3 className="font-semibold mb-2">No Power BI Connections</h3>
                <p className="text-sm text-muted-foreground text-center max-w-md mb-4">
                  Connect to your Power BI environment to deploy converted dashboards directly to workspaces
                </p>
                <Button variant="outline" onClick={() => setPowerbiDialogOpen(true)}>
                  <Plus className="h-4 w-4 mr-2" />
                  Add Your First Connection
                </Button>
              </CardContent>
            </Card>
          ) : (
            <div className="grid gap-4">
              {powerbiConnections.map((connection) => (
                <Card key={connection.id} data-testid={`card-pbi-${connection.id}`}>
                  <CardHeader className="flex flex-row items-center justify-between space-y-0 gap-4 pb-2">
                    <div className="flex items-center gap-3">
                      <BarChart3 className="h-8 w-8 text-yellow-500" />
                      <div>
                        <CardTitle className="text-lg">{connection.name}</CardTitle>
                        <CardDescription>Power BI Service</CardDescription>
                      </div>
                    </div>
                    {getStatusBadge(connection.status)}
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="grid grid-cols-2 gap-4 text-sm">
                      <div>
                        <span className="text-muted-foreground">Tenant ID:</span>
                        <p className="font-medium truncate">{connection.powerbiTenantId || "Not configured"}</p>
                      </div>
                      <div>
                        <span className="text-muted-foreground">Client ID:</span>
                        <p className="font-medium truncate">{connection.powerbiClientId || "Not configured"}</p>
                      </div>
                      <div>
                        <span className="text-muted-foreground">Client Secret:</span>
                        <div className="flex items-center gap-2">
                          <p className="font-medium">
                            {showSecrets[connection.id] ? connection.powerbiClientSecret : maskSecret(connection.powerbiClientSecret)}
                          </p>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-6 w-6"
                            onClick={() => toggleSecretVisibility(connection.id)}
                          >
                            {showSecrets[connection.id] ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                          </Button>
                        </div>
                      </div>
                      <div>
                        <span className="text-muted-foreground">Last Connected:</span>
                        <p className="font-medium">
                          {connection.lastConnectedAt
                            ? new Date(connection.lastConnectedAt).toLocaleString()
                            : "Never"}
                        </p>
                      </div>
                      {connection.lastError && (
                        <div className="col-span-2">
                          <span className="text-muted-foreground">Last Error:</span>
                          <p className="font-medium text-destructive text-xs">{connection.lastError}</p>
                        </div>
                      )}
                    </div>
                    <div className="flex gap-2 pt-2 border-t">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => testConnectionMutation.mutate(connection.id)}
                        disabled={testConnectionMutation.isPending}
                        data-testid={`button-test-pbi-${connection.id}`}
                      >
                        <Link2 className="h-4 w-4 mr-2" />
                        Test Connection
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => syncMutation.mutate(connection.id)}
                        disabled={syncMutation.isPending}
                        data-testid={`button-sync-pbi-${connection.id}`}
                      >
                        <RefreshCw className="h-4 w-4 mr-2" />
                        Sync Workspaces
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        asChild
                      >
                        <a href="https://app.powerbi.com" target="_blank" rel="noopener noreferrer">
                          <ExternalLink className="h-4 w-4 mr-2" />
                          Open Power BI
                        </a>
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="ml-auto text-destructive hover:text-destructive"
                        onClick={() => deleteConnectionMutation.mutate(connection.id)}
                        disabled={deleteConnectionMutation.isPending}
                        data-testid={`button-delete-pbi-${connection.id}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>
      </Tabs>}
    </div>
  );
}
