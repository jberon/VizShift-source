import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { 
  AlertTriangle, 
  Search, 
  RefreshCw,
  Database,
  Bell,
  Clock,
  CheckCircle,
  XCircle,
  Plus,
  Minus,
  Edit3,
  Shield,
  Activity,
  Eye,
  Download
} from "lucide-react";
import { useDemoMode } from "@/contexts/DemoModeContext";
import { csvField } from "@shared/csv";

interface SchemaChange {
  id: string;
  sourceSystem: string;
  tableName: string;
  changeType: "column_added" | "column_removed" | "type_changed" | "constraint_changed";
  fieldName: string;
  oldValue: string | null;
  newValue: string | null;
  detectedAt: string;
  severity: "low" | "medium" | "high" | "critical";
  status: "new" | "acknowledged" | "resolved";
  impactedDashboards: number;
}

interface MonitoredSource {
  id: string;
  name: string;
  type: string;
  lastScanned: string;
  schemaVersion: string;
  changesDetected: number;
  status: "healthy" | "warning" | "alert";
  monitoringEnabled: boolean;
}

const demoSchemaChanges: SchemaChange[] = [
  {
    id: "1",
    sourceSystem: "Clinical Data Warehouse",
    tableName: "PatientDemographics",
    changeType: "column_added",
    fieldName: "PreferredLanguage",
    oldValue: null,
    newValue: "VARCHAR(50)",
    detectedAt: "2024-01-28T10:30:00Z",
    severity: "low",
    status: "new",
    impactedDashboards: 3
  },
  {
    id: "2",
    sourceSystem: "Claims Processing System",
    tableName: "ClaimDetails",
    changeType: "type_changed",
    fieldName: "ClaimAmount",
    oldValue: "DECIMAL(10,2)",
    newValue: "DECIMAL(12,2)",
    detectedAt: "2024-01-28T09:15:00Z",
    severity: "medium",
    status: "acknowledged",
    impactedDashboards: 5
  },
  {
    id: "3",
    sourceSystem: "Lab Information System",
    tableName: "TestResults",
    changeType: "column_removed",
    fieldName: "LegacyResultCode",
    oldValue: "VARCHAR(20)",
    newValue: null,
    detectedAt: "2024-01-27T16:45:00Z",
    severity: "high",
    status: "new",
    impactedDashboards: 8
  },
  {
    id: "4",
    sourceSystem: "Enterprise Warehouse",
    tableName: "PatientEncounters",
    changeType: "constraint_changed",
    fieldName: "EncounterID",
    oldValue: "PRIMARY KEY",
    newValue: "PRIMARY KEY, NOT NULL",
    detectedAt: "2024-01-27T14:20:00Z",
    severity: "low",
    status: "resolved",
    impactedDashboards: 12
  },
  {
    id: "5",
    sourceSystem: "Pharmacy System",
    tableName: "MedicationOrders",
    changeType: "column_added",
    fieldName: "GenericSubstitution",
    oldValue: null,
    newValue: "BIT DEFAULT 0",
    detectedAt: "2024-01-27T11:00:00Z",
    severity: "medium",
    status: "new",
    impactedDashboards: 4
  },
  {
    id: "6",
    sourceSystem: "Radiology PACS",
    tableName: "ImagingStudies",
    changeType: "type_changed",
    fieldName: "StudyDescription",
    oldValue: "VARCHAR(100)",
    newValue: "VARCHAR(255)",
    detectedAt: "2024-01-26T08:30:00Z",
    severity: "low",
    status: "resolved",
    impactedDashboards: 2
  }
];

const demoMonitoredSources: MonitoredSource[] = [
  { id: "1", name: "Clinical Data Warehouse", type: "SQL Server", lastScanned: "2024-01-28T10:30:00Z", schemaVersion: "v2.4.1", changesDetected: 1, status: "warning", monitoringEnabled: true },
  { id: "2", name: "Claims Processing System", type: "Oracle", lastScanned: "2024-01-28T09:15:00Z", schemaVersion: "v3.1.0", changesDetected: 1, status: "warning", monitoringEnabled: true },
  { id: "3", name: "Lab Information System", type: "PostgreSQL", lastScanned: "2024-01-27T16:45:00Z", schemaVersion: "v1.8.5", changesDetected: 1, status: "alert", monitoringEnabled: true },
  { id: "4", name: "Enterprise Warehouse", type: "Snowflake", lastScanned: "2024-01-27T14:20:00Z", schemaVersion: "v4.0.2", changesDetected: 0, status: "healthy", monitoringEnabled: true },
  { id: "5", name: "Pharmacy System", type: "MySQL", lastScanned: "2024-01-27T11:00:00Z", schemaVersion: "v2.2.0", changesDetected: 1, status: "warning", monitoringEnabled: true },
  { id: "6", name: "Radiology PACS", type: "SQL Server", lastScanned: "2024-01-26T08:30:00Z", schemaVersion: "v1.5.3", changesDetected: 0, status: "healthy", monitoringEnabled: false }
];

