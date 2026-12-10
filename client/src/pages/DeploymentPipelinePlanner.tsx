import { useState, useMemo, useEffect } from "react";
import { useMutation } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import type { DeploymentPlanResult } from "@shared/analytics";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { ScrollArea } from "@/components/ui/scroll-area";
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
import { SampleDataBadge } from "@/components/SampleDataBadge";
import { useToast } from "@/hooks/use-toast";
import { useToolStateAutosave } from "@/hooks/use-tool-state";
import { ToolStateSaveIndicator } from "@/components/ToolStateSaveIndicator";
import {
  GitBranch,
  ArrowRight,
  Plus,
  Trash2,
  Download,
  AlertTriangle,
  CheckCircle,
  Settings,
  Users,
  Folder,
  Play,
  Pause,
  RotateCcw,
  Clock,
  Shield,
  Database,
  FileText,
  Zap,
  Eye,
  Edit,
  RefreshCw,
  Calendar,
  UserCheck,
  AlertCircle,
  Info,
  ChevronRight,
  Layers,
  Send,
  Target,
  Copy,
} from "lucide-react";

interface QlikStream {
  id: string;
  name: string;
  department: string;
  appCount: number;
}

interface WorkspaceMapping {
  id: string;
  qlikStreamId: string;
  qlikStreamName: string;
  devWorkspace: string;
  testWorkspace: string;
  prodWorkspace: string;
}

interface PipelineStage {
  id: string;
  name: string;
  environment: "development" | "test" | "production";
  workspace: string;
  approvers: string[];
  autoApprove: boolean;
  deploymentType: "manual" | "scheduled" | "auto";
  schedule?: string;
}

interface ApprovalWorkflow {
  id: string;
  stageName: string;
  approverRole: string;
  approverEmail: string;
  notifyOnDeployment: boolean;
  requireAllApprovers: boolean;
}

interface DeploymentRule {
  id: string;
  name: string;
  triggerType: "manual" | "scheduled" | "on-commit";
  schedule?: string;
  rollbackEnabled: boolean;
  rollbackTimeoutMinutes: number;
  notifyOnSuccess: boolean;
  notifyOnFailure: boolean;
}

interface EnvironmentDataSource {
  id: string;
  sourceName: string;
  devConnection: string;
  testConnection: string;
  prodConnection: string;
  dataType: "sql" | "sharepoint" | "api" | "file" | "dataverse";
}

interface DeploymentPlan {
  workspaceMappings: WorkspaceMapping[];
  stages: PipelineStage[];
  approvalWorkflows: ApprovalWorkflow[];
  deploymentRules: DeploymentRule[];
  dataSources: EnvironmentDataSource[];
}

const DEMO_STREAMS: QlikStream[] = [
  { id: "stream-1", name: "Finance Analytics", department: "Finance", appCount: 12 },
  { id: "stream-2", name: "Sales Dashboard", department: "Sales", appCount: 8 },
  { id: "stream-3", name: "HR Reports", department: "Human Resources", appCount: 5 },
  { id: "stream-4", name: "Operations Metrics", department: "Operations", appCount: 15 },
  { id: "stream-5", name: "Executive KPIs", department: "Executive", appCount: 4 },
];

const APPROVER_ROLES = [
  "IT Admin",
  "Business Owner",
  "Data Steward",
  "Security Officer",
  "Release Manager",
];

const DEMO_APPROVER_EMAILS: Record<string, string> = {
  "IT Admin": "it-admin@company.com",
  "Business Owner": "business-owner@company.com",
  "Data Steward": "data-steward@company.com",
  "Security Officer": "security@company.com",
  "Release Manager": "release-mgr@company.com",
};

const DEMO_WORKSPACE_MAPPINGS: WorkspaceMapping[] = [
  {
    id: "map-1",
    qlikStreamId: "stream-1",
    qlikStreamName: "Finance Analytics",
    devWorkspace: "Finance-Dev",
    testWorkspace: "Finance-Test",
    prodWorkspace: "Finance-Prod",
  },
  {
    id: "map-2",
    qlikStreamId: "stream-2",
    qlikStreamName: "Sales Dashboard",
    devWorkspace: "Sales-Dev",
    testWorkspace: "Sales-Test",
    prodWorkspace: "Sales-Prod",
  },
];

const DEMO_APPROVAL_WORKFLOWS: ApprovalWorkflow[] = [
  {
    id: "approval-1",
    stageName: "Test/UAT",
    approverRole: "Business Owner",
    approverEmail: "business-owner@company.com",
    notifyOnDeployment: true,
    requireAllApprovers: false,
  },
  {
    id: "approval-2",
    stageName: "Production",
    approverRole: "IT Admin",
    approverEmail: "it-admin@company.com",
    notifyOnDeployment: true,
    requireAllApprovers: true,
  },
  {
    id: "approval-3",
    stageName: "Production",
    approverRole: "Release Manager",
    approverEmail: "release-mgr@company.com",
    notifyOnDeployment: true,
    requireAllApprovers: true,
  },
];

const DEMO_DEPLOYMENT_RULES: DeploymentRule[] = [
  {
    id: "rule-1",
    name: "Standard Deployment",
    triggerType: "manual",
    rollbackEnabled: true,
    rollbackTimeoutMinutes: 60,
    notifyOnSuccess: true,
    notifyOnFailure: true,
  },
  {
    id: "rule-2",
    name: "Scheduled Nightly Deploy",
    triggerType: "scheduled",
    schedule: "0 2 * * *",
    rollbackEnabled: true,
    rollbackTimeoutMinutes: 120,
    notifyOnSuccess: false,
    notifyOnFailure: true,
  },
];

