import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import type { NPrintingConvertResult } from "@shared/analytics";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { 
  FileSpreadsheet, 
  ArrowRight, 
  Copy, 
  Download, 
  Play,
  CheckCircle2,
  AlertCircle,
  XCircle,
  AlertTriangle,
  FileText,
  Presentation,
  Globe,
  Mail,
  Calendar,
  Users,
  Settings,
  Zap,
  Info,
  FileCode,
  RefreshCw,
  BarChart3,
  Image,
  Table2,
  Filter,
  Variable,
  Palette,
  Clock,
  Send,
  FolderOpen
} from "lucide-react";

interface FeatureMapping {
  nprintingFeature: string;
  paginatedEquivalent: string;
  supportLevel: "full" | "partial" | "unsupported";
  notes: string;
  category: string;
}

interface TemplateAnalysis {
  templateName: string;
  reportType: string;
  compatibilityScore: number;
  fullySupportedFeatures: string[];
  partiallySupportedFeatures: { feature: string; workaround: string }[];
  unsupportedFeatures: string[];
  migrationSteps: string[];
  manualInterventions: string[];
  alternativeApproaches: string[];
}

interface SampleTemplate {
  id: string;
  name: string;
  type: "Excel" | "Word" | "PowerPoint" | "PixelPerfect" | "HTML";
  description: string;
  complexity: "Low" | "Medium" | "High";
  features: string[];
  compatibilityScore: number;
}

const featureMappings: FeatureMapping[] = [
  { nprintingFeature: "Text Placeholders (=field)", paginatedEquivalent: "Textbox with Expression", supportLevel: "full", notes: "Direct mapping using =Fields!FieldName.Value", category: "Placeholders" },
  { nprintingFeature: "Image Placeholders", paginatedEquivalent: "Image Report Item", supportLevel: "full", notes: "Use embedded or external images", category: "Placeholders" },
  { nprintingFeature: "Chart Placeholders", paginatedEquivalent: "Chart Report Item", supportLevel: "full", notes: "Most chart types supported", category: "Charts" },
  { nprintingFeature: "Table Loops (Each)", paginatedEquivalent: "Tablix Data Region", supportLevel: "full", notes: "Use Tablix with row groups", category: "Loops" },
  { nprintingFeature: "Column Loops", paginatedEquivalent: "Tablix Column Groups", supportLevel: "full", notes: "Dynamic column generation", category: "Loops" },
  { nprintingFeature: "Page Loops", paginatedEquivalent: "Page Break Groups", supportLevel: "full", notes: "Group with page break setting", category: "Loops" },
  { nprintingFeature: "If Conditions", paginatedEquivalent: "IIF/Switch Expressions", supportLevel: "full", notes: "=IIF(condition, true, false)", category: "Conditions" },
  { nprintingFeature: "Show/Hide Logic", paginatedEquivalent: "Visibility Property", supportLevel: "full", notes: "Hidden property with expression", category: "Conditions" },
  { nprintingFeature: "Filter Objects", paginatedEquivalent: "Dataset Filters", supportLevel: "full", notes: "Apply at dataset or region level", category: "Filters" },
  { nprintingFeature: "Variable Definitions", paginatedEquivalent: "Report Variables", supportLevel: "full", notes: "Define in Report Properties", category: "Variables" },
  { nprintingFeature: "Calculated Fields", paginatedEquivalent: "Calculated Fields/Expressions", supportLevel: "full", notes: "Add to dataset or use expressions", category: "Variables" },
  { nprintingFeature: "Cell Formatting (Excel)", paginatedEquivalent: "Format Property", supportLevel: "partial", notes: "Basic formatting; advanced Excel features need manual work", category: "Formatting" },
  { nprintingFeature: "Conditional Formatting", paginatedEquivalent: "Expression-based Styling", supportLevel: "full", notes: "Use expressions for BackgroundColor, Color, etc.", category: "Formatting" },
  { nprintingFeature: "Page Headers/Footers", paginatedEquivalent: "Page Header/Footer Sections", supportLevel: "full", notes: "Built-in report sections", category: "Layout" },
  { nprintingFeature: "Multi-sheet Excel", paginatedEquivalent: "Subreports or Multiple Renders", supportLevel: "partial", notes: "Each sheet may need separate report", category: "Layout" },
  { nprintingFeature: "Word Merge Fields", paginatedEquivalent: "Textbox Expressions", supportLevel: "full", notes: "Replace with expression-bound textboxes", category: "Placeholders" },
  { nprintingFeature: "PowerPoint Slides", paginatedEquivalent: "Page-per-Slide Layout", supportLevel: "partial", notes: "Export to PowerPoint supported but limited", category: "Layout" },
  { nprintingFeature: "Dynamic Tables", paginatedEquivalent: "Tablix with Groups", supportLevel: "full", notes: "Row and column grouping", category: "Tables" },
  { nprintingFeature: "Pivot Tables", paginatedEquivalent: "Matrix (Tablix)", supportLevel: "full", notes: "Use Matrix for cross-tab layouts", category: "Tables" },
  { nprintingFeature: "Subreports", paginatedEquivalent: "Subreport Item", supportLevel: "full", notes: "Direct equivalent available", category: "Layout" },
  { nprintingFeature: "Drill-through Links", paginatedEquivalent: "Action Properties", supportLevel: "full", notes: "Go to Report action", category: "Interactivity" },
  { nprintingFeature: "Bookmarks", paginatedEquivalent: "Document Map", supportLevel: "full", notes: "Use DocumentMapLabel property", category: "Interactivity" },
  { nprintingFeature: "QVD Data Connection", paginatedEquivalent: "Power BI Dataset", supportLevel: "partial", notes: "Requires data migration to Fabric/Power BI", category: "Data" },
  { nprintingFeature: "Qlik App Connection", paginatedEquivalent: "DirectQuery/Import Dataset", supportLevel: "partial", notes: "Recreate data model in Power BI", category: "Data" },
  { nprintingFeature: "Email Distribution", paginatedEquivalent: "Power BI Subscriptions", supportLevel: "partial", notes: "Different scheduling options; see distribution comparison", category: "Distribution" },
  { nprintingFeature: "File Distribution", paginatedEquivalent: "Export to File (Manual/Power Automate)", supportLevel: "partial", notes: "Use Power Automate for automation", category: "Distribution" },
  { nprintingFeature: "Hub Distribution", paginatedEquivalent: "Power BI Service", supportLevel: "full", notes: "Publish to workspace", category: "Distribution" },
  { nprintingFeature: "On-Demand Generation", paginatedEquivalent: "On-Demand Export", supportLevel: "full", notes: "Export from Power BI Service or embedded", category: "Distribution" },
];