const changeTypeIcons = {
  column_added: Plus,
  column_removed: Minus,
  type_changed: Edit3,
  constraint_changed: Shield
};

const changeTypeLabels = {
  column_added: "Column Added",
  column_removed: "Column Removed",
  type_changed: "Type Changed",
  constraint_changed: "Constraint Changed"
};

const severityColors = {
  low: "bg-blue-500/10 text-blue-700 dark:text-blue-400",
  medium: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
  high: "bg-orange-500/10 text-orange-700 dark:text-orange-400",
  critical: "bg-red-500/10 text-red-700 dark:text-red-400"
};

const statusColors = {
  new: "bg-red-500/10 text-red-700 dark:text-red-400",
  acknowledged: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
  resolved: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
};

const sourceStatusColors = {
  healthy: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  warning: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
  alert: "bg-red-500/10 text-red-700 dark:text-red-400"
};

export default function SchemaDriftDetection() {
  const { isDemoMode } = useDemoMode();
  const [searchTerm, setSearchTerm] = useState("");
  const [severityFilter, setSeverityFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [isScanning, setIsScanning] = useState(false);

  const { data: apiChanges = [], isLoading } = useQuery<SchemaChange[]>({
    queryKey: ["/api/schema-changes"],
  });

  const changes = isDemoMode ? demoSchemaChanges : apiChanges;
  const sources = isDemoMode ? demoMonitoredSources : [];

  const filteredChanges = changes.filter((change) => {
    const matchesSearch = 
      change.sourceSystem.toLowerCase().includes(searchTerm.toLowerCase()) ||
      change.tableName.toLowerCase().includes(searchTerm.toLowerCase()) ||
      change.fieldName.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesSeverity = severityFilter === "all" || change.severity === severityFilter;
    const matchesStatus = statusFilter === "all" || change.status === statusFilter;
    return matchesSearch && matchesSeverity && matchesStatus;
  });

  const newCount = changes.filter(c => c.status === "new").length;
  const highSeverityCount = changes.filter(c => c.severity === "high" || c.severity === "critical").length;
  const totalImpacted = changes.reduce((sum, c) => sum + c.impactedDashboards, 0);

  const handleScanAll = () => {
    setIsScanning(true);
    setTimeout(() => setIsScanning(false), 3000);
  };

  const handleExport = () => {
    const headers = ["Source System", "Table", "Change Type", "Field", "Old Value", "New Value", "Severity", "Status", "Impacted Dashboards", "Detected At"];
    const rows = filteredChanges.map(change => [
      change.sourceSystem,
      change.tableName,
      changeTypeLabels[change.changeType],
      change.fieldName,
      change.oldValue || "N/A",
      change.newValue || "N/A",
      change.severity,
      change.status,
      change.impactedDashboards,
      new Date(change.detectedAt).toLocaleString()
    ]);
    const csvContent = [headers.join(","), ...rows.map(row => row.map(csvField).join(","))].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `schema-drift-${new Date().toISOString().split("T")[0]}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-screen bg-background p-6 space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-4">
        <div>
          <h1 className="text-3xl font-bold flex items-center gap-3" data-testid="text-page-title">
            <Activity className="h-8 w-8 text-primary" />
            Schema Drift Detection
          </h1>
          <p className="text-muted-foreground mt-1">
            Monitor source systems for schema changes that may impact your migration
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button 
            variant="outline" 
            onClick={handleScanAll}
            disabled={isScanning}
            data-testid="button-scan-all"
          >
            {isScanning ? (
              <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
            ) : (
              <RefreshCw className="h-4 w-4 mr-2" />
            )}
            {isScanning ? "Scanning..." : "Scan All Sources"}
          </Button>
          <Button variant="outline" onClick={handleExport} data-testid="button-export-drift">
            <Download className="h-4 w-4 mr-2" />
            Export
          </Button>
        </div>
      </div>

      {isLoading ? (
        <div className="grid gap-4 md:grid-cols-4">
          {[...Array(4)].map((_, i) => (
            <Card key={i}>
              <CardContent className="p-4">
                <div className="flex items-center gap-3">
                  <Skeleton className="h-10 w-10 rounded-lg" />
                  <div className="space-y-2">
                    <Skeleton className="h-4 w-24" />
                    <Skeleton className="h-6 w-12" />
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-4">
          <Card data-testid="card-new-changes">
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-red-500/10 rounded-lg">
                  <AlertTriangle className="h-5 w-5 text-red-600" />
                </div>
                <div>
                  <p className="text-sm text-muted-foreground">New Changes</p>
                  <p className="text-2xl font-bold text-red-600" data-testid="text-new-count">{newCount}</p>
                </div>
              </div>
            </CardContent>
          </Card>
          <Card data-testid="card-high-severity">
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-orange-500/10 rounded-lg">
                  <Shield className="h-5 w-5 text-orange-600" />
                </div>
                <div>
                  <p className="text-sm text-muted-foreground">High Severity</p>
                  <p className="text-2xl font-bold text-orange-600" data-testid="text-high-severity">{highSeverityCount}</p>
                </div>
              </div>
            </CardContent>
          </Card>
          <Card data-testid="card-sources-monitored">
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-blue-500/10 rounded-lg">
                  <Database className="h-5 w-5 text-blue-600" />
                </div>
                <div>
                  <p className="text-sm text-muted-foreground">Sources Monitored</p>
                  <p className="text-2xl font-bold" data-testid="text-sources-count">{sources.filter(s => s.monitoringEnabled).length}</p>
                </div>
              </div>
            </CardContent>
          </Card>
          <Card data-testid="card-dashboards-impacted">
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-purple-500/10 rounded-lg">
                  <Eye className="h-5 w-5 text-purple-600" />
                </div>
                <div>
                  <p className="text-sm text-muted-foreground">Dashboards Impacted</p>
                  <p className="text-2xl font-bold" data-testid="text-impacted-count">{totalImpacted}</p>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between flex-wrap gap-4">
              <CardTitle className="text-lg">Detected Schema Changes</CardTitle>
              <div className="flex items-center gap-2">
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <Input
                    placeholder="Search changes..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="pl-9 w-48"
                    data-testid="input-search-changes"
                  />
                </div>
                <Select value={severityFilter} onValueChange={setSeverityFilter}>
                  <SelectTrigger className="w-28" data-testid="select-severity-filter">
                    <SelectValue placeholder="Severity" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All</SelectItem>
                    <SelectItem value="critical">Critical</SelectItem>
                    <SelectItem value="high">High</SelectItem>
                    <SelectItem value="medium">Medium</SelectItem>
                    <SelectItem value="low">Low</SelectItem>
                  </SelectContent>
                </Select>
                <Select value={statusFilter} onValueChange={setStatusFilter}>
                  <SelectTrigger className="w-32" data-testid="select-status-filter">
                    <SelectValue placeholder="Status" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Status</SelectItem>
                    <SelectItem value="new">New</SelectItem>
                    <SelectItem value="acknowledged">Acknowledged</SelectItem>
                    <SelectItem value="resolved">Resolved</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {filteredChanges.map((change) => {
                const ChangeIcon = changeTypeIcons[change.changeType];
                return (
                  <div 
                    key={change.id} 
                    className="p-4 border rounded-lg hover-elevate"
                    data-testid={`card-change-${change.id}`}
                  >
                    <div className="flex items-start justify-between gap-4">
                      <div className="flex items-start gap-3">
                        <div className={`p-2 rounded-lg ${
                          change.changeType === "column_added" ? "bg-emerald-500/10" :
                          change.changeType === "column_removed" ? "bg-red-500/10" :
                          "bg-amber-500/10"
                        }`}>
                          <ChangeIcon className={`h-4 w-4 ${
                            change.changeType === "column_added" ? "text-emerald-600" :
                            change.changeType === "column_removed" ? "text-red-600" :
                            "text-amber-600"
                          }`} />
                        </div>
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-medium">{change.sourceSystem}</span>
                            <span className="text-muted-foreground">→</span>
                            <span className="font-mono text-sm">{change.tableName}.{change.fieldName}</span>
                          </div>
                          <p className="text-sm text-muted-foreground mt-1">
                            {changeTypeLabels[change.changeType]}: 
                            {change.oldValue && <span className="line-through mx-1">{change.oldValue}</span>}
                            {change.newValue && <span className="text-foreground ml-1">{change.newValue}</span>}
                          </p>
                          <div className="flex items-center gap-3 mt-2 text-xs text-muted-foreground">
                            <span className="flex items-center gap-1">
                              <Clock className="h-3 w-3" />
                              {new Date(change.detectedAt).toLocaleString()}
                            </span>
                            <span className="flex items-center gap-1">
                              <Eye className="h-3 w-3" />
                              {change.impactedDashboards} dashboards
                            </span>
                          </div>
                        </div>
                      </div>
                      <div className="flex flex-col items-end gap-2">
                        <Badge className={severityColors[change.severity]}>
                          {change.severity}
                        </Badge>
                        <Badge className={statusColors[change.status]}>
                          {change.status}
                        </Badge>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-lg flex items-center gap-2">
              <Database className="h-5 w-5" />
              Monitored Sources
            </CardTitle>
            <CardDescription>
              Configure which sources to monitor for schema changes
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-4">
              {sources.map((source) => (
                <div 
                  key={source.id} 
                  className="p-3 border rounded-lg"
                  data-testid={`source-${source.id}`}
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-sm">{source.name}</span>
                        <Badge className={sourceStatusColors[source.status]} variant="outline">
                          {source.status}
                        </Badge>
                      </div>
                      <p className="text-xs text-muted-foreground mt-1">
                        {source.type} • {source.schemaVersion}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Last scanned: {new Date(source.lastScanned).toLocaleDateString()}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Switch 
                        checked={source.monitoringEnabled} 
                        data-testid={`switch-monitor-${source.id}`}
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