const DEMO_DATA_SOURCES: EnvironmentDataSource[] = [
  {
    id: "ds-1",
    sourceName: "Sales Database",
    devConnection: "Server=dev-sql;Database=Sales_Dev",
    testConnection: "Server=test-sql;Database=Sales_Test",
    prodConnection: "Server=prod-sql;Database=Sales_Prod",
    dataType: "sql",
  },
  {
    id: "ds-2",
    sourceName: "SharePoint Reports",
    devConnection: "https://company.sharepoint.com/sites/dev-reports",
    testConnection: "https://company.sharepoint.com/sites/test-reports",
    prodConnection: "https://company.sharepoint.com/sites/prod-reports",
    dataType: "sharepoint",
  },
  {
    id: "ds-3",
    sourceName: "CRM API",
    devConnection: "https://api-dev.crm.company.com",
    testConnection: "https://api-test.crm.company.com",
    prodConnection: "https://api.crm.company.com",
    dataType: "api",
  },
];

interface DeploymentPlannerSavedState {
  workspaceMappings: WorkspaceMapping[];
  pipelineStages: PipelineStage[];
  approvalWorkflows: ApprovalWorkflow[];
  deploymentRules: DeploymentRule[];
  dataSources: EnvironmentDataSource[];
}

/**
 * Task #286 — demo fixture rows are NEVER persisted as user data (honesty
 * policy). Stripping is unconditional (not gated on isDemoMode, which arrives
 * async) so a save that races the demo toggle can't leak sample rows.
 */
function sanitizeDeploymentPlannerState(
  s: DeploymentPlannerSavedState,
): DeploymentPlannerSavedState {
  return {
    ...s,
    workspaceMappings: (s.workspaceMappings ?? []).filter(
      m => !DEMO_WORKSPACE_MAPPINGS.some(d => d.id === m.id),
    ),
    approvalWorkflows: (s.approvalWorkflows ?? []).filter(
      w => !DEMO_APPROVAL_WORKFLOWS.some(d => d.id === w.id),
    ),
    deploymentRules: (s.deploymentRules ?? []).filter(
      r => !DEMO_DEPLOYMENT_RULES.some(d => d.id === r.id),
    ),
    dataSources: (s.dataSources ?? []).filter(
      ds => !DEMO_DATA_SOURCES.some(d => d.id === ds.id),
    ),
  };
}

