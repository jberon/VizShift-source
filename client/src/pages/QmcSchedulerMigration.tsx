import { useState, useMemo } from "react";
import { useMutation } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import type { QmcSchedulerTranslateResult } from "@shared/analytics";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import {
  Calendar,
  Clock,
  ArrowRight,
  Download,
  RefreshCw,
  AlertTriangle,
  CheckCircle,
  Play,
  Pause,
  RotateCcw,
  Link2,
  GitBranch,
  Zap,
  Users,
  Database,
  Settings,
  Code,
  Copy,
  ChevronRight,
  Filter,
  FileText,
  AlertCircle,
  Info,
  Globe,
  Workflow,
  Bot,
  Cloud,
  Terminal,
  Bell,
} from "lucide-react";
import { csvField } from "@shared/csv";

interface QmcTask {
  id: string;
  name: string;
  appName: string;
  schedule: string;
  cronExpression: string;
  triggerType: "reload" | "external" | "usersync";
  dependencies: string[];
  status: "active" | "disabled" | "failed";
  lastRun: string;
  migrationRecommendation: string;
  migrationTarget: string;
}

interface ScheduleMapping {
  qlikType: string;
  qlikDescription: string;
  powerBiEquivalent: string;
  fabricEquivalent: string;
  notes: string;
}

interface DependencyChain {
  id: string;
  name: string;
  tasks: {
    id: string;
    name: string;
    order: number;
    errorHandling: string;
    retryCount: number;
    retryInterval: number;
  }[];
  pipelineConversion: string;
}

interface AutomationOption {
  id: string;
  name: string;
  description: string;
  useCase: string;
  sampleCode: string;
  complexity: "low" | "medium" | "high";
}

const sampleTasks: QmcTask[] = [
  {
    id: "task-1",
    name: "Sales Data Reload",
    appName: "Sales Analytics",
    schedule: "Daily at 6:00 AM",
    cronExpression: "0 6 * * *",
    triggerType: "reload",
    dependencies: [],
    status: "active",
    lastRun: "2026-01-29 06:00:00",
    migrationRecommendation: "Use Power BI Dataset Scheduled Refresh",
    migrationTarget: "Dataset Refresh",
  },
  {
    id: "task-2",
    name: "Finance ETL Process",
    appName: "Finance Dashboard",
    schedule: "Hourly",
    cronExpression: "0 * * * *",
    triggerType: "reload",
    dependencies: ["task-1"],
    status: "active",
    lastRun: "2026-01-29 10:00:00",
    migrationRecommendation: "Use Dataflow with scheduled refresh for incremental updates",
    migrationTarget: "Dataflow Refresh",
  },
  {
    id: "task-3",
    name: "Data Export Script",
    appName: "Export Manager",
    schedule: "Weekly on Sunday at 2:00 AM",
    cronExpression: "0 2 * * 0",
    triggerType: "external",
    dependencies: [],
    status: "active",
    lastRun: "2026-01-26 02:00:00",
    migrationRecommendation: "Convert to Azure Function with scheduled trigger",
    migrationTarget: "Azure Function",
  },
  {
    id: "task-4",
    name: "Active Directory Sync",
    appName: "Security Manager",
    schedule: "Every 4 hours",
    cronExpression: "0 */4 * * *",
    triggerType: "usersync",
    dependencies: [],
    status: "active",
    lastRun: "2026-01-29 08:00:00",
    migrationRecommendation: "Use Azure AD Connect with Power BI Admin API",
    migrationTarget: "Azure AD Sync",
  },
  {
    id: "task-5",
    name: "Inventory Update Chain",
    appName: "Inventory Analytics",
    schedule: "Daily at 7:00 AM",
    cronExpression: "0 7 * * *",
    triggerType: "reload",
    dependencies: ["task-1", "task-2"],
    status: "disabled",
    lastRun: "2026-01-28 07:00:00",
    migrationRecommendation: "Convert to Data Factory Pipeline for orchestration",
    migrationTarget: "ADF Pipeline",
  },
  {
    id: "task-6",
    name: "HR Data Refresh",
    appName: "HR Reporting",
    schedule: "Daily at 5:00 AM",
    cronExpression: "0 5 * * *",
    triggerType: "reload",
    dependencies: [],
    status: "failed",
    lastRun: "2026-01-29 05:00:00",
    migrationRecommendation: "Use Power BI Dataset Scheduled Refresh with error notifications",
    migrationTarget: "Dataset Refresh",
  },
  {
    id: "task-7",
    name: "External API Data Pull",
    appName: "API Integration",
    schedule: "Every 30 minutes",
    cronExpression: "*/30 * * * *",
    triggerType: "external",
    dependencies: [],
    status: "active",
    lastRun: "2026-01-29 10:30:00",
    migrationRecommendation: "Use Logic Apps with HTTP connector",
    migrationTarget: "Logic Apps",
  },
  {
    id: "task-8",
    name: "User Permissions Sync",
    appName: "Access Control",
    schedule: "Daily at 1:00 AM",
    cronExpression: "0 1 * * *",
    triggerType: "usersync",
    dependencies: ["task-4"],
    status: "active",
    lastRun: "2026-01-29 01:00:00",
    migrationRecommendation: "Use Power BI Admin API with service principal",
    migrationTarget: "Power BI Admin API",
  },
];

const scheduleMappings: ScheduleMapping[] = [
  {
    qlikType: "Reload Task",
    qlikDescription: "Standard app data reload triggered by schedule or event",
    powerBiEquivalent: "Dataset Scheduled Refresh (up to 48x/day Pro, 48x/day Premium)",
    fabricEquivalent: "Dataflow Gen2 Scheduled Refresh / Lakehouse Notebook",
    notes: "Power BI has refresh limits; consider dataflows for frequent updates",
  },
  {
    qlikType: "Chained Tasks",
    qlikDescription: "Sequential task execution based on predecessor completion",
    powerBiEquivalent: "Power Automate Flows with dataset refresh triggers",
    fabricEquivalent: "Data Factory Pipelines with activity dependencies",
    notes: "ADF provides robust orchestration with error handling and retries",
  },
  {
    qlikType: "External Program Task",
    qlikDescription: "Execute external scripts or programs as scheduled jobs",
    powerBiEquivalent: "Azure Functions / Logic Apps",
    fabricEquivalent: "Fabric Notebooks / Azure Functions",
    notes: "Consider Azure Functions for complex logic, Logic Apps for integrations",
  },
  {
    qlikType: "User Directory Connector",
    qlikDescription: "Sync users and groups from directory services",
    powerBiEquivalent: "Azure AD Sync + Power BI Admin API",
    fabricEquivalent: "Azure AD + Fabric Workspace Management API",
    notes: "Native AAD integration replaces most user sync needs",
  },
  {
    qlikType: "Schema Load",
    qlikDescription: "Load and update data schema definitions",
    powerBiEquivalent: "XMLA Endpoint with Tabular Editor / ALM Toolkit",
    fabricEquivalent: "Semantic Model REST APIs",
    notes: "Use deployment pipelines for schema management in production",
  },
];

