import { useState, useMemo } from "react";
import { useMutation } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import type { WorkspaceSuggestResult, WorkspaceSuggestStreamInput, WorkspaceSuggestAppInput } from "@shared/analytics";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Progress } from "@/components/ui/progress";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { useDemoMode } from "@/contexts/DemoModeContext";
import { useToast } from "@/hooks/use-toast";
import {
  Map,
  ArrowRight,
  Plus,
  Trash2,
  Download,
  AlertTriangle,
  CheckCircle,
  Settings,
  Shield,
  Users,
  Folder,
  FileText,
  LayoutGrid,
  Zap,
  Crown,
  Lock,
  Eye,
  Edit,
  RefreshCw,
  Database,
  Clock,
  Sparkles,
  Building2,
  Tag,
  AlertCircle,
  Info,
  GripVertical,
  UserCheck,
  ShieldAlert,
  Link2,
  Unlink,
  FileJson,
  FileSpreadsheet,
  Search,
} from "lucide-react";
import { csvField } from "@shared/csv";

interface QlikApp {
  id: string;
  name: string;
  streamId: string;
  streamName: string;
  owner: string;
  users: number;
  lastModified: string;
  complexity: "low" | "medium" | "high";
  dataSensitivity: "public" | "internal" | "confidential" | "highly-confidential";
  refreshFrequency: "realtime" | "hourly" | "daily" | "weekly";
  dataSize: string;
  dependencies: string[];
  rlsRules: RLSRule[];
}

interface RLSRule {
  id: string;
  roleName: string;
  filterExpression: string;
  userCount: number;
}

interface QlikStream {
  id: string;
  name: string;
  department: string;
  userCount: number;
  securityRules: string[];
}

interface PowerBIWorkspace {
  id: string;
  name: string;
  capacityType: "premium" | "ppu" | "shared";
  sensitivityLabel: "public" | "internal" | "confidential" | "highly-confidential";
  apps: string[];
  accessRoles: AccessRoleMapping[];
  datasetSharingEnabled: boolean;
  rlsEnabled: boolean;
}

interface AccessRoleMapping {
  qlikRole: string;
  powerBIRole: "Admin" | "Member" | "Contributor" | "Viewer";
  userCount: number;
}

interface ValidationIssue {
  id: string;
  type: "circular-dependency" | "orphaned-app" | "over-privileged";
  severity: "critical" | "warning" | "info";
  appId?: string;
  appName?: string;
  workspaceId?: string;
  message: string;
  recommendation: string;
}

const sampleStreams: QlikStream[] = [
  {
    id: "stream-1",
    name: "Finance Analytics",
    department: "Finance",
    userCount: 85,
    securityRules: ["Finance Team", "Executives", "Auditors"],
  },
  {
    id: "stream-2",
    name: "Clinical Operations",
    department: "Clinical",
    userCount: 150,
    securityRules: ["Clinical Staff", "Nurses", "Physicians"],
  },
  {
    id: "stream-3",
    name: "HR Analytics",
    department: "Human Resources",
    userCount: 30,
    securityRules: ["HR Team", "HR Directors", "Payroll"],
  },
];