export default function DeploymentPipelinePlanner() {
  const { isDemoMode } = useDemoMode();
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState("workspace-mapping");

  const [workspaceMappings, setWorkspaceMappings] = useState<WorkspaceMapping[]>([]);

  const [pipelineStages, setPipelineStages] = useState<PipelineStage[]>([
    {
      id: "stage-1",
      name: "Development",
      environment: "development",
      workspace: "Development",
      approvers: [],
      autoApprove: true,
      deploymentType: "auto",
    },
    {
      id: "stage-2",
      name: "Test/UAT",
      environment: "test",
      workspace: "Test",
      approvers: ["Business Owner", "Data Steward"],
      autoApprove: false,
      deploymentType: "manual",
    },
    {
      id: "stage-3",
      name: "Production",
      environment: "production",
      workspace: "Production",
      approvers: ["IT Admin", "Business Owner", "Release Manager"],
      autoApprove: false,
      deploymentType: "manual",
    },
  ]);

  const [approvalWorkflows, setApprovalWorkflows] = useState<ApprovalWorkflow[]>([]);

  const [deploymentRules, setDeploymentRules] = useState<DeploymentRule[]>([]);

  const [dataSources, setDataSources] = useState<EnvironmentDataSource[]>([]);

  useEffect(() => {
    if (isDemoMode) {
      setWorkspaceMappings(prev => (prev.length === 0 ? DEMO_WORKSPACE_MAPPINGS : prev));
      setApprovalWorkflows(prev => (prev.length === 0 ? DEMO_APPROVAL_WORKFLOWS : prev));
      setDeploymentRules(prev => (prev.length === 0 ? DEMO_DEPLOYMENT_RULES : prev));
      setDataSources(prev => (prev.length === 0 ? DEMO_DATA_SOURCES : prev));
    } else {
      setWorkspaceMappings(prev => prev.filter(m => !DEMO_WORKSPACE_MAPPINGS.some(d => d.id === m.id)));
      setApprovalWorkflows(prev => prev.filter(w => !DEMO_APPROVAL_WORKFLOWS.some(d => d.id === w.id)));
      setDeploymentRules(prev => prev.filter(r => !DEMO_DEPLOYMENT_RULES.some(d => d.id === r.id)));
      setDataSources(prev => prev.filter(ds => !DEMO_DATA_SOURCES.some(d => d.id === ds.id)));
    }
  }, [isDemoMode]);

  const { status: saveStatus, retry: retrySave, keepMine, useServerVersion } = useToolStateAutosave<DeploymentPlannerSavedState>({
    toolKey: "deployment-pipeline-planner",
    state: { workspaceMappings, pipelineStages, approvalWorkflows, deploymentRules, dataSources },
    restore: (saved) => {
      setWorkspaceMappings(saved.workspaceMappings ?? []);
      if (saved.pipelineStages?.length) setPipelineStages(saved.pipelineStages);
      setApprovalWorkflows(saved.approvalWorkflows ?? []);
      setDeploymentRules(saved.deploymentRules ?? []);
      setDataSources(saved.dataSources ?? []);
    },
    sanitize: sanitizeDeploymentPlannerState,
  });

  const [selectedStream, setSelectedStream] = useState<string>("");
  const [newDevWorkspace, setNewDevWorkspace] = useState("");
  const [newTestWorkspace, setNewTestWorkspace] = useState("");
  const [newProdWorkspace, setNewProdWorkspace] = useState("");

  const addWorkspaceMapping = () => {
    if (!selectedStream || !newDevWorkspace || !newTestWorkspace || !newProdWorkspace) {
      toast({
        title: "Missing Information",
        description: "Please fill in all workspace fields",
        variant: "destructive",
      });
      return;
    }

    const streamName = isDemoMode
      ? DEMO_STREAMS.find(s => s.id === selectedStream)?.name
      : selectedStream.trim();
    if (!streamName) return;

    const newMapping: WorkspaceMapping = {
      id: `map-${Date.now()}`,
      qlikStreamId: isDemoMode ? selectedStream : `stream-${Date.now()}`,
      qlikStreamName: streamName,
      devWorkspace: newDevWorkspace,
      testWorkspace: newTestWorkspace,
      prodWorkspace: newProdWorkspace,
    };

    setWorkspaceMappings([...workspaceMappings, newMapping]);
    setSelectedStream("");
    setNewDevWorkspace("");
    setNewTestWorkspace("");
    setNewProdWorkspace("");

    toast({
      title: "Mapping Added",
      description: `Workspace mapping for ${streamName} has been created`,
    });
  };

  const removeWorkspaceMapping = (id: string) => {
    setWorkspaceMappings(workspaceMappings.filter(m => m.id !== id));
    toast({
      title: "Mapping Removed",
      description: "Workspace mapping has been deleted",
    });
  };

  const addApprovalWorkflow = () => {
    const newWorkflow: ApprovalWorkflow = {
      id: `approval-${Date.now()}`,
      stageName: "Test/UAT",
      approverRole: "Business Owner",
      approverEmail: isDemoMode ? DEMO_APPROVER_EMAILS["Business Owner"] : "",
      notifyOnDeployment: true,
      requireAllApprovers: false,
    };
    setApprovalWorkflows([...approvalWorkflows, newWorkflow]);
    toast({
      title: "Workflow Added",
      description: "New approval workflow has been created",
    });
  };

  const removeApprovalWorkflow = (id: string) => {
    setApprovalWorkflows(approvalWorkflows.filter(w => w.id !== id));
  };

  const addDeploymentRule = () => {
    const newRule: DeploymentRule = {
      id: `rule-${Date.now()}`,
      name: "New Deployment Rule",
      triggerType: "manual",
      rollbackEnabled: true,
      rollbackTimeoutMinutes: 60,
      notifyOnSuccess: true,
      notifyOnFailure: true,
    };
    setDeploymentRules([...deploymentRules, newRule]);
    toast({
      title: "Rule Added",
      description: "New deployment rule has been created",
    });
  };

  const removeDeploymentRule = (id: string) => {
    setDeploymentRules(deploymentRules.filter(r => r.id !== id));
  };

  const addDataSource = () => {
    const newSource: EnvironmentDataSource = {
      id: `ds-${Date.now()}`,
      sourceName: "New Data Source",
      devConnection: "",
      testConnection: "",
      prodConnection: "",
      dataType: "sql",
    };
    setDataSources([...dataSources, newSource]);
    toast({
      title: "Data Source Added",
      description: "New data source mapping has been created",
    });
  };

  const removeDataSource = (id: string) => {
    setDataSources(dataSources.filter(ds => ds.id !== id));
  };

  const planMutation = useMutation<DeploymentPlanResult, Error, void>({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/analytics/deployment-pipelines", {
        workspaceMappings: workspaceMappings.map((m) => ({
          qlikStreamName: m.qlikStreamName, devWorkspace: m.devWorkspace,
          testWorkspace: m.testWorkspace, prodWorkspace: m.prodWorkspace,
        })),
        stages: pipelineStages.map((s) => ({
          name: s.name, environment: s.environment, workspace: s.workspace,
          approvers: s.approvers, autoApprove: s.autoApprove, deploymentType: s.deploymentType,
        })),
        approvalWorkflows: approvalWorkflows.map((a) => ({
          stageName: a.stageName, approverRole: a.approverRole, approverEmail: a.approverEmail,
        })),
        deploymentRules: deploymentRules.map((r) => ({
          name: r.name, triggerType: r.triggerType,
          rollbackEnabled: r.rollbackEnabled, rollbackTimeoutMinutes: r.rollbackTimeoutMinutes,
        })),
        dataSources: dataSources.map((d) => ({
          sourceName: d.sourceName, devConnection: d.devConnection,
          testConnection: d.testConnection, prodConnection: d.prodConnection, dataType: d.dataType,
        })),
      });
      return (await res.json()) as DeploymentPlanResult;
    },
  });

  const exportDeploymentPlan = () => {
    planMutation.mutate(undefined, {
      onSuccess: (result) => {
        const blob = new Blob([result.markdown], { type: "text/markdown" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "deployment-pipeline-plan.md";
        a.click();
        URL.revokeObjectURL(url);
        const criticalIssues = result.validationIssues.filter((i) => i.severity === "critical").length;
        toast({
          title: "Plan Exported",
          description: criticalIssues > 0
            ? `Exported with ${criticalIssues} critical issue(s) — review before deploying.`
            : `Estimated rollout: ${result.estimatedRolloutDays} days.`,
          variant: criticalIssues > 0 ? "destructive" : "default",
        });
      },
      onError: () => {
        toast({ title: "Export failed", variant: "destructive" });
      },
    });
  };

  const generateMarkdownPlan = (plan: DeploymentPlan): string => {
    let md = "# Power BI Deployment Pipeline Plan\n\n";
    md += `Generated: ${new Date().toLocaleDateString()}\n\n`;

    md += "## Workspace Mappings\n\n";
    md += "| Qlik Stream | Dev Workspace | Test Workspace | Prod Workspace |\n";
    md += "|-------------|---------------|----------------|----------------|\n";
    plan.workspaceMappings.forEach(m => {
      md += `| ${m.qlikStreamName} | ${m.devWorkspace} | ${m.testWorkspace} | ${m.prodWorkspace} |\n`;
    });

    md += "\n## Pipeline Stages\n\n";
    plan.stages.forEach(stage => {
      md += `### ${stage.name}\n`;
      md += `- **Environment:** ${stage.environment}\n`;
      md += `- **Workspace:** ${stage.workspace}\n`;
      md += `- **Deployment Type:** ${stage.deploymentType}\n`;
      md += `- **Auto Approve:** ${stage.autoApprove ? "Yes" : "No"}\n`;
      if (stage.approvers.length > 0) {
        md += `- **Approvers:** ${stage.approvers.join(", ")}\n`;
      }
      md += "\n";
    });

    md += "## Approval Workflows\n\n";
    md += "| Stage | Approver Role | Email | Notify | Require All |\n";
    md += "|-------|---------------|-------|--------|-------------|\n";
    plan.approvalWorkflows.forEach(w => {
      md += `| ${w.stageName} | ${w.approverRole} | ${w.approverEmail} | ${w.notifyOnDeployment ? "Yes" : "No"} | ${w.requireAllApprovers ? "Yes" : "No"} |\n`;
    });

    md += "\n## Deployment Rules\n\n";
    plan.deploymentRules.forEach(rule => {
      md += `### ${rule.name}\n`;
      md += `- **Trigger:** ${rule.triggerType}${rule.schedule ? ` (${rule.schedule})` : ""}\n`;
      md += `- **Rollback Enabled:** ${rule.rollbackEnabled ? "Yes" : "No"}\n`;
      md += `- **Rollback Timeout:** ${rule.rollbackTimeoutMinutes} minutes\n`;
      md += `- **Notify on Success:** ${rule.notifyOnSuccess ? "Yes" : "No"}\n`;
      md += `- **Notify on Failure:** ${rule.notifyOnFailure ? "Yes" : "No"}\n`;
      md += "\n";
    });

    md += "## Environment Data Sources\n\n";
    md += "| Source Name | Type | Dev | Test | Prod |\n";
    md += "|-------------|------|-----|------|------|\n";
    plan.dataSources.forEach(ds => {
      md += `| ${ds.sourceName} | ${ds.dataType.toUpperCase()} | ${ds.devConnection} | ${ds.testConnection} | ${ds.prodConnection} |\n`;
    });

    return md;
  };

  const copyPlanToClipboard = () => {
    const plan: DeploymentPlan = {
      workspaceMappings,
      stages: pipelineStages,
      approvalWorkflows,
      deploymentRules,
      dataSources,
    };

    const markdown = generateMarkdownPlan(plan);
    navigator.clipboard.writeText(markdown);
    toast({
      title: "Copied to Clipboard",
      description: "Deployment plan has been copied as Markdown",
    });
  };

  const getStageColor = (env: string) => {
    switch (env) {
      case "development":
        return "bg-blue-500";
      case "test":
        return "bg-yellow-500";
      case "production":
        return "bg-green-500";
      default:
        return "bg-gray-500";
    }
  };

  const getDataTypeIcon = (type: string) => {
    switch (type) {
      case "sql":
        return <Database className="h-4 w-4" />;
      case "sharepoint":
        return <Folder className="h-4 w-4" />;
      case "api":
        return <Zap className="h-4 w-4" />;
      case "file":
        return <FileText className="h-4 w-4" />;
      default:
        return <Database className="h-4 w-4" />;
    }
  };

  return (
    <div className="flex flex-col gap-6 p-6">
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-orange-500/10">
              <GitBranch className="h-5 w-5 text-orange-500" />
            </div>
            <div>
              <h1 className="text-2xl font-bold flex items-center gap-2" data-testid="text-page-title">
                Deployment Pipeline Planner
                <SampleDataBadge testId="badge-sample-data-deployment-planner" />
              </h1>
              <p className="text-muted-foreground">
                Plan and configure Power BI deployment pipelines for Dev/Test/Prod ALM strategy
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <ToolStateSaveIndicator status={saveStatus} onRetry={retrySave} onKeepMine={keepMine} onUseServerVersion={useServerVersion} />
            <Button
              variant="outline"
              onClick={copyPlanToClipboard}
              data-testid="button-copy-plan"
            >
              <Copy className="mr-2 h-4 w-4" />
              Copy Plan
            </Button>
            <Button
              onClick={exportDeploymentPlan}
              className="bg-orange-500 hover:bg-orange-600"
              data-testid="button-export-plan"
            >
              <Download className="mr-2 h-4 w-4" />
              Export Plan
            </Button>
          </div>
        </div>
      </div>

      <Card className="border-orange-500/20">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-lg">
            <Layers className="h-5 w-5 text-orange-500" />
            Pipeline Flow Diagram
          </CardTitle>
          <CardDescription>
            Visual representation of your deployment pipeline stages
          </CardDescription>
        </CardHeader>
        <CardContent>
          {/* flex-wrap: containment guard so longer labels or narrower shells
              can't push stages past the card border (#549). */}
          <div className="flex flex-wrap items-center justify-center gap-4 py-8" data-testid="diagram-pipeline-flow">
            {pipelineStages.map((stage, index) => (
              <div key={stage.id} className="flex max-w-full items-center gap-4">
                <div className="flex flex-col items-center gap-2">
                  <div
                    className={`flex h-20 w-32 flex-col items-center justify-center rounded-lg border-2 ${
                      stage.environment === "development"
                        ? "border-blue-500 bg-blue-500/10"
                        : stage.environment === "test"
                        ? "border-yellow-500 bg-yellow-500/10"
                        : "border-green-500 bg-green-500/10"
                    }`}
                  >
                    {/* Stage names are user-persisted and unbounded — truncate
                        inside the fixed-width block instead of spilling (#549). */}
                    <span className="max-w-full truncate px-2 font-semibold" title={stage.name}>{stage.name}</span>
                    <Badge
                      variant="secondary"
                      className={`mt-1 text-xs ${
                        stage.environment === "development"
                          ? "bg-blue-500/20 text-blue-700 dark:text-blue-300"
                          : stage.environment === "test"
                          ? "bg-yellow-500/20 text-yellow-700 dark:text-yellow-300"
                          : "bg-green-500/20 text-green-700 dark:text-green-300"
                      }`}
                    >
                      {stage.deploymentType}
                    </Badge>
                  </div>
                  <div className="flex items-center gap-1 text-xs text-muted-foreground">
                    {stage.autoApprove ? (
                      <>
                        <Zap className="h-3 w-3" />
                        Auto
                      </>
                    ) : (
                      <>
                        <UserCheck className="h-3 w-3" />
                        {stage.approvers.length} approver{stage.approvers.length !== 1 ? "s" : ""}
                      </>
                    )}
                  </div>
                </div>
                {index < pipelineStages.length - 1 && (
                  <div className="flex items-center gap-2">
                    <ChevronRight className="h-6 w-6 text-orange-500" />
                    <ArrowRight className="h-5 w-5 text-muted-foreground" />
                  </div>
                )}
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
        <TabsList className="grid w-full grid-cols-5 bg-orange-500/10" data-testid="tabs-pipeline-config">
          <TabsTrigger value="workspace-mapping" data-testid="tab-workspace-mapping">
            <Folder className="mr-2 h-4 w-4" />
            Workspace Mapping
          </TabsTrigger>
          <TabsTrigger value="pipeline-stages" data-testid="tab-pipeline-stages">
            <GitBranch className="mr-2 h-4 w-4" />
            Pipeline Stages
          </TabsTrigger>
          <TabsTrigger value="approval-workflow" data-testid="tab-approval-workflow">
            <UserCheck className="mr-2 h-4 w-4" />
            Approval Workflow
          </TabsTrigger>
          <TabsTrigger value="deployment-rules" data-testid="tab-deployment-rules">
            <Settings className="mr-2 h-4 w-4" />
            Deployment Rules
          </TabsTrigger>
          <TabsTrigger value="environment-settings" data-testid="tab-environment-settings">
            <Database className="mr-2 h-4 w-4" />
            Environment Settings
          </TabsTrigger>
        </TabsList>

        <TabsContent value="workspace-mapping" className="mt-6">
          <div className="grid gap-6 lg:grid-cols-3">
            <Card className="lg:col-span-1">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-lg">
                  <Plus className="h-5 w-5 text-orange-500" />
                  Add Workspace Mapping
                </CardTitle>
                <CardDescription>
                  Map Qlik streams to Power BI workspace environments
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Label>Qlik Stream</Label>
                  {isDemoMode ? (
                    <Select value={selectedStream} onValueChange={setSelectedStream}>
                      <SelectTrigger data-testid="select-qlik-stream">
                        <SelectValue placeholder="Select a stream" />
                      </SelectTrigger>
                      <SelectContent>
                        {DEMO_STREAMS.map(stream => (
                          <SelectItem key={stream.id} value={stream.id}>
                            {stream.name} ({stream.appCount} apps)
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : (
                    <Input
                      placeholder="e.g., Finance Analytics"
                      value={selectedStream}
                      onChange={(e) => setSelectedStream(e.target.value)}
                      data-testid="input-qlik-stream"
                    />
                  )}
                </div>
                <div className="space-y-2">
                  <Label>Development Workspace</Label>
                  <Input
                    placeholder="e.g., Finance-Dev"
                    value={newDevWorkspace}
                    onChange={(e) => setNewDevWorkspace(e.target.value)}
                    data-testid="input-dev-workspace"
                  />
                </div>
                <div className="space-y-2">
                  <Label>Test Workspace</Label>
                  <Input
                    placeholder="e.g., Finance-Test"
                    value={newTestWorkspace}
                    onChange={(e) => setNewTestWorkspace(e.target.value)}
                    data-testid="input-test-workspace"
                  />
                </div>
                <div className="space-y-2">
                  <Label>Production Workspace</Label>
                  <Input
                    placeholder="e.g., Finance-Prod"
                    value={newProdWorkspace}
                    onChange={(e) => setNewProdWorkspace(e.target.value)}
                    data-testid="input-prod-workspace"
                  />
                </div>
                <Button
                  className="w-full bg-orange-500 hover:bg-orange-600"
                  onClick={addWorkspaceMapping}
                  data-testid="button-add-mapping"
                >
                  <Plus className="mr-2 h-4 w-4" />
                  Add Mapping
                </Button>
              </CardContent>
            </Card>

            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-lg">
                  <Folder className="h-5 w-5 text-orange-500" />
                  Workspace Mappings
                </CardTitle>
                <CardDescription>
                  {workspaceMappings.length} mapping{workspaceMappings.length !== 1 ? "s" : ""} configured
                </CardDescription>
              </CardHeader>
              <CardContent>
                <ScrollArea className="h-[400px]">
                  <Table data-testid="table-workspace-mappings">
                    <TableHeader>
                      <TableRow>
                        <TableHead>Qlik Stream</TableHead>
                        <TableHead>Dev Workspace</TableHead>
                        <TableHead>Test Workspace</TableHead>
                        <TableHead>Prod Workspace</TableHead>
                        <TableHead className="w-[80px]">Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {workspaceMappings.map(mapping => (
                        <TableRow key={mapping.id} data-testid={`row-mapping-${mapping.id}`}>
                          <TableCell className="font-medium">
                            {mapping.qlikStreamName}
                          </TableCell>
                          <TableCell>
                            <Badge variant="secondary" className="bg-blue-500/10 text-blue-700 dark:text-blue-300">
                              {mapping.devWorkspace}
                            </Badge>
                          </TableCell>
                          <TableCell>
                            <Badge variant="secondary" className="bg-yellow-500/10 text-yellow-700 dark:text-yellow-300">
                              {mapping.testWorkspace}
                            </Badge>
                          </TableCell>
                          <TableCell>
                            <Badge variant="secondary" className="bg-green-500/10 text-green-700 dark:text-green-300">
                              {mapping.prodWorkspace}
                            </Badge>
                          </TableCell>
                          <TableCell>
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => removeWorkspaceMapping(mapping.id)}
                              data-testid={`button-delete-mapping-${mapping.id}`}
                            >
                              <Trash2 className="h-4 w-4 text-destructive" />
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                      {workspaceMappings.length === 0 && (
                        <TableRow>
                          <TableCell colSpan={5} className="text-center text-muted-foreground">
                            No workspace mappings configured. Add one to get started.
                          </TableCell>
                        </TableRow>
                      )}
                    </TableBody>
                  </Table>
                </ScrollArea>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="pipeline-stages" className="mt-6">
          <div className="grid gap-6">
            {pipelineStages.map((stage, index) => (
              <Card key={stage.id} className="border-orange-500/20" data-testid={`card-stage-${stage.id}`}>
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <div
                        className={`flex h-8 w-8 items-center justify-center rounded-full text-white font-semibold ${getStageColor(stage.environment)}`}
                      >
                        {index + 1}
                      </div>
                      <div>
                        <CardTitle className="text-lg">{stage.name}</CardTitle>
                        <CardDescription>
                          {stage.environment.charAt(0).toUpperCase() + stage.environment.slice(1)} Environment
                        </CardDescription>
                      </div>
                    </div>
                    <Badge
                      variant="secondary"
                      className={`${
                        stage.environment === "development"
                          ? "bg-blue-500/10 text-blue-700 dark:text-blue-300"
                          : stage.environment === "test"
                          ? "bg-yellow-500/10 text-yellow-700 dark:text-yellow-300"
                          : "bg-green-500/10 text-green-700 dark:text-green-300"
                      }`}
                    >
                      {stage.workspace}
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="grid gap-4 md:grid-cols-3">
                    <div className="space-y-2">
                      <Label>Deployment Type</Label>
                      <Select
                        value={stage.deploymentType}
                        onValueChange={(value: "manual" | "scheduled" | "auto") => {
                          const updated = pipelineStages.map(s =>
                            s.id === stage.id ? { ...s, deploymentType: value } : s
                          );
                          setPipelineStages(updated);
                        }}
                      >
                        <SelectTrigger data-testid={`select-deployment-type-${stage.id}`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="manual">Manual</SelectItem>
                          <SelectItem value="scheduled">Scheduled</SelectItem>
                          <SelectItem value="auto">Automatic</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="flex items-center space-x-2">
                      <Switch
                        id={`auto-approve-${stage.id}`}
                        checked={stage.autoApprove}
                        onCheckedChange={(checked) => {
                          const updated = pipelineStages.map(s =>
                            s.id === stage.id ? { ...s, autoApprove: checked } : s
                          );
                          setPipelineStages(updated);
                        }}
                        data-testid={`switch-auto-approve-${stage.id}`}
                      />
                      <Label htmlFor={`auto-approve-${stage.id}`}>Auto-approve deployments</Label>
                    </div>
                    <div className="space-y-2">
                      <Label>Approvers</Label>
                      <div className="flex flex-wrap gap-1">
                        {stage.approvers.length > 0 ? (
                          stage.approvers.map((approver, i) => (
                            <Badge key={i} variant="outline" className="text-xs">
                              <UserCheck className="mr-1 h-3 w-3" />
                              {approver}
                            </Badge>
                          ))
                        ) : (
                          <span className="text-sm text-muted-foreground">No approvers required</span>
                        )}
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </TabsContent>

        <TabsContent value="approval-workflow" className="mt-6">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="flex items-center gap-2 text-lg">
                    <UserCheck className="h-5 w-5 text-orange-500" />
                    Approval Workflows
                  </CardTitle>
                  <CardDescription>
                    Configure who approves deployments at each stage
                  </CardDescription>
                </div>
                <Button
                  onClick={addApprovalWorkflow}
                  className="bg-orange-500 hover:bg-orange-600"
                  data-testid="button-add-approval"
                >
                  <Plus className="mr-2 h-4 w-4" />
                  Add Approver
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              <ScrollArea className="h-[400px]">
                <Table data-testid="table-approval-workflows">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Stage</TableHead>
                      <TableHead>Approver Role</TableHead>
                      <TableHead>Email</TableHead>
                      <TableHead>Notify on Deploy</TableHead>
                      <TableHead>Require All</TableHead>
                      <TableHead className="w-[80px]">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {approvalWorkflows.map(workflow => (
                      <TableRow key={workflow.id} data-testid={`row-approval-${workflow.id}`}>
                        <TableCell>
                          <Select
                            value={workflow.stageName}
                            onValueChange={(value) => {
                              const updated = approvalWorkflows.map(w =>
                                w.id === workflow.id ? { ...w, stageName: value } : w
                              );
                              setApprovalWorkflows(updated);
                            }}
                          >
                            <SelectTrigger data-testid={`select-stage-${workflow.id}`}>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="Development">Development</SelectItem>
                              <SelectItem value="Test/UAT">Test/UAT</SelectItem>
                              <SelectItem value="Production">Production</SelectItem>
                            </SelectContent>
                          </Select>
                        </TableCell>
                        <TableCell>
                          <Select
                            value={workflow.approverRole}
                            onValueChange={(value) => {
                              const demoEmail = isDemoMode ? DEMO_APPROVER_EMAILS[value] : undefined;
                              const updated = approvalWorkflows.map(w =>
                                w.id === workflow.id
                                  ? { ...w, approverRole: value, approverEmail: demoEmail ?? w.approverEmail }
                                  : w
                              );
                              setApprovalWorkflows(updated);
                            }}
                          >
                            <SelectTrigger data-testid={`select-approver-${workflow.id}`}>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {APPROVER_ROLES.map(role => (
                                <SelectItem key={role} value={role}>
                                  {role}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </TableCell>
                        <TableCell>
                          <Input
                            value={workflow.approverEmail}
                            placeholder="approver@yourdomain.com"
                            onChange={(e) => {
                              const updated = approvalWorkflows.map(w =>
                                w.id === workflow.id ? { ...w, approverEmail: e.target.value } : w
                              );
                              setApprovalWorkflows(updated);
                            }}
                            data-testid={`input-approver-email-${workflow.id}`}
                          />
                        </TableCell>
                        <TableCell>
                          <Switch
                            checked={workflow.notifyOnDeployment}
                            onCheckedChange={(checked) => {
                              const updated = approvalWorkflows.map(w =>
                                w.id === workflow.id ? { ...w, notifyOnDeployment: checked } : w
                              );
                              setApprovalWorkflows(updated);
                            }}
                            data-testid={`switch-notify-${workflow.id}`}
                          />
                        </TableCell>
                        <TableCell>
                          <Switch
                            checked={workflow.requireAllApprovers}
                            onCheckedChange={(checked) => {
                              const updated = approvalWorkflows.map(w =>
                                w.id === workflow.id ? { ...w, requireAllApprovers: checked } : w
                              );
                              setApprovalWorkflows(updated);
                            }}
                            data-testid={`switch-require-all-${workflow.id}`}
                          />
                        </TableCell>
                        <TableCell>
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => removeApprovalWorkflow(workflow.id)}
                            data-testid={`button-delete-approval-${workflow.id}`}
                          >
                            <Trash2 className="h-4 w-4 text-destructive" />
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </ScrollArea>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="deployment-rules" className="mt-6">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="flex items-center gap-2 text-lg">
                    <Settings className="h-5 w-5 text-orange-500" />
                    Deployment Rules
                  </CardTitle>
                  <CardDescription>
                    Configure deployment triggers, schedules, and rollback options
                  </CardDescription>
                </div>
                <Button
                  onClick={addDeploymentRule}
                  className="bg-orange-500 hover:bg-orange-600"
                  data-testid="button-add-rule"
                >
                  <Plus className="mr-2 h-4 w-4" />
                  Add Rule
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              <div className="grid gap-4">
                {deploymentRules.map(rule => (
                  <Card key={rule.id} className="border-dashed" data-testid={`card-rule-${rule.id}`}>
                    <CardContent className="pt-4">
                      <div className="grid gap-4 md:grid-cols-6">
                        <div className="space-y-2 md:col-span-2">
                          <Label>Rule Name</Label>
                          <Input
                            value={rule.name}
                            onChange={(e) => {
                              const updated = deploymentRules.map(r =>
                                r.id === rule.id ? { ...r, name: e.target.value } : r
                              );
                              setDeploymentRules(updated);
                            }}
                            data-testid={`input-rule-name-${rule.id}`}
                          />
                        </div>
                        <div className="space-y-2">
                          <Label>Trigger Type</Label>
                          <Select
                            value={rule.triggerType}
                            onValueChange={(value: "manual" | "scheduled" | "on-commit") => {
                              const updated = deploymentRules.map(r =>
                                r.id === rule.id ? { ...r, triggerType: value } : r
                              );
                              setDeploymentRules(updated);
                            }}
                          >
                            <SelectTrigger data-testid={`select-trigger-${rule.id}`}>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="manual">Manual</SelectItem>
                              <SelectItem value="scheduled">Scheduled</SelectItem>
                              <SelectItem value="on-commit">On Commit</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                        {rule.triggerType === "scheduled" && (
                          <div className="space-y-2">
                            <Label>Schedule (Cron)</Label>
                            <Input
                              value={rule.schedule || ""}
                              placeholder="0 2 * * *"
                              onChange={(e) => {
                                const updated = deploymentRules.map(r =>
                                  r.id === rule.id ? { ...r, schedule: e.target.value } : r
                                );
                                setDeploymentRules(updated);
                              }}
                              data-testid={`input-schedule-${rule.id}`}
                            />
                          </div>
                        )}
                        <div className="space-y-2">
                          <Label>Rollback Timeout (min)</Label>
                          <Input
                            type="number"
                            value={rule.rollbackTimeoutMinutes}
                            onChange={(e) => {
                              const updated = deploymentRules.map(r =>
                                r.id === rule.id ? { ...r, rollbackTimeoutMinutes: parseInt(e.target.value) || 60 } : r
                              );
                              setDeploymentRules(updated);
                            }}
                            data-testid={`input-rollback-timeout-${rule.id}`}
                          />
                        </div>
                        <div className="flex flex-col gap-2">
                          <div className="flex items-center space-x-2">
                            <Switch
                              id={`rollback-${rule.id}`}
                              checked={rule.rollbackEnabled}
                              onCheckedChange={(checked) => {
                                const updated = deploymentRules.map(r =>
                                  r.id === rule.id ? { ...r, rollbackEnabled: checked } : r
                                );
                                setDeploymentRules(updated);
                              }}
                              data-testid={`switch-rollback-${rule.id}`}
                            />
                            <Label htmlFor={`rollback-${rule.id}`} className="text-sm">Enable Rollback</Label>
                          </div>
                          <div className="flex items-center space-x-2">
                            <Switch
                              id={`notify-success-${rule.id}`}
                              checked={rule.notifyOnSuccess}
                              onCheckedChange={(checked) => {
                                const updated = deploymentRules.map(r =>
                                  r.id === rule.id ? { ...r, notifyOnSuccess: checked } : r
                                );
                                setDeploymentRules(updated);
                              }}
                              data-testid={`switch-notify-success-${rule.id}`}
                            />
                            <Label htmlFor={`notify-success-${rule.id}`} className="text-sm">Notify Success</Label>
                          </div>
                          <div className="flex items-center space-x-2">
                            <Switch
                              id={`notify-fail-${rule.id}`}
                              checked={rule.notifyOnFailure}
                              onCheckedChange={(checked) => {
                                const updated = deploymentRules.map(r =>
                                  r.id === rule.id ? { ...r, notifyOnFailure: checked } : r
                                );
                                setDeploymentRules(updated);
                              }}
                              data-testid={`switch-notify-failure-${rule.id}`}
                            />
                            <Label htmlFor={`notify-fail-${rule.id}`} className="text-sm">Notify Failure</Label>
                          </div>
                        </div>
                        <div className="flex items-center justify-end">
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => removeDeploymentRule(rule.id)}
                            data-testid={`button-delete-rule-${rule.id}`}
                          >
                            <Trash2 className="h-4 w-4 text-destructive" />
                          </Button>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="environment-settings" className="mt-6">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="flex items-center gap-2 text-lg">
                    <Database className="h-5 w-5 text-orange-500" />
                    Environment Data Source Mappings
                  </CardTitle>
                  <CardDescription>
                    Configure different data source connections for each environment
                  </CardDescription>
                </div>
                <Button
                  onClick={addDataSource}
                  className="bg-orange-500 hover:bg-orange-600"
                  data-testid="button-add-datasource"
                >
                  <Plus className="mr-2 h-4 w-4" />
                  Add Data Source
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              <ScrollArea className="h-[500px]">
                <div className="space-y-4">
                  {dataSources.map(ds => (
                    <Card key={ds.id} className="border-dashed" data-testid={`card-datasource-${ds.id}`}>
                      <CardContent className="pt-4">
                        <div className="grid gap-4">
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-3">
                              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-orange-500/10">
                                {getDataTypeIcon(ds.dataType)}
                              </div>
                              <div className="space-y-1">
                                <Input
                                  value={ds.sourceName}
                                  onChange={(e) => {
                                    const updated = dataSources.map(d =>
                                      d.id === ds.id ? { ...d, sourceName: e.target.value } : d
                                    );
                                    setDataSources(updated);
                                  }}
                                  className="h-8 font-medium"
                                  data-testid={`input-source-name-${ds.id}`}
                                />
                                <Select
                                  value={ds.dataType}
                                  onValueChange={(value: "sql" | "sharepoint" | "api" | "file" | "dataverse") => {
                                    const updated = dataSources.map(d =>
                                      d.id === ds.id ? { ...d, dataType: value } : d
                                    );
                                    setDataSources(updated);
                                  }}
                                >
                                  <SelectTrigger className="h-7 w-32" data-testid={`select-datatype-${ds.id}`}>
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="sql">SQL Server</SelectItem>
                                    <SelectItem value="sharepoint">SharePoint</SelectItem>
                                    <SelectItem value="api">REST API</SelectItem>
                                    <SelectItem value="file">File</SelectItem>
                                    <SelectItem value="dataverse">Dataverse</SelectItem>
                                  </SelectContent>
                                </Select>
                              </div>
                            </div>
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => removeDataSource(ds.id)}
                              data-testid={`button-delete-datasource-${ds.id}`}
                            >
                              <Trash2 className="h-4 w-4 text-destructive" />
                            </Button>
                          </div>
                          <div className="grid gap-4 md:grid-cols-3">
                            <div className="space-y-2">
                              <Label className="flex items-center gap-2">
                                <Badge variant="secondary" className="bg-blue-500/10 text-blue-700 dark:text-blue-300">
                                  DEV
                                </Badge>
                                Connection String
                              </Label>
                              <Textarea
                                value={ds.devConnection}
                                onChange={(e) => {
                                  const updated = dataSources.map(d =>
                                    d.id === ds.id ? { ...d, devConnection: e.target.value } : d
                                  );
                                  setDataSources(updated);
                                }}
                                placeholder="Development connection..."
                                className="h-20 text-sm"
                                data-testid={`input-dev-connection-${ds.id}`}
                              />
                            </div>
                            <div className="space-y-2">
                              <Label className="flex items-center gap-2">
                                <Badge variant="secondary" className="bg-yellow-500/10 text-yellow-700 dark:text-yellow-300">
                                  TEST
                                </Badge>
                                Connection String
                              </Label>
                              <Textarea
                                value={ds.testConnection}
                                onChange={(e) => {
                                  const updated = dataSources.map(d =>
                                    d.id === ds.id ? { ...d, testConnection: e.target.value } : d
                                  );
                                  setDataSources(updated);
                                }}
                                placeholder="Test connection..."
                                className="h-20 text-sm"
                                data-testid={`input-test-connection-${ds.id}`}
                              />
                            </div>
                            <div className="space-y-2">
                              <Label className="flex items-center gap-2">
                                <Badge variant="secondary" className="bg-green-500/10 text-green-700 dark:text-green-300">
                                  PROD
                                </Badge>
                                Connection String
                              </Label>
                              <Textarea
                                value={ds.prodConnection}
                                onChange={(e) => {
                                  const updated = dataSources.map(d =>
                                    d.id === ds.id ? { ...d, prodConnection: e.target.value } : d
                                  );
                                  setDataSources(updated);
                                }}
                                placeholder="Production connection..."
                                className="h-20 text-sm"
                                data-testid={`input-prod-connection-${ds.id}`}
                              />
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
        </TabsContent>
      </Tabs>

      <Card className="border-orange-500/20 bg-orange-500/5">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-lg">
            <Info className="h-5 w-5 text-orange-500" />
            Power BI Deployment Pipeline Best Practices
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid gap-4 md:grid-cols-3">
            <div className="flex items-start gap-3">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-500/10">
                <GitBranch className="h-4 w-4 text-blue-500" />
              </div>
              <div>
                <h4 className="font-medium">Environment Isolation</h4>
                <p className="text-sm text-muted-foreground">
                  Keep Dev, Test, and Prod workspaces in separate capacities for performance isolation
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-yellow-500/10">
                <Shield className="h-4 w-4 text-yellow-500" />
              </div>
              <div>
                <h4 className="font-medium">Approval Gates</h4>
                <p className="text-sm text-muted-foreground">
                  Require multiple approvers for production deployments to ensure quality
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-green-500/10">
                <RotateCcw className="h-4 w-4 text-green-500" />
              </div>
              <div>
                <h4 className="font-medium">Rollback Strategy</h4>
                <p className="text-sm text-muted-foreground">
                  Enable rollback with appropriate timeouts to quickly recover from issues
                </p>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
