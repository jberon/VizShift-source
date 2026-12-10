import { useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import {
  Wrench,
  Download,
  ExternalLink,
  CheckCircle2,
  Info,
  Lightbulb,
  BookOpen,
  Zap,
  Shield,
  Database,
  Settings,
  Code2,
  FileEdit,
  GitCompare,
  BarChart3,
  Layout,
  Clock,
  DollarSign,
  Star,
  Terminal
} from "lucide-react";

interface ExternalTool {
  id: string;
  name: string;
  description: string;
  useCases: string[];
  installationSteps: string[];
  integrationSteps: string[];
  keyFeatures: string[];
  shortcuts: { key: string; action: string }[];
  whenToUse: string[];
  downloadUrl: string;
  icon: typeof Wrench;
  isPaid: boolean;
  hasFreeVersion: boolean;
  pricing?: string;
}

const externalTools: ExternalTool[] = [
  {
    id: "tabular-editor",
    name: "Tabular Editor",
    description: "A powerful editor for Analysis Services Tabular models and Power BI datasets. Provides advanced scripting, metadata editing, and Best Practice Analyzer for enterprise development.",
    useCases: [
      "Edit model metadata without loading data",
      "Apply bulk changes using C# scripting",
      "Run Best Practice Analyzer rules",
      "Create and manage calculation groups",
      "Deploy models across environments",
      "Version control integration with Git"
    ],
    installationSteps: [
      "Download Tabular Editor from tabulareditor.com",
      "Run the installer (MSI or portable version available)",
      "Launch Tabular Editor - it auto-registers as external tool",
      "For TE3 (paid): Enter license key when prompted",
      "Verify installation by checking External Tools ribbon in Power BI"
    ],
    integrationSteps: [
      "Open Power BI Desktop with your model",
      "Go to External Tools tab in ribbon",
      "Click Tabular Editor icon to connect",
      "Model opens automatically via localhost connection",
      "Make changes and save (Ctrl+S) to sync back"
    ],
    keyFeatures: [
      "Best Practice Analyzer with customizable rules",
      "C# scripting for bulk operations",
      "DAX formatter and editor",
      "Calculation Group creation wizard",
      "Perspective management",
      "Object-level security (OLS) editor",
      "Model documentation generator"
    ],
    shortcuts: [
      { key: "Ctrl+S", action: "Save changes to model" },
      { key: "Ctrl+Z", action: "Undo last change" },
      { key: "F5", action: "Refresh model metadata" },
      { key: "Ctrl+Shift+B", action: "Run Best Practice Analyzer" },
      { key: "Ctrl+Space", action: "Autocomplete in DAX editor" }
    ],
    whenToUse: [
      "Need to make bulk changes to measures or columns",
      "Implementing calculation groups",
      "Running code quality checks",
      "Managing large models with many objects",
      "DevOps deployment automation"
    ],
    downloadUrl: "https://tabulareditor.com/",
    icon: FileEdit,
    isPaid: true,
    hasFreeVersion: true,
    pricing: "Free (TE2) / $195-595/year (TE3)"
  },
  {
    id: "dax-studio",
    name: "DAX Studio",
    description: "The ultimate DAX query tool for Power BI, Analysis Services, and Power Pivot. Essential for query optimization, performance tuning, and debugging DAX expressions.",
    useCases: [
      "Write and test DAX queries",
      "Analyze query performance with Server Timings",
      "Capture and analyze query plans",
      "Export data from models",
      "View model metadata and statistics",
      "Debug complex DAX calculations"
    ],
    installationSteps: [
      "Download DAX Studio from daxstudio.org",
      "Run the installer executable",
      "Choose installation options (all users or current user)",
      "Complete setup - auto-registers as external tool",
      "Restart Power BI Desktop if it was running"
    ],
    integrationSteps: [
      "Open Power BI Desktop with your model",
      "Navigate to External Tools ribbon tab",
      "Click DAX Studio icon",
      "Connection established automatically to local model",
      "Start writing DAX queries in the editor"
    ],
    keyFeatures: [
      "Server Timings for performance analysis",
      "Query Plan visualization",
      "VertiPaq Analyzer for compression stats",
      "Multiple query windows",
      "Export to Excel, CSV, or SQL Server",
      "Query history and favorites",
      "Metadata pane with drag-and-drop"
    ],
    shortcuts: [
      { key: "F5", action: "Run query" },
      { key: "Ctrl+Shift+C", action: "Clear cache then run" },
      { key: "Ctrl+E", action: "Execute selection only" },
      { key: "Ctrl+Alt+T", action: "Toggle Server Timings" },
      { key: "Ctrl+D", action: "Define measure" }
    ],
    whenToUse: [
      "Debugging slow-performing reports",
      "Testing DAX before adding to model",
      "Analyzing storage engine vs formula engine",
      "Exporting data for validation",
      "Understanding model cardinality and size"
    ],
    downloadUrl: "https://daxstudio.org/",
    icon: Terminal,
    isPaid: false,
    hasFreeVersion: true,
    pricing: "Free (Open Source)"
  },
  {
    id: "alm-toolkit",
    name: "ALM Toolkit",
    description: "Application Lifecycle Management tool for comparing and deploying Power BI datasets. Essential for managing schema differences between development and production environments.",
    useCases: [
      "Compare models across environments",
      "Deploy schema changes selectively",
      "Merge changes from multiple developers",
      "Validate deployments before production",
      "Document model differences",
      "Automate deployment pipelines"
    ],
    installationSteps: [
      "Download ALM Toolkit from alm-toolkit.com",
      "Run the installer package",
      "Accept license agreement and install",
      "Confirm external tool registration",
      "Open Power BI to verify in External Tools tab"
    ],
    integrationSteps: [
      "Open source and target models in Power BI",
      "Launch ALM Toolkit from External Tools",
      "Select source connection (local or workspace)",
      "Select target connection for comparison",
      "Review differences and deploy selected changes"
    ],
    keyFeatures: [
      "Side-by-side model comparison",
      "Selective object deployment",
      "XMLA endpoint connectivity",
      "Action selection (skip, create, update, delete)",
      "Validation before deployment",
      "Command-line automation support"
    ],
    shortcuts: [
      { key: "F5", action: "Refresh comparison" },
      { key: "Ctrl+V", action: "Validate selection" },
      { key: "Ctrl+U", action: "Update target" },
      { key: "Ctrl+A", action: "Select all objects" }
    ],
    whenToUse: [
      "Deploying from dev to test to production",
      "Merging changes from multiple team members",
      "Comparing local model with published dataset",
      "Validating before major releases",
      "Rolling back problematic deployments"
    ],
    downloadUrl: "https://www.alm-toolkit.com/",
    icon: GitCompare,
    isPaid: false,
    hasFreeVersion: true,
    pricing: "Free (Open Source)"
  },
  {
    id: "power-bi-helper",
    name: "Power BI Helper",
    description: "Desktop utility for analyzing, documenting, and optimizing Power BI models. Helps identify unused objects, analyze dependencies, and generate comprehensive documentation.",
    useCases: [
      "Generate model documentation",
      "Find unused measures and columns",
      "Analyze DAX expression dependencies",
      "Review data model relationships",
      "Assess model complexity metrics",
      "Export metadata to Excel"
    ],
    installationSteps: [
      "Download Power BI Helper from powerbihelper.org",
      "Extract the ZIP file to a folder",
      "Run the executable (no install required)",
      "Or use Microsoft Store version for auto-updates",
      "Connect to Power BI Desktop or published dataset"
    ],
    integrationSteps: [
      "Launch Power BI Helper application",
      "Choose connection type (Desktop or Service)",
      "For Desktop: Select running Power BI instance",
      "For Service: Enter XMLA endpoint URL",
      "Authenticate and start analyzing"
    ],
    keyFeatures: [
      "Model documentation in Word/Excel",
      "Unused object detection",
      "DAX dependency analyzer",
      "Relationship diagram generator",
      "Size and row count analysis",
      "Measure usage tracking"
    ],
    shortcuts: [
      { key: "Ctrl+R", action: "Refresh model analysis" },
      { key: "Ctrl+E", action: "Export documentation" },
      { key: "Ctrl+F", action: "Find in model" }
    ],
    whenToUse: [
      "Auditing models for optimization",
      "Creating technical documentation",
      "Identifying cleanup opportunities",
      "Understanding complex model dependencies",
      "Onboarding new team members"
    ],
    downloadUrl: "https://powerbihelper.org/",
    icon: BookOpen,
    isPaid: false,
    hasFreeVersion: true,
    pricing: "Free"
  },
  {
    id: "bravo",
    name: "Bravo for Power BI",
    description: "Modern open-source tool for managing date tables, formatting DAX, analyzing models, and exporting data. User-friendly interface perfect for both beginners and experts.",
    useCases: [
      "Create and customize date tables",
      "Format DAX code consistently",
      "Analyze model size and structure",
      "Export data to Excel with formatting",
      "Apply time intelligence templates",
      "Generate DAX documentation"
    ],
    installationSteps: [
      "Download Bravo from bravo.bi",
      "Run the MSIX installer package",
      "Confirm installation from trusted source",
      "Bravo auto-registers as external tool",
      "Check External Tools ribbon in Power BI"
    ],
    integrationSteps: [
      "Open Power BI Desktop with a model",
      "Click Bravo icon in External Tools tab",
      "Bravo connects to the active model",
      "Select desired function (Format, Dates, etc.)",
      "Apply changes directly to model"
    ],
    keyFeatures: [
      "Date table templates with localization",
      "DAX Formatter integration",
      "Model size analyzer with visuals",
      "Excel export with formatting preserved",
      "Time intelligence pattern library",
      "Measure formatting tool"
    ],
    shortcuts: [
      { key: "Ctrl+F", action: "Format selected DAX" },
      { key: "Ctrl+E", action: "Export data" },
      { key: "Ctrl+D", action: "Open date table wizard" }
    ],
    whenToUse: [
      "Setting up date tables quickly",
      "Formatting DAX for readability",
      "Exporting data with proper formatting",
      "Analyzing what tables use most space",
      "Applying consistent time intelligence"
    ],
    downloadUrl: "https://bravo.bi/",
    icon: BarChart3,
    isPaid: false,
    hasFreeVersion: true,
    pricing: "Free (Open Source)"
  }
];

const comparisonMatrix = [
  { task: "DAX Query Testing", tabularEditor: true, daxStudio: true, almToolkit: false, powerBIHelper: false, bravo: false },
  { task: "Performance Analysis", tabularEditor: false, daxStudio: true, almToolkit: false, powerBIHelper: true, bravo: true },
  { task: "Bulk Metadata Edits", tabularEditor: true, daxStudio: false, almToolkit: false, powerBIHelper: false, bravo: false },
  { task: "Model Deployment", tabularEditor: true, daxStudio: false, almToolkit: true, powerBIHelper: false, bravo: false },
  { task: "Calculation Groups", tabularEditor: true, daxStudio: false, almToolkit: false, powerBIHelper: false, bravo: false },
  { task: "Model Comparison", tabularEditor: true, daxStudio: false, almToolkit: true, powerBIHelper: false, bravo: false },
  { task: "Date Table Creation", tabularEditor: true, daxStudio: false, almToolkit: false, powerBIHelper: false, bravo: true },
  { task: "DAX Formatting", tabularEditor: true, daxStudio: true, almToolkit: false, powerBIHelper: false, bravo: true },
  { task: "Documentation", tabularEditor: true, daxStudio: false, almToolkit: false, powerBIHelper: true, bravo: false },
  { task: "Data Export", tabularEditor: false, daxStudio: true, almToolkit: false, powerBIHelper: true, bravo: true },
  { task: "Best Practice Rules", tabularEditor: true, daxStudio: false, almToolkit: false, powerBIHelper: false, bravo: false },
  { task: "C# Scripting", tabularEditor: true, daxStudio: false, almToolkit: false, powerBIHelper: false, bravo: false }
];

const bestPractices = [
  {
    category: "Setup & Configuration",
    icon: Settings,
    practices: [
      "Install all tools before starting a project to ensure consistent environment",
      "Configure external tools path in Power BI Options if auto-detection fails",
      "Keep tools updated - many receive frequent updates with new features",
      "Test tool connections with a simple model before production work"
    ]
  },
  {
    category: "Development Workflow",
    icon: Code2,
    practices: [
      "Use DAX Studio for query testing before adding measures to model",
      "Run Best Practice Analyzer in Tabular Editor before deployments",
      "Format all DAX using consistent tool (TE3 or Bravo) for team standards",
      "Create calculation groups in Tabular Editor, not Power BI Desktop"
    ]
  },
  {
    category: "Deployment & ALM",
    icon: GitCompare,
    practices: [
      "Always compare models before deployment using ALM Toolkit",
      "Document model changes between versions systematically",
      "Use selective deployment - avoid full model overwrites",
      "Validate deployments in test environment first"
    ]
  },
  {
    category: "Performance Optimization",
    icon: Zap,
    practices: [
      "Use Server Timings in DAX Studio to identify bottlenecks",
      "Check VertiPaq Analyzer statistics for compression issues",
      "Run unused object detection before production deployment",
      "Monitor query plans for storage engine vs formula engine balance"
    ]
  },
  {
    category: "Security Considerations",
    icon: Shield,
    practices: [
      "External tools connect via XMLA - ensure endpoint security",
      "Use service principals for automated deployments",
      "Review OLS and RLS settings with Tabular Editor before deployment",
      "Audit tool access logs for compliance requirements"
    ]
  }
];

export default function ExternalToolsGuide() {
  const [selectedTool, setSelectedTool] = useState<string>("tabular-editor");
  const [activeTab, setActiveTab] = useState("overview");

  const currentTool = externalTools.find(t => t.id === selectedTool) || externalTools[0];

  return (
    <div className="container mx-auto p-4 md:p-6 max-w-7xl">
      <div className="mb-6">
        <div className="flex items-center gap-3 mb-2">
          <div className="p-2 rounded-lg bg-orange-500/10">
            <Wrench className="h-6 w-6 text-orange-500" />
          </div>
          <div>
            <h1 className="text-2xl font-bold" data-testid="text-page-title">External Tools Integration Guide</h1>
            <p className="text-muted-foreground">Setup guides and best practices for Power BI external tools</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2 mt-3">
          <Badge variant="secondary" className="bg-orange-500/10 text-orange-600 dark:text-orange-400">
            <Zap className="h-3 w-3 mr-1" />
            Enterprise Feature
          </Badge>
          <Badge variant="outline">
            <Database className="h-3 w-3 mr-1" />
            XMLA Endpoint
          </Badge>
          <Badge variant="outline">
            <Code2 className="h-3 w-3 mr-1" />
            Advanced Development
          </Badge>
        </div>
      </div>

      <Card className="mb-6 border-orange-500/20">
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <Info className="h-4 w-4 text-orange-500" />
            About External Tools
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground mb-3">
            External tools in Power BI connect via the XMLA endpoint or local instance to provide advanced 
            editing capabilities not available in Power BI Desktop. They are essential for enterprise 
            development, enabling bulk operations, deployment automation, and performance optimization.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-4">
            <div className="flex items-start gap-3 p-3 rounded-lg bg-muted/50">
              <Database className="h-5 w-5 text-orange-500 mt-0.5" />
              <div>
                <p className="font-medium text-sm">XMLA Connectivity</p>
                <p className="text-xs text-muted-foreground">Connect to local or remote datasets via XMLA</p>
              </div>
            </div>
            <div className="flex items-start gap-3 p-3 rounded-lg bg-muted/50">
              <Wrench className="h-5 w-5 text-orange-500 mt-0.5" />
              <div>
                <p className="font-medium text-sm">Advanced Editing</p>
                <p className="text-xs text-muted-foreground">Features beyond Power BI Desktop capabilities</p>
              </div>
            </div>
            <div className="flex items-start gap-3 p-3 rounded-lg bg-muted/50">
              <Zap className="h-5 w-5 text-orange-500 mt-0.5" />
              <div>
                <p className="font-medium text-sm">Enterprise Ready</p>
                <p className="text-xs text-muted-foreground">Built for professional development workflows</p>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
        <TabsList className="grid w-full grid-cols-3 lg:w-auto lg:inline-grid">
          <TabsTrigger value="overview" data-testid="tab-overview">
            <Layout className="h-4 w-4 mr-2" />
            Tool Overview
          </TabsTrigger>
          <TabsTrigger value="comparison" data-testid="tab-comparison">
            <GitCompare className="h-4 w-4 mr-2" />
            Comparison Matrix
          </TabsTrigger>
          <TabsTrigger value="best-practices" data-testid="tab-best-practices">
            <Lightbulb className="h-4 w-4 mr-2" />
            Best Practices
          </TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
            <div className="lg:col-span-1">
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm">Select Tool</CardTitle>
                </CardHeader>
                <CardContent className="p-2">
                  <div className="space-y-1">
                    {externalTools.map((tool) => (
                      <Button
                        key={tool.id}
                        variant={selectedTool === tool.id ? "secondary" : "ghost"}
                        className={`w-full justify-start gap-2 ${selectedTool === tool.id ? "bg-orange-500/10 text-orange-600 dark:text-orange-400" : ""}`}
                        onClick={() => setSelectedTool(tool.id)}
                        data-testid={`button-select-${tool.id}`}
                      >
                        <tool.icon className="h-4 w-4" />
                        <span className="truncate">{tool.name}</span>
                        {tool.isPaid && !tool.hasFreeVersion && (
                          <Badge variant="outline" className="ml-auto text-xs">Paid</Badge>
                        )}
                        {tool.hasFreeVersion && tool.isPaid && (
                          <Badge variant="outline" className="ml-auto text-xs bg-green-500/10 text-green-600">Free+</Badge>
                        )}
                      </Button>
                    ))}
                  </div>
                </CardContent>
              </Card>
            </div>

            <div className="lg:col-span-3">
              <Card className="border-orange-500/20">
                <CardHeader>
                  <div className="flex items-start justify-between gap-4 flex-wrap">
                    <div className="flex items-center gap-3">
                      <div className="p-2 rounded-lg bg-orange-500/10">
                        <currentTool.icon className="h-6 w-6 text-orange-500" />
                      </div>
                      <div>
                        <CardTitle className="flex items-center gap-2" data-testid="text-tool-name">
                          {currentTool.name}
                          {currentTool.hasFreeVersion && (
                            <Badge className="bg-green-500/10 text-green-600 border-green-500/20">
                              Free Available
                            </Badge>
                          )}
                        </CardTitle>
                        <CardDescription className="mt-1">
                          {currentTool.description}
                        </CardDescription>
                      </div>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      className="border-orange-500/30 text-orange-600 dark:text-orange-400 hover:bg-orange-500/10"
                      onClick={() => window.open(currentTool.downloadUrl, '_blank')}
                      data-testid="button-download-tool"
                    >
                      <Download className="h-4 w-4 mr-2" />
                      Download
                      <ExternalLink className="h-3 w-3 ml-1" />
                    </Button>
                  </div>
                  {currentTool.pricing && (
                    <div className="flex items-center gap-2 mt-2">
                      <DollarSign className="h-4 w-4 text-muted-foreground" />
                      <span className="text-sm text-muted-foreground">{currentTool.pricing}</span>
                    </div>
                  )}
                </CardHeader>
                <CardContent>
                  <ScrollArea className="h-[600px] pr-4">
                    <Accordion type="multiple" defaultValue={["use-cases", "installation"]} className="space-y-2">
                      <AccordionItem value="use-cases" className="border rounded-lg px-4">
                        <AccordionTrigger className="py-3" data-testid="accordion-use-cases">
                          <div className="flex items-center gap-2">
                            <Lightbulb className="h-4 w-4 text-orange-500" />
                            <span>Use Cases</span>
                          </div>
                        </AccordionTrigger>
                        <AccordionContent>
                          <ul className="space-y-2">
                            {currentTool.useCases.map((useCase, index) => (
                              <li key={index} className="flex items-start gap-2 text-sm">
                                <CheckCircle2 className="h-4 w-4 text-green-500 mt-0.5 shrink-0" />
                                <span>{useCase}</span>
                              </li>
                            ))}
                          </ul>
                        </AccordionContent>
                      </AccordionItem>

                      <AccordionItem value="installation" className="border rounded-lg px-4">
                        <AccordionTrigger className="py-3" data-testid="accordion-installation">
                          <div className="flex items-center gap-2">
                            <Download className="h-4 w-4 text-orange-500" />
                            <span>Installation Steps</span>
                          </div>
                        </AccordionTrigger>
                        <AccordionContent>
                          <ol className="space-y-3">
                            {currentTool.installationSteps.map((step, index) => (
                              <li key={index} className="flex items-start gap-3 text-sm">
                                <span className="flex items-center justify-center h-6 w-6 rounded-full bg-orange-500/10 text-orange-600 text-xs font-medium shrink-0">
                                  {index + 1}
                                </span>
                                <span className="pt-0.5">{step}</span>
                              </li>
                            ))}
                          </ol>
                        </AccordionContent>
                      </AccordionItem>

                      <AccordionItem value="integration" className="border rounded-lg px-4">
                        <AccordionTrigger className="py-3" data-testid="accordion-integration">
                          <div className="flex items-center gap-2">
                            <Settings className="h-4 w-4 text-orange-500" />
                            <span>Integration with Power BI</span>
                          </div>
                        </AccordionTrigger>
                        <AccordionContent>
                          <ol className="space-y-3">
                            {currentTool.integrationSteps.map((step, index) => (
                              <li key={index} className="flex items-start gap-3 text-sm">
                                <span className="flex items-center justify-center h-6 w-6 rounded-full bg-orange-500/10 text-orange-600 text-xs font-medium shrink-0">
                                  {index + 1}
                                </span>
                                <span className="pt-0.5">{step}</span>
                              </li>
                            ))}
                          </ol>
                        </AccordionContent>
                      </AccordionItem>

                      <AccordionItem value="features" className="border rounded-lg px-4">
                        <AccordionTrigger className="py-3" data-testid="accordion-features">
                          <div className="flex items-center gap-2">
                            <Star className="h-4 w-4 text-orange-500" />
                            <span>Key Features</span>
                          </div>
                        </AccordionTrigger>
                        <AccordionContent>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                            {currentTool.keyFeatures.map((feature, index) => (
                              <div key={index} className="flex items-center gap-2 text-sm p-2 rounded-md bg-muted/50">
                                <Zap className="h-3 w-3 text-orange-500" />
                                <span>{feature}</span>
                              </div>
                            ))}
                          </div>
                        </AccordionContent>
                      </AccordionItem>

                      <AccordionItem value="shortcuts" className="border rounded-lg px-4">
                        <AccordionTrigger className="py-3" data-testid="accordion-shortcuts">
                          <div className="flex items-center gap-2">
                            <Clock className="h-4 w-4 text-orange-500" />
                            <span>Keyboard Shortcuts</span>
                          </div>
                        </AccordionTrigger>
                        <AccordionContent>
                          <div className="space-y-2">
                            {currentTool.shortcuts.map((shortcut, index) => (
                              <div key={index} className="flex items-center justify-between p-2 rounded-md bg-muted/50">
                                <kbd className="px-2 py-1 text-xs font-mono bg-background rounded border">
                                  {shortcut.key}
                                </kbd>
                                <span className="text-sm text-muted-foreground">{shortcut.action}</span>
                              </div>
                            ))}
                          </div>
                        </AccordionContent>
                      </AccordionItem>

                      <AccordionItem value="when-to-use" className="border rounded-lg px-4">
                        <AccordionTrigger className="py-3" data-testid="accordion-when-to-use">
                          <div className="flex items-center gap-2">
                            <Info className="h-4 w-4 text-orange-500" />
                            <span>When to Use This Tool</span>
                          </div>
                        </AccordionTrigger>
                        <AccordionContent>
                          <ul className="space-y-2">
                            {currentTool.whenToUse.map((scenario, index) => (
                              <li key={index} className="flex items-start gap-2 text-sm">
                                <div className="h-1.5 w-1.5 rounded-full bg-orange-500 mt-2 shrink-0" />
                                <span>{scenario}</span>
                              </li>
                            ))}
                          </ul>
                        </AccordionContent>
                      </AccordionItem>
                    </Accordion>
                  </ScrollArea>
                </CardContent>
              </Card>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="comparison">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <GitCompare className="h-5 w-5 text-orange-500" />
                Tool Comparison Matrix
              </CardTitle>
              <CardDescription>
                Which tool to use for which task - at a glance comparison
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ScrollArea className="w-full">
                <div className="min-w-[700px]">
                  <table className="w-full" data-testid="table-comparison">
                    <thead>
                      <tr className="border-b">
                        <th className="text-left py-3 px-4 font-medium">Task</th>
                        <th className="text-center py-3 px-2 font-medium">
                          <div className="flex flex-col items-center gap-1">
                            <FileEdit className="h-4 w-4 text-orange-500" />
                            <span className="text-xs">Tabular Editor</span>
                          </div>
                        </th>
                        <th className="text-center py-3 px-2 font-medium">
                          <div className="flex flex-col items-center gap-1">
                            <Terminal className="h-4 w-4 text-orange-500" />
                            <span className="text-xs">DAX Studio</span>
                          </div>
                        </th>
                        <th className="text-center py-3 px-2 font-medium">
                          <div className="flex flex-col items-center gap-1">
                            <GitCompare className="h-4 w-4 text-orange-500" />
                            <span className="text-xs">ALM Toolkit</span>
                          </div>
                        </th>
                        <th className="text-center py-3 px-2 font-medium">
                          <div className="flex flex-col items-center gap-1">
                            <BookOpen className="h-4 w-4 text-orange-500" />
                            <span className="text-xs">PBI Helper</span>
                          </div>
                        </th>
                        <th className="text-center py-3 px-2 font-medium">
                          <div className="flex flex-col items-center gap-1">
                            <BarChart3 className="h-4 w-4 text-orange-500" />
                            <span className="text-xs">Bravo</span>
                          </div>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {comparisonMatrix.map((row, index) => (
                        <tr key={index} className="border-b last:border-0 hover:bg-muted/50">
                          <td className="py-3 px-4 font-medium text-sm">{row.task}</td>
                          <td className="text-center py-3 px-2">
                            {row.tabularEditor ? (
                              <CheckCircle2 className="h-5 w-5 text-green-500 mx-auto" />
                            ) : (
                              <div className="h-5 w-5 mx-auto" />
                            )}
                          </td>
                          <td className="text-center py-3 px-2">
                            {row.daxStudio ? (
                              <CheckCircle2 className="h-5 w-5 text-green-500 mx-auto" />
                            ) : (
                              <div className="h-5 w-5 mx-auto" />
                            )}
                          </td>
                          <td className="text-center py-3 px-2">
                            {row.almToolkit ? (
                              <CheckCircle2 className="h-5 w-5 text-green-500 mx-auto" />
                            ) : (
                              <div className="h-5 w-5 mx-auto" />
                            )}
                          </td>
                          <td className="text-center py-3 px-2">
                            {row.powerBIHelper ? (
                              <CheckCircle2 className="h-5 w-5 text-green-500 mx-auto" />
                            ) : (
                              <div className="h-5 w-5 mx-auto" />
                            )}
                          </td>
                          <td className="text-center py-3 px-2">
                            {row.bravo ? (
                              <CheckCircle2 className="h-5 w-5 text-green-500 mx-auto" />
                            ) : (
                              <div className="h-5 w-5 mx-auto" />
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </ScrollArea>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="best-practices">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {bestPractices.map((section, index) => (
              <Card key={index} className="border-orange-500/20">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-base">
                    <div className="p-1.5 rounded-md bg-orange-500/10">
                      <section.icon className="h-4 w-4 text-orange-500" />
                    </div>
                    {section.category}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <ul className="space-y-3">
                    {section.practices.map((practice, idx) => (
                      <li key={idx} className="flex items-start gap-2 text-sm">
                        <CheckCircle2 className="h-4 w-4 text-green-500 mt-0.5 shrink-0" />
                        <span>{practice}</span>
                      </li>
                    ))}
                  </ul>
                </CardContent>
              </Card>
            ))}
          </div>
        </TabsContent>
      </Tabs>

      <Card className="mt-6 bg-orange-500/5 border-orange-500/20">
        <CardContent className="py-4">
          <div className="flex items-start gap-4">
            <div className="p-2 rounded-lg bg-orange-500/10">
              <ExternalLink className="h-5 w-5 text-orange-500" />
            </div>
            <div className="flex-1">
              <h3 className="font-semibold mb-2">Quick Links</h3>
              <div className="flex flex-wrap gap-2">
                {externalTools.map((tool) => (
                  <Button
                    key={tool.id}
                    variant="outline"
                    size="sm"
                    className="h-8"
                    onClick={() => window.open(tool.downloadUrl, '_blank')}
                    data-testid={`link-${tool.id}`}
                  >
                    <tool.icon className="h-3 w-3 mr-1.5" />
                    {tool.name}
                    <ExternalLink className="h-3 w-3 ml-1" />
                  </Button>
                ))}
              </div>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