const sampleTemplates: SampleTemplate[] = [
  {
    id: "monthly-sales",
    name: "Monthly Sales Report",
    type: "Excel",
    description: "Multi-sheet Excel workbook with sales summaries, regional breakdowns, and trend charts",
    complexity: "Medium",
    features: ["Table Loops", "Chart Placeholders", "Calculated Fields", "Multi-sheet Excel", "Conditional Formatting"],
    compatibilityScore: 78
  },
  {
    id: "patient-summary",
    name: "Patient Summary",
    type: "Word",
    description: "Word document template for patient visit summaries with merge fields and conditional sections",
    complexity: "Low",
    features: ["Word Merge Fields", "If Conditions", "Image Placeholders", "Page Headers/Footers"],
    compatibilityScore: 92
  },
  {
    id: "executive-dashboard",
    name: "Executive Dashboard",
    type: "PixelPerfect",
    description: "Pixel-perfect formatted dashboard with precise positioning, KPIs, charts, and corporate branding",
    complexity: "High",
    features: ["Chart Placeholders", "Dynamic Tables", "Conditional Formatting", "Subreports", "Bookmarks", "Drill-through Links"],
    compatibilityScore: 85
  },
  {
    id: "quarterly-ppt",
    name: "Quarterly Business Review",
    type: "PowerPoint",
    description: "PowerPoint presentation with dynamic slides for each business unit",
    complexity: "Medium",
    features: ["PowerPoint Slides", "Page Loops", "Chart Placeholders", "Table Loops"],
    compatibilityScore: 65
  }
];