const sampleApps: QlikApp[] = [
  {
    id: "app-1",
    name: "Revenue Dashboard",
    streamId: "stream-1",
    streamName: "Finance Analytics",
    owner: "John Smith",
    users: 45,
    lastModified: "2024-01-15",
    complexity: "high",
    dataSensitivity: "confidential",
    refreshFrequency: "daily",
    dataSize: "2.5 GB",
    dependencies: ["app-2"],
    rlsRules: [
      { id: "rls-1", roleName: "Regional Managers", filterExpression: "[Region] = USERPROPERTY('Region')", userCount: 12 },
      { id: "rls-2", roleName: "Executives", filterExpression: "1=1", userCount: 5 },
    ],
  },
  {
    id: "app-2",
    name: "Cost Analysis",
    streamId: "stream-1",
    streamName: "Finance Analytics",
    owner: "Sarah Johnson",
    users: 28,
    lastModified: "2024-01-12",
    complexity: "medium",
    dataSensitivity: "confidential",
    refreshFrequency: "weekly",
    dataSize: "1.2 GB",
    dependencies: [],
    rlsRules: [
      { id: "rls-3", roleName: "Cost Center Managers", filterExpression: "[CostCenter] = USERPROPERTY('CostCenter')", userCount: 18 },
    ],
  },
  {
    id: "app-3",
    name: "Budget Tracker",
    streamId: "stream-1",
    streamName: "Finance Analytics",
    owner: "Michael Chen",
    users: 62,
    lastModified: "2024-01-18",
    complexity: "low",
    dataSensitivity: "internal",
    refreshFrequency: "daily",
    dataSize: "800 MB",
    dependencies: ["app-1"],
    rlsRules: [],
  },
  {
    id: "app-4",
    name: "Patient Care Metrics",
    streamId: "stream-2",
    streamName: "Clinical Operations",
    owner: "Dr. Emily White",
    users: 120,
    lastModified: "2024-01-20",
    complexity: "high",
    dataSensitivity: "highly-confidential",
    refreshFrequency: "hourly",
    dataSize: "5.1 GB",
    dependencies: ["app-5"],
    rlsRules: [
      { id: "rls-4", roleName: "Department Heads", filterExpression: "[Department] = USERPROPERTY('Department')", userCount: 8 },
      { id: "rls-5", roleName: "Nurses", filterExpression: "[Unit] = USERPROPERTY('Unit')", userCount: 45 },
    ],
  },
  {
    id: "app-5",
    name: "Clinical Quality Dashboard",
    streamId: "stream-2",
    streamName: "Clinical Operations",
    owner: "Dr. James Wilson",
    users: 75,
    lastModified: "2024-01-19",
    complexity: "medium",
    dataSensitivity: "highly-confidential",
    refreshFrequency: "daily",
    dataSize: "3.2 GB",
    dependencies: [],
    rlsRules: [
      { id: "rls-6", roleName: "Quality Officers", filterExpression: "[Facility] = USERPROPERTY('Facility')", userCount: 10 },
    ],
  },
  {
    id: "app-6",
    name: "Medication Tracking",
    streamId: "stream-2",
    streamName: "Clinical Operations",
    owner: "Dr. Lisa Park",
    users: 95,
    lastModified: "2024-01-17",
    complexity: "high",
    dataSensitivity: "highly-confidential",
    refreshFrequency: "realtime",
    dataSize: "1.8 GB",
    dependencies: ["app-4"],
    rlsRules: [
      { id: "rls-7", roleName: "Pharmacists", filterExpression: "[PharmacyID] = USERPROPERTY('PharmacyID')", userCount: 20 },
    ],
  },
  {
    id: "app-7",
    name: "Employee Dashboard",
    streamId: "stream-3",
    streamName: "HR Analytics",
    owner: "Amanda Roberts",
    users: 25,
    lastModified: "2024-01-14",
    complexity: "medium",
    dataSensitivity: "confidential",
    refreshFrequency: "daily",
    dataSize: "1.8 GB",
    dependencies: [],
    rlsRules: [
      { id: "rls-8", roleName: "HR Managers", filterExpression: "[Department] = USERPROPERTY('HRDepartment')", userCount: 6 },
    ],
  },
  {
    id: "app-8",
    name: "Recruiting Metrics",
    streamId: "stream-3",
    streamName: "HR Analytics",
    owner: "David Kim",
    users: 18,
    lastModified: "2024-01-16",
    complexity: "low",
    dataSensitivity: "internal",
    refreshFrequency: "weekly",
    dataSize: "400 MB",
    dependencies: ["app-7"],
    rlsRules: [],
  },
  {
    id: "app-9",
    name: "Compensation Analysis",
    streamId: "stream-3",
    streamName: "HR Analytics",
    owner: "Jennifer Lee",
    users: 12,
    lastModified: "2024-01-13",
    complexity: "high",
    dataSensitivity: "highly-confidential",
    refreshFrequency: "weekly",
    dataSize: "600 MB",
    dependencies: ["app-7"],
    rlsRules: [
      { id: "rls-9", roleName: "Compensation Analysts", filterExpression: "[PayGrade] >= USERPROPERTY('MinGrade')", userCount: 4 },
      { id: "rls-10", roleName: "HR Directors", filterExpression: "1=1", userCount: 3 },
    ],
  },
  {
    id: "app-10",
    name: "Benefits Enrollment",
    streamId: "stream-3",
    streamName: "HR Analytics",
    owner: "Amanda Roberts",
    users: 200,
    lastModified: "2024-01-11",
    complexity: "medium",
    dataSensitivity: "confidential",
    refreshFrequency: "daily",
    dataSize: "1.2 GB",
    dependencies: [],
    rlsRules: [
      { id: "rls-11", roleName: "Employees", filterExpression: "[EmployeeID] = USERPROPERTY('EmployeeID')", userCount: 180 },
    ],
  },
];

const sensitivityLabels = [
  { id: "public", name: "Public", color: "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400" },
  { id: "internal", name: "Internal", color: "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400" },
  { id: "confidential", name: "Confidential", color: "bg-yellow-100 text-yellow-700 dark:bg-yellow-900/30 dark:text-yellow-400" },
  { id: "highly-confidential", name: "Highly Confidential", color: "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400" },
];

const namingConventions = [
  { id: "dept", name: "Department-Based", pattern: "[Department]_[Purpose]", example: "Finance_Analytics" },
  { id: "project", name: "Project-Based", pattern: "[Project]_[Environment]", example: "RevOps_Production" },
  { id: "team", name: "Team-Based", pattern: "[Team]_[Function]", example: "ClinicalTeam_Operations" },
];

function getComplexityBadge(complexity: "low" | "medium" | "high") {
  switch (complexity) {
    case "low": return { color: "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400", label: "Low" };
    case "medium": return { color: "bg-yellow-100 text-yellow-700 dark:bg-yellow-900/30 dark:text-yellow-400", label: "Medium" };
    case "high": return { color: "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400", label: "High" };
  }
}

function getSensitivityBadge(sensitivity: string) {
  const label = sensitivityLabels.find(sl => sl.id === sensitivity);
  return label || { color: "bg-gray-100 text-gray-700", name: sensitivity };
}

function getCapacityBadge(capacity: "premium" | "ppu" | "shared") {
  switch (capacity) {
    case "premium": return { color: "bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-400", icon: Crown, label: "Premium" };
    case "ppu": return { color: "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400", icon: Zap, label: "PPU" };
    case "shared": return { color: "bg-gray-100 text-gray-700 dark:bg-gray-900/30 dark:text-gray-400", icon: Users, label: "Shared" };
  }
}

