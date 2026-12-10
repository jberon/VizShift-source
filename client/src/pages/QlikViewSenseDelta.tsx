import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import type { QlikViewScriptAnalyzeResult } from "@shared/analytics";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Checkbox } from "@/components/ui/checkbox";
import { useToast } from "@/hooks/use-toast";
import {
  ArrowLeftRight,
  Play,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  Info,
  Lightbulb,
  BookOpen,
  Code2,
  Shield,
  Layout,
  Layers,
  Settings,
  Copy,
  Download,
  FileCode,
  ListChecks,
  TrendingUp,
  AlertCircle,
  XCircle,
  Database,
  Palette,
  Lock,
  Rocket,
  Gauge
} from "lucide-react";

interface FeatureComparison {
  category: string;
  feature: string;
  qlikView: string;
  qlikSense: string;
  complexity: "easy" | "medium" | "hard";
  deprecated: boolean;
  notes: string;
}

interface ScriptIssue {
  id: string;
  line: number;
  type: "oledb" | "legacy_function" | "deprecated_chart" | "syntax" | "connection";
  severity: "critical" | "warning" | "info";
  description: string;
  qlikViewSyntax: string;
  qlikSenseEquivalent: string;
}

interface ChecklistItem {
  id: string;
  category: string;
  task: string;
  description: string;
  completed: boolean;
  priority: "high" | "medium" | "low";
}

const featureComparisons: FeatureComparison[] = [
  { category: "Scripting", feature: "LOAD Statement", qlikView: "Standard LOAD", qlikSense: "Standard LOAD", complexity: "easy", deprecated: false, notes: "Identical syntax" },
  { category: "Scripting", feature: "Binary Load", qlikView: "Binary load from .qvw", qlikSense: "Not supported directly", complexity: "hard", deprecated: true, notes: "Use QVD files or data connections instead" },
  { category: "Scripting", feature: "OLE DB Connections", qlikView: "OLEDB CONNECT", qlikSense: "Use Data Connections", complexity: "medium", deprecated: true, notes: "Migrate to ODBC or REST connectors" },
  { category: "Scripting", feature: "Inline Tables", qlikView: "INLINE keyword", qlikSense: "INLINE keyword", complexity: "easy", deprecated: false, notes: "Identical syntax" },
  { category: "Scripting", feature: "ApplyMap", qlikView: "ApplyMap()", qlikSense: "ApplyMap()", complexity: "easy", deprecated: false, notes: "Works the same way" },
  { category: "Scripting", feature: "Absolute Paths", qlikView: "C:\\Data\\file.qvd", qlikSense: "lib://DataConnection/file.qvd", complexity: "medium", deprecated: true, notes: "Must use data connections" },
  { category: "Expressions", feature: "Set Analysis", qlikView: "Full support", qlikSense: "Full support", complexity: "easy", deprecated: false, notes: "Minor syntax differences in edge cases" },
  { category: "Expressions", feature: "Aggr Function", qlikView: "Aggr()", qlikSense: "Aggr()", complexity: "easy", deprecated: false, notes: "Identical behavior" },
  { category: "Expressions", feature: "Dollar Sign Expansion", qlikView: "$()", qlikSense: "$()", complexity: "easy", deprecated: false, notes: "Same functionality" },
  { category: "Expressions", feature: "GetFieldSelections", qlikView: "GetFieldSelections()", qlikSense: "GetFieldSelections()", complexity: "easy", deprecated: false, notes: "Compatible" },
  { category: "Expressions", feature: "Input Fields", qlikView: "InputField", qlikSense: "Not supported", complexity: "hard", deprecated: true, notes: "Use variables or extensions" },
  { category: "Extensions", feature: "Custom Objects", qlikView: "OCX Controls", qlikSense: "Visualization Extensions", complexity: "hard", deprecated: true, notes: "Complete rewrite needed" },
  { category: "Extensions", feature: "Macros (VBScript)", qlikView: "Full VBScript support", qlikSense: "Not supported", complexity: "hard", deprecated: true, notes: "Migrate to APIs or extensions" },
  { category: "Extensions", feature: "ActiveX Controls", qlikView: "Supported", qlikSense: "Not supported", complexity: "hard", deprecated: true, notes: "Find alternative visualizations" },
  { category: "Extensions", feature: "Document Extensions", qlikView: "Plugin architecture", qlikSense: "Mashup/Extension API", complexity: "hard", deprecated: true, notes: "Rebuild using modern APIs" },
  { category: "Security", feature: "Section Access", qlikView: "Section Access", qlikSense: "Section Access", complexity: "medium", deprecated: false, notes: "Some field differences (NTNAME vs USERID)" },
  { category: "Security", feature: "Document CALs", qlikView: "Document CALs", qlikSense: "Named/Analyzer licenses", complexity: "medium", deprecated: true, notes: "Different licensing model" },
  { category: "Security", feature: "Data Reduction", qlikView: "Strict/Loose", qlikSense: "REDUCTION keyword", complexity: "medium", deprecated: false, notes: "Slightly different implementation" },
  { category: "Security", feature: "NTNAME Field", qlikView: "NTNAME", qlikSense: "USERID", complexity: "easy", deprecated: true, notes: "Rename field in Section Access" },
  { category: "Deployment", feature: "Publisher", qlikView: "QlikView Publisher", qlikSense: "Qlik Sense Hub/QMC", complexity: "medium", deprecated: true, notes: "Different distribution model" },
  { category: "Deployment", feature: "Reload Tasks", qlikView: "Publisher Tasks", qlikSense: "QMC Tasks", complexity: "easy", deprecated: false, notes: "Similar functionality" },
  { category: "Deployment", feature: "Document Chaining", qlikView: "Trigger chains", qlikSense: "Task chains", complexity: "medium", deprecated: false, notes: "Recreate in QMC" },
  { category: "UI/UX", feature: "Containers", qlikView: "Container Object", qlikSense: "Container Object", complexity: "easy", deprecated: false, notes: "Similar functionality" },
  { category: "UI/UX", feature: "Pivot Tables", qlikView: "Pivot Table", qlikSense: "Pivot Table", complexity: "easy", deprecated: false, notes: "Different styling options" },
  { category: "UI/UX", feature: "Straight Tables", qlikView: "Straight Table", qlikSense: "Table", complexity: "easy", deprecated: false, notes: "Minor property differences" },
  { category: "UI/UX", feature: "Buttons", qlikView: "Button Object + Actions", qlikSense: "Button Object + Actions", complexity: "medium", deprecated: false, notes: "Some actions differ" },
  { category: "UI/UX", feature: "Slider/Calendar", qlikView: "Slider/Calendar Object", qlikSense: "Filter pane alternatives", complexity: "medium", deprecated: true, notes: "Use filter panes or extensions" },
  { category: "UI/UX", feature: "Bookmark Objects", qlikView: "Bookmark Object", qlikSense: "Bookmarks in toolbar", complexity: "medium", deprecated: true, notes: "Different UX approach" }
];

