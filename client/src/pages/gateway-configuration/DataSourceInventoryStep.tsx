import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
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
  ArrowRight,
  CheckCircle,
  Database,
  Plus,
  Trash2,
  Network,
  Key,
  Settings,
  Zap,
} from "lucide-react";
import { GatewayConfig, DataSourceEntry } from "./types";
import { DATA_SOURCE_TYPES, CONFIGURATION_TEMPLATES } from "./constants";

interface DataSourceInventoryStepProps {
  config: GatewayConfig;
  setConfig: (config: GatewayConfig) => void;
  showAddDataSource: boolean;
  setShowAddDataSource: (show: boolean) => void;
  newDataSource: Partial<DataSourceEntry>;
  setNewDataSource: (ds: Partial<DataSourceEntry>) => void;
  addDataSource: () => void;
  removeDataSource: (id: string) => void;
  applyTemplate: (template: typeof CONFIGURATION_TEMPLATES[0]) => void;
}

export function DataSourceInventoryStep({
  config,
  setConfig,
  showAddDataSource,
  setShowAddDataSource,
  newDataSource,
  setNewDataSource,
  addDataSource,
  removeDataSource,
  applyTemplate,
}: DataSourceInventoryStepProps) {
  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold mb-2" data-testid="heading-datasource-inventory">Data Source Inventory</h2>
        <p className="text-muted-foreground">
          Identify all data sources that will require gateway connectivity
        </p>
      </div>

      <Card data-testid="card-data-source-types">
        <CardHeader>
          <CardTitle className="text-lg flex items-center gap-2">
            <Database className="h-5 w-5 text-primary" />
            Supported Data Source Types
          </CardTitle>
          <CardDescription>Gateway compatibility and requirements for common Qlik data sources</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="space-y-3">
            {DATA_SOURCE_TYPES.slice(0, 5).map((ds) => (
              <Accordion key={ds.value} type="single" collapsible>
                <AccordionItem value={ds.value}>
                  <AccordionTrigger className="hover:no-underline" data-testid={`accordion-${ds.value}`}>
                    <div className="flex items-center gap-3">
                      <ds.icon className="h-5 w-5 text-primary" />
                      <span className="font-medium">{ds.label}</span>
                      <Badge variant="outline" className="text-xs">{ds.connector}</Badge>
                    </div>
                  </AccordionTrigger>
                  <AccordionContent>
                    <div className="grid gap-4 md:grid-cols-2 pt-2">
                      <div className="space-y-2">
                        <h5 className="text-sm font-medium flex items-center gap-2">
                          <CheckCircle className="h-4 w-4 text-green-500" />
                          Gateway Compatibility
                        </h5>
                        <p className="text-sm text-muted-foreground">{ds.gatewayCompatibility}</p>
                      </div>
                      <div className="space-y-2">
                        <h5 className="text-sm font-medium flex items-center gap-2">
                          <Settings className="h-4 w-4 text-blue-500" />
                          Configuration Requirements
                        </h5>
                        <ul className="text-sm text-muted-foreground space-y-1">
                          {ds.configRequirements.map((req, idx) => (
                            <li key={idx} className="flex items-center gap-2">
                              <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground" />
                              {req}
                            </li>
                          ))}
                        </ul>
                      </div>
                      <div className="space-y-2">
                        <h5 className="text-sm font-medium flex items-center gap-2">
                          <Network className="h-4 w-4 text-purple-500" />
                          Connection String Template
                        </h5>
                        <code className="text-xs bg-muted p-2 rounded block break-all">{ds.connectionTemplate}</code>
                      </div>
                      <div className="space-y-2">
                        <h5 className="text-sm font-medium flex items-center gap-2">
                          <Key className="h-4 w-4 text-orange-500" />
                          Authentication Options
                        </h5>
                        <div className="flex flex-wrap gap-1">
                          {ds.authOptions.map((auth, idx) => (
                            <Badge key={idx} variant="secondary" className="text-xs">{auth}</Badge>
                          ))}
                        </div>
                      </div>
                    </div>
                  </AccordionContent>
                </AccordionItem>
              </Accordion>
            ))}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-lg">Configuration Templates</CardTitle>
            <Badge variant="outline">Quick Start</Badge>
          </div>
        </CardHeader>
        <CardContent>
          <div className="grid gap-3 md:grid-cols-3">
            {CONFIGURATION_TEMPLATES.map((template) => (
              <Card
                key={template.id}
                className="cursor-pointer hover-elevate"
                onClick={() => applyTemplate(template)}
                data-testid={`template-${template.id}`}
              >
                <CardContent className="p-4">
                  <h4 className="font-medium mb-1">{template.name}</h4>
                  <p className="text-xs text-muted-foreground">{template.description}</p>
                </CardContent>
              </Card>
            ))}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle className="text-lg">Data Sources ({config.dataSources.length})</CardTitle>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowAddDataSource(!showAddDataSource)}
                data-testid="button-add-datasource"
              >
                <Plus className="h-4 w-4 mr-2" />
                Add Data Source
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {showAddDataSource && (
            <Card className="mb-4 border-dashed">
              <CardContent className="p-4 space-y-4">
                <div className="grid gap-4 md:grid-cols-2">
                  <div className="space-y-2">
                    <Label>Data Source Name *</Label>
                    <Input
                      placeholder="e.g., Sales Database"
                      value={newDataSource.name || ""}
                      onChange={(e) => setNewDataSource({ ...newDataSource, name: e.target.value })}
                      data-testid="input-datasource-name"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Source Type</Label>
                    <Select
                      value={newDataSource.type}
                      onValueChange={(val) => setNewDataSource({ ...newDataSource, type: val })}
                    >
                      <SelectTrigger data-testid="select-datasource-type">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {DATA_SOURCE_TYPES.map((type) => (
                          <SelectItem key={type.value} value={type.value}>
                            <div className="flex items-center gap-2">
                              <type.icon className="h-4 w-4" />
                              {type.label}
                              <span className="text-xs text-muted-foreground">&rarr; {type.connector}</span>
                            </div>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <div className="space-y-2">
                  <Label>Connection String *</Label>
                  <Input
                    placeholder="Server=myserver;Database=mydb;..."
                    value={newDataSource.connectionString || ""}
                    onChange={(e) => setNewDataSource({ ...newDataSource, connectionString: e.target.value })}
                    data-testid="input-connection-string"
                  />
                </div>
                <div className="grid gap-4 md:grid-cols-2">
                  <div className="space-y-2">
                    <Label>Credential Type</Label>
                    <Select
                      value={newDataSource.credentialType}
                      onValueChange={(val) => setNewDataSource({ ...newDataSource, credentialType: val })}
                    >
                      <SelectTrigger data-testid="select-credential-type">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="windows">Windows Authentication</SelectItem>
                        <SelectItem value="basic">Basic (Username/Password)</SelectItem>
                        <SelectItem value="oauth">OAuth 2.0</SelectItem>
                        <SelectItem value="key">API Key</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label>Privacy Level</Label>
                    <Select
                      value={newDataSource.privacyLevel}
                      onValueChange={(val) => setNewDataSource({ ...newDataSource, privacyLevel: val })}
                    >
                      <SelectTrigger data-testid="select-privacy-level">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="organizational">Organizational</SelectItem>
                        <SelectItem value="private">Private</SelectItem>
                        <SelectItem value="public">Public</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                {newDataSource.credentialType === "basic" && (
                  <div className="grid gap-4 md:grid-cols-2">
                    <div className="space-y-2">
                      <Label>Username</Label>
                      <Input
                        placeholder="Username"
                        value={newDataSource.username || ""}
                        onChange={(e) => setNewDataSource({ ...newDataSource, username: e.target.value })}
                        data-testid="input-username"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>Password</Label>
                      <Input
                        type="password"
                        placeholder="Password"
                        value={newDataSource.password || ""}
                        onChange={(e) => setNewDataSource({ ...newDataSource, password: e.target.value })}
                        data-testid="input-password"
                      />
                    </div>
                  </div>
                )}
                <div className="flex justify-end gap-2">
                  <Button variant="outline" onClick={() => setShowAddDataSource(false)} data-testid="button-cancel-datasource">
                    Cancel
                  </Button>
                  <Button onClick={addDataSource} data-testid="button-save-datasource">
                    Add Data Source
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}

          {config.dataSources.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground">
              <Database className="h-12 w-12 mx-auto mb-4 opacity-50" />
              <p>No data sources configured yet</p>
              <p className="text-sm">Click "Add Data Source" to get started</p>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Connector</TableHead>
                  <TableHead>Credential</TableHead>
                  <TableHead>Privacy</TableHead>
                  <TableHead></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {config.dataSources.map((ds) => {
                  const typeInfo = DATA_SOURCE_TYPES.find((t) => t.value === ds.type);
                  return (
                    <TableRow key={ds.id} data-testid={`row-datasource-${ds.id}`}>
                      <TableCell className="font-medium">{ds.name}</TableCell>
                      <TableCell>{typeInfo?.label || ds.type}</TableCell>
                      <TableCell>
                        <Badge variant="outline">{typeInfo?.connector}</Badge>
                      </TableCell>
                      <TableCell>{ds.credentialType}</TableCell>
                      <TableCell>
                        <Badge
                          variant={
                            ds.privacyLevel === "organizational"
                              ? "default"
                              : ds.privacyLevel === "private"
                              ? "secondary"
                              : "outline"
                          }
                        >
                          {ds.privacyLevel}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => removeDataSource(ds.id)}
                          data-testid={`button-remove-${ds.id}`}
                        >
                          <Trash2 className="h-4 w-4 text-destructive" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg flex items-center gap-2">
            <Zap className="h-5 w-5 text-primary" />
            Data Source Type Recommendations
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid gap-2 md:grid-cols-2 lg:grid-cols-3">
            {DATA_SOURCE_TYPES.slice(0, 6).map((type) => (
              <div key={type.value} className="flex items-center gap-3 p-3 rounded-lg bg-muted/50">
                <type.icon className="h-5 w-5 text-primary" />
                <div className="flex-1">
                  <p className="font-medium text-sm">{type.label}</p>
                  <p className="text-xs text-muted-foreground">{type.connector}</p>
                </div>
                <ArrowRight className="h-4 w-4 text-muted-foreground" />
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