const dependencyChains: DependencyChain[] = [
  {
    id: "chain-1",
    name: "Sales Analytics Pipeline",
    tasks: [
      { id: "t1", name: "Extract Sales Data", order: 1, errorHandling: "abort", retryCount: 3, retryInterval: 5 },
      { id: "t2", name: "Transform Data", order: 2, errorHandling: "continue", retryCount: 2, retryInterval: 10 },
      { id: "t3", name: "Load to Model", order: 3, errorHandling: "abort", retryCount: 3, retryInterval: 5 },
      { id: "t4", name: "Refresh Dashboard", order: 4, errorHandling: "notify", retryCount: 1, retryInterval: 0 },
    ],
    pipelineConversion: "Azure Data Factory Pipeline with sequential activities",
  },
  {
    id: "chain-2",
    name: "Finance Reporting Chain",
    tasks: [
      { id: "f1", name: "Sync GL Data", order: 1, errorHandling: "abort", retryCount: 3, retryInterval: 10 },
      { id: "f2", name: "Sync AP/AR Data", order: 1, errorHandling: "abort", retryCount: 3, retryInterval: 10 },
      { id: "f3", name: "Consolidate Reports", order: 2, errorHandling: "abort", retryCount: 2, retryInterval: 15 },
    ],
    pipelineConversion: "Parallel execution with Power Automate + Azure Functions",
  },
  {
    id: "chain-3",
    name: "HR Data Refresh Chain",
    tasks: [
      { id: "h1", name: "AD User Sync", order: 1, errorHandling: "abort", retryCount: 5, retryInterval: 2 },
      { id: "h2", name: "Org Structure Update", order: 2, errorHandling: "continue", retryCount: 2, retryInterval: 5 },
      { id: "h3", name: "Permissions Refresh", order: 3, errorHandling: "notify", retryCount: 1, retryInterval: 0 },
    ],
    pipelineConversion: "Azure AD Connect + Power BI Admin API scheduled script",
  },
];

const automationOptions: AutomationOption[] = [
  {
    id: "auto-1",
    name: "Power Automate Dataset Refresh",
    description: "Use Power Automate to trigger Power BI dataset refreshes with custom logic and error handling",
    useCase: "Simple refresh orchestration with email notifications on success/failure",
    complexity: "low",
    sampleCode: `// Power Automate Flow - HTTP Action
{
  "method": "POST",
  "uri": "https://api.powerbi.com/v1.0/myorg/groups/{workspaceId}/datasets/{datasetId}/refreshes",
  "headers": {
    "Authorization": "Bearer @{body('Get_Access_Token')?['access_token']}",
    "Content-Type": "application/json"
  },
  "body": {
    "notifyOption": "MailOnFailure"
  }
}`,
  },
  {
    id: "auto-2",
    name: "Azure Data Factory Pipeline",
    description: "Build comprehensive data orchestration pipelines with ADF for complex ETL and refresh workflows",
    useCase: "Multi-step data processing with dependencies, error handling, and monitoring",
    complexity: "medium",
    sampleCode: `{
  "name": "PowerBI_Refresh_Pipeline",
  "properties": {
    "activities": [
      {
        "name": "Refresh_Dataset",
        "type": "WebActivity",
        "typeProperties": {
          "url": "@concat('https://api.powerbi.com/v1.0/myorg/groups/', pipeline().parameters.workspaceId, '/datasets/', pipeline().parameters.datasetId, '/refreshes')",
          "method": "POST",
          "authentication": {
            "type": "MSI",
            "resource": "https://analysis.windows.net/powerbi/api"
          }
        },
        "policy": {
          "retry": 3,
          "retryIntervalInSeconds": 30
        }
      }
    ]
  }
}`,
  },
  {
    id: "auto-3",
    name: "Power BI REST API with Azure Function",
    description: "Programmatic refresh control using Azure Functions for maximum flexibility",
    useCase: "Complex business logic, conditional refreshes, integration with external systems",
    complexity: "high",
    sampleCode: `// Azure Function (C#)
using Microsoft.Identity.Client;
using System.Net.Http;

public static async Task<IActionResult> Run(TimerInfo timer, ILogger log)
{
    var app = ConfidentialClientApplicationBuilder
        .Create(Environment.GetEnvironmentVariable("CLIENT_ID"))
        .WithClientSecret(Environment.GetEnvironmentVariable("CLIENT_SECRET"))
        .WithAuthority($"https://login.microsoftonline.com/{tenantId}")
        .Build();

    var result = await app.AcquireTokenForClient(
        new[] { "https://analysis.windows.net/powerbi/api/.default" })
        .ExecuteAsync();

    using var client = new HttpClient();
    client.DefaultRequestHeaders.Authorization = 
        new AuthenticationHeaderValue("Bearer", result.AccessToken);
    
    var response = await client.PostAsync(
        $"https://api.powerbi.com/v1.0/myorg/groups/{workspaceId}/datasets/{datasetId}/refreshes",
        new StringContent("{\\"notifyOption\\": \\"MailOnFailure\\"}", 
            Encoding.UTF8, "application/json"));
    
    return new OkResult();
}`,
  },
  {
    id: "auto-4",
    name: "Monitoring with Azure Monitor",
    description: "Set up comprehensive monitoring and alerting for Power BI refresh operations",
    useCase: "Enterprise monitoring, SLA tracking, proactive issue detection",
    complexity: "medium",
    sampleCode: `// Azure Monitor Alert Rule (ARM Template)
{
  "type": "Microsoft.Insights/activityLogAlerts",
  "apiVersion": "2020-10-01",
  "name": "PowerBI-Refresh-Failed-Alert",
  "properties": {
    "scopes": ["/subscriptions/{subscriptionId}"],
    "condition": {
      "allOf": [
        {
          "field": "category",
          "equals": "Administrative"
        },
        {
          "field": "operationName",
          "equals": "Microsoft.PowerBI/workspaces/datasets/refreshes/write"
        },
        {
          "field": "status",
          "equals": "Failed"
        }
      ]
    },
    "actions": {
      "actionGroups": [
        {
          "actionGroupId": "/subscriptions/{subscriptionId}/resourceGroups/{rg}/providers/microsoft.insights/actionGroups/AlertTeam"
        }
      ]
    }
  }
}`,
  },
  {
    id: "auto-5",
    name: "Fabric Data Pipeline",
    description: "Native Microsoft Fabric pipelines for end-to-end data orchestration",
    useCase: "Fabric-native workloads, lakehouse integration, unified analytics",
    complexity: "medium",
    sampleCode: `// Fabric Pipeline JSON Definition
{
  "name": "Lakehouse_Refresh_Pipeline",
  "properties": {
    "activities": [
      {
        "name": "Run_Notebook",
        "type": "TridentNotebook",
        "typeProperties": {
          "notebookId": "{notebookId}",
          "workspaceId": "{workspaceId}"
        }
      },
      {
        "name": "Refresh_Semantic_Model",
        "type": "SemanticModelRefresh",
        "dependsOn": [
          {
            "activity": "Run_Notebook",
            "dependencyConditions": ["Succeeded"]
          }
        ],
        "typeProperties": {
          "semanticModelId": "{semanticModelId}"
        }
      }
    ]
  }
}`,
  },
];

const timezones = [
  { value: "UTC", label: "UTC (Coordinated Universal Time)" },
  { value: "America/New_York", label: "Eastern Time (ET)" },
  { value: "America/Chicago", label: "Central Time (CT)" },
  { value: "America/Denver", label: "Mountain Time (MT)" },
  { value: "America/Los_Angeles", label: "Pacific Time (PT)" },
  { value: "Europe/London", label: "London (GMT/BST)" },
  { value: "Europe/Paris", label: "Central European Time (CET)" },
  { value: "Asia/Tokyo", label: "Japan Standard Time (JST)" },
  { value: "Australia/Sydney", label: "Australian Eastern Time (AET)" },
];