const distributionComparison = [
  { feature: "Email Delivery", nprinting: "Built-in with SMTP configuration", powerbi: "Power BI Subscriptions (Pro/Premium)", notes: "Subscriptions require Pro license per recipient" },
  { feature: "Scheduled Reports", nprinting: "Task-based scheduling", powerbi: "Subscription schedules or Power Automate", notes: "Power Automate offers more flexibility" },
  { feature: "File Export Formats", nprinting: "PDF, Excel, Word, PowerPoint, HTML", powerbi: "PDF, Excel, PowerPoint, Word, CSV, MHTML", notes: "Similar format support" },
  { feature: "Burst Reports", nprinting: "Built-in with filters per recipient", powerbi: "Data-driven subscriptions (Premium)", notes: "Premium capacity required for bursting" },
  { feature: "Folder Distribution", nprinting: "Native folder/network share support", powerbi: "Power Automate + OneDrive/SharePoint", notes: "Requires automation setup" },
  { feature: "Conditional Distribution", nprinting: "Condition-based task execution", powerbi: "Power Automate conditions", notes: "More complex setup in Power BI" },
  { feature: "Report Parameters", nprinting: "Task-level parameter values", powerbi: "Subscription parameter values", notes: "Both support parameterized delivery" },
  { feature: "Recipient Management", nprinting: "User groups and distribution lists", powerbi: "Microsoft 365 groups or individual emails", notes: "Integrates with M365 identity" },
];