const QLIKVIEW_PATTERN_REF = "server-side"; void QLIKVIEW_PATTERN_REF;
const qlikViewPatterns = [
  { pattern: /OLEDB\s+CONNECT/gi, type: "oledb" as const, description: "OLE DB Connection", suggestion: "Use ODBC connection or REST connector" },
  { pattern: /ODBC\s+CONNECT\s+TO\s+[^;]+;/gi, type: "connection" as const, description: "ODBC Connection with embedded credentials", suggestion: "Use Data Connection from QMC" },
  { pattern: /CONNECT\s+TO\s+[^;]+;/gi, type: "connection" as const, description: "Direct connection string", suggestion: "Create a Data Connection in Qlik Sense" },
  { pattern: /FROM\s+[A-Z]:\\/gi, type: "syntax" as const, description: "Absolute file path", suggestion: "Use lib:// syntax with Data Connections" },
  { pattern: /Binary\s+\[/gi, type: "syntax" as const, description: "Binary Load statement", suggestion: "Use QVD files for data transfer" },
  { pattern: /InputField/gi, type: "legacy_function" as const, description: "Input Field definition", suggestion: "Use variables or custom extensions" },
  { pattern: /\bTRACE\b/gi, type: "legacy_function" as const, description: "TRACE statement (works but behavior differs)", suggestion: "Review TRACE usage for debugging" },
  { pattern: /GetRegistryString/gi, type: "legacy_function" as const, description: "Registry access function", suggestion: "Use environment variables or data connections" },
  { pattern: /QVUser\(\)/gi, type: "legacy_function" as const, description: "QVUser function", suggestion: "Use OSUser() in Qlik Sense" },
  { pattern: /DocumentPath\(\)/gi, type: "legacy_function" as const, description: "DocumentPath function", suggestion: "Use server-side data connections" },
  { pattern: /DocumentName\(\)/gi, type: "legacy_function" as const, description: "DocumentName function", suggestion: "Review usage - behavior may differ" },
  { pattern: /gauge\s*:/gi, type: "deprecated_chart" as const, description: "Gauge chart definition", suggestion: "Use KPI or Gauge visualization in Sense" },
  { pattern: /block\s+chart/gi, type: "deprecated_chart" as const, description: "Block Chart", suggestion: "Use Treemap or alternative visualization" },
  { pattern: /mekko\s+chart/gi, type: "deprecated_chart" as const, description: "Mekko Chart", suggestion: "Use Mekko extension or bar charts" },
  { pattern: /radar\s+chart/gi, type: "deprecated_chart" as const, description: "Radar Chart", suggestion: "Use Radar Chart extension" },
  { pattern: /funnel\s+chart/gi, type: "deprecated_chart" as const, description: "Funnel Chart", suggestion: "Use Funnel Chart extension" },
  { pattern: /grid\s+chart/gi, type: "deprecated_chart" as const, description: "Grid Chart", suggestion: "Use Heatmap or Pivot Table" }
];

const initialChecklist: ChecklistItem[] = [
  { id: "pre-1", category: "Pre-migration", task: "Export QlikView metadata", description: "Document all objects, expressions, and data connections", completed: false, priority: "high" },
  { id: "pre-2", category: "Pre-migration", task: "Inventory extensions/macros", description: "List all VBScript macros, OCX controls, and custom objects", completed: false, priority: "high" },
  { id: "pre-3", category: "Pre-migration", task: "Document Section Access", description: "Export current security rules and user mappings", completed: false, priority: "high" },
  { id: "pre-4", category: "Pre-migration", task: "Analyze data sources", description: "Map all connection strings and file paths", completed: false, priority: "medium" },
  { id: "pre-5", category: "Pre-migration", task: "Create data connection plan", description: "Plan lib:// replacements for all file paths", completed: false, priority: "medium" },
  { id: "data-1", category: "Data Layer", task: "Convert file paths to lib://", description: "Replace absolute paths with data connection references", completed: false, priority: "high" },
  { id: "data-2", category: "Data Layer", task: "Replace OLE DB with ODBC", description: "Migrate OLE DB connections to supported connectors", completed: false, priority: "high" },
  { id: "data-3", category: "Data Layer", task: "Convert Binary loads", description: "Replace Binary loads with QVD-based approach", completed: false, priority: "high" },
  { id: "data-4", category: "Data Layer", task: "Update connection strings", description: "Create data connections in QMC", completed: false, priority: "medium" },
  { id: "data-5", category: "Data Layer", task: "Test script execution", description: "Validate all data loads complete successfully", completed: false, priority: "high" },
  { id: "ui-1", category: "UI Layer", task: "Recreate visualizations", description: "Build charts and tables in Qlik Sense", completed: false, priority: "high" },
  { id: "ui-2", category: "UI Layer", task: "Migrate expressions", description: "Copy and validate all calculated measures", completed: false, priority: "high" },
  { id: "ui-3", category: "UI Layer", task: "Replace deprecated objects", description: "Find alternatives for unsupported chart types", completed: false, priority: "medium" },
  { id: "ui-4", category: "UI Layer", task: "Configure master items", description: "Create master dimensions and measures", completed: false, priority: "medium" },
  { id: "ui-5", category: "UI Layer", task: "Replicate navigation", description: "Implement sheet navigation and actions", completed: false, priority: "low" },
  { id: "sec-1", category: "Security", task: "Convert NTNAME to USERID", description: "Update Section Access field names", completed: false, priority: "high" },
  { id: "sec-2", category: "Security", task: "Configure data reduction", description: "Set up row-level security rules", completed: false, priority: "high" },
  { id: "sec-3", category: "Security", task: "Set up security rules", description: "Configure QMC security rules and streams", completed: false, priority: "medium" },
  { id: "sec-4", category: "Security", task: "Test user access", description: "Validate Section Access with test users", completed: false, priority: "high" },
  { id: "test-1", category: "Testing", task: "Compare data values", description: "Verify aggregations match between platforms", completed: false, priority: "high" },
  { id: "test-2", category: "Testing", task: "Validate expressions", description: "Test all calculated fields produce same results", completed: false, priority: "high" },
  { id: "test-3", category: "Testing", task: "User acceptance testing", description: "Have business users validate functionality", completed: false, priority: "high" },
  { id: "test-4", category: "Testing", task: "Performance testing", description: "Compare reload and query performance", completed: false, priority: "medium" },
  { id: "test-5", category: "Testing", task: "Document differences", description: "Create runbook for any behavioral changes", completed: false, priority: "low" }
];

const bestPractices = [
  {
    category: "Common Pitfalls",
    icon: AlertTriangle,
    items: [
      { title: "Assuming Binary Load will work", description: "Binary Load from .qvw files is not supported. Extract data to QVD files first.", severity: "critical" as const },
      { title: "Using absolute file paths", description: "All file references must use lib:// syntax with Data Connections configured in QMC.", severity: "critical" as const },
      { title: "Ignoring macro functionality", description: "VBScript macros have no equivalent - plan alternatives early in the project.", severity: "warning" as const },
      { title: "Overlooking NTNAME vs USERID", description: "Section Access uses USERID instead of NTNAME - update security tables.", severity: "warning" as const },
      { title: "Expecting identical chart types", description: "Some QlikView charts (Block, Mekko) require extensions or alternatives.", severity: "info" as const },
      { title: "Copying expressions without testing", description: "Some functions behave slightly differently - always validate results.", severity: "info" as const }
    ]
  },
  {
    category: "Performance Considerations",
    icon: Gauge,
    items: [
      { title: "QVD Generator pattern", description: "Use the QVD layer pattern for optimal reload performance in Qlik Sense.", severity: "info" as const },
      { title: "Section Access performance", description: "Data reduction with Section Access may have different performance characteristics.", severity: "warning" as const },
      { title: "Expression complexity", description: "Complex expressions may perform differently - monitor and optimize if needed.", severity: "info" as const },
      { title: "Incremental loads", description: "Review and update incremental load logic for Qlik Sense environment.", severity: "info" as const },
      { title: "Memory footprint", description: "Monitor memory usage as engine behavior differs between platforms.", severity: "warning" as const },
      { title: "Calculation condition usage", description: "Use calculation conditions generously to improve initial load time.", severity: "info" as const }
    ]
  },
  {
    category: "Recommended Migration Sequence",
    icon: TrendingUp,
    items: [
      { title: "1. Data layer first", description: "Migrate and validate the script/data model before touching visualizations.", severity: "info" as const },
      { title: "2. Core measures second", description: "Create and validate master measures that match QlikView calculations.", severity: "info" as const },
      { title: "3. Simple dashboards third", description: "Start with straightforward dashboards before complex analytical apps.", severity: "info" as const },
      { title: "4. Security fourth", description: "Implement Section Access after the data model is stable.", severity: "info" as const },
      { title: "5. Extensions last", description: "Add custom visualizations and extensions after core functionality works.", severity: "info" as const },
      { title: "6. Parallel validation", description: "Run both platforms in parallel during transition period.", severity: "warning" as const }
    ]
  }
];

function getComplexityColor(complexity: "easy" | "medium" | "hard") {
  switch (complexity) {
    case "easy":
      return "bg-green-500/10 text-green-600 dark:text-green-400 border-green-500/30";
    case "medium":
      return "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30";
    case "hard":
      return "bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/30";
  }
}

function getSeverityColor(severity: "critical" | "warning" | "info") {
  switch (severity) {
    case "critical":
      return "bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/30";
    case "warning":
      return "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30";
    case "info":
      return "bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/30";
  }
}

function getSeverityIcon(severity: "critical" | "warning" | "info") {
  switch (severity) {
    case "critical":
      return <AlertCircle className="h-4 w-4" />;
    case "warning":
      return <AlertTriangle className="h-4 w-4" />;
    case "info":
      return <Info className="h-4 w-4" />;
  }
}

function getCategoryIcon(category: string) {
  switch (category) {
    case "Scripting":
      return <Code2 className="h-4 w-4" />;
    case "Expressions":
      return <FileCode className="h-4 w-4" />;
    case "Extensions":
      return <Layers className="h-4 w-4" />;
    case "Security":
      return <Shield className="h-4 w-4" />;
    case "Deployment":
      return <Rocket className="h-4 w-4" />;
    case "UI/UX":
      return <Layout className="h-4 w-4" />;
    default:
      return <Settings className="h-4 w-4" />;
  }
}

export default function QlikViewSenseDelta() {
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState("comparison");
  const [selectedCategory, setSelectedCategory] = useState<string>("all");
  const [qlikViewScript, setQlikViewScript] = useState("");
  const [scriptIssues, setScriptIssues] = useState<ScriptIssue[]>([]);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [checklist, setChecklist] = useState<ChecklistItem[]>(initialChecklist);

  const categories = ["all", ...Array.from(new Set(featureComparisons.map(f => f.category)))];
  const checklistCategories = Array.from(new Set(checklist.map(c => c.category)));

  const filteredFeatures = selectedCategory === "all"
    ? featureComparisons
    : featureComparisons.filter(f => f.category === selectedCategory);

  const deprecatedCount = featureComparisons.filter(f => f.deprecated).length;
  const easyCount = featureComparisons.filter(f => f.complexity === "easy").length;
  const mediumCount = featureComparisons.filter(f => f.complexity === "medium").length;
  const hardCount = featureComparisons.filter(f => f.complexity === "hard").length;

  const completedCount = checklist.filter(c => c.completed).length;
  const completionPercentage = Math.round((completedCount / checklist.length) * 100);

  const analyzeMutation = useMutation({
    mutationFn: async (script: string): Promise<QlikViewScriptAnalyzeResult> => {
      const res = await apiRequest("POST", "/api/analytics/qlikview-script-analyze", { script });
      return (await res.json()) as QlikViewScriptAnalyzeResult;
    },
    onSuccess: (data) => {
      setScriptIssues(data.issues as ScriptIssue[]);
      setIsAnalyzing(false);
      const issues = data.issues;
      if (issues.length > 0) {
        const criticalCount = data.summary.critical;
        toast({
          title: `${issues.length} Issue${issues.length > 1 ? 's' : ''} Found`,
          description: `Found ${criticalCount} critical, ${issues.length - criticalCount} other issues`,
          variant: criticalCount > 0 ? "destructive" : "default",
        });
      } else {
        toast({ title: "Analysis Complete", description: "No QlikView-specific issues detected" });
      }
    },
    onError: () => {
      setIsAnalyzing(false);
      toast({ title: "Analysis failed", description: "Server error during script analysis", variant: "destructive" });
    },
  });
  void QLIKVIEW_PATTERN_REF;

  const analyzeScript = () => {
    if (!qlikViewScript.trim()) {
      toast({ title: "No script entered", description: "Please paste a QlikView script to analyze", variant: "destructive" });
      return;
    }
    setIsAnalyzing(true);
    analyzeMutation.mutate(qlikViewScript);
  };

  const toggleChecklistItem = (id: string) => {
    setChecklist(prev => prev.map(item =>
      item.id === id ? { ...item, completed: !item.completed } : item
    ));
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    toast({
      title: "Copied to clipboard",
      description: "Content copied successfully"
    });
  };

  const exportChecklist = () => {
    const content = checklistCategories.map(cat => {
      const items = checklist.filter(c => c.category === cat);
      return `## ${cat}\n${items.map(i => `- [${i.completed ? 'x' : ' '}] ${i.task}: ${i.description}`).join('\n')}`;
    }).join('\n\n');

    const blob = new Blob([`# QlikView to Qlik Sense Migration Checklist\n\nCompletion: ${completionPercentage}%\n\n${content}`], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "qlikview_migration_checklist.md";
    a.click();
    URL.revokeObjectURL(url);
    toast({
      title: "Exported",
      description: "Checklist exported as Markdown"
    });
  };

  const resetChecklist = () => {
    setChecklist(initialChecklist);
    toast({
      title: "Checklist Reset",
      description: "All items have been unchecked"
    });
  };

  return (
    <div className="container mx-auto p-6 max-w-7xl">
      <div className="mb-8">
        <div className="flex items-center gap-3 mb-2">
          <ArrowLeftRight className="h-8 w-8 text-violet-500" />
          <h1 className="text-3xl font-bold" data-testid="text-page-title">QlikView vs Qlik Sense Delta Analyzer</h1>
          <Badge className="bg-violet-500/10 text-violet-600 dark:text-violet-400 border-violet-500/30">Migration Planning</Badge>
        </div>
        <p className="text-muted-foreground text-lg">
          Identify differences between QlikView (.qvw) and Qlik Sense (.qvf) apps for successful migration
        </p>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
        <Card className="border-green-500/20">
          <CardContent className="pt-4">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-5 w-5 text-green-500" />
              <div>
                <div className="text-2xl font-bold text-green-600 dark:text-green-400" data-testid="stat-easy">{easyCount}</div>
                <div className="text-xs text-muted-foreground">Easy Migration</div>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card className="border-amber-500/20">
          <CardContent className="pt-4">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-amber-500" />
              <div>
                <div className="text-2xl font-bold text-amber-600 dark:text-amber-400" data-testid="stat-medium">{mediumCount}</div>
                <div className="text-xs text-muted-foreground">Medium Effort</div>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card className="border-red-500/20">
          <CardContent className="pt-4">
            <div className="flex items-center gap-2">
              <XCircle className="h-5 w-5 text-red-500" />
              <div>
                <div className="text-2xl font-bold text-red-600 dark:text-red-400" data-testid="stat-hard">{hardCount}</div>
                <div className="text-xs text-muted-foreground">Hard / Rewrite</div>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card className="border-violet-500/20">
          <CardContent className="pt-4">
            <div className="flex items-center gap-2">
              <AlertCircle className="h-5 w-5 text-violet-500" />
              <div>
                <div className="text-2xl font-bold text-violet-600 dark:text-violet-400" data-testid="stat-deprecated">{deprecatedCount}</div>
                <div className="text-xs text-muted-foreground">Deprecated</div>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="grid w-full grid-cols-4">
          <TabsTrigger value="comparison" data-testid="tab-comparison" className="flex items-center gap-1">
            <ArrowLeftRight className="h-4 w-4" />
            <span className="hidden sm:inline">Feature Comparison</span>
            <span className="sm:hidden">Compare</span>
          </TabsTrigger>
          <TabsTrigger value="script" data-testid="tab-script" className="flex items-center gap-1">
            <Code2 className="h-4 w-4" />
            <span className="hidden sm:inline">Script Analyzer</span>
            <span className="sm:hidden">Script</span>
          </TabsTrigger>
          <TabsTrigger value="checklist" data-testid="tab-checklist" className="flex items-center gap-1">
            <ListChecks className="h-4 w-4" />
            <span className="hidden sm:inline">Migration Checklist</span>
            <span className="sm:hidden">Checklist</span>
          </TabsTrigger>
          <TabsTrigger value="practices" data-testid="tab-practices" className="flex items-center gap-1">
            <Lightbulb className="h-4 w-4" />
            <span className="hidden sm:inline">Best Practices</span>
            <span className="sm:hidden">Practices</span>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="comparison" className="mt-6">
          <Card className="border-violet-500/20">
            <CardHeader>
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <BookOpen className="h-5 w-5 text-violet-500" />
                    Feature Comparison Matrix
                  </CardTitle>
                  <CardDescription>
                    Side-by-side comparison of QlikView and Qlik Sense capabilities
                  </CardDescription>
                </div>
                <div className="flex gap-2 flex-wrap">
                  {categories.map(cat => (
                    <Button
                      key={cat}
                      variant={selectedCategory === cat ? "default" : "outline"}
                      size="sm"
                      onClick={() => setSelectedCategory(cat)}
                      className={selectedCategory === cat ? "bg-violet-600 hover:bg-violet-700" : ""}
                      data-testid={`button-filter-${cat.toLowerCase().replace(/\//g, '-')}`}
                    >
                      {cat === "all" ? "All" : (
                        <span className="flex items-center gap-1">
                          {getCategoryIcon(cat)}
                          <span className="hidden md:inline">{cat}</span>
                        </span>
                      )}
                    </Button>
                  ))}
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <ScrollArea className="h-[500px]">
                <div className="space-y-3">
                  {filteredFeatures.map((feature, idx) => (
                    <div
                      key={idx}
                      className={`p-4 rounded-lg border ${feature.deprecated ? 'border-red-500/30 bg-red-500/5' : 'border-border'}`}
                      data-testid={`feature-row-${idx + 1}`}
                    >
                      <div className="flex items-start justify-between gap-4 mb-2">
                        <div className="flex items-center gap-2">
                          {getCategoryIcon(feature.category)}
                          <span className="font-medium">{feature.feature}</span>
                          {feature.deprecated && (
                            <Badge variant="outline" className="bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/30 text-xs">
                              Deprecated
                            </Badge>
                          )}
                        </div>
                        <Badge variant="outline" className={`${getComplexityColor(feature.complexity)} capitalize text-xs`}>
                          {feature.complexity}
                        </Badge>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                        <div className="p-3 bg-muted/50 rounded">
                          <div className="text-xs text-muted-foreground mb-1 flex items-center gap-1">
                            <Database className="h-3 w-3" />
                            QlikView
                          </div>
                          <div className="font-mono text-xs">{feature.qlikView}</div>
                        </div>
                        <div className="p-3 bg-violet-500/5 rounded">
                          <div className="text-xs text-muted-foreground mb-1 flex items-center gap-1">
                            <Palette className="h-3 w-3" />
                            Qlik Sense
                          </div>
                          <div className="font-mono text-xs">{feature.qlikSense}</div>
                        </div>
                      </div>
                      <div className="mt-2 text-xs text-muted-foreground flex items-start gap-1.5">
                        <Info className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                        {feature.notes}
                      </div>
                    </div>
                  ))}
                </div>
              </ScrollArea>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="script" className="mt-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card className="border-violet-500/20">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Code2 className="h-5 w-5 text-violet-500" />
                  QlikView Script Input
                </CardTitle>
                <CardDescription>
                  Paste your QlikView script to detect compatibility issues
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Textarea
                  className="font-mono text-sm h-80 resize-none mb-4"
                  value={qlikViewScript}
                  onChange={(e) => setQlikViewScript(e.target.value)}
                  placeholder={`// Paste your QlikView script here
OLEDB CONNECT TO [Provider=SQLOLEDB;Data Source=server;...];

Sales:
LOAD *
FROM C:\\Data\\Sales.qvd (qvd);

Binary [C:\\Apps\\MasterApp.qvw];

InputField Quantity;`}
                  data-testid="input-script"
                />
                <div className="flex gap-2">
                  <Button
                    onClick={analyzeScript}
                    disabled={isAnalyzing || !qlikViewScript.trim()}
                    className="flex-1 bg-violet-600 hover:bg-violet-700"
                    data-testid="button-analyze-script"
                  >
                    {isAnalyzing ? (
                      <>
                        <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                        Analyzing...
                      </>
                    ) : (
                      <>
                        <Play className="h-4 w-4 mr-2" />
                        Analyze Script
                      </>
                    )}
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => {
                      setQlikViewScript("");
                      setScriptIssues([]);
                    }}
                    data-testid="button-clear-script"
                  >
                    Clear
                  </Button>
                </div>
              </CardContent>
            </Card>

            <Card className="border-violet-500/20">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <AlertTriangle className="h-5 w-5 text-violet-500" />
                  Analysis Results
                </CardTitle>
                <CardDescription>
                  {scriptIssues.length > 0
                    ? `Found ${scriptIssues.length} issue${scriptIssues.length > 1 ? 's' : ''} requiring attention`
                    : "Analyze a script to see compatibility issues"}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <ScrollArea className="h-80">
                  {scriptIssues.length === 0 ? (
                    <div className="flex flex-col items-center justify-center h-32 text-center">
                      <Code2 className="h-8 w-8 text-muted-foreground mb-2" />
                      <p className="text-sm text-muted-foreground">Paste and analyze a QlikView script</p>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {scriptIssues.map((issue) => (
                        <div
                          key={issue.id}
                          className={`p-3 rounded border ${getSeverityColor(issue.severity)}`}
                          data-testid={`script-issue-${issue.id}`}
                        >
                          <div className="flex items-center justify-between mb-2">
                            <div className="flex items-center gap-2">
                              {getSeverityIcon(issue.severity)}
                              <span className="font-medium text-sm">{issue.description}</span>
                            </div>
                            <Badge variant="outline" className="text-xs">Line {issue.line}</Badge>
                          </div>
                          <div className="text-xs font-mono bg-background/50 p-2 rounded mb-2 break-all">
                            {issue.qlikViewSyntax}
                          </div>
                          <div className="flex items-start gap-1.5 text-xs">
                            <Lightbulb className="h-3.5 w-3.5 mt-0.5 text-amber-500 shrink-0" />
                            <span>{issue.qlikSenseEquivalent}</span>
                          </div>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="mt-2 h-7 text-xs"
                            onClick={() => copyToClipboard(issue.qlikSenseEquivalent)}
                            data-testid={`button-copy-${issue.id}`}
                          >
                            <Copy className="h-3 w-3 mr-1" />
                            Copy Suggestion
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}
                </ScrollArea>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="checklist" className="mt-6">
          <Card className="border-violet-500/20">
            <CardHeader>
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <ListChecks className="h-5 w-5 text-violet-500" />
                    Migration Checklist
                  </CardTitle>
                  <CardDescription>
                    Track your QlikView to Qlik Sense migration progress
                  </CardDescription>
                </div>
                <div className="flex items-center gap-4">
                  <div className="text-right">
                    <div className="text-2xl font-bold text-violet-600 dark:text-violet-400" data-testid="stat-completion">
                      {completionPercentage}%
                    </div>
                    <div className="text-xs text-muted-foreground">{completedCount} of {checklist.length} complete</div>
                  </div>
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" onClick={exportChecklist} data-testid="button-export-checklist">
                      <Download className="h-4 w-4 mr-1" />
                      Export
                    </Button>
                    <Button variant="outline" size="sm" onClick={resetChecklist} data-testid="button-reset-checklist">
                      <RefreshCw className="h-4 w-4 mr-1" />
                      Reset
                    </Button>
                  </div>
                </div>
              </div>
              <div className="w-full bg-muted rounded-full h-2 mt-4">
                <div
                  className="bg-violet-600 h-2 rounded-full transition-all duration-300"
                  style={{ width: `${completionPercentage}%` }}
                  data-testid="progress-bar"
                />
              </div>
            </CardHeader>
            <CardContent>
              <ScrollArea className="h-[500px]">
                <div className="space-y-6">
                  {checklistCategories.map(category => (
                    <div key={category}>
                      <h3 className="font-semibold mb-3 flex items-center gap-2">
                        {category === "Pre-migration" && <Settings className="h-4 w-4 text-violet-500" />}
                        {category === "Data Layer" && <Database className="h-4 w-4 text-violet-500" />}
                        {category === "UI Layer" && <Layout className="h-4 w-4 text-violet-500" />}
                        {category === "Security" && <Lock className="h-4 w-4 text-violet-500" />}
                        {category === "Testing" && <CheckCircle2 className="h-4 w-4 text-violet-500" />}
                        {category}
                        <Badge variant="outline" className="text-xs ml-2">
                          {checklist.filter(c => c.category === category && c.completed).length}/
                          {checklist.filter(c => c.category === category).length}
                        </Badge>
                      </h3>
                      <div className="space-y-2">
                        {checklist.filter(c => c.category === category).map(item => (
                          <div
                            key={item.id}
                            className={`flex items-start gap-3 p-3 rounded border transition-colors ${
                              item.completed ? 'bg-green-500/5 border-green-500/20' : 'border-border hover:border-violet-500/30'
                            }`}
                            data-testid={`checklist-item-${item.id}`}
                          >
                            <Checkbox
                              id={item.id}
                              checked={item.completed}
                              onCheckedChange={() => toggleChecklistItem(item.id)}
                              className="mt-0.5"
                              data-testid={`checkbox-${item.id}`}
                            />
                            <label htmlFor={item.id} className="flex-1 cursor-pointer">
                              <div className="flex items-center gap-2 mb-1">
                                <span className={`font-medium text-sm ${item.completed ? 'line-through text-muted-foreground' : ''}`}>
                                  {item.task}
                                </span>
                                <Badge
                                  variant="outline"
                                  className={`text-xs ${
                                    item.priority === "high" ? "bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/30" :
                                    item.priority === "medium" ? "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30" :
                                    "bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/30"
                                  }`}
                                >
                                  {item.priority}
                                </Badge>
                              </div>
                              <p className="text-xs text-muted-foreground">{item.description}</p>
                            </label>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </ScrollArea>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="practices" className="mt-6">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {bestPractices.map((section, sectionIdx) => (
              <Card key={sectionIdx} className="border-violet-500/20">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-lg">
                    <section.icon className="h-5 w-5 text-violet-500" />
                    {section.category}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <ScrollArea className="h-[400px]">
                    <div className="space-y-3">
                      {section.items.map((item, idx) => (
                        <div
                          key={idx}
                          className={`p-3 rounded border ${getSeverityColor(item.severity)}`}
                          data-testid={`practice-item-${sectionIdx}-${idx}`}
                        >
                          <div className="flex items-center gap-2 mb-2">
                            {getSeverityIcon(item.severity)}
                            <span className="font-medium text-sm">{item.title}</span>
                          </div>
                          <p className="text-xs text-muted-foreground">{item.description}</p>
                        </div>
                      ))}
                    </div>
                  </ScrollArea>
                </CardContent>
              </Card>
            ))}
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