export default function QmcSchedulerMigration() {
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState("task-inventory");
  const [taskFilter, setTaskFilter] = useState<string>("all");
  const [tasks, setTasks] = useState<QmcTask[]>(sampleTasks);
  const [cronInput, setCronInput] = useState("0 6 * * *");
  const [sourceTimezone, setSourceTimezone] = useState("UTC");
  const [targetTimezone, setTargetTimezone] = useState("America/New_York");
  const [translateResult, setTranslateResult] = useState<QmcSchedulerTranslateResult | null>(null);

  const translateMutation = useMutation<QmcSchedulerTranslateResult, Error, { cron: string; sourceTimezone: string; targetTimezone: string }>({
    mutationFn: async (input) => {
      const res = await apiRequest("POST", "/api/analytics/qmc-scheduler-translate", input);
      return res.json();
    },
    onSuccess: (data) => setTranslateResult(data),
  });

  const translateKey = useMemo(
    () => JSON.stringify({ cron: cronInput, sourceTimezone, targetTimezone }),
    [cronInput, sourceTimezone, targetTimezone],
  );
  useMemo(() => {
    translateMutation.mutate({ cron: cronInput, sourceTimezone, targetTimezone });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [translateKey]);

  const filteredTasks = tasks.filter(task => {
    if (taskFilter === "all") return true;
    return task.triggerType === taskFilter;
  });

  const getStatusBadge = (status: string) => {
    switch (status) {
      case "active":
        return <Badge className="bg-green-500/20 text-green-700 dark:text-green-300"><CheckCircle className="mr-1 h-3 w-3" />Active</Badge>;
      case "disabled":
        return <Badge className="bg-gray-500/20 text-gray-700 dark:text-gray-300"><Pause className="mr-1 h-3 w-3" />Disabled</Badge>;
      case "failed":
        return <Badge className="bg-red-500/20 text-red-700 dark:text-red-300"><AlertTriangle className="mr-1 h-3 w-3" />Failed</Badge>;
      default:
        return <Badge variant="secondary">{status}</Badge>;
    }
  };

  const getTriggerBadge = (type: string) => {
    switch (type) {
      case "reload":
        return <Badge className="bg-violet-500/20 text-violet-700 dark:text-violet-300"><RefreshCw className="mr-1 h-3 w-3" />Reload</Badge>;
      case "external":
        return <Badge className="bg-blue-500/20 text-blue-700 dark:text-blue-300"><Terminal className="mr-1 h-3 w-3" />External</Badge>;
      case "usersync":
        return <Badge className="bg-amber-500/20 text-amber-700 dark:text-amber-300"><Users className="mr-1 h-3 w-3" />User Sync</Badge>;
      default:
        return <Badge variant="secondary">{type}</Badge>;
    }
  };

  const getComplexityBadge = (complexity: string) => {
    switch (complexity) {
      case "low":
        return <Badge className="bg-green-500/20 text-green-700 dark:text-green-300">Low</Badge>;
      case "medium":
        return <Badge className="bg-amber-500/20 text-amber-700 dark:text-amber-300">Medium</Badge>;
      case "high":
        return <Badge className="bg-red-500/20 text-red-700 dark:text-red-300">High</Badge>;
      default:
        return <Badge variant="secondary">{complexity}</Badge>;
    }
  };

  const parseCronExpression = (cron: string) => {
    const parts = cron.split(" ");
    if (parts.length !== 5) return "Invalid cron expression";

    const [minute, hour, dayOfMonth, month, dayOfWeek] = parts;

    let description = "";

    if (minute === "0" && hour !== "*" && dayOfMonth === "*" && month === "*" && dayOfWeek === "*") {
      description = `Daily at ${hour}:00`;
    } else if (minute === "0" && hour === "*") {
      description = "Every hour";
    } else if (minute.startsWith("*/")) {
      description = `Every ${minute.slice(2)} minutes`;
    } else if (dayOfWeek !== "*" && dayOfMonth === "*") {
      const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
      description = `Weekly on ${days[parseInt(dayOfWeek)]} at ${hour}:${minute.padStart(2, "0")}`;
    } else if (hour.startsWith("*/")) {
      description = `Every ${hour.slice(2)} hours`;
    } else {
      description = `${minute} ${hour} ${dayOfMonth} ${month} ${dayOfWeek}`;
    }

    return description;
  };

  const convertToPowerBISchedule = (cron: string) => {
    const parts = cron.split(" ");
    if (parts.length !== 5) return { schedule: "Invalid", refreshesPerDay: 0 };

    const [minute, hour] = parts;

    if (minute.startsWith("*/")) {
      const interval = parseInt(minute.slice(2));
      const refreshesPerDay = Math.floor(1440 / interval);
      return {
        schedule: `Every ${interval} minutes`,
        refreshesPerDay,
        note: refreshesPerDay > 48 ? "Exceeds Pro limit (48/day). Consider Premium or Dataflow." : "Within Pro limits",
      };
    }

    if (hour.startsWith("*/")) {
      const interval = parseInt(hour.slice(2));
      const refreshesPerDay = Math.floor(24 / interval);
      return {
        schedule: `Every ${interval} hours`,
        refreshesPerDay,
        note: "Within standard limits",
      };
    }

    if (hour !== "*" && minute === "0") {
      return {
        schedule: `Daily at ${hour}:00`,
        refreshesPerDay: 1,
        note: "Single daily refresh",
      };
    }

    return { schedule: parseCronExpression(cron), refreshesPerDay: 1, note: "" };
  };

  const exportTaskInventory = () => {
    let csv = "Task Name,App,Schedule,Cron Expression,Trigger Type,Dependencies,Status,Migration Recommendation,Target\n";
    tasks.forEach(task => {
      csv += [task.name, task.appName, task.schedule, task.cronExpression, task.triggerType, task.dependencies.join("; "), task.status, task.migrationRecommendation, task.migrationTarget].map(csvField).join(",") + "\n";
    });

    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "qmc-task-inventory.csv";
    a.click();
    URL.revokeObjectURL(url);

    toast({
      title: "Export Complete",
      description: "Task inventory has been exported as CSV",
    });
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    toast({
      title: "Copied",
      description: "Code copied to clipboard",
    });
  };

  const taskStats = {
    total: tasks.length,
    active: tasks.filter(t => t.status === "active").length,
    disabled: tasks.filter(t => t.status === "disabled").length,
    failed: tasks.filter(t => t.status === "failed").length,
    reload: tasks.filter(t => t.triggerType === "reload").length,
    external: tasks.filter(t => t.triggerType === "external").length,
    usersync: tasks.filter(t => t.triggerType === "usersync").length,
  };

  return (
    <div className="flex flex-col gap-6 p-6">
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between flex-wrap gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-violet-500/10">
              <Calendar className="h-5 w-5 text-violet-500" />
            </div>
            <div>
              <h1 className="text-2xl font-bold" data-testid="text-page-title">
                QMC Task Scheduler Migration
              </h1>
              <p className="text-muted-foreground">
                Migrate Qlik Sense QMC task schedules to Power BI/Fabric refresh schedules
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              onClick={exportTaskInventory}
              data-testid="button-export-inventory"
            >
              <Download className="mr-2 h-4 w-4" />
              Export Inventory
            </Button>
          </div>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-4">
        <Card className="border-violet-500/20">
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Total Tasks</p>
                <p className="text-2xl font-bold" data-testid="text-total-tasks">{taskStats.total}</p>
              </div>
              <Clock className="h-8 w-8 text-violet-500/50" />
            </div>
          </CardContent>
        </Card>
        <Card className="border-green-500/20">
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Active</p>
                <p className="text-2xl font-bold text-green-600" data-testid="text-active-tasks">{taskStats.active}</p>
              </div>
              <CheckCircle className="h-8 w-8 text-green-500/50" />
            </div>
          </CardContent>
        </Card>
        <Card className="border-amber-500/20">
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Reload Tasks</p>
                <p className="text-2xl font-bold text-amber-600" data-testid="text-reload-tasks">{taskStats.reload}</p>
              </div>
              <RefreshCw className="h-8 w-8 text-amber-500/50" />
            </div>
          </CardContent>
        </Card>
        <Card className="border-red-500/20">
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">Failed</p>
                <p className="text-2xl font-bold text-red-600" data-testid="text-failed-tasks">{taskStats.failed}</p>
              </div>
              <AlertTriangle className="h-8 w-8 text-red-500/50" />
            </div>
          </CardContent>
        </Card>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
        <TabsList className="grid w-full grid-cols-5 bg-violet-500/10" data-testid="tabs-scheduler-config">
          <TabsTrigger value="task-inventory" data-testid="tab-task-inventory">
            <FileText className="mr-2 h-4 w-4" />
            Task Inventory
          </TabsTrigger>
          <TabsTrigger value="schedule-mapping" data-testid="tab-schedule-mapping">
            <ArrowRight className="mr-2 h-4 w-4" />
            Migration Mapping
          </TabsTrigger>
          <TabsTrigger value="dependency-chains" data-testid="tab-dependency-chains">
            <GitBranch className="mr-2 h-4 w-4" />
            Dependency Resolver
          </TabsTrigger>
          <TabsTrigger value="monitoring-migration" data-testid="tab-monitoring-migration">
            <Bell className="mr-2 h-4 w-4" />
            Monitoring Migration
          </TabsTrigger>
          <TabsTrigger value="automation-options" data-testid="tab-automation-options">
            <Zap className="mr-2 h-4 w-4" />
            Automation Options
          </TabsTrigger>
        </TabsList>

        <TabsContent value="task-inventory" className="mt-6">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-4 space-y-0 pb-4">
              <div>
                <CardTitle className="flex items-center gap-2 text-lg">
                  <FileText className="h-5 w-5 text-violet-500" />
                  QMC Task Inventory
                </CardTitle>
                <CardDescription>
                  Review all scheduled tasks and their migration recommendations
                </CardDescription>
              </div>
              <div className="flex items-center gap-2">
                <Filter className="h-4 w-4 text-muted-foreground" />
                <Select value={taskFilter} onValueChange={setTaskFilter}>
                  <SelectTrigger className="w-40" data-testid="select-task-filter">
                    <SelectValue placeholder="Filter by type" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Types</SelectItem>
                    <SelectItem value="reload">Reload Tasks</SelectItem>
                    <SelectItem value="external">External Program</SelectItem>
                    <SelectItem value="usersync">User Sync</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </CardHeader>
            <CardContent>
              <ScrollArea className="h-[500px]">
                <Table data-testid="table-task-inventory">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Task Name</TableHead>
                      <TableHead>App</TableHead>
                      <TableHead>Schedule</TableHead>
                      <TableHead>Trigger Type</TableHead>
                      <TableHead>Dependencies</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Migration Recommendation</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredTasks.map(task => (
                      <TableRow key={task.id} data-testid={`row-task-${task.id}`}>
                        <TableCell className="font-medium">{task.name}</TableCell>
                        <TableCell>{task.appName}</TableCell>
                        <TableCell>
                          <div className="flex flex-col">
                            <span>{task.schedule}</span>
                            <code className="text-xs text-muted-foreground">{task.cronExpression}</code>
                          </div>
                        </TableCell>
                        <TableCell>{getTriggerBadge(task.triggerType)}</TableCell>
                        <TableCell>
                          {task.dependencies.length > 0 ? (
                            <div className="flex flex-wrap gap-1">
                              {task.dependencies.map(dep => (
                                <Badge key={dep} variant="outline" className="text-xs">
                                  <Link2 className="mr-1 h-3 w-3" />
                                  {tasks.find(t => t.id === dep)?.name || dep}
                                </Badge>
                              ))}
                            </div>
                          ) : (
                            <span className="text-muted-foreground">None</span>
                          )}
                        </TableCell>
                        <TableCell>{getStatusBadge(task.status)}</TableCell>
                        <TableCell>
                          <div className="flex flex-col gap-1">
                            <Badge className="bg-violet-500/20 text-violet-700 dark:text-violet-300 w-fit">
                              {task.migrationTarget}
                            </Badge>
                            <span className="text-xs text-muted-foreground">{task.migrationRecommendation}</span>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </ScrollArea>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="schedule-mapping" className="mt-6">
          <Card className="mb-6 border-violet-500/20">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-lg">
                <Workflow className="h-5 w-5 text-violet-500" />
                Migration Decision Tree
              </CardTitle>
              <CardDescription>
                Choose the right target platform based on your task type
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid gap-4 md:grid-cols-3" data-testid="decision-tree">
                <Card className="border-violet-500/10">
                  <CardContent className="pt-4">
                    <div className="flex items-center gap-2 mb-3">
                      <RefreshCw className="h-5 w-5 text-violet-500" />
                      <h4 className="font-semibold">Time-based Triggers</h4>
                    </div>
                    <div className="space-y-2 text-sm">
                      <div className="flex items-center gap-2 p-2 bg-violet-500/5 rounded">
                        <ChevronRight className="h-4 w-4 text-violet-500" />
                        <span>Daily/Weekly → <strong>Power BI Scheduled Refresh</strong></span>
                      </div>
                      <div className="flex items-center gap-2 p-2 bg-violet-500/5 rounded">
                        <ChevronRight className="h-4 w-4 text-violet-500" />
                        <span>Hourly → <strong>Dataflow Refresh</strong> (48x/day limit)</span>
                      </div>
                      <div className="flex items-center gap-2 p-2 bg-violet-500/5 rounded">
                        <ChevronRight className="h-4 w-4 text-violet-500" />
                        <span>&lt;1 hour → <strong>DirectQuery / Fabric Pipeline</strong></span>
                      </div>
                    </div>
                  </CardContent>
                </Card>

                <Card className="border-violet-500/10">
                  <CardContent className="pt-4">
                    <div className="flex items-center gap-2 mb-3">
                      <Zap className="h-5 w-5 text-amber-500" />
                      <h4 className="font-semibold">Event-triggered</h4>
                    </div>
                    <div className="space-y-2 text-sm">
                      <div className="flex items-center gap-2 p-2 bg-amber-500/5 rounded">
                        <ChevronRight className="h-4 w-4 text-amber-500" />
                        <span>File upload → <strong>ADF Blob Trigger</strong></span>
                      </div>
                      <div className="flex items-center gap-2 p-2 bg-amber-500/5 rounded">
                        <ChevronRight className="h-4 w-4 text-amber-500" />
                        <span>API call → <strong>Power Automate HTTP Trigger</strong></span>
                      </div>
                      <div className="flex items-center gap-2 p-2 bg-amber-500/5 rounded">
                        <ChevronRight className="h-4 w-4 text-amber-500" />
                        <span>Database change → <strong>ADF CDC Trigger</strong></span>
                      </div>
                    </div>
                  </CardContent>
                </Card>

                <Card className="border-violet-500/10">
                  <CardContent className="pt-4">
                    <div className="flex items-center gap-2 mb-3">
                      <GitBranch className="h-5 w-5 text-blue-500" />
                      <h4 className="font-semibold">Task Chains</h4>
                    </div>
                    <div className="space-y-2 text-sm">
                      <div className="flex items-center gap-2 p-2 bg-blue-500/5 rounded">
                        <ChevronRight className="h-4 w-4 text-blue-500" />
                        <span>Simple chain → <strong>Power Automate Flow</strong></span>
                      </div>
                      <div className="flex items-center gap-2 p-2 bg-blue-500/5 rounded">
                        <ChevronRight className="h-4 w-4 text-blue-500" />
                        <span>Complex ETL → <strong>Azure Data Factory Pipeline</strong></span>
                      </div>
                      <div className="flex items-center gap-2 p-2 bg-blue-500/5 rounded">
                        <ChevronRight className="h-4 w-4 text-blue-500" />
                        <span>Fabric native → <strong>Fabric Data Pipeline</strong></span>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </div>
            </CardContent>
          </Card>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-lg">
                  <ArrowRight className="h-5 w-5 text-violet-500" />
                  Schedule Type Mapping
                </CardTitle>
                <CardDescription>
                  Qlik QMC schedule types and their Power BI/Fabric equivalents
                </CardDescription>
              </CardHeader>
              <CardContent>
                <ScrollArea className="h-[400px]">
                  <div className="space-y-4">
                    {scheduleMappings.map((mapping, index) => (
                      <Card key={index} className="border-violet-500/10" data-testid={`card-mapping-${index}`}>
                        <CardContent className="pt-4">
                          <div className="flex items-start gap-4">
                            <div className="flex-1">
                              <h4 className="font-semibold text-violet-600 dark:text-violet-400">{mapping.qlikType}</h4>
                              <p className="text-sm text-muted-foreground mb-2">{mapping.qlikDescription}</p>
                              <div className="flex items-center gap-2 mb-2">
                                <ChevronRight className="h-4 w-4 text-violet-500" />
                                <span className="font-medium">Power BI:</span>
                                <span className="text-sm">{mapping.powerBiEquivalent}</span>
                              </div>
                              <div className="flex items-center gap-2 mb-2">
                                <ChevronRight className="h-4 w-4 text-violet-500" />
                                <span className="font-medium">Fabric:</span>
                                <span className="text-sm">{mapping.fabricEquivalent}</span>
                              </div>
                              <div className="flex items-start gap-2 mt-2 p-2 bg-violet-500/5 rounded-md">
                                <Info className="h-4 w-4 text-violet-500 mt-0.5" />
                                <span className="text-xs text-muted-foreground">{mapping.notes}</span>
                              </div>
                            </div>
                          </div>
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                </ScrollArea>
              </CardContent>
            </Card>

            <div className="space-y-6">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-lg">
                    <Clock className="h-5 w-5 text-violet-500" />
                    Cron Expression Converter
                  </CardTitle>
                  <CardDescription>
                    Convert Qlik cron expressions to Power BI schedule format
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-2">
                    <Label>Qlik Cron Expression</Label>
                    <Input
                      value={cronInput}
                      onChange={(e) => setCronInput(e.target.value)}
                      placeholder="0 6 * * *"
                      data-testid="input-cron-expression"
                    />
                  </div>
                  <div className="p-4 bg-violet-500/5 rounded-lg space-y-3">
                    <div>
                      <Label className="text-xs text-muted-foreground">Human Readable</Label>
                      <p className="font-medium" data-testid="text-cron-parsed">{translateResult?.cronDescription ?? parseCronExpression(cronInput)}</p>
                    </div>
                    <div>
                      <Label className="text-xs text-muted-foreground">Power BI Schedule</Label>
                      <p className="font-medium" data-testid="text-pbi-schedule">{translateResult?.powerBiSchedule ?? convertToPowerBISchedule(cronInput).schedule}</p>
                    </div>
                    <div>
                      <Label className="text-xs text-muted-foreground">Refreshes Per Day</Label>
                      <p className="font-medium">{translateResult?.refreshesPerDay ?? convertToPowerBISchedule(cronInput).refreshesPerDay}</p>
                    </div>
                    {translateResult?.recommendation && (
                      <div className="flex items-start gap-2 p-2 bg-violet-500/10 rounded-md">
                        <Workflow className="h-4 w-4 text-violet-500 mt-0.5" />
                        <span className="text-xs" data-testid="text-recommended-target">
                          <strong>Recommended target:</strong> {translateResult.recommendation.target} — {translateResult.recommendation.rationale}
                        </span>
                      </div>
                    )}
                    {translateResult?.timezoneShift && (
                      <div className="flex items-start gap-2 p-2 bg-blue-500/10 rounded-md">
                        <Globe className="h-4 w-4 text-blue-500 mt-0.5" />
                        <span className="text-xs" data-testid="text-tz-shifted">
                          <strong>{targetTimezone} cron:</strong> <code>{translateResult.timezoneShift.shiftedCron}</code> — {translateResult.timezoneShift.shiftedDescription} (Δ {translateResult.timezoneShift.deltaHours}h)
                        </span>
                      </div>
                    )}
                    {translateResult?.warnings.map((w, i) => (
                      <div key={i} className="flex items-start gap-2 p-2 bg-amber-500/10 rounded-md">
                        <AlertCircle className="h-4 w-4 text-amber-500 mt-0.5" />
                        <span className="text-xs">{w}</span>
                      </div>
                    ))}
                    {!translateResult && convertToPowerBISchedule(cronInput).note && (
                      <div className="flex items-start gap-2 p-2 bg-amber-500/10 rounded-md">
                        <AlertCircle className="h-4 w-4 text-amber-500 mt-0.5" />
                        <span className="text-xs">{convertToPowerBISchedule(cronInput).note}</span>
                      </div>
                    )}
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-lg">
                    <Globe className="h-5 w-5 text-violet-500" />
                    Time Zone Handling
                  </CardTitle>
                  <CardDescription>
                    Convert schedules between time zones
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label>Source (Qlik Server)</Label>
                      <Select value={sourceTimezone} onValueChange={setSourceTimezone}>
                        <SelectTrigger data-testid="select-source-timezone">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {timezones.map(tz => (
                            <SelectItem key={tz.value} value={tz.value}>{tz.label}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-2">
                      <Label>Target (Power BI)</Label>
                      <Select value={targetTimezone} onValueChange={setTargetTimezone}>
                        <SelectTrigger data-testid="select-target-timezone">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {timezones.map(tz => (
                            <SelectItem key={tz.value} value={tz.value}>{tz.label}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  <div className="p-3 bg-violet-500/5 rounded-lg">
                    <p className="text-sm text-muted-foreground">
                      Power BI scheduled refresh uses the workspace's configured time zone.
                      Ensure all schedules are converted to match your target workspace settings.
                    </p>
                  </div>
                </CardContent>
              </Card>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="dependency-chains" className="mt-6">
          <div className="grid gap-6">
            <Card className="border-amber-500/20">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-lg">
                  <AlertCircle className="h-5 w-5 text-amber-500" />
                  Circular Dependency Detection
                </CardTitle>
                <CardDescription>
                  Identify and resolve circular dependencies before migration
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="grid gap-4 md:grid-cols-2">
                  <div className="p-4 bg-amber-500/5 rounded-lg" data-testid="circular-dependency-warning">
                    <h4 className="font-semibold flex items-center gap-2 mb-2">
                      <AlertTriangle className="h-4 w-4 text-amber-500" />
                      Common Circular Patterns
                    </h4>
                    <ul className="space-y-2 text-sm text-muted-foreground">
                      <li className="flex items-start gap-2">
                        <span className="text-amber-500">•</span>
                        <span>Task A depends on Task B, Task B depends on Task A</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <span className="text-amber-500">•</span>
                        <span>Multi-step cycles: A → B → C → A</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <span className="text-amber-500">•</span>
                        <span>Self-referencing tasks with reload dependencies</span>
                      </li>
                    </ul>
                  </div>
                  <div className="p-4 bg-green-500/5 rounded-lg" data-testid="circular-dependency-resolution">
                    <h4 className="font-semibold flex items-center gap-2 mb-2">
                      <CheckCircle className="h-4 w-4 text-green-500" />
                      Resolution Strategies
                    </h4>
                    <ul className="space-y-2 text-sm text-muted-foreground">
                      <li className="flex items-start gap-2">
                        <span className="text-green-500">•</span>
                        <span>Break cycles by identifying the "source" task</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <span className="text-green-500">•</span>
                        <span>Use staging tables to decouple dependencies</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <span className="text-green-500">•</span>
                        <span>Convert to event-based triggers with completion signals</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <span className="text-green-500">•</span>
                        <span>Merge interdependent tasks into single pipeline</span>
                      </li>
                    </ul>
                  </div>
                </div>
                <div className="mt-4 p-3 bg-violet-500/5 rounded-lg">
                  <p className="text-sm text-muted-foreground">
                    <strong>Note:</strong> Azure Data Factory and Power Automate do not support circular dependencies. 
                    All circular references must be resolved before migration by restructuring the task flow.
                  </p>
                </div>
              </CardContent>
            </Card>

            {dependencyChains.map(chain => (
              <Card key={chain.id} className="border-violet-500/20" data-testid={`card-chain-${chain.id}`}>
                <CardHeader>
                  <div className="flex items-center justify-between">
                    <div>
                      <CardTitle className="flex items-center gap-2 text-lg">
                        <GitBranch className="h-5 w-5 text-violet-500" />
                        {chain.name}
                      </CardTitle>
                      <CardDescription>{chain.pipelineConversion}</CardDescription>
                    </div>
                    <Badge className="bg-violet-500/20 text-violet-700 dark:text-violet-300">
                      {chain.tasks.length} Tasks
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="flex items-center gap-2 overflow-x-auto pb-4" data-testid={`diagram-chain-${chain.id}`}>
                    {chain.tasks.sort((a, b) => a.order - b.order).map((task, index, arr) => {
                      const isParallel = arr.filter(t => t.order === task.order).length > 1;
                      const showArrow = index < arr.length - 1 && arr[index + 1].order !== task.order;
                      
                      return (
                        <div key={task.id} className="flex items-center gap-2">
                          <div className="flex flex-col items-center gap-1 min-w-[160px]">
                            <div className="flex h-16 w-full flex-col items-center justify-center rounded-lg border-2 border-violet-500 bg-violet-500/10 p-2">
                              <span className="font-medium text-sm text-center">{task.name}</span>
                            </div>
                            <div className="flex items-center gap-2 text-xs text-muted-foreground">
                              <RotateCcw className="h-3 w-3" />
                              {task.retryCount}x retry
                            </div>
                            <Badge variant="outline" className="text-xs">
                              {task.errorHandling === "abort" && <AlertTriangle className="mr-1 h-3 w-3 text-red-500" />}
                              {task.errorHandling === "continue" && <Play className="mr-1 h-3 w-3 text-green-500" />}
                              {task.errorHandling === "notify" && <Bell className="mr-1 h-3 w-3 text-amber-500" />}
                              {task.errorHandling}
                            </Badge>
                          </div>
                          {showArrow && (
                            <ChevronRight className="h-6 w-6 text-violet-500 flex-shrink-0" />
                          )}
                        </div>
                      );
                    })}
                  </div>

                  <div className="mt-4 grid gap-4 md:grid-cols-3">
                    <Card className="border-violet-500/10">
                      <CardContent className="pt-4">
                        <h4 className="font-medium mb-2 flex items-center gap-2">
                          <AlertTriangle className="h-4 w-4 text-red-500" />
                          Error Handling
                        </h4>
                        <p className="text-sm text-muted-foreground">
                          Configure error handling in ADF/Power Automate using activity dependencies with Failure conditions
                        </p>
                      </CardContent>
                    </Card>
                    <Card className="border-violet-500/10">
                      <CardContent className="pt-4">
                        <h4 className="font-medium mb-2 flex items-center gap-2">
                          <RotateCcw className="h-4 w-4 text-amber-500" />
                          Retry Logic
                        </h4>
                        <p className="text-sm text-muted-foreground">
                          Set retry policies on individual activities with configurable intervals and max attempts
                        </p>
                      </CardContent>
                    </Card>
                    <Card className="border-violet-500/10">
                      <CardContent className="pt-4">
                        <h4 className="font-medium mb-2 flex items-center gap-2">
                          <Bell className="h-4 w-4 text-violet-500" />
                          Notifications
                        </h4>
                        <p className="text-sm text-muted-foreground">
                          Use Azure Monitor or Power Automate to send alerts on pipeline completion or failure
                        </p>
                      </CardContent>
                    </Card>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </TabsContent>

        <TabsContent value="monitoring-migration" className="mt-6">
          <div className="grid gap-6">
            <div className="grid gap-6 lg:grid-cols-2">
              <Card className="border-violet-500/20">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-lg">
                    <Settings className="h-5 w-5 text-violet-500" />
                    Admin Console Migration
                  </CardTitle>
                  <CardDescription>
                    Qlik Management Console to Power BI Admin Portal mapping
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <ScrollArea className="h-[350px]">
                    <Table data-testid="table-admin-mapping">
                      <TableHeader>
                        <TableRow>
                          <TableHead>QMC Feature</TableHead>
                          <TableHead>Power BI Equivalent</TableHead>
                          <TableHead>Notes</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        <TableRow>
                          <TableCell className="font-medium">Task Overview</TableCell>
                          <TableCell>
                            <Badge className="bg-violet-500/20 text-violet-700 dark:text-violet-300">
                              Admin Portal &gt; Datasets
                            </Badge>
                          </TableCell>
                          <TableCell className="text-sm text-muted-foreground">View refresh history and schedules</TableCell>
                        </TableRow>
                        <TableRow>
                          <TableCell className="font-medium">Task Execution Logs</TableCell>
                          <TableCell>
                            <Badge className="bg-violet-500/20 text-violet-700 dark:text-violet-300">
                              Refresh History API
                            </Badge>
                          </TableCell>
                          <TableCell className="text-sm text-muted-foreground">REST API for detailed refresh logs</TableCell>
                        </TableRow>
                        <TableRow>
                          <TableCell className="font-medium">Resource Monitoring</TableCell>
                          <TableCell>
                            <Badge className="bg-violet-500/20 text-violet-700 dark:text-violet-300">
                              Capacity Metrics App
                            </Badge>
                          </TableCell>
                          <TableCell className="text-sm text-muted-foreground">Premium capacity monitoring</TableCell>
                        </TableRow>
                        <TableRow>
                          <TableCell className="font-medium">User Sessions</TableCell>
                          <TableCell>
                            <Badge className="bg-violet-500/20 text-violet-700 dark:text-violet-300">
                              Usage Metrics
                            </Badge>
                          </TableCell>
                          <TableCell className="text-sm text-muted-foreground">Built-in usage reports per workspace</TableCell>
                        </TableRow>
                        <TableRow>
                          <TableCell className="font-medium">License Management</TableCell>
                          <TableCell>
                            <Badge className="bg-violet-500/20 text-violet-700 dark:text-violet-300">
                              Microsoft 365 Admin
                            </Badge>
                          </TableCell>
                          <TableCell className="text-sm text-muted-foreground">M365 Admin Center for license assignment</TableCell>
                        </TableRow>
                        <TableRow>
                          <TableCell className="font-medium">App Distribution</TableCell>
                          <TableCell>
                            <Badge className="bg-violet-500/20 text-violet-700 dark:text-violet-300">
                              Deployment Pipelines
                            </Badge>
                          </TableCell>
                          <TableCell className="text-sm text-muted-foreground">Dev/Test/Prod workspace promotion</TableCell>
                        </TableRow>
                        <TableRow>
                          <TableCell className="font-medium">Security Rules</TableCell>
                          <TableCell>
                            <Badge className="bg-violet-500/20 text-violet-700 dark:text-violet-300">
                              Workspace Roles + RLS
                            </Badge>
                          </TableCell>
                          <TableCell className="text-sm text-muted-foreground">AAD groups + Row Level Security</TableCell>
                        </TableRow>
                      </TableBody>
                    </Table>
                  </ScrollArea>
                </CardContent>
              </Card>

              <Card className="border-violet-500/20">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-lg">
                    <Bell className="h-5 w-5 text-violet-500" />
                    Alert Migration
                  </CardTitle>
                  <CardDescription>
                    QMC alerts to Power BI/Power Automate alerts
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <ScrollArea className="h-[350px]">
                    <div className="space-y-4">
                      <Card className="border-violet-500/10" data-testid="card-alert-task-failure">
                        <CardContent className="pt-4">
                          <div className="flex items-start gap-3">
                            <AlertTriangle className="h-5 w-5 text-red-500 mt-0.5" />
                            <div className="flex-1">
                              <h4 className="font-semibold">Task Failure Alerts</h4>
                              <p className="text-sm text-muted-foreground mb-2">QMC reload failure notifications</p>
                              <div className="flex items-center gap-2">
                                <ChevronRight className="h-4 w-4 text-violet-500" />
                                <Badge className="bg-violet-500/20 text-violet-700 dark:text-violet-300">
                                  Dataset Refresh Failure Emails
                                </Badge>
                              </div>
                              <p className="text-xs text-muted-foreground mt-2">Configure in dataset settings or use Power Automate for custom notifications</p>
                            </div>
                          </div>
                        </CardContent>
                      </Card>

                      <Card className="border-violet-500/10" data-testid="card-alert-threshold">
                        <CardContent className="pt-4">
                          <div className="flex items-start gap-3">
                            <Info className="h-5 w-5 text-amber-500 mt-0.5" />
                            <div className="flex-1">
                              <h4 className="font-semibold">Threshold Alerts</h4>
                              <p className="text-sm text-muted-foreground mb-2">Data-driven alert conditions</p>
                              <div className="flex items-center gap-2">
                                <ChevronRight className="h-4 w-4 text-violet-500" />
                                <Badge className="bg-violet-500/20 text-violet-700 dark:text-violet-300">
                                  Dashboard Data Alerts
                                </Badge>
                              </div>
                              <p className="text-xs text-muted-foreground mt-2">Set alerts on dashboard tiles with threshold conditions</p>
                            </div>
                          </div>
                        </CardContent>
                      </Card>

                      <Card className="border-violet-500/10" data-testid="card-alert-performance">
                        <CardContent className="pt-4">
                          <div className="flex items-start gap-3">
                            <Clock className="h-5 w-5 text-blue-500 mt-0.5" />
                            <div className="flex-1">
                              <h4 className="font-semibold">Performance Alerts</h4>
                              <p className="text-sm text-muted-foreground mb-2">Long-running task notifications</p>
                              <div className="flex items-center gap-2">
                                <ChevronRight className="h-4 w-4 text-violet-500" />
                                <Badge className="bg-violet-500/20 text-violet-700 dark:text-violet-300">
                                  Power Automate + REST API
                                </Badge>
                              </div>
                              <p className="text-xs text-muted-foreground mt-2">Monitor refresh duration via API and trigger custom alerts</p>
                            </div>
                          </div>
                        </CardContent>
                      </Card>

                      <Card className="border-violet-500/10" data-testid="card-alert-schedule">
                        <CardContent className="pt-4">
                          <div className="flex items-start gap-3">
                            <Workflow className="h-5 w-5 text-green-500 mt-0.5" />
                            <div className="flex-1">
                              <h4 className="font-semibold">Scheduled Notifications</h4>
                              <p className="text-sm text-muted-foreground mb-2">Periodic status reports</p>
                              <div className="flex items-center gap-2">
                                <ChevronRight className="h-4 w-4 text-violet-500" />
                                <Badge className="bg-violet-500/20 text-violet-700 dark:text-violet-300">
                                  Power Automate Scheduled Flows
                                </Badge>
                              </div>
                              <p className="text-xs text-muted-foreground mt-2">Schedule email digests with Power Automate and Teams integration</p>
                            </div>
                          </div>
                        </CardContent>
                      </Card>
                    </div>
                  </ScrollArea>
                </CardContent>
              </Card>
            </div>

            <div className="grid gap-6 lg:grid-cols-2">
              <Card className="border-violet-500/20">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-lg">
                    <FileText className="h-5 w-5 text-violet-500" />
                    Audit Log Mapping
                  </CardTitle>
                  <CardDescription>
                    QMC audit logs to Power BI activity logs
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <Table data-testid="table-audit-mapping">
                    <TableHeader>
                      <TableRow>
                        <TableHead>QMC Audit Event</TableHead>
                        <TableHead>Power BI Activity Log</TableHead>
                        <TableHead>Access Method</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      <TableRow>
                        <TableCell className="font-medium">Task Execution</TableCell>
                        <TableCell>RefreshDataset</TableCell>
                        <TableCell>
                          <Badge variant="outline" className="text-xs">Admin API</Badge>
                        </TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell className="font-medium">App Open</TableCell>
                        <TableCell>ViewReport</TableCell>
                        <TableCell>
                          <Badge variant="outline" className="text-xs">Activity Log</Badge>
                        </TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell className="font-medium">User Login</TableCell>
                        <TableCell>Sign-in Logs (Azure AD)</TableCell>
                        <TableCell>
                          <Badge variant="outline" className="text-xs">Azure AD</Badge>
                        </TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell className="font-medium">Content Export</TableCell>
                        <TableCell>ExportReport / ExportDataflow</TableCell>
                        <TableCell>
                          <Badge variant="outline" className="text-xs">Activity Log</Badge>
                        </TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell className="font-medium">Security Rule Change</TableCell>
                        <TableCell>UpdateWorkspaceAccess</TableCell>
                        <TableCell>
                          <Badge variant="outline" className="text-xs">Admin API</Badge>
                        </TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell className="font-medium">Data Connection</TableCell>
                        <TableCell>GetDatasources</TableCell>
                        <TableCell>
                          <Badge variant="outline" className="text-xs">Admin API</Badge>
                        </TableCell>
                      </TableRow>
                    </TableBody>
                  </Table>
                  <div className="mt-4 p-3 bg-violet-500/5 rounded-lg">
                    <p className="text-sm text-muted-foreground">
                      <strong>Tip:</strong> Use the Power BI Activity Log API or Microsoft 365 Unified Audit Log for comprehensive activity tracking. 
                      Logs are retained for 30 days (90 days with E5 license).
                    </p>
                  </div>
                </CardContent>
              </Card>

              <Card className="border-violet-500/20">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-lg">
                    <RefreshCw className="h-5 w-5 text-violet-500" />
                    Performance Monitoring
                  </CardTitle>
                  <CardDescription>
                    QMC performance metrics to Power BI equivalents
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="space-y-4">
                    <Card className="border-violet-500/10" data-testid="card-perf-capacity">
                      <CardContent className="pt-4">
                        <h4 className="font-semibold flex items-center gap-2">
                          <Database className="h-4 w-4 text-violet-500" />
                          Capacity Utilization
                        </h4>
                        <p className="text-sm text-muted-foreground mt-1">
                          Monitor Premium capacity CPU, memory, and query performance using the Premium Capacity Metrics App.
                        </p>
                        <Badge className="mt-2 bg-violet-500/20 text-violet-700 dark:text-violet-300">
                          Capacity Metrics App
                        </Badge>
                      </CardContent>
                    </Card>

                    <Card className="border-violet-500/10" data-testid="card-perf-refresh">
                      <CardContent className="pt-4">
                        <h4 className="font-semibold flex items-center gap-2">
                          <Clock className="h-4 w-4 text-violet-500" />
                          Refresh Duration Tracking
                        </h4>
                        <p className="text-sm text-muted-foreground mt-1">
                          Track refresh times using the Refresh History REST API or Azure Log Analytics integration.
                        </p>
                        <Badge className="mt-2 bg-violet-500/20 text-violet-700 dark:text-violet-300">
                          REST API + Log Analytics
                        </Badge>
                      </CardContent>
                    </Card>

                    <Card className="border-violet-500/10" data-testid="card-perf-query">
                      <CardContent className="pt-4">
                        <h4 className="font-semibold flex items-center gap-2">
                          <Zap className="h-4 w-4 text-violet-500" />
                          Query Performance
                        </h4>
                        <p className="text-sm text-muted-foreground mt-1">
                          Use Performance Analyzer in Power BI Desktop and Query Diagnostics for DAX optimization.
                        </p>
                        <Badge className="mt-2 bg-violet-500/20 text-violet-700 dark:text-violet-300">
                          Performance Analyzer
                        </Badge>
                      </CardContent>
                    </Card>

                    <Card className="border-violet-500/10" data-testid="card-perf-azure">
                      <CardContent className="pt-4">
                        <h4 className="font-semibold flex items-center gap-2">
                          <Cloud className="h-4 w-4 text-violet-500" />
                          Azure Integration
                        </h4>
                        <p className="text-sm text-muted-foreground mt-1">
                          For enterprise monitoring, integrate with Azure Monitor, Log Analytics, and create custom dashboards.
                        </p>
                        <Badge className="mt-2 bg-violet-500/20 text-violet-700 dark:text-violet-300">
                          Azure Monitor
                        </Badge>
                      </CardContent>
                    </Card>
                  </div>
                </CardContent>
              </Card>
            </div>

            <Card className="border-violet-500/20">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-lg">
                  <Code className="h-5 w-5 text-violet-500" />
                  Activity Log Query Sample
                </CardTitle>
                <CardDescription>
                  PowerShell script to retrieve Power BI activity logs
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="relative">
                  <div className="flex items-center justify-between mb-2">
                    <Label>PowerShell Script</Label>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => copyToClipboard(`# Connect to Power BI Service
Connect-PowerBIServiceAccount

# Get activity events for the last 24 hours
$startDate = (Get-Date).AddDays(-1).ToString("yyyy-MM-ddTHH:mm:ss")
$endDate = (Get-Date).ToString("yyyy-MM-ddTHH:mm:ss")

$activities = Get-PowerBIActivityEvent -StartDateTime $startDate -EndDateTime $endDate

# Filter for refresh events
$refreshEvents = $activities | ConvertFrom-Json | Where-Object { $_.Activity -eq "RefreshDataset" }

# Export to CSV
$refreshEvents | Export-Csv -Path "RefreshActivityLog.csv" -NoTypeInformation

# Display summary
$refreshEvents | Group-Object DatasetName | Select-Object Name, Count | Sort-Object Count -Descending`)}
                      data-testid="button-copy-activity-log"
                    >
                      <Copy className="h-4 w-4 mr-1" />
                      Copy
                    </Button>
                  </div>
                  <ScrollArea className="h-[200px]">
                    <pre className="p-4 bg-muted rounded-lg text-xs overflow-x-auto" data-testid="code-activity-log">
                      <code>{`# Connect to Power BI Service
Connect-PowerBIServiceAccount

# Get activity events for the last 24 hours
$startDate = (Get-Date).AddDays(-1).ToString("yyyy-MM-ddTHH:mm:ss")
$endDate = (Get-Date).ToString("yyyy-MM-ddTHH:mm:ss")

$activities = Get-PowerBIActivityEvent -StartDateTime $startDate -EndDateTime $endDate

# Filter for refresh events
$refreshEvents = $activities | ConvertFrom-Json | Where-Object { $_.Activity -eq "RefreshDataset" }

# Export to CSV
$refreshEvents | Export-Csv -Path "RefreshActivityLog.csv" -NoTypeInformation

# Display summary
$refreshEvents | Group-Object DatasetName | Select-Object Name, Count | Sort-Object Count -Descending`}</code>
                    </pre>
                  </ScrollArea>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="automation-options" className="mt-6">
          <div className="grid gap-6">
            {automationOptions.map(option => (
              <Card key={option.id} className="border-violet-500/20" data-testid={`card-automation-${option.id}`}>
                <CardHeader>
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <div className="flex items-center gap-3">
                      {option.name.includes("Power Automate") && <Workflow className="h-6 w-6 text-violet-500" />}
                      {option.name.includes("Data Factory") && <Database className="h-6 w-6 text-violet-500" />}
                      {option.name.includes("REST API") && <Code className="h-6 w-6 text-violet-500" />}
                      {option.name.includes("Monitor") && <Bell className="h-6 w-6 text-violet-500" />}
                      {option.name.includes("Fabric") && <Cloud className="h-6 w-6 text-violet-500" />}
                      <div>
                        <CardTitle className="text-lg">{option.name}</CardTitle>
                        <CardDescription>{option.description}</CardDescription>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm text-muted-foreground">Complexity:</span>
                      {getComplexityBadge(option.complexity)}
                    </div>
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="mb-4 p-3 bg-violet-500/5 rounded-lg">
                    <h4 className="font-medium mb-1">Use Case</h4>
                    <p className="text-sm text-muted-foreground">{option.useCase}</p>
                  </div>
                  <div className="relative">
                    <div className="flex items-center justify-between mb-2">
                      <Label>Sample Code</Label>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => copyToClipboard(option.sampleCode)}
                        data-testid={`button-copy-${option.id}`}
                      >
                        <Copy className="h-4 w-4 mr-1" />
                        Copy
                      </Button>
                    </div>
                    <ScrollArea className="h-[200px]">
                      <pre className="p-4 bg-muted rounded-lg text-xs overflow-x-auto" data-testid={`code-${option.id}`}>
                        <code>{option.sampleCode}</code>
                      </pre>
                    </ScrollArea>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