export default function NPrintingConverter() {
  const [templateName, setTemplateName] = useState("");
  const [reportType, setReportType] = useState<string>("");
  const [dataConnections, setDataConnections] = useState("");
  const [distributionSettings, setDistributionSettings] = useState("");
  const [selectedSample, setSelectedSample] = useState<SampleTemplate | null>(null);
  const [analysis, setAnalysis] = useState<TemplateAnalysis | null>(null);

  const convertMutation = useMutation<NPrintingConvertResult, Error, { templateName: string; reportType: string; features: string[] }>({
    mutationFn: async (input) => {
      const res = await apiRequest("POST", "/api/analytics/nprinting-convert", input);
      return res.json();
    },
    onSuccess: (data) => {
      setAnalysis({
        templateName: data.templateName,
        reportType: data.reportType || "",
        compatibilityScore: data.compatibilityScore,
        fullySupportedFeatures: data.fullySupportedFeatures,
        partiallySupportedFeatures: data.partiallySupportedFeatures,
        unsupportedFeatures: data.unsupportedFeatures,
        migrationSteps: data.migrationSteps,
        manualInterventions: data.manualInterventions,
        alternativeApproaches: data.alternativeApproaches,
      });
    },
  });
  const isAnalyzing = convertMutation.isPending;

  const analyzeTemplate = () => {
    if (!templateName && !selectedSample) return;
    const template = selectedSample || {
      name: templateName,
      type: reportType,
      features: ["Table Loops", "If Conditions", "Chart Placeholders", "Variable Definitions"],
      compatibilityScore: 75,
    };
    convertMutation.mutate({
      templateName: template.name,
      reportType: (selectedSample?.type ?? reportType ?? "") as string,
      features: template.features,
    });
    if (false) {
      // legacy in-page analysis preserved as dead code (Wave 4-5 pattern)

      const analysisResult: TemplateAnalysis = {
        templateName: template.name,
        reportType: selectedSample?.type || reportType,
        compatibilityScore: selectedSample?.compatibilityScore || 75,
        fullySupportedFeatures: [
          "Text Placeholders → Textbox Expressions",
          "Table Loops → Tablix Data Regions",
          "If Conditions → IIF/Switch Expressions",
          "Chart Placeholders → Chart Report Items",
          "Variable Definitions → Report Variables",
          "Page Headers/Footers → Built-in Sections",
          "Conditional Formatting → Expression-based Styling"
        ],
        partiallySupportedFeatures: [
          { feature: "Multi-sheet Excel export", workaround: "Create separate paginated reports for each sheet, or use a single report with page breaks" },
          { feature: "QVD Data Connection", workaround: "Migrate data to Power BI dataset using Dataflows or import to Fabric Lakehouse" },
          { feature: "Email Distribution", workaround: "Configure Power BI Subscriptions; for advanced scenarios use Power Automate" },
          { feature: "Cell Formatting (Excel)", workaround: "Use Format property for basic formatting; post-process with Excel automation for advanced formatting" }
        ],
        unsupportedFeatures: [
          "Qlik associative engine selections (requires DAX measures)",
          "NPrinting-specific macros (rewrite as custom code or Power Automate)",
          "Inline QlikView expressions (convert to DAX in dataset)"
        ],
        migrationSteps: [
          "1. Export template structure and identify all placeholders/objects",
          "2. Create Power BI dataset with equivalent data model",
          "3. Build Paginated Report in Power BI Report Builder",
          "4. Map NPrinting placeholders to RDL expressions",
          "5. Configure data regions (Tablix, Matrix) for loops",
          "6. Apply formatting and conditional logic",
          "7. Set up parameters matching NPrinting filters",
          "8. Configure subscriptions for distribution"
        ],
        manualInterventions: [
          "Data model recreation in Power BI/Fabric",
          "Complex Excel formatting may need VBA/Power Automate post-processing",
          "Custom fonts and precise positioning adjustments",
          "Distribution list migration to M365 groups",
          "Test and validate calculations match original"
        ],
        alternativeApproaches: [
          "For simple reports: Consider Power BI interactive reports instead of paginated",
          "For complex Excel: Use Power Automate + Excel Online for post-generation formatting",
          "For burst reports: Implement data-driven subscriptions with Premium capacity",
          "For PowerPoint: Consider Power BI export to PPT or Power Automate integration"
        ]
      };

      setAnalysis(analysisResult);
    }
  };

  const loadSampleTemplate = (template: SampleTemplate) => {
    setSelectedSample(template);
    setTemplateName(template.name);
    setReportType(template.type);
    setDataConnections(`Qlik App: ${template.name.replace(/\s+/g, '_')}_App.qvf`);
    setDistributionSettings("Email: Weekly to stakeholders group\nFolder: \\\\server\\reports\\${template.type.toLowerCase()}");
    setAnalysis(null);
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
  };

  const exportMigrationPlan = () => {
    if (!analysis) return;

    const plan = `# NPrinting to Paginated Reports Migration Plan
Generated: ${new Date().toISOString()}

## Template Information
- **Name:** ${analysis.templateName}
- **Type:** ${analysis.reportType}
- **Compatibility Score:** ${analysis.compatibilityScore}%

## Fully Supported Features
${analysis.fullySupportedFeatures.map(f => `- ${f}`).join('\n')}

## Partially Supported Features (Workarounds Required)
${analysis.partiallySupportedFeatures.map(f => `- **${f.feature}:** ${f.workaround}`).join('\n')}

## Unsupported Features
${analysis.unsupportedFeatures.map(f => `- ${f}`).join('\n')}

## Migration Steps
${analysis.migrationSteps.join('\n')}

## Manual Interventions Required
${analysis.manualInterventions.map(m => `- ${m}`).join('\n')}

## Alternative Approaches
${analysis.alternativeApproaches.map(a => `- ${a}`).join('\n')}

## Feature Mapping Reference
| NPrinting Feature | Paginated Reports Equivalent | Support Level | Notes |
|------------------|------------------------------|---------------|-------|
${featureMappings.slice(0, 15).map(m => `| ${m.nprintingFeature} | ${m.paginatedEquivalent} | ${m.supportLevel} | ${m.notes} |`).join('\n')}
`;

    const blob = new Blob([plan], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `migration-plan-${analysis.templateName.replace(/\s+/g, '-').toLowerCase()}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const getReportTypeIcon = (type: string) => {
    switch (type) {
      case "Excel": return <FileSpreadsheet className="h-4 w-4" />;
      case "Word": return <FileText className="h-4 w-4" />;
      case "PowerPoint": return <Presentation className="h-4 w-4" />;
      case "PixelPerfect": return <FileCode className="h-4 w-4" />;
      case "HTML": return <Globe className="h-4 w-4" />;
      default: return <FileText className="h-4 w-4" />;
    }
  };

  const getSupportBadge = (level: string) => {
    switch (level) {
      case "full":
        return <Badge className="bg-green-600" data-testid="badge-support-full"><CheckCircle2 className="h-3 w-3 mr-1" />Full</Badge>;
      case "partial":
        return <Badge className="bg-yellow-600" data-testid="badge-support-partial"><AlertTriangle className="h-3 w-3 mr-1" />Partial</Badge>;
      case "unsupported":
        return <Badge variant="destructive" data-testid="badge-support-none"><XCircle className="h-3 w-3 mr-1" />Unsupported</Badge>;
      default:
        return null;
    }
  };

  const getScoreColor = (score: number) => {
    if (score >= 80) return "text-green-600";
    if (score >= 60) return "text-yellow-600";
    return "text-red-600";
  };

  const getScoreProgressColor = (score: number) => {
    if (score >= 80) return "bg-green-600";
    if (score >= 60) return "bg-yellow-600";
    return "bg-red-600";
  };

  return (
    <div className="container mx-auto p-6 max-w-7xl">
      <div className="mb-8">
        <div className="flex items-center gap-3 mb-2">
          <FileSpreadsheet className="h-8 w-8 text-primary" />
          <h1 className="text-3xl font-bold" data-testid="text-page-title">NPrinting to Paginated Reports Converter</h1>
          <Badge variant="default" className="bg-purple-600">Migration Tool</Badge>
        </div>
        <p className="text-muted-foreground text-lg">
          Convert Qlik NPrinting templates to Power BI Paginated Reports with feature mapping and migration guidance
        </p>
      </div>

      <Tabs defaultValue="converter" className="space-y-6">
        <TabsList data-testid="tabs-main">
          <TabsTrigger value="converter" data-testid="tab-converter">Template Converter</TabsTrigger>
          <TabsTrigger value="mappings" data-testid="tab-mappings">Feature Mappings</TabsTrigger>
          <TabsTrigger value="samples" data-testid="tab-samples">Sample Templates</TabsTrigger>
          <TabsTrigger value="distribution" data-testid="tab-distribution">Distribution Comparison</TabsTrigger>
        </TabsList>

        <TabsContent value="converter" className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Settings className="h-5 w-5" />
                  NPrinting Template Metadata
                </CardTitle>
                <CardDescription>Enter your NPrinting template details for analysis</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="templateName">Template Name</Label>
                  <Input
                    id="templateName"
                    placeholder="e.g., Monthly Sales Report"
                    value={templateName}
                    onChange={(e) => setTemplateName(e.target.value)}
                    data-testid="input-template-name"
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="reportType">Report Type</Label>
                  <Select value={reportType} onValueChange={setReportType}>
                    <SelectTrigger data-testid="select-report-type">
                      <SelectValue placeholder="Select report type" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Excel">
                        <div className="flex items-center gap-2">
                          <FileSpreadsheet className="h-4 w-4" />
                          Excel
                        </div>
                      </SelectItem>
                      <SelectItem value="Word">
                        <div className="flex items-center gap-2">
                          <FileText className="h-4 w-4" />
                          Word
                        </div>
                      </SelectItem>
                      <SelectItem value="PowerPoint">
                        <div className="flex items-center gap-2">
                          <Presentation className="h-4 w-4" />
                          PowerPoint
                        </div>
                      </SelectItem>
                      <SelectItem value="PixelPerfect">
                        <div className="flex items-center gap-2">
                          <FileCode className="h-4 w-4" />
                          PixelPerfect
                        </div>
                      </SelectItem>
                      <SelectItem value="HTML">
                        <div className="flex items-center gap-2">
                          <Globe className="h-4 w-4" />
                          HTML
                        </div>
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="dataConnections">Data Connections</Label>
                  <Textarea
                    id="dataConnections"
                    placeholder="List your Qlik data connections (QVD files, Qlik apps, etc.)"
                    value={dataConnections}
                    onChange={(e) => setDataConnections(e.target.value)}
                    className="h-20"
                    data-testid="input-data-connections"
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="distributionSettings">Distribution Settings</Label>
                  <Textarea
                    id="distributionSettings"
                    placeholder="Email recipients, folder paths, schedules, etc."
                    value={distributionSettings}
                    onChange={(e) => setDistributionSettings(e.target.value)}
                    className="h-20"
                    data-testid="input-distribution-settings"
                  />
                </div>

                <div className="flex gap-2 pt-4">
                  <Button 
                    onClick={analyzeTemplate}
                    disabled={isAnalyzing || (!templateName && !selectedSample)}
                    className="flex-1"
                    data-testid="btn-analyze"
                  >
                    {isAnalyzing ? (
                      <>
                        <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                        Analyzing...
                      </>
                    ) : (
                      <>
                        <Play className="h-4 w-4 mr-2" />
                        Analyze Template
                      </>
                    )}
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => {
                      setTemplateName("");
                      setReportType("");
                      setDataConnections("");
                      setDistributionSettings("");
                      setSelectedSample(null);
                      setAnalysis(null);
                    }}
                    data-testid="btn-clear"
                  >
                    Clear
                  </Button>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <BarChart3 className="h-5 w-5" />
                  Template Analysis
                </CardTitle>
                <CardDescription>Compatibility assessment and migration readiness</CardDescription>
              </CardHeader>
              <CardContent>
                {analysis ? (
                  <div className="space-y-6">
                    <div className="text-center p-6 bg-muted rounded-lg">
                      <div className={`text-5xl font-bold ${getScoreColor(analysis.compatibilityScore)}`} data-testid="text-compatibility-score">
                        {analysis.compatibilityScore}%
                      </div>
                      <p className="text-sm text-muted-foreground mt-2">Compatibility Score</p>
                      <Progress 
                        value={analysis.compatibilityScore} 
                        className="mt-4 h-3"
                        data-testid="progress-compatibility"
                      />
                    </div>

                    <div className="grid grid-cols-3 gap-4 text-center">
                      <div className="p-3 bg-green-50 dark:bg-green-950/20 rounded-lg">
                        <CheckCircle2 className="h-6 w-6 text-green-600 mx-auto mb-1" />
                        <div className="text-xl font-bold text-green-600" data-testid="text-supported-count">{analysis.fullySupportedFeatures.length}</div>
                        <p className="text-xs text-muted-foreground">Fully Supported</p>
                      </div>
                      <div className="p-3 bg-yellow-50 dark:bg-yellow-950/20 rounded-lg">
                        <AlertTriangle className="h-6 w-6 text-yellow-600 mx-auto mb-1" />
                        <div className="text-xl font-bold text-yellow-600" data-testid="text-partial-count">{analysis.partiallySupportedFeatures.length}</div>
                        <p className="text-xs text-muted-foreground">Partial Support</p>
                      </div>
                      <div className="p-3 bg-red-50 dark:bg-red-950/20 rounded-lg">
                        <XCircle className="h-6 w-6 text-red-600 mx-auto mb-1" />
                        <div className="text-xl font-bold text-red-600" data-testid="text-unsupported-count">{analysis.unsupportedFeatures.length}</div>
                        <p className="text-xs text-muted-foreground">Unsupported</p>
                      </div>
                    </div>

                    <Button 
                      onClick={exportMigrationPlan} 
                      className="w-full"
                      data-testid="btn-export-plan"
                    >
                      <Download className="h-4 w-4 mr-2" />
                      Export Migration Plan
                    </Button>
                  </div>
                ) : (
                  <div className="h-64 flex items-center justify-center text-muted-foreground">
                    <div className="text-center">
                      <FileSpreadsheet className="h-12 w-12 mx-auto mb-4 opacity-50" />
                      <p>Enter template details or select a sample</p>
                      <p className="text-sm">to see compatibility analysis</p>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          {analysis && (
            <>
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-lg flex items-center gap-2">
                      <CheckCircle2 className="h-5 w-5 text-green-600" />
                      Fully Supported Features
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <ul className="space-y-2 max-h-48 overflow-y-auto">
                      {analysis.fullySupportedFeatures.map((feature, idx) => (
                        <li key={idx} className="text-sm flex items-start gap-2" data-testid={`feature-supported-${idx}`}>
                          <CheckCircle2 className="h-4 w-4 text-green-600 flex-shrink-0 mt-0.5" />
                          <span>{feature}</span>
                        </li>
                      ))}
                    </ul>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-lg flex items-center gap-2">
                      <AlertTriangle className="h-5 w-5 text-yellow-600" />
                      Partial Support (Workarounds)
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <ul className="space-y-3 max-h-48 overflow-y-auto">
                      {analysis.partiallySupportedFeatures.map((item, idx) => (
                        <li key={idx} className="text-sm" data-testid={`feature-partial-${idx}`}>
                          <div className="flex items-start gap-2">
                            <AlertTriangle className="h-4 w-4 text-yellow-600 flex-shrink-0 mt-0.5" />
                            <div>
                              <span className="font-medium">{item.feature}</span>
                              <p className="text-xs text-muted-foreground mt-0.5">{item.workaround}</p>
                            </div>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-lg flex items-center gap-2">
                      <XCircle className="h-5 w-5 text-red-600" />
                      Unsupported Features
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <ul className="space-y-2 max-h-48 overflow-y-auto">
                      {analysis.unsupportedFeatures.map((feature, idx) => (
                        <li key={idx} className="text-sm flex items-start gap-2" data-testid={`feature-unsupported-${idx}`}>
                          <XCircle className="h-4 w-4 text-red-600 flex-shrink-0 mt-0.5" />
                          <span>{feature}</span>
                        </li>
                      ))}
                    </ul>
                  </CardContent>
                </Card>
              </div>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Zap className="h-5 w-5" />
                    Migration Recommendations
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                    <div>
                      <h4 className="font-semibold mb-3 flex items-center gap-2">
                        <ArrowRight className="h-4 w-4 text-primary" />
                        Direct Conversion Steps
                      </h4>
                      <ol className="space-y-2 text-sm">
                        {analysis.migrationSteps.map((step, idx) => (
                          <li key={idx} className="pl-4" data-testid={`step-direct-${idx}`}>{step}</li>
                        ))}
                      </ol>
                    </div>
                    <div>
                      <h4 className="font-semibold mb-3 flex items-center gap-2">
                        <AlertCircle className="h-4 w-4 text-yellow-600" />
                        Manual Intervention Needed
                      </h4>
                      <ul className="space-y-2 text-sm">
                        {analysis.manualInterventions.map((item, idx) => (
                          <li key={idx} className="flex items-start gap-2" data-testid={`step-manual-${idx}`}>
                            <span className="w-1.5 h-1.5 bg-yellow-600 rounded-full mt-2 flex-shrink-0" />
                            {item}
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <h4 className="font-semibold mb-3 flex items-center gap-2">
                        <Info className="h-4 w-4 text-blue-600" />
                        Alternative Approaches
                      </h4>
                      <ul className="space-y-2 text-sm">
                        {analysis.alternativeApproaches.map((item, idx) => (
                          <li key={idx} className="flex items-start gap-2" data-testid={`step-alternative-${idx}`}>
                            <span className="w-1.5 h-1.5 bg-blue-600 rounded-full mt-2 flex-shrink-0" />
                            {item}
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </>
          )}
        </TabsContent>

        <TabsContent value="mappings">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between gap-4 flex-wrap">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <ArrowRight className="h-5 w-5" />
                    Feature Mapping Reference
                  </CardTitle>
                  <CardDescription>NPrinting features mapped to Power BI Paginated Reports equivalents</CardDescription>
                </div>
                <Badge variant="outline">{featureMappings.length} mappings</Badge>
              </div>
            </CardHeader>
            <CardContent>
              <div className="rounded-md border overflow-hidden">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Category</TableHead>
                      <TableHead>NPrinting Feature</TableHead>
                      <TableHead className="text-center"><ArrowRight className="h-4 w-4 mx-auto" /></TableHead>
                      <TableHead>Paginated Reports Equivalent</TableHead>
                      <TableHead>Support</TableHead>
                      <TableHead>Notes</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {featureMappings.map((mapping, idx) => (
                      <TableRow key={idx} data-testid={`mapping-row-${idx}`}>
                        <TableCell>
                          <Badge variant="outline">{mapping.category}</Badge>
                        </TableCell>
                        <TableCell className="font-medium">{mapping.nprintingFeature}</TableCell>
                        <TableCell className="text-center">
                          <ArrowRight className="h-4 w-4 text-muted-foreground mx-auto" />
                        </TableCell>
                        <TableCell className="font-mono text-sm">{mapping.paginatedEquivalent}</TableCell>
                        <TableCell>{getSupportBadge(mapping.supportLevel)}</TableCell>
                        <TableCell className="text-sm text-muted-foreground max-w-xs">{mapping.notes}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="samples">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {sampleTemplates.map((template) => (
              <Card 
                key={template.id} 
                className={`cursor-pointer transition-all hover-elevate ${selectedSample?.id === template.id ? 'ring-2 ring-primary' : ''}`}
                onClick={() => loadSampleTemplate(template)}
                data-testid={`sample-template-${template.id}`}
              >
                <CardHeader>
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex items-center gap-3">
                      {getReportTypeIcon(template.type)}
                      <div>
                        <CardTitle className="text-lg">{template.name}</CardTitle>
                        <div className="flex items-center gap-2 mt-1">
                          <Badge variant="outline">{template.type}</Badge>
                          <Badge variant={template.complexity === "Low" ? "default" : template.complexity === "Medium" ? "secondary" : "destructive"}>
                            {template.complexity} Complexity
                          </Badge>
                        </div>
                      </div>
                    </div>
                    <div className={`text-2xl font-bold ${getScoreColor(template.compatibilityScore)}`}>
                      {template.compatibilityScore}%
                    </div>
                  </div>
                  <CardDescription className="mt-2">{template.description}</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="space-y-3">
                    <div>
                      <p className="text-sm font-medium mb-2">Features Used:</p>
                      <div className="flex flex-wrap gap-1">
                        {template.features.map((feature, idx) => (
                          <Badge key={idx} variant="outline" className="text-xs">
                            {feature}
                          </Badge>
                        ))}
                      </div>
                    </div>
                    <Progress value={template.compatibilityScore} className="h-2" />
                    <Button 
                      variant="outline" 
                      className="w-full"
                      onClick={(e) => {
                        e.stopPropagation();
                        loadSampleTemplate(template);
                      }}
                      data-testid={`btn-load-sample-${template.id}`}
                    >
                      <FolderOpen className="h-4 w-4 mr-2" />
                      Load This Template
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </TabsContent>

        <TabsContent value="distribution">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Send className="h-5 w-5" />
                Distribution Comparison: NPrinting vs Power BI
              </CardTitle>
              <CardDescription>
                Compare report distribution capabilities between NPrinting and Power BI Subscriptions
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="rounded-md border overflow-hidden">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-48">Feature</TableHead>
                      <TableHead>
                        <div className="flex items-center gap-2">
                          <FileSpreadsheet className="h-4 w-4" />
                          NPrinting
                        </div>
                      </TableHead>
                      <TableHead>
                        <div className="flex items-center gap-2">
                          <BarChart3 className="h-4 w-4" />
                          Power BI
                        </div>
                      </TableHead>
                      <TableHead>Migration Notes</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {distributionComparison.map((row, idx) => (
                      <TableRow key={idx} data-testid={`distribution-row-${idx}`}>
                        <TableCell className="font-medium">{row.feature}</TableCell>
                        <TableCell className="text-sm">{row.nprinting}</TableCell>
                        <TableCell className="text-sm">{row.powerbi}</TableCell>
                        <TableCell className="text-sm text-muted-foreground">{row.notes}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>

              <div className="mt-6 grid grid-cols-1 md:grid-cols-2 gap-6">
                <Card className="border-blue-200 bg-blue-50 dark:bg-blue-950/20">
                  <CardHeader className="pb-2">
                    <CardTitle className="text-lg flex items-center gap-2">
                      <Mail className="h-5 w-5 text-blue-600" />
                      Power BI Subscriptions
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <ul className="space-y-2 text-sm">
                      <li className="flex items-start gap-2">
                        <CheckCircle2 className="h-4 w-4 text-green-600 flex-shrink-0 mt-0.5" />
                        Available in Power BI Pro and Premium
                      </li>
                      <li className="flex items-start gap-2">
                        <CheckCircle2 className="h-4 w-4 text-green-600 flex-shrink-0 mt-0.5" />
                        Supports PDF, PowerPoint, and image attachments
                      </li>
                      <li className="flex items-start gap-2">
                        <CheckCircle2 className="h-4 w-4 text-green-600 flex-shrink-0 mt-0.5" />
                        Data-driven subscriptions (Premium)
                      </li>
                      <li className="flex items-start gap-2">
                        <AlertTriangle className="h-4 w-4 text-yellow-600 flex-shrink-0 mt-0.5" />
                        Each recipient needs Pro license (or Premium capacity)
                      </li>
                    </ul>
                  </CardContent>
                </Card>

                <Card className="border-purple-200 bg-purple-50 dark:bg-purple-950/20">
                  <CardHeader className="pb-2">
                    <CardTitle className="text-lg flex items-center gap-2">
                      <Zap className="h-5 w-5 text-purple-600" />
                      Power Automate Integration
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <ul className="space-y-2 text-sm">
                      <li className="flex items-start gap-2">
                        <CheckCircle2 className="h-4 w-4 text-green-600 flex-shrink-0 mt-0.5" />
                        Export to SharePoint, OneDrive, Teams
                      </li>
                      <li className="flex items-start gap-2">
                        <CheckCircle2 className="h-4 w-4 text-green-600 flex-shrink-0 mt-0.5" />
                        Custom email formatting and conditions
                      </li>
                      <li className="flex items-start gap-2">
                        <CheckCircle2 className="h-4 w-4 text-green-600 flex-shrink-0 mt-0.5" />
                        Trigger-based automation (data refresh, schedule)
                      </li>
                      <li className="flex items-start gap-2">
                        <CheckCircle2 className="h-4 w-4 text-green-600 flex-shrink-0 mt-0.5" />
                        Integration with other M365 services
                      </li>
                    </ul>
                  </CardContent>
                </Card>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
