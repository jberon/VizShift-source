import { useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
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
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { useDemoMode } from "@/contexts/DemoModeContext";
import { useToast } from "@/hooks/use-toast";
import {
  Server,
  Database,
  Settings,
  GitBranch,
  CheckCircle,
  AlertTriangle,
  Copy,
  ExternalLink,
  Shield,
  Zap,
  FileCode,
  RefreshCw,
  Play,
  BookOpen,
  Terminal,
  FolderGit2,
  Layers,
  ArrowRight,
  Info,
  Lock,
  Unlock,
  Code,
  TestTube,
  Users,
  Clock,
} from "lucide-react";

const xmlaOperations = [
  { operation: "Read", description: "Query semantic models, retrieve metadata", accessLevel: "Read-Only", premiumRequired: true },
  { operation: "Process", description: "Refresh tables and partitions", accessLevel: "Read-Write", premiumRequired: true },
  { operation: "Create/Alter/Delete", description: "Full model manipulation", accessLevel: "Read-Write", premiumRequired: true },
  { operation: "Backup/Restore", description: "Database backup operations", accessLevel: "Read-Write", premiumRequired: true },
  { operation: "Execute TMSL", description: "Tabular Model Scripting Language", accessLevel: "Read-Write", premiumRequired: true },
];

const compatibleTools = [
  { tool: "SQL Server Management Studio (SSMS)", version: "18.x+", features: ["Query execution", "Object browser", "Scripting"], status: "Full Support" },
  { tool: "Tabular Editor 2/3", version: "2.16+ / 3.x", features: ["Model editing", "BPA", "Scripting"], status: "Full Support" },
  { tool: "DAX Studio", version: "2.17+", features: ["DAX queries", "Performance analysis", "Metadata"], status: "Full Support" },
  { tool: "ALM Toolkit", version: "5.x+", features: ["Schema comparison", "Deployment"], status: "Full Support" },
  { tool: "Azure Data Studio", version: "Latest", features: ["Query execution", "Notebooks"], status: "Partial Support" },
  { tool: "Visual Studio with SSDT", version: "2019+", features: ["Development", "Deployment"], status: "Full Support" },
];

const almWorkflowSteps = [
  { step: 1, title: "Open Source Model", description: "Connect to your development workspace semantic model" },
  { step: 2, title: "Open Target Model", description: "Connect to the production workspace model to compare" },
  { step: 3, title: "Compare Schema", description: "Analyze differences between source and target" },
  { step: 4, title: "Review Changes", description: "Select which objects to include in deployment" },
  { step: 5, title: "Validate", description: "Check for conflicts and dependencies" },
  { step: 6, title: "Deploy", description: "Execute the deployment to target environment" },
];

const bpaRules = [
  { category: "Performance", rules: ["Avoid bi-directional relationships", "Use integers for relationship columns", "Minimize calculated columns"] },
  { category: "DAX Expressions", rules: ["Avoid CALCULATE in calculated columns", "Use variables for complex expressions", "Prefer DIVIDE over division operator"] },
  { category: "Formatting", rules: ["Use consistent naming conventions", "Document measures with descriptions", "Organize into display folders"] },
  { category: "Maintenance", rules: ["Remove unused objects", "Set appropriate data types", "Configure proper visibility"] },
];

const pipelineStages = [
  { stage: "Build", tasks: ["Validate TMDL/BIM files", "Run Best Practice Analyzer", "Generate deployment scripts"], icon: Code },
  { stage: "Test", tasks: ["Deploy to test workspace", "Run DAX query tests", "Validate data refresh"], icon: TestTube },
  { stage: "Approve", tasks: ["Manual approval gate", "Stakeholder sign-off", "Change documentation"], icon: Users },
  { stage: "Deploy", tasks: ["Deploy to production", "Verify deployment", "Monitor refresh"], icon: Play },
];

export default function XmlaAlmGuide() {
  const { isDemoMode } = useDemoMode();
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState("xmla-endpoint");

  const copyToClipboard = (text: string, label: string) => {
    navigator.clipboard.writeText(text);
    toast({
      title: "Copied to Clipboard",
      description: `${label} has been copied`,
    });
  };

  const connectionString = "powerbi://api.powerbi.com/v1.0/myorg/WorkspaceName";
  const premiumConnectionString = "powerbi://api.powerbi.com/v1.0/myorg/PremiumWorkspace;initial catalog=DatasetName";

  return (
    <div className="flex flex-col gap-6 p-6">
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-orange-500/10">
              <Server className="h-5 w-5 text-orange-500" />
            </div>
            <div>
              <h1 className="text-2xl font-bold" data-testid="text-page-title">
                XMLA Endpoint & ALM Guide
              </h1>
              <p className="text-muted-foreground">
                Enterprise-grade XMLA connectivity and Application Lifecycle Management for Power BI
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Badge variant="secondary" className="bg-orange-500/10 text-orange-700 dark:text-orange-300" data-testid="badge-premium">
              <Shield className="mr-1 h-3 w-3" />
              Premium Feature
            </Badge>
          </div>
        </div>
      </div>

      <Card className="border-orange-500/20">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-lg">
            <Info className="h-5 w-5 text-orange-500" />
            Prerequisites
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid gap-4 md:grid-cols-3" data-testid="prerequisites-grid">
            <div className="flex items-start gap-3 rounded-lg border p-4">
              <Shield className="h-5 w-5 text-orange-500 mt-0.5" />
              <div>
                <h4 className="font-medium">Premium Capacity</h4>
                <p className="text-sm text-muted-foreground">Power BI Premium, Premium Per User (PPU), or Fabric capacity required</p>
              </div>
            </div>
            <div className="flex items-start gap-3 rounded-lg border p-4">
              <Settings className="h-5 w-5 text-orange-500 mt-0.5" />
              <div>
                <h4 className="font-medium">Admin Settings</h4>
                <p className="text-sm text-muted-foreground">XMLA endpoints must be enabled in tenant/capacity settings</p>
              </div>
            </div>
            <div className="flex items-start gap-3 rounded-lg border p-4">
              <Lock className="h-5 w-5 text-orange-500 mt-0.5" />
              <div>
                <h4 className="font-medium">Workspace Permissions</h4>
                <p className="text-sm text-muted-foreground">Member or Admin role for read-write, Contributor for read-only</p>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
        <TabsList className="grid w-full grid-cols-4 bg-orange-500/10" data-testid="tabs-main">
          <TabsTrigger value="xmla-endpoint" data-testid="tab-xmla-endpoint">
            <Database className="mr-2 h-4 w-4" />
            XMLA Endpoint
          </TabsTrigger>
          <TabsTrigger value="alm-toolkit" data-testid="tab-alm-toolkit">
            <RefreshCw className="mr-2 h-4 w-4" />
            ALM Toolkit
          </TabsTrigger>
          <TabsTrigger value="tabular-editor" data-testid="tab-tabular-editor">
            <FileCode className="mr-2 h-4 w-4" />
            Tabular Editor
          </TabsTrigger>
          <TabsTrigger value="devops" data-testid="tab-devops">
            <GitBranch className="mr-2 h-4 w-4" />
            DevOps Pipeline
          </TabsTrigger>
        </TabsList>

        <TabsContent value="xmla-endpoint" className="mt-6">
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-lg">
                  <Settings className="h-5 w-5 text-orange-500" />
                  Enable XMLA Endpoints
                </CardTitle>
                <CardDescription>
                  Steps to configure XMLA read-write access in your organization
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Accordion type="single" collapsible className="w-full" data-testid="accordion-enable-xmla">
                  <AccordionItem value="step-1">
                    <AccordionTrigger data-testid="accordion-trigger-step1">
                      <span className="flex items-center gap-2">
                        <Badge className="bg-orange-500 text-white">1</Badge>
                        Access Admin Portal
                      </span>
                    </AccordionTrigger>
                    <AccordionContent>
                      <div className="space-y-2 pl-8">
                        <p className="text-sm text-muted-foreground">
                          Navigate to Power BI Admin Portal &gt; Tenant settings &gt; Integration settings
                        </p>
                        <div className="flex items-center gap-2">
                          <Badge variant="outline">Settings &gt; Admin portal</Badge>
                        </div>
                      </div>
                    </AccordionContent>
                  </AccordionItem>
                  <AccordionItem value="step-2">
                    <AccordionTrigger data-testid="accordion-trigger-step2">
                      <span className="flex items-center gap-2">
                        <Badge className="bg-orange-500 text-white">2</Badge>
                        Enable for Organization
                      </span>
                    </AccordionTrigger>
                    <AccordionContent>
                      <div className="space-y-2 pl-8">
                        <p className="text-sm text-muted-foreground">
                          Find "Allow XMLA endpoints and Analyze in Excel with on-premises datasets" and enable for your organization or specific security groups.
                        </p>
                      </div>
                    </AccordionContent>
                  </AccordionItem>
                  <AccordionItem value="step-3">
                    <AccordionTrigger data-testid="accordion-trigger-step3">
                      <span className="flex items-center gap-2">
                        <Badge className="bg-orange-500 text-white">3</Badge>
                        Configure Capacity Settings
                      </span>
                    </AccordionTrigger>
                    <AccordionContent>
                      <div className="space-y-2 pl-8">
                        <p className="text-sm text-muted-foreground">
                          In capacity settings, set XMLA Endpoint to "Read Write" for full ALM capabilities.
                        </p>
                        <div className="flex gap-2">
                          <Badge variant="outline" className="bg-blue-500/10 text-blue-700 dark:text-blue-300">
                            <Lock className="mr-1 h-3 w-3" /> Read Only
                          </Badge>
                          <Badge variant="outline" className="bg-green-500/10 text-green-700 dark:text-green-300">
                            <Unlock className="mr-1 h-3 w-3" /> Read Write
                          </Badge>
                        </div>
                      </div>
                    </AccordionContent>
                  </AccordionItem>
                </Accordion>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-lg">
                  <Terminal className="h-5 w-5 text-orange-500" />
                  Connection String Format
                </CardTitle>
                <CardDescription>
                  Use these connection strings with compatible tools
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <label className="text-sm font-medium">Workspace Connection</label>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 rounded-md bg-muted p-2 text-sm font-mono break-all" data-testid="code-workspace-connection">
                      {connectionString}
                    </code>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => copyToClipboard(connectionString, "Workspace connection string")}
                      data-testid="button-copy-workspace-connection"
                    >
                      <Copy className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium">Dataset-Specific Connection</label>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 rounded-md bg-muted p-2 text-sm font-mono break-all" data-testid="code-dataset-connection">
                      {premiumConnectionString}
                    </code>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => copyToClipboard(premiumConnectionString, "Dataset connection string")}
                      data-testid="button-copy-dataset-connection"
                    >
                      <Copy className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
                <div className="rounded-lg border border-orange-500/20 bg-orange-500/5 p-3">
                  <p className="text-sm text-muted-foreground">
                    <AlertTriangle className="inline mr-1 h-4 w-4 text-orange-500" />
                    Replace <code className="text-orange-500">WorkspaceName</code> and <code className="text-orange-500">DatasetName</code> with your actual names
                  </p>
                </div>
              </CardContent>
            </Card>
          </div>

          <Card className="mt-6">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-lg">
                <Zap className="h-5 w-5 text-orange-500" />
                Supported Operations
              </CardTitle>
              <CardDescription>
                Available XMLA operations based on access level
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ScrollArea className="h-[300px]">
                <Table data-testid="table-xmla-operations">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Operation</TableHead>
                      <TableHead>Description</TableHead>
                      <TableHead>Access Level</TableHead>
                      <TableHead>Premium Required</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {xmlaOperations.map((op) => (
                      <TableRow key={op.operation} data-testid={`row-operation-${op.operation.toLowerCase().replace(/\s+/g, '-')}`}>
                        <TableCell className="font-medium">{op.operation}</TableCell>
                        <TableCell className="text-muted-foreground">{op.description}</TableCell>
                        <TableCell>
                          <Badge
                            variant="secondary"
                            className={op.accessLevel === "Read-Write" ? "bg-green-500/10 text-green-700 dark:text-green-300" : "bg-blue-500/10 text-blue-700 dark:text-blue-300"}
                          >
                            {op.accessLevel}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          {op.premiumRequired ? (
                            <CheckCircle className="h-4 w-4 text-orange-500" />
                          ) : (
                            <span className="text-muted-foreground">-</span>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </ScrollArea>
            </CardContent>
          </Card>

          <Card className="mt-6">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-lg">
                <BookOpen className="h-5 w-5 text-orange-500" />
                Compatible Tools
              </CardTitle>
              <CardDescription>
                Third-party tools with XMLA endpoint support
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ScrollArea className="h-[350px]">
                <Table data-testid="table-compatible-tools">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Tool</TableHead>
                      <TableHead>Version</TableHead>
                      <TableHead>Key Features</TableHead>
                      <TableHead>Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {compatibleTools.map((tool) => (
                      <TableRow key={tool.tool} data-testid={`row-tool-${tool.tool.toLowerCase().replace(/\s+/g, '-')}`}>
                        <TableCell className="font-medium">{tool.tool}</TableCell>
                        <TableCell className="text-muted-foreground">{tool.version}</TableCell>
                        <TableCell>
                          <div className="flex flex-wrap gap-1">
                            {tool.features.map((feature) => (
                              <Badge key={feature} variant="outline" className="text-xs">
                                {feature}
                              </Badge>
                            ))}
                          </div>
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant="secondary"
                            className={tool.status === "Full Support" ? "bg-green-500/10 text-green-700 dark:text-green-300" : "bg-yellow-500/10 text-yellow-700 dark:text-yellow-300"}
                          >
                            {tool.status}
                          </Badge>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </ScrollArea>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="alm-toolkit" className="mt-6">
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-lg">
                  <Settings className="h-5 w-5 text-orange-500" />
                  Setup & Configuration
                </CardTitle>
                <CardDescription>
                  Getting started with ALM Toolkit for Power BI
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-4" data-testid="alm-setup-steps">
                  <div className="flex items-start gap-3">
                    <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-orange-500 text-white text-sm font-medium">1</div>
                    <div>
                      <h4 className="font-medium">Download ALM Toolkit</h4>
                      <p className="text-sm text-muted-foreground">Get the latest version from the official GitHub repository</p>
                      <Button variant="outline" size="sm" className="mt-2" data-testid="button-download-alm">
                        <ExternalLink className="mr-2 h-3 w-3" />
                        Download
                      </Button>
                    </div>
                  </div>
                  <div className="flex items-start gap-3">
                    <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-orange-500 text-white text-sm font-medium">2</div>
                    <div>
                      <h4 className="font-medium">Install Prerequisites</h4>
                      <p className="text-sm text-muted-foreground">Ensure .NET Framework 4.7.2+ and Analysis Services libraries are installed</p>
                    </div>
                  </div>
                  <div className="flex items-start gap-3">
                    <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-orange-500 text-white text-sm font-medium">3</div>
                    <div>
                      <h4 className="font-medium">Configure Authentication</h4>
                      <p className="text-sm text-muted-foreground">Sign in with your organizational account for XMLA access</p>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-lg">
                  <RefreshCw className="h-5 w-5 text-orange-500" />
                  Schema Comparison Workflow
                </CardTitle>
                <CardDescription>
                  Standard workflow for comparing and deploying changes
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-3" data-testid="schema-comparison-steps">
                  {almWorkflowSteps.map((step, index) => (
                    <div key={step.step} className="flex items-center gap-3">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-orange-500/10 text-orange-500 font-semibold">
                        {step.step}
                      </div>
                      <div className="flex-1">
                        <p className="font-medium text-sm">{step.title}</p>
                        <p className="text-xs text-muted-foreground">{step.description}</p>
                      </div>
                      {index < almWorkflowSteps.length - 1 && (
                        <ArrowRight className="h-4 w-4 text-muted-foreground" />
                      )}
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </div>

          <Card className="mt-6">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-lg">
                <CheckCircle className="h-5 w-5 text-orange-500" />
                Deployment Best Practices
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid gap-4 md:grid-cols-2" data-testid="deployment-best-practices">
                <div className="space-y-3">
                  <h4 className="font-medium flex items-center gap-2">
                    <CheckCircle className="h-4 w-4 text-green-500" />
                    Do
                  </h4>
                  <ul className="space-y-2 text-sm text-muted-foreground">
                    <li className="flex items-start gap-2">
                      <CheckCircle className="h-3 w-3 mt-1 text-green-500 shrink-0" />
                      Always backup target model before deployment
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle className="h-3 w-3 mt-1 text-green-500 shrink-0" />
                      Use consistent naming conventions across environments
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle className="h-3 w-3 mt-1 text-green-500 shrink-0" />
                      Test in lower environments before production
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle className="h-3 w-3 mt-1 text-green-500 shrink-0" />
                      Document all schema changes for audit
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle className="h-3 w-3 mt-1 text-green-500 shrink-0" />
                      Schedule deployments during low-usage windows
                    </li>
                  </ul>
                </div>
                <div className="space-y-3">
                  <h4 className="font-medium flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4 text-red-500" />
                    Avoid
                  </h4>
                  <ul className="space-y-2 text-sm text-muted-foreground">
                    <li className="flex items-start gap-2">
                      <AlertTriangle className="h-3 w-3 mt-1 text-red-500 shrink-0" />
                      Deploying during active report usage
                    </li>
                    <li className="flex items-start gap-2">
                      <AlertTriangle className="h-3 w-3 mt-1 text-red-500 shrink-0" />
                      Skipping validation steps
                    </li>
                    <li className="flex items-start gap-2">
                      <AlertTriangle className="h-3 w-3 mt-1 text-red-500 shrink-0" />
                      Deploying breaking changes without notice
                    </li>
                    <li className="flex items-start gap-2">
                      <AlertTriangle className="h-3 w-3 mt-1 text-red-500 shrink-0" />
                      Ignoring dependency conflicts
                    </li>
                    <li className="flex items-start gap-2">
                      <AlertTriangle className="h-3 w-3 mt-1 text-red-500 shrink-0" />
                      Deploying without a rollback plan
                    </li>
                  </ul>
                </div>
              </div>
            </CardContent>
          </Card>

          <div className="grid gap-6 lg:grid-cols-2 mt-6">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-lg">
                  <RefreshCw className="h-5 w-5 text-orange-500" />
                  Rollback Strategies
                </CardTitle>
              </CardHeader>
              <CardContent>
                <Accordion type="single" collapsible className="w-full" data-testid="accordion-rollback">
                  <AccordionItem value="backup-restore">
                    <AccordionTrigger data-testid="accordion-trigger-backup-restore">
                      Backup & Restore Method
                    </AccordionTrigger>
                    <AccordionContent>
                      <div className="space-y-2 text-sm text-muted-foreground">
                        <p>Use XMLA to backup the model before deployment:</p>
                        <code className="block rounded-md bg-muted p-2 text-xs font-mono">
                          {"{ \"backup\": { \"database\": \"ModelName\", \"file\": \"backup.abf\" } }"}
                        </code>
                        <p>Restore using the backup file if issues occur.</p>
                      </div>
                    </AccordionContent>
                  </AccordionItem>
                  <AccordionItem value="version-control">
                    <AccordionTrigger data-testid="accordion-trigger-version-control">
                      Version Control Rollback
                    </AccordionTrigger>
                    <AccordionContent>
                      <div className="space-y-2 text-sm text-muted-foreground">
                        <p>Store model definitions in Git. Roll back by:</p>
                        <ul className="list-disc pl-4 space-y-1">
                          <li>Checking out the previous version</li>
                          <li>Redeploying using ALM Toolkit or Tabular Editor</li>
                        </ul>
                      </div>
                    </AccordionContent>
                  </AccordionItem>
                  <AccordionItem value="incremental">
                    <AccordionTrigger data-testid="accordion-trigger-incremental">
                      Incremental Undo
                    </AccordionTrigger>
                    <AccordionContent>
                      <div className="space-y-2 text-sm text-muted-foreground">
                        <p>For minor changes, use ALM Toolkit to:</p>
                        <ul className="list-disc pl-4 space-y-1">
                          <li>Compare production to previous dev version</li>
                          <li>Selectively revert specific objects</li>
                        </ul>
                      </div>
                    </AccordionContent>
                  </AccordionItem>
                </Accordion>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-lg">
                  <GitBranch className="h-5 w-5 text-orange-500" />
                  CI/CD Integration Patterns
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-4" data-testid="cicd-patterns">
                  <div className="rounded-lg border p-3">
                    <h4 className="font-medium flex items-center gap-2">
                      <FolderGit2 className="h-4 w-4 text-orange-500" />
                      TMDL in Source Control
                    </h4>
                    <p className="text-sm text-muted-foreground mt-1">
                      Store Tabular Model Definition Language files in Git for version tracking and collaboration.
                    </p>
                  </div>
                  <div className="rounded-lg border p-3">
                    <h4 className="font-medium flex items-center gap-2">
                      <Play className="h-4 w-4 text-orange-500" />
                      Automated Deployments
                    </h4>
                    <p className="text-sm text-muted-foreground mt-1">
                      Use Tabular Editor CLI or ALM Toolkit command-line for automated pipeline deployments.
                    </p>
                  </div>
                  <div className="rounded-lg border p-3">
                    <h4 className="font-medium flex items-center gap-2">
                      <TestTube className="h-4 w-4 text-orange-500" />
                      Validation Gates
                    </h4>
                    <p className="text-sm text-muted-foreground mt-1">
                      Run Best Practice Analyzer and DAX queries as quality gates before promotion.
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="tabular-editor" className="mt-6">
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-lg">
                  <FileCode className="h-5 w-5 text-orange-500" />
                  Features Overview
                </CardTitle>
                <CardDescription>
                  Key capabilities of Tabular Editor for Power BI development
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-3" data-testid="tabular-editor-features">
                  <div className="flex items-start gap-3 rounded-lg border p-3">
                    <Zap className="h-5 w-5 text-orange-500 mt-0.5" />
                    <div>
                      <h4 className="font-medium">Fast Model Editing</h4>
                      <p className="text-sm text-muted-foreground">Edit large models without loading all data - works directly on metadata</p>
                    </div>
                  </div>
                  <div className="flex items-start gap-3 rounded-lg border p-3">
                    <Code className="h-5 w-5 text-orange-500 mt-0.5" />
                    <div>
                      <h4 className="font-medium">Advanced DAX Editor</h4>
                      <p className="text-sm text-muted-foreground">IntelliSense, syntax highlighting, and multi-measure editing</p>
                    </div>
                  </div>
                  <div className="flex items-start gap-3 rounded-lg border p-3">
                    <FolderGit2 className="h-5 w-5 text-orange-500 mt-0.5" />
                    <div>
                      <h4 className="font-medium">Source Control Ready</h4>
                      <p className="text-sm text-muted-foreground">Save as folder for Git-friendly version control</p>
                    </div>
                  </div>
                  <div className="flex items-start gap-3 rounded-lg border p-3">
                    <Terminal className="h-5 w-5 text-orange-500 mt-0.5" />
                    <div>
                      <h4 className="font-medium">CLI for Automation</h4>
                      <p className="text-sm text-muted-foreground">Command-line interface for CI/CD pipeline integration</p>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-lg">
                  <CheckCircle className="h-5 w-5 text-orange-500" />
                  Best Practice Analyzer Rules
                </CardTitle>
                <CardDescription>
                  Built-in rules to ensure model quality
                </CardDescription>
              </CardHeader>
              <CardContent>
                <ScrollArea className="h-[350px]" data-testid="bpa-rules-list">
                  <div className="space-y-4">
                    {bpaRules.map((category) => (
                      <div key={category.category}>
                        <h4 className="font-medium text-sm mb-2 flex items-center gap-2">
                          <Badge className="bg-orange-500 text-white">{category.category}</Badge>
                        </h4>
                        <ul className="space-y-1">
                          {category.rules.map((rule) => (
                            <li key={rule} className="flex items-center gap-2 text-sm text-muted-foreground pl-2">
                              <CheckCircle className="h-3 w-3 text-green-500" />
                              {rule}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                </ScrollArea>
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-6 lg:grid-cols-2 mt-6">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-lg">
                  <Terminal className="h-5 w-5 text-orange-500" />
                  Scripting Capabilities
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-4" data-testid="scripting-capabilities">
                  <div className="space-y-2">
                    <h4 className="font-medium text-sm">C# Scripting</h4>
                    <div className="rounded-md bg-muted p-3">
                      <code className="text-xs font-mono whitespace-pre-wrap">
{`// Add description to all measures
foreach(var m in Model.AllMeasures)
{
    if(string.IsNullOrEmpty(m.Description))
        m.Description = "";
}`}
                      </code>
                    </div>
                  </div>
                  <div className="space-y-2">
                    <h4 className="font-medium text-sm">Macro Recording</h4>
                    <p className="text-sm text-muted-foreground">
                      Record repetitive actions as reusable scripts for automation.
                    </p>
                  </div>
                  <div className="space-y-2">
                    <h4 className="font-medium text-sm">Bulk Operations</h4>
                    <p className="text-sm text-muted-foreground">
                      Apply changes to multiple objects simultaneously using scripts.
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-lg">
                  <FolderGit2 className="h-5 w-5 text-orange-500" />
                  Version Control Integration
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-4" data-testid="version-control-integration">
                  <div className="rounded-lg border p-3">
                    <h4 className="font-medium">Save as Folder</h4>
                    <p className="text-sm text-muted-foreground mt-1">
                      Export model as individual files per object for granular diff tracking.
                    </p>
                    <Badge variant="outline" className="mt-2">File &gt; Save to Folder</Badge>
                  </div>
                  <div className="rounded-lg border p-3">
                    <h4 className="font-medium">TMDL Format</h4>
                    <p className="text-sm text-muted-foreground mt-1">
                      Human-readable Tabular Model Definition Language for easier code reviews.
                    </p>
                    <Badge variant="outline" className="mt-2">.tmdl files</Badge>
                  </div>
                  <div className="rounded-lg border p-3">
                    <h4 className="font-medium">Branch Strategy</h4>
                    <p className="text-sm text-muted-foreground mt-1">
                      Use feature branches for development, merge to main for deployment.
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          <Card className="mt-6">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-lg">
                <Layers className="h-5 w-5 text-orange-500" />
                Calculation Group Management
              </CardTitle>
              <CardDescription>
                Create and manage calculation groups for time intelligence and dynamic formatting
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid gap-4 md:grid-cols-3" data-testid="calculation-groups">
                <div className="rounded-lg border p-4">
                  <h4 className="font-medium mb-2">Time Intelligence</h4>
                  <ul className="space-y-1 text-sm text-muted-foreground">
                    <li>YTD, QTD, MTD calculations</li>
                    <li>Prior Year comparisons</li>
                    <li>Rolling averages</li>
                  </ul>
                </div>
                <div className="rounded-lg border p-4">
                  <h4 className="font-medium mb-2">Currency Conversion</h4>
                  <ul className="space-y-1 text-sm text-muted-foreground">
                    <li>Multi-currency support</li>
                    <li>Dynamic exchange rates</li>
                    <li>Base currency toggle</li>
                  </ul>
                </div>
                <div className="rounded-lg border p-4">
                  <h4 className="font-medium mb-2">Format Strings</h4>
                  <ul className="space-y-1 text-sm text-muted-foreground">
                    <li>Dynamic number formats</li>
                    <li>Conditional formatting</li>
                    <li>Percentage/Absolute toggle</li>
                  </ul>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="devops" className="mt-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-lg">
                <GitBranch className="h-5 w-5 text-orange-500" />
                Pipeline Stages Overview
              </CardTitle>
              <CardDescription>
                Standard deployment pipeline stages for Power BI semantic models
              </CardDescription>
            </CardHeader>
            <CardContent>
              {/* flex-wrap keeps the fixed-width stage blocks inside the card
                  on narrow shells instead of spilling past its border (#549). */}
              <div className="flex flex-wrap items-center justify-center gap-4 py-8" data-testid="pipeline-stages-diagram">
                {pipelineStages.map((stage, index) => (
                  <div key={stage.stage} className="flex max-w-full items-center gap-4">
                    <div className="flex flex-col items-center gap-2">
                      <div className="flex h-20 w-32 flex-col items-center justify-center rounded-lg border-2 border-orange-500 bg-orange-500/10">
                        <stage.icon className="h-6 w-6 text-orange-500 mb-1" />
                        <span className="font-semibold">{stage.stage}</span>
                      </div>
                      <div className="text-xs text-muted-foreground text-center max-w-[120px]">
                        {stage.tasks[0]}
                      </div>
                    </div>
                    {index < pipelineStages.length - 1 && (
                      <ArrowRight className="h-6 w-6 text-orange-500" />
                    )}
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          <div className="grid gap-6 lg:grid-cols-2 mt-6">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-lg">
                  <Code className="h-5 w-5 text-orange-500" />
                  Azure DevOps Setup
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-4" data-testid="azure-devops-setup">
                  <div className="space-y-2">
                    <h4 className="font-medium text-sm">Pipeline YAML Example</h4>
                    <ScrollArea className="h-[250px]">
                      <div className="rounded-md bg-muted p-3">
                        <code className="text-xs font-mono whitespace-pre">
{`trigger:
  branches:
    include:
      - main
      - develop

pool:
  vmImage: 'windows-latest'

stages:
- stage: Build
  jobs:
  - job: ValidateModel
    steps:
    - task: PowerShell@2
      inputs:
        targetType: 'inline'
        script: |
          # Install Tabular Editor CLI
          choco install tabulareditor -y
          
          # Run Best Practice Analyzer
          TabularEditor.exe Model.bim -S BPARules.json

- stage: DeployTest
  dependsOn: Build
  jobs:
  - deployment: DeployToTest
    environment: 'PowerBI-Test'
    strategy:
      runOnce:
        deploy:
          steps:
          - task: PowerShell@2
            inputs:
              script: |
                TabularEditor.exe Model.bim \\
                  -D "powerbi://api.powerbi.com/v1.0/myorg/Test" \\
                  "SemanticModel"`}
                        </code>
                      </div>
                    </ScrollArea>
                  </div>
                  <Button variant="outline" size="sm" onClick={() => copyToClipboard("azure-devops-pipeline.yml", "Azure DevOps YAML")} data-testid="button-copy-azure-yaml">
                    <Copy className="mr-2 h-3 w-3" />
                    Copy YAML
                  </Button>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-lg">
                  <FolderGit2 className="h-5 w-5 text-orange-500" />
                  GitHub Actions Example
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-4" data-testid="github-actions-setup">
                  <div className="space-y-2">
                    <h4 className="font-medium text-sm">Workflow YAML</h4>
                    <ScrollArea className="h-[250px]">
                      <div className="rounded-md bg-muted p-3">
                        <code className="text-xs font-mono whitespace-pre">
{`name: Power BI Deployment

on:
  push:
    branches: [ main ]
  pull_request:
    branches: [ main ]

jobs:
  validate:
    runs-on: windows-latest
    steps:
    - uses: actions/checkout@v3
    
    - name: Install Tabular Editor
      run: |
        choco install tabulareditor -y
    
    - name: Run BPA
      run: |
        TabularEditor.exe Model.bim -S BPARules.json

  deploy:
    needs: validate
    runs-on: windows-latest
    environment: production
    steps:
    - uses: actions/checkout@v3
    
    - name: Deploy to Power BI
      env:
        PBI_TENANT_ID: \${{ secrets.TENANT_ID }}
        PBI_CLIENT_ID: \${{ secrets.CLIENT_ID }}
        PBI_CLIENT_SECRET: \${{ secrets.CLIENT_SECRET }}
      run: |
        # Deploy using service principal`}
                        </code>
                      </div>
                    </ScrollArea>
                  </div>
                  <Button variant="outline" size="sm" onClick={() => copyToClipboard("github-actions.yml", "GitHub Actions YAML")} data-testid="button-copy-github-yaml">
                    <Copy className="mr-2 h-3 w-3" />
                    Copy YAML
                  </Button>
                </div>
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-6 lg:grid-cols-2 mt-6">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-lg">
                  <TestTube className="h-5 w-5 text-orange-500" />
                  Testing in Pipelines
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-3" data-testid="pipeline-testing">
                  <div className="flex items-start gap-3 rounded-lg border p-3">
                    <CheckCircle className="h-5 w-5 text-green-500 mt-0.5" />
                    <div>
                      <h4 className="font-medium">Best Practice Analyzer</h4>
                      <p className="text-sm text-muted-foreground">Run BPA rules as automated quality gates</p>
                    </div>
                  </div>
                  <div className="flex items-start gap-3 rounded-lg border p-3">
                    <CheckCircle className="h-5 w-5 text-green-500 mt-0.5" />
                    <div>
                      <h4 className="font-medium">DAX Query Tests</h4>
                      <p className="text-sm text-muted-foreground">Execute predefined DAX queries to validate calculations</p>
                    </div>
                  </div>
                  <div className="flex items-start gap-3 rounded-lg border p-3">
                    <CheckCircle className="h-5 w-5 text-green-500 mt-0.5" />
                    <div>
                      <h4 className="font-medium">Data Validation</h4>
                      <p className="text-sm text-muted-foreground">Compare row counts and key metrics between environments</p>
                    </div>
                  </div>
                  <div className="flex items-start gap-3 rounded-lg border p-3">
                    <CheckCircle className="h-5 w-5 text-green-500 mt-0.5" />
                    <div>
                      <h4 className="font-medium">Schema Validation</h4>
                      <p className="text-sm text-muted-foreground">Ensure model schema matches expected structure</p>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-lg">
                  <Users className="h-5 w-5 text-orange-500" />
                  Approval Gates
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-4" data-testid="approval-gates">
                  <div className="rounded-lg border p-4">
                    <div className="flex items-center justify-between mb-2">
                      <h4 className="font-medium">Development to Test</h4>
                      <Badge className="bg-blue-500/10 text-blue-700 dark:text-blue-300">Auto</Badge>
                    </div>
                    <p className="text-sm text-muted-foreground">
                      Automatic promotion after passing BPA and schema validation
                    </p>
                  </div>
                  <div className="rounded-lg border p-4">
                    <div className="flex items-center justify-between mb-2">
                      <h4 className="font-medium">Test to UAT</h4>
                      <Badge className="bg-yellow-500/10 text-yellow-700 dark:text-yellow-300">Manual</Badge>
                    </div>
                    <p className="text-sm text-muted-foreground">
                      Requires business owner sign-off after UAT validation
                    </p>
                    <div className="flex gap-2 mt-2">
                      <Badge variant="outline" className="text-xs">
                        <Users className="mr-1 h-3 w-3" />
                        Business Owner
                      </Badge>
                    </div>
                  </div>
                  <div className="rounded-lg border p-4">
                    <div className="flex items-center justify-between mb-2">
                      <h4 className="font-medium">UAT to Production</h4>
                      <Badge className="bg-red-500/10 text-red-700 dark:text-red-300">Required</Badge>
                    </div>
                    <p className="text-sm text-muted-foreground">
                      Multiple approvers required before production deployment
                    </p>
                    <div className="flex flex-wrap gap-2 mt-2">
                      <Badge variant="outline" className="text-xs">
                        <Users className="mr-1 h-3 w-3" />
                        IT Admin
                      </Badge>
                      <Badge variant="outline" className="text-xs">
                        <Users className="mr-1 h-3 w-3" />
                        Release Manager
                      </Badge>
                      <Badge variant="outline" className="text-xs">
                        <Clock className="mr-1 h-3 w-3" />
                        Change Window
                      </Badge>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