function detectCircularDependencies(apps: QlikApp[]): string[][] {
  const cycles: string[][] = [];
  const visited = new Set<string>();
  const recursionStack = new Set<string>();

  function dfs(appId: string, path: string[]): boolean {
    visited.add(appId);
    recursionStack.add(appId);

    const app = apps.find(a => a.id === appId);
    if (!app) return false;

    for (const depId of app.dependencies) {
      if (!visited.has(depId)) {
        if (dfs(depId, [...path, depId])) return true;
      } else if (recursionStack.has(depId)) {
        cycles.push([...path, depId]);
        return true;
      }
    }

    recursionStack.delete(appId);
    return false;
  }

  for (const app of apps) {
    if (!visited.has(app.id)) {
      dfs(app.id, [app.id]);
    }
  }

  return cycles;
}

export default function WorkspaceDeploymentPlanner() {
  const { isDemoMode } = useDemoMode();
  const { toast } = useToast();
  const [searchQuery, setSearchQuery] = useState("");
  const [workspaces, setWorkspaces] = useState<PowerBIWorkspace[]>([]);
  const [showCreateDialog, setShowCreateDialog] = useState(false);
  const [draggedApp, setDraggedApp] = useState<QlikApp | null>(null);
  const [selectedWorkspace, setSelectedWorkspace] = useState<PowerBIWorkspace | null>(null);

  const [newWorkspace, setNewWorkspace] = useState({
    name: "",
    capacityType: "shared" as "premium" | "ppu" | "shared",
    sensitivityLabel: "internal" as "public" | "internal" | "confidential" | "highly-confidential",
    datasetSharingEnabled: false,
    rlsEnabled: true,
  });

  const apps = sampleApps;
  const streams = sampleStreams;

  const filteredApps = apps.filter(app =>
    app.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
    app.owner.toLowerCase().includes(searchQuery.toLowerCase()) ||
    app.streamName.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const assignedAppIds = useMemo(() => {
    return new Set(workspaces.flatMap(ws => ws.apps));
  }, [workspaces]);

  const orphanedApps = apps.filter(app => !assignedAppIds.has(app.id));

  const validationIssues = useMemo(() => {
    const issues: ValidationIssue[] = [];

    const cycles = detectCircularDependencies(apps);
    cycles.forEach((cycle, idx) => {
      const appNames = cycle.map(id => apps.find(a => a.id === id)?.name || id);
      issues.push({
        id: `circular-${idx}`,
        type: "circular-dependency",
        severity: "critical",
        message: `Circular dependency detected: ${appNames.join(" → ")}`,
        recommendation: "Break the circular dependency by removing one of the relationships before migration.",
      });
    });

    orphanedApps.forEach(app => {
      issues.push({
        id: `orphaned-${app.id}`,
        type: "orphaned-app",
        severity: "warning",
        appId: app.id,
        appName: app.name,
        message: `App "${app.name}" is not assigned to any workspace`,
        recommendation: "Assign this app to a Power BI workspace or mark it for retirement.",
      });
    });

    workspaces.forEach(ws => {
      const adminCount = ws.accessRoles.filter(r => r.powerBIRole === "Admin").reduce((acc, r) => acc + r.userCount, 0);
      const totalUsers = ws.accessRoles.reduce((acc, r) => acc + r.userCount, 0);
      if (adminCount > totalUsers * 0.3 && adminCount > 5) {
        issues.push({
          id: `overprivileged-${ws.id}`,
          type: "over-privileged",
          severity: "warning",
          workspaceId: ws.id,
          message: `Workspace "${ws.name}" has ${adminCount} admins (${Math.round(adminCount / totalUsers * 100)}% of users)`,
          recommendation: "Review admin assignments. Consider demoting some users to Member or Contributor roles.",
        });
      }
    });

    return issues;
  }, [apps, orphanedApps, workspaces]);

  const handleCreateWorkspace = () => {
    const workspace: PowerBIWorkspace = {
      id: `ws-${Date.now()}`,
      name: newWorkspace.name,
      capacityType: newWorkspace.capacityType,
      sensitivityLabel: newWorkspace.sensitivityLabel,
      apps: [],
      accessRoles: [],
      datasetSharingEnabled: newWorkspace.datasetSharingEnabled,
      rlsEnabled: newWorkspace.rlsEnabled,
    };
    setWorkspaces([...workspaces, workspace]);
    setShowCreateDialog(false);
    setNewWorkspace({
      name: "",
      capacityType: "shared",
      sensitivityLabel: "internal",
      datasetSharingEnabled: false,
      rlsEnabled: true,
    });
    toast({ title: "Workspace created successfully" });
  };

  const handleDeleteWorkspace = (id: string) => {
    setWorkspaces(workspaces.filter(ws => ws.id !== id));
    if (selectedWorkspace?.id === id) {
      setSelectedWorkspace(null);
    }
    toast({ title: "Workspace deleted" });
  };

  const handleDragStart = (app: QlikApp) => {
    setDraggedApp(app);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
  };

  const handleDropOnWorkspace = (workspaceId: string) => {
    if (!draggedApp) return;

    setWorkspaces(prev => prev.map(ws => {
      if (ws.id === workspaceId) {
        if (ws.apps.includes(draggedApp.id)) return ws;
        return { ...ws, apps: [...ws.apps, draggedApp.id] };
      }
      return { ...ws, apps: ws.apps.filter(id => id !== draggedApp.id) };
    }));
    setDraggedApp(null);
    toast({ title: `"${draggedApp.name}" assigned to workspace` });
  };

  const handleRemoveAppFromWorkspace = (workspaceId: string, appId: string) => {
    setWorkspaces(prev => prev.map(ws => {
      if (ws.id === workspaceId) {
        return { ...ws, apps: ws.apps.filter(id => id !== appId) };
      }
      return ws;
    }));
  };

  const handleAssignAppToWorkspace = (appId: string, workspaceId: string) => {
    if (!workspaceId) {
      setWorkspaces(prev => prev.map(ws => ({
        ...ws,
        apps: ws.apps.filter(id => id !== appId)
      })));
      return;
    }

    setWorkspaces(prev => prev.map(ws => {
      if (ws.id === workspaceId) {
        if (ws.apps.includes(appId)) return ws;
        return { ...ws, apps: [...ws.apps, appId] };
      }
      return { ...ws, apps: ws.apps.filter(id => id !== appId) };
    }));
  };

  const handleUpdateAccessRoles = (workspaceId: string, streamId: string) => {
    const stream = streams.find(s => s.id === streamId);
    if (!stream) return;

    const roles: AccessRoleMapping[] = stream.securityRules.map((rule, idx) => ({
      qlikRole: rule,
      powerBIRole: idx === 0 ? "Admin" : idx === 1 ? "Member" : "Viewer",
      userCount: Math.floor(stream.userCount / stream.securityRules.length),
    }));

    setWorkspaces(prev => prev.map(ws => {
      if (ws.id === workspaceId) {
        return { ...ws, accessRoles: roles };
      }
      return ws;
    }));
  };

  const suggestMutation = useMutation({
    mutationFn: async (payload: { streams: WorkspaceSuggestStreamInput[]; apps: WorkspaceSuggestAppInput[] }): Promise<WorkspaceSuggestResult> => {
      const res = await apiRequest("POST", "/api/analytics/workspace-suggest", payload);
      return (await res.json()) as WorkspaceSuggestResult;
    },
    onSuccess: (data) => {
      const mapped: PowerBIWorkspace[] = data.workspaces.map((w) => ({
        id: w.id,
        name: w.name,
        capacityType: w.capacityType,
        sensitivityLabel: w.sensitivityLabel,
        apps: w.appIds,
        accessRoles: w.accessRoles,
        datasetSharingEnabled: w.datasetSharingEnabled,
        rlsEnabled: w.rlsEnabled,
      }));
      setWorkspaces(mapped);
      const crit = data.summary.criticalIssues;
      const warn = data.summary.warningIssues;
      toast({
        title: "Workspaces auto-generated based on streams",
        description: `${data.summary.totalWorkspaces} workspaces · ${data.summary.premiumCount} Premium · ${crit} critical / ${warn} warnings`,
        variant: crit > 0 ? "destructive" : "default",
      });
    },
    onError: () => toast({ title: "Suggestion failed", description: "Server error generating workspace plan", variant: "destructive" }),
  });

  const handleSuggestWorkspaces = () => {
    suggestMutation.mutate({
      streams: streams.map((s) => ({
        id: s.id,
        name: s.name,
        department: s.department,
        userCount: s.userCount,
        securityRules: s.securityRules,
      })),
      apps: apps.map((a) => ({
        id: a.id,
        name: a.name,
        streamId: a.streamId,
        dataSensitivity: a.dataSensitivity,
        refreshFrequency: a.refreshFrequency,
        complexity: a.complexity,
        dependencies: a.dependencies,
        rlsRuleCount: a.rlsRules?.length ?? 0,
      })),
    });
  };

  const handleExportJSON = () => {
    const exportData = {
      generatedAt: new Date().toISOString(),
      summary: {
        totalWorkspaces: workspaces.length,
        totalApps: assignedAppIds.size,
        orphanedApps: orphanedApps.length,
        validationIssues: validationIssues.length,
      },
      workspaces: workspaces.map(ws => ({
        name: ws.name,
        capacity: ws.capacityType,
        sensitivityLabel: ws.sensitivityLabel,
        datasetSharing: ws.datasetSharingEnabled,
        rlsEnabled: ws.rlsEnabled,
        apps: ws.apps.map(appId => {
          const app = apps.find(a => a.id === appId);
          return app ? {
            name: app.name,
            owner: app.owner,
            sensitivity: app.dataSensitivity,
            rlsRules: app.rlsRules.map(r => r.roleName),
          } : null;
        }).filter(Boolean),
        accessRoles: ws.accessRoles,
      })),
      validationIssues: validationIssues.map(v => ({
        type: v.type,
        severity: v.severity,
        message: v.message,
        recommendation: v.recommendation,
      })),
    };

    const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `workspace-deployment-plan-${new Date().toISOString().split("T")[0]}.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast({ title: "Deployment plan exported as JSON" });
  };

  const handleExportCSV = () => {
    const headers = ["Workspace", "App Name", "Owner", "Stream", "Sensitivity", "Capacity", "RLS Enabled", "Power BI Role Mappings"];
    const rows: string[][] = [];

    workspaces.forEach(ws => {
      ws.apps.forEach(appId => {
        const app = apps.find(a => a.id === appId);
        if (app) {
          rows.push([
            ws.name,
            app.name,
            app.owner,
            app.streamName,
            app.dataSensitivity,
            ws.capacityType,
            ws.rlsEnabled ? "Yes" : "No",
            ws.accessRoles.map(r => `${r.qlikRole}:${r.powerBIRole}`).join("; "),
          ]);
        }
      });
    });

    const csvContent = [headers.join(","), ...rows.map(r => r.map(csvField).join(","))].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `workspace-deployment-plan-${new Date().toISOString().split("T")[0]}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast({ title: "Deployment plan exported as CSV" });
  };

  const stats = {
    totalStreams: streams.length,
    totalApps: apps.length,
    assignedApps: assignedAppIds.size,
    workspaces: workspaces.length,
    criticalIssues: validationIssues.filter(v => v.severity === "critical").length,
    warnings: validationIssues.filter(v => v.severity === "warning").length,
  };

  if (!isDemoMode) {
    return (
      <div className="p-6">
        <Card className="max-w-2xl mx-auto">
          <CardHeader className="text-center">
            <div className="mx-auto w-16 h-16 bg-primary/10 rounded-full flex items-center justify-center mb-4">
              <Map className="w-8 h-8 text-primary" />
            </div>
            <CardTitle>Workspace Deployment Planner</CardTitle>
            <CardDescription>
              Enable Demo Mode to plan and map Qlik streams/apps to Power BI workspaces with governance rules.
            </CardDescription>
          </CardHeader>
          <CardContent className="text-center">
            <p className="text-sm text-muted-foreground mb-4">
              Create deployment plans with workspace mappings, access controls, RLS configurations, 
              and validation checks for circular dependencies and orphaned apps.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-4">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-primary/10 rounded-lg">
            <Map className="w-6 h-6 text-primary" />
          </div>
          <div>
            <h1 className="text-2xl font-bold" data-testid="text-page-title">Workspace Deployment Planner</h1>
            <p className="text-muted-foreground">Map Qlik apps to Power BI workspaces with governance rules</p>
          </div>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <Button variant="outline" onClick={handleSuggestWorkspaces} data-testid="button-auto-suggest">
            <Sparkles className="w-4 h-4 mr-2" />
            Auto-Suggest
          </Button>
          <Dialog open={showCreateDialog} onOpenChange={setShowCreateDialog}>
            <DialogTrigger asChild>
              <Button data-testid="button-create-workspace">
                <Plus className="w-4 h-4 mr-2" />
                Create Workspace
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Create Power BI Workspace</DialogTitle>
              </DialogHeader>
              <div className="space-y-4 pt-4">
                <div>
                  <Label>Workspace Name</Label>
                  <Input
                    data-testid="input-workspace-name"
                    value={newWorkspace.name}
                    onChange={(e) => setNewWorkspace({ ...newWorkspace, name: e.target.value })}
                    placeholder="Enter workspace name"
                  />
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <Label>Capacity Type</Label>
                    <Select
                      value={newWorkspace.capacityType}
                      onValueChange={(val) => setNewWorkspace({ ...newWorkspace, capacityType: val as typeof newWorkspace.capacityType })}
                    >
                      <SelectTrigger data-testid="select-capacity-type">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="premium">Premium</SelectItem>
                        <SelectItem value="ppu">Premium Per User</SelectItem>
                        <SelectItem value="shared">Shared</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label>Sensitivity Label</Label>
                    <Select
                      value={newWorkspace.sensitivityLabel}
                      onValueChange={(val) => setNewWorkspace({ ...newWorkspace, sensitivityLabel: val as typeof newWorkspace.sensitivityLabel })}
                    >
                      <SelectTrigger data-testid="select-sensitivity-label">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {sensitivityLabels.map((sl) => (
                          <SelectItem key={sl.id} value={sl.id}>
                            {sl.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <Label>Enable Dataset Sharing</Label>
                    <Switch
                      checked={newWorkspace.datasetSharingEnabled}
                      onCheckedChange={(checked) => setNewWorkspace({ ...newWorkspace, datasetSharingEnabled: checked })}
                      data-testid="switch-dataset-sharing"
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <Label>Enable Row-Level Security</Label>
                    <Switch
                      checked={newWorkspace.rlsEnabled}
                      onCheckedChange={(checked) => setNewWorkspace({ ...newWorkspace, rlsEnabled: checked })}
                      data-testid="switch-rls"
                    />
                  </div>
                </div>
                <Button
                  className="w-full"
                  onClick={handleCreateWorkspace}
                  disabled={!newWorkspace.name}
                  data-testid="button-confirm-create"
                >
                  Create Workspace
                </Button>
              </div>
            </DialogContent>
          </Dialog>
          <Button variant="outline" onClick={handleExportJSON} disabled={workspaces.length === 0} data-testid="button-export-json">
            <FileJson className="w-4 h-4 mr-2" />
            Export JSON
          </Button>
          <Button variant="outline" onClick={handleExportCSV} disabled={workspaces.length === 0} data-testid="button-export-csv">
            <FileSpreadsheet className="w-4 h-4 mr-2" />
            Export CSV
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-blue-500/10 rounded-lg">
                <Folder className="w-5 h-5 text-blue-500" />
              </div>
              <div>
                <p className="text-2xl font-bold" data-testid="text-total-streams">{stats.totalStreams}</p>
                <p className="text-xs text-muted-foreground">Streams</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-green-500/10 rounded-lg">
                <FileText className="w-5 h-5 text-green-500" />
              </div>
              <div>
                <p className="text-2xl font-bold" data-testid="text-total-apps">{stats.totalApps}</p>
                <p className="text-xs text-muted-foreground">Qlik Apps</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-purple-500/10 rounded-lg">
                <LayoutGrid className="w-5 h-5 text-purple-500" />
              </div>
              <div>
                <p className="text-2xl font-bold" data-testid="text-workspaces">{stats.workspaces}</p>
                <p className="text-xs text-muted-foreground">Workspaces</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-teal-500/10 rounded-lg">
                <CheckCircle className="w-5 h-5 text-teal-500" />
              </div>
              <div>
                <p className="text-2xl font-bold" data-testid="text-assigned-apps">{stats.assignedApps}</p>
                <p className="text-xs text-muted-foreground">Assigned</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-red-500/10 rounded-lg">
                <AlertCircle className="w-5 h-5 text-red-500" />
              </div>
              <div>
                <p className="text-2xl font-bold" data-testid="text-critical-issues">{stats.criticalIssues}</p>
                <p className="text-xs text-muted-foreground">Critical</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-yellow-500/10 rounded-lg">
                <AlertTriangle className="w-5 h-5 text-yellow-500" />
              </div>
              <div>
                <p className="text-2xl font-bold" data-testid="text-warnings">{stats.warnings}</p>
                <p className="text-xs text-muted-foreground">Warnings</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <Tabs defaultValue="inventory" className="space-y-4">
        <TabsList className="flex-wrap">
          <TabsTrigger value="inventory" data-testid="tab-inventory">
            <Database className="w-4 h-4 mr-2" />
            App Inventory
          </TabsTrigger>
          <TabsTrigger value="workspaces" data-testid="tab-workspaces">
            <LayoutGrid className="w-4 h-4 mr-2" />
            Workspaces
          </TabsTrigger>
          <TabsTrigger value="governance" data-testid="tab-governance">
            <Shield className="w-4 h-4 mr-2" />
            Governance
          </TabsTrigger>
          <TabsTrigger value="validation" data-testid="tab-validation">
            <AlertTriangle className="w-4 h-4 mr-2" />
            Validation ({validationIssues.length})
          </TabsTrigger>
        </TabsList>

        <TabsContent value="inventory" className="space-y-4">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <Database className="w-5 h-5" />
                    Qlik Apps Inventory
                  </CardTitle>
                  <CardDescription>Drag apps to workspaces or use dropdowns to assign</CardDescription>
                </div>
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <Input
                    placeholder="Search apps..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="pl-9 w-[200px]"
                    data-testid="input-search-apps"
                  />
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-8"></TableHead>
                    <TableHead>App Name</TableHead>
                    <TableHead>Stream</TableHead>
                    <TableHead>Owner</TableHead>
                    <TableHead>Users</TableHead>
                    <TableHead>Last Modified</TableHead>
                    <TableHead>Sensitivity</TableHead>
                    <TableHead>Assign To</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredApps.map((app) => {
                    const sensitivity = getSensitivityBadge(app.dataSensitivity);
                    const currentWorkspace = workspaces.find(ws => ws.apps.includes(app.id));
                    return (
                      <TableRow
                        key={app.id}
                        draggable
                        onDragStart={() => handleDragStart(app)}
                        className="cursor-grab active:cursor-grabbing"
                        data-testid={`row-app-${app.id}`}
                      >
                        <TableCell>
                          <GripVertical className="w-4 h-4 text-muted-foreground" />
                        </TableCell>
                        <TableCell className="font-medium">{app.name}</TableCell>
                        <TableCell>
                          <Badge variant="outline">{app.streamName}</Badge>
                        </TableCell>
                        <TableCell>{app.owner}</TableCell>
                        <TableCell>{app.users}</TableCell>
                        <TableCell>{app.lastModified}</TableCell>
                        <TableCell>
                          <Badge className={sensitivity.color}>{sensitivity.name}</Badge>
                        </TableCell>
                        <TableCell>
                          <Select
                            value={currentWorkspace?.id || ""}
                            onValueChange={(val) => handleAssignAppToWorkspace(app.id, val)}
                          >
                            <SelectTrigger className="w-[180px]" data-testid={`select-workspace-${app.id}`}>
                              <SelectValue placeholder="Select workspace" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="">Unassigned</SelectItem>
                              {workspaces.map((ws) => (
                                <SelectItem key={ws.id} value={ws.id}>
                                  {ws.name}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="workspaces" className="space-y-4">
          {workspaces.length === 0 ? (
            <Card>
              <CardContent className="py-12 text-center">
                <LayoutGrid className="w-12 h-12 text-muted-foreground mx-auto mb-4" />
                <h3 className="text-lg font-semibold mb-2">No Workspaces Created</h3>
                <p className="text-muted-foreground mb-4">
                  Create workspaces manually or use Auto-Suggest to generate based on streams.
                </p>
                <div className="flex justify-center gap-2">
                  <Button variant="outline" onClick={handleSuggestWorkspaces} data-testid="button-suggest-workspaces">
                    <Sparkles className="w-4 h-4 mr-2" />
                    Auto-Suggest
                  </Button>
                  <Button onClick={() => setShowCreateDialog(true)} data-testid="button-create-first-workspace">
                    <Plus className="w-4 h-4 mr-2" />
                    Create Workspace
                  </Button>
                </div>
              </CardContent>
            </Card>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-4">
              {workspaces.map((ws) => {
                const capacityBadge = getCapacityBadge(ws.capacityType);
                const CapacityIcon = capacityBadge.icon;
                const sensitivityLabel = sensitivityLabels.find(sl => sl.id === ws.sensitivityLabel);
                const wsApps = apps.filter(a => ws.apps.includes(a.id));
                const totalUsers = wsApps.reduce((acc, a) => acc + a.users, 0);

                return (
                  <Card
                    key={ws.id}
                    className={`transition-all ${draggedApp ? "border-dashed border-2 border-primary/50" : ""}`}
                    onDragOver={handleDragOver}
                    onDrop={() => handleDropOnWorkspace(ws.id)}
                    data-testid={`card-workspace-${ws.id}`}
                  >
                    <CardHeader className="pb-2">
                      <div className="flex items-center justify-between">
                        <CardTitle className="text-base flex items-center gap-2">
                          <LayoutGrid className="w-4 h-4" />
                          {ws.name}
                        </CardTitle>
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => handleDeleteWorkspace(ws.id)}
                          data-testid={`button-delete-workspace-${ws.id}`}
                        >
                          <Trash2 className="w-4 h-4 text-destructive" />
                        </Button>
                      </div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <Badge className={capacityBadge.color}>
                          <CapacityIcon className="w-3 h-3 mr-1" />
                          {capacityBadge.label}
                        </Badge>
                        {sensitivityLabel && (
                          <Badge className={sensitivityLabel.color}>
                            <Lock className="w-3 h-3 mr-1" />
                            {sensitivityLabel.name}
                          </Badge>
                        )}
                        {ws.rlsEnabled && (
                          <Badge variant="outline">
                            <Shield className="w-3 h-3 mr-1" />
                            RLS
                          </Badge>
                        )}
                        {ws.datasetSharingEnabled && (
                          <Badge variant="outline">
                            <Link2 className="w-3 h-3 mr-1" />
                            Sharing
                          </Badge>
                        )}
                      </div>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      <div className="grid grid-cols-2 gap-2 text-sm">
                        <div className="flex items-center gap-2">
                          <FileText className="w-4 h-4 text-muted-foreground" />
                          <span>{ws.apps.length} apps</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <Users className="w-4 h-4 text-muted-foreground" />
                          <span>{totalUsers} users</span>
                        </div>
                      </div>

                      {wsApps.length > 0 ? (
                        <div className="space-y-1 max-h-[150px] overflow-y-auto">
                          {wsApps.map((app) => (
                            <div
                              key={app.id}
                              className="flex items-center justify-between p-2 rounded-md bg-muted/50"
                              data-testid={`workspace-app-${app.id}`}
                            >
                              <span className="text-sm truncate">{app.name}</span>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-6 w-6"
                                onClick={() => handleRemoveAppFromWorkspace(ws.id, app.id)}
                                data-testid={`button-remove-app-${app.id}`}
                              >
                                <Unlink className="w-3 h-3" />
                              </Button>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="py-4 text-center text-muted-foreground border-2 border-dashed rounded-lg">
                          <p className="text-sm">Drag apps here</p>
                        </div>
                      )}

                      {ws.accessRoles.length > 0 && (
                        <div className="pt-2 border-t">
                          <p className="text-xs font-medium mb-2">Access Roles</p>
                          <div className="space-y-1">
                            {ws.accessRoles.map((role, idx) => (
                              <div key={idx} className="flex items-center justify-between text-xs">
                                <span className="text-muted-foreground">{role.qlikRole}</span>
                                <Badge variant="outline" className="text-xs">
                                  {role.powerBIRole}
                                </Badge>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </TabsContent>

        <TabsContent value="governance" className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Users className="w-5 h-5" />
                  Workspace Role Mappings
                </CardTitle>
                <CardDescription>Power BI workspace role definitions</CardDescription>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Role</TableHead>
                      <TableHead>Permissions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    <TableRow data-testid="role-admin">
                      <TableCell>
                        <Badge variant="outline">
                          <Crown className="w-3 h-3 mr-1" />
                          Admin
                        </Badge>
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        Full access, manage members, delete workspace
                      </TableCell>
                    </TableRow>
                    <TableRow data-testid="role-member">
                      <TableCell>
                        <Badge variant="outline">
                          <Users className="w-3 h-3 mr-1" />
                          Member
                        </Badge>
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        Create, edit, delete content, share reports
                      </TableCell>
                    </TableRow>
                    <TableRow data-testid="role-contributor">
                      <TableCell>
                        <Badge variant="outline">
                          <Edit className="w-3 h-3 mr-1" />
                          Contributor
                        </Badge>
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        Create and edit content, cannot share
                      </TableCell>
                    </TableRow>
                    <TableRow data-testid="role-viewer">
                      <TableCell>
                        <Badge variant="outline">
                          <Eye className="w-3 h-3 mr-1" />
                          Viewer
                        </Badge>
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        View and interact with content only
                      </TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Lock className="w-5 h-5" />
                  Sensitivity Labels
                </CardTitle>
                <CardDescription>Data protection classifications</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-3">
                  {sensitivityLabels.map((sl) => (
                    <div key={sl.id} className="flex items-center justify-between p-3 border rounded-lg" data-testid={`sensitivity-${sl.id}`}>
                      <div className="flex items-center gap-3">
                        <Lock className="w-4 h-4 text-muted-foreground" />
                        <span className="font-medium">{sl.name}</span>
                      </div>
                      <Badge className={sl.color}>{sl.name}</Badge>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Shield className="w-5 h-5" />
                  Row-Level Security (RLS)
                </CardTitle>
                <CardDescription>RLS rules from Qlik apps to migrate</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-3 max-h-[300px] overflow-y-auto">
                  {apps.filter(a => a.rlsRules.length > 0).map((app) => (
                    <div key={app.id} className="p-3 border rounded-lg" data-testid={`rls-app-${app.id}`}>
                      <div className="flex items-center justify-between mb-2">
                        <span className="font-medium text-sm">{app.name}</span>
                        <Badge variant="outline">{app.rlsRules.length} rules</Badge>
                      </div>
                      <div className="space-y-1">
                        {app.rlsRules.map((rule) => (
                          <div key={rule.id} className="flex items-center justify-between text-xs bg-muted/50 p-2 rounded">
                            <span className="font-mono">{rule.roleName}</span>
                            <span className="text-muted-foreground">{rule.userCount} users</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Link2 className="w-5 h-5" />
                  Dataset Sharing Rules
                </CardTitle>
                <CardDescription>Configure dataset sharing across workspaces</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-4">
                  <div className="p-4 bg-muted/50 rounded-lg">
                    <h4 className="font-medium mb-2">Sharing Guidelines</h4>
                    <ul className="text-sm text-muted-foreground space-y-1">
                      <li className="flex items-start gap-2">
                        <CheckCircle className="w-4 h-4 text-green-500 mt-0.5" />
                        Public/Internal data can be shared across workspaces
                      </li>
                      <li className="flex items-start gap-2">
                        <AlertTriangle className="w-4 h-4 text-yellow-500 mt-0.5" />
                        Confidential data requires approval for sharing
                      </li>
                      <li className="flex items-start gap-2">
                        <AlertCircle className="w-4 h-4 text-red-500 mt-0.5" />
                        Highly Confidential data should not be shared
                      </li>
                    </ul>
                  </div>
                  <div className="space-y-2">
                    {workspaces.map((ws) => (
                      <div key={ws.id} className="flex items-center justify-between p-3 border rounded-lg">
                        <span className="text-sm">{ws.name}</span>
                        <div className="flex items-center gap-2">
                          {ws.datasetSharingEnabled ? (
                            <Badge className="bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400">
                              <Link2 className="w-3 h-3 mr-1" />
                              Sharing Enabled
                            </Badge>
                          ) : (
                            <Badge variant="outline">
                              <Unlink className="w-3 h-3 mr-1" />
                              No Sharing
                            </Badge>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="validation" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <AlertTriangle className="w-5 h-5" />
                Validation Results
              </CardTitle>
              <CardDescription>Review issues before deploying to Power BI</CardDescription>
            </CardHeader>
            <CardContent>
              {validationIssues.length === 0 ? (
                <div className="py-8 text-center">
                  <CheckCircle className="w-12 h-12 text-green-500 mx-auto mb-4" />
                  <h3 className="text-lg font-semibold mb-2">All Validations Passed</h3>
                  <p className="text-muted-foreground">
                    No circular dependencies, orphaned apps, or over-privileged access detected.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {validationIssues.map((issue) => (
                    <div
                      key={issue.id}
                      className={`p-4 rounded-lg border ${
                        issue.severity === "critical"
                          ? "border-red-500 bg-red-50 dark:bg-red-900/20"
                          : issue.severity === "warning"
                          ? "border-yellow-500 bg-yellow-50 dark:bg-yellow-900/20"
                          : "border-blue-500 bg-blue-50 dark:bg-blue-900/20"
                      }`}
                      data-testid={`validation-issue-${issue.id}`}
                    >
                      <div className="flex items-start gap-3">
                        {issue.type === "circular-dependency" && (
                          <RefreshCw className="w-5 h-5 text-red-500 mt-0.5" />
                        )}
                        {issue.type === "orphaned-app" && (
                          <Unlink className="w-5 h-5 text-yellow-500 mt-0.5" />
                        )}
                        {issue.type === "over-privileged" && (
                          <ShieldAlert className="w-5 h-5 text-yellow-500 mt-0.5" />
                        )}
                        <div className="flex-1">
                          <div className="flex items-center gap-2 mb-1">
                            <Badge
                              className={
                                issue.severity === "critical"
                                  ? "bg-red-500 text-white"
                                  : issue.severity === "warning"
                                  ? "bg-yellow-500 text-white"
                                  : "bg-blue-500 text-white"
                              }
                            >
                              {issue.severity}
                            </Badge>
                            <span className="text-sm font-medium capitalize">
                              {issue.type.replace(/-/g, " ")}
                            </span>
                          </div>
                          <p className="text-sm mb-2">{issue.message}</p>
                          <div className="flex items-start gap-2 text-sm text-muted-foreground">
                            <Info className="w-4 h-4 mt-0.5 flex-shrink-0" />
                            <span>{issue.recommendation}</span>
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
