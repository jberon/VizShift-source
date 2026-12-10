import { useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import {
  Zap,
  AlertTriangle,
  CheckCircle2,
  ArrowRight,
  Clock,
  Database,
  Cpu,
  MemoryStick,
  TrendingUp,
  TrendingDown,
  Copy,
  PlayCircle,
  Sparkles,
  Info,
  ChevronDown,
  ChevronRight,
  RefreshCw,
  BarChart3,
  Target
} from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { useDemoMode } from "@/contexts/DemoModeContext";

interface OptimizationIssue {
  id: string;
  severity: "critical" | "warning" | "info";
  category: "storage_engine" | "formula_engine" | "cardinality" | "relationship" | "aggregation";
  title: string;
  description: string;
  impact: string;
  originalCode: string;
  optimizedCode: string;
  estimatedImprovement?: number;
  explanation: string;
}

interface ModelDiagnostic {
  metric: string;
  value: string | number;
  status: "good" | "warning" | "critical";
  recommendation?: string;
}

const mockIssues: OptimizationIssue[] = [
  {
    id: "1",
    severity: "critical",
    category: "formula_engine",
    title: "Nested CALCULATE with Redundant Context Transition",
    description: "Multiple CALCULATE functions creating unnecessary context transitions",
    impact: "Query time increased by 300%",
    originalCode: `CALCULATE(
  CALCULATE(
    SUM(Sales[Amount]),
    FILTER(ALL(Date), Date[Year] = 2024)
  ),
  Products[Category] = "Electronics"
)`,
    optimizedCode: `CALCULATE(
  SUM(Sales[Amount]),
  Date[Year] = 2024,
  Products[Category] = "Electronics"
)`,
    estimatedImprovement: 65,
    explanation: "Merged nested CALCULATE into single function. The inner FILTER was unnecessary as the condition can be expressed directly in CALCULATE. This reduces context transitions from 2 to 1."
  },
  {
    id: "2",
    severity: "critical",
    category: "storage_engine",
    title: "FILTER with Complex Expression Instead of Column Filter",
    description: "Using FILTER with complex condition prevents storage engine optimization",
    impact: "Full table scan instead of index usage",
    originalCode: `CALCULATE(
  SUM(Sales[Amount]),
  FILTER(
    ALL(Products),
    Products[Price] > 100 && Products[Category] = "Premium"
  )
)`,
    optimizedCode: `CALCULATE(
  SUM(Sales[Amount]),
  Products[Price] > 100,
  Products[Category] = "Premium"
)`,
    estimatedImprovement: 80,
    explanation: "Replaced FILTER with direct column predicates. When conditions reference only one column each, they can be converted to simple predicates that the storage engine can optimize using column indexes."
  },
  {
    id: "3",
    severity: "warning",
    category: "cardinality",
    title: "High Cardinality Column in SUMMARIZE",
    description: "SUMMARIZE grouping by high cardinality column (>1M unique values)",
    impact: "Memory pressure and slow aggregation",
    originalCode: `SUMMARIZE(
  Sales,
  Sales[TransactionID],
  "Total", SUM(Sales[Amount])
)`,
    optimizedCode: `// Consider pre-aggregating in Power Query or
// Using a lower cardinality grouping column
SUMMARIZE(
  Sales,
  Sales[Date],
  Sales[ProductCategory],
  "Total", SUM(Sales[Amount])
)`,
    estimatedImprovement: 50,
    explanation: "TransactionID has 5M+ unique values. Consider grouping by Date and Category instead if the analysis allows, or pre-aggregate the data in Power Query before loading."
  },
  {
    id: "4",
    severity: "warning",
    category: "aggregation",
    title: "Inefficient Iterator Function",
    description: "SUMX iterating over entire table instead of using direct SUM",
    impact: "Row-by-row processing instead of batch aggregation",
    originalCode: `SUMX(
  Sales,
  Sales[Quantity] * Sales[UnitPrice]
)`,
    optimizedCode: `// If [TotalAmount] calculated column exists:
SUM(Sales[TotalAmount])

// Or add calculated column:
// TotalAmount = Sales[Quantity] * Sales[UnitPrice]`,
    estimatedImprovement: 40,
    explanation: "SUMX processes each row individually. If this calculation is used frequently, create a calculated column in the model. The storage engine can then aggregate directly without row-by-row iteration."
  },
  {
    id: "5",
    severity: "info",
    category: "relationship",
    title: "Bidirectional Relationship Affecting Performance",
    description: "Cross-filter direction 'Both' enables more query paths but adds overhead",
    impact: "Filter propagation complexity increased",
    originalCode: `// Relationship: Sales <-> Products (Both directions)`,
    optimizedCode: `// Consider: Sales -> Products (Single direction)
// Only use 'Both' if required for specific measures`,
    estimatedImprovement: 15,
    explanation: "Bidirectional relationships increase the complexity of filter propagation. If reverse filtering is only needed for specific measures, consider using CROSSFILTER in those measures instead of the relationship setting."
  }
];

const mockDiagnostics: ModelDiagnostic[] = [
  { metric: "Model Size", value: "2.4 GB", status: "warning", recommendation: "Consider removing unused columns" },
  { metric: "Total Tables", value: 45, status: "good" },
  { metric: "Total Columns", value: 892, status: "warning", recommendation: "Review column necessity" },
  { metric: "Total Measures", value: 234, status: "good" },
  { metric: "Highest Cardinality", value: "5.2M (TransactionID)", status: "critical", recommendation: "Consider summarizing or archiving" },
  { metric: "Relationships", value: 52, status: "good" },
  { metric: "Bidirectional Relationships", value: 8, status: "warning", recommendation: "Evaluate necessity of each" },
  { metric: "Calculated Columns", value: 67, status: "warning", recommendation: "Consider Power Query alternatives" }
];

export default function DaxOptimizer() {
  const [expression, setExpression] = useState("");
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysisResults, setAnalysisResults] = useState<OptimizationIssue[]>([]);
  const [overallScore, setOverallScore] = useState<number | null>(null);
  const [expandedIssues, setExpandedIssues] = useState<string[]>([]);
  const [activeTab, setActiveTab] = useState("analyze");
  const { toast } = useToast();
  const { isDemoMode } = useDemoMode();

  const mapSeverity = (severity: string): OptimizationIssue["severity"] => {
    switch (severity.toLowerCase()) {
      case "high":
        return "critical";
      case "medium":
        return "warning";
      case "low":
      case "info":
      default:
        return "info";
    }
  };

  const mapType = (type: string): OptimizationIssue["category"] => {
    switch (type.toLowerCase()) {
      case "storage_engine":
        return "storage_engine";
      case "formula_engine":
        return "formula_engine";
      case "cardinality":
        return "cardinality";
      case "relationship":
        return "relationship";
      case "aggregation":
      default:
        return "aggregation";
    }
  };

  const handleAnalyze = async () => {
    // Use demo mode fallback
    if (isDemoMode) {
      setIsAnalyzing(true);
      setTimeout(() => {
        setAnalysisResults(mockIssues.slice(0, 3));
        setOverallScore(null);
        setIsAnalyzing(false);
      }, 1500);
      return;
    }

    // Call real API
    try {
      setIsAnalyzing(true);
      const res = await apiRequest("POST", "/api/expressions/optimize-dax", {
        expression,
      });
      const data = await res.json();

      // Map API response to OptimizationIssue format
      const mappedIssues: OptimizationIssue[] = data.suggestions.map(
        (suggestion: { severity: string; type: string; description: string; original: string; optimized: string }, index: number) => ({
          id: String(index),
          severity: mapSeverity(suggestion.severity),
          category: mapType(suggestion.type),
          title: suggestion.description,
          description: suggestion.description,
          impact: `Overall Score: ${data.overallScore}`,
          originalCode: suggestion.original,
          optimizedCode: suggestion.optimized,
          explanation: suggestion.description,
        })
      );

      setAnalysisResults(mappedIssues);
      setOverallScore(typeof data.overallScore === "number" ? data.overallScore : null);
      toast({
        title: "Analysis Complete",
        description: `Found ${mappedIssues.length} optimization ${
          mappedIssues.length === 1 ? "suggestion" : "suggestions"
        }`,
      });
    } catch (error) {
      setOverallScore(null);
      toast({
        title: "Analysis Failed",
        description:
          error instanceof Error
            ? error.message
            : "Failed to analyze DAX expression",
        variant: "destructive",
      });
    } finally {
      setIsAnalyzing(false);
    }
  };

  const toggleIssue = (id: string) => {
    setExpandedIssues(prev =>
      prev.includes(id) ? prev.filter(i => i !== id) : [...prev, id]
    );
  };

  const getSeverityColor = (severity: OptimizationIssue["severity"]) => {
    switch (severity) {
      case "critical": return "bg-red-500/10 text-red-600 dark:text-red-400 border-red-200";
      case "warning": return "bg-yellow-500/10 text-yellow-600 dark:text-yellow-400 border-yellow-200";
      case "info": return "bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-200";
    }
  };

  const getSeverityIcon = (severity: OptimizationIssue["severity"]) => {
    switch (severity) {
      case "critical": return <AlertTriangle className="h-4 w-4" />;
      case "warning": return <AlertTriangle className="h-4 w-4" />;
      case "info": return <Info className="h-4 w-4" />;
    }
  };

  const getCategoryIcon = (category: OptimizationIssue["category"]) => {
    switch (category) {
      case "storage_engine": return <Database className="h-4 w-4" />;
      case "formula_engine": return <Cpu className="h-4 w-4" />;
      case "cardinality": return <BarChart3 className="h-4 w-4" />;
      case "relationship": return <Target className="h-4 w-4" />;
      case "aggregation": return <TrendingUp className="h-4 w-4" />;
    }
  };

  const getStatusColor = (status: ModelDiagnostic["status"]) => {
    switch (status) {
      case "good": return "text-green-600 dark:text-green-400";
      case "warning": return "text-yellow-600 dark:text-yellow-400";
      case "critical": return "text-red-600 dark:text-red-400";
    }
  };

  const issueLibrary = isDemoMode ? mockIssues : [];
  const diagnostics = isDemoMode ? mockDiagnostics : [];
  const improvementIssues = analysisResults.filter(r => typeof r.estimatedImprovement === "number");
  const totalImprovement = improvementIssues.length
    ? improvementIssues.reduce((sum, r) => sum + (r.estimatedImprovement as number), 0) / improvementIssues.length
    : null;
  const criticalCount = issueLibrary.filter(i => i.severity === "critical").length;
  const warningCount = issueLibrary.filter(i => i.severity === "warning").length;

  return (
    <div className="min-h-screen bg-background">
      <div className="border-b">
        <div className="container mx-auto px-6 py-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h1 className="text-2xl font-bold flex items-center gap-2" data-testid="page-title">
                <Zap className="h-6 w-6 text-yellow-500" />
                DAX Performance Optimizer
              </h1>
              <p className="text-muted-foreground text-sm mt-1">
                Analyze and optimize DAX expressions for better query performance
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" data-testid="button-refresh">
                <RefreshCw className="h-4 w-4 mr-2" />
                Refresh
              </Button>
            </div>
          </div>
        </div>
      </div>

      <div className="container mx-auto px-6 py-6">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
          <Card data-testid="stat-critical">
            <CardContent className="p-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm text-muted-foreground">Critical Issues</p>
                  <p className="text-2xl font-bold text-red-600">{criticalCount}</p>
                </div>
                <div className="h-10 w-10 rounded-full bg-red-500/10 flex items-center justify-center">
                  <AlertTriangle className="h-5 w-5 text-red-500" />
                </div>
              </div>
            </CardContent>
          </Card>

          <Card data-testid="stat-warnings">
            <CardContent className="p-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm text-muted-foreground">Warnings</p>
                  <p className="text-2xl font-bold text-yellow-600">{warningCount}</p>
                </div>
                <div className="h-10 w-10 rounded-full bg-yellow-500/10 flex items-center justify-center">
                  <AlertTriangle className="h-5 w-5 text-yellow-500" />
                </div>
              </div>
            </CardContent>
          </Card>

          <Card data-testid="stat-improvement">
            <CardContent className="p-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm text-muted-foreground">
                    {overallScore != null ? "Optimization Score" : "Avg Improvement"}
                  </p>
                  <p className="text-2xl font-bold text-green-600" data-testid="text-improvement-value">
                    {overallScore != null
                      ? overallScore
                      : totalImprovement != null
                      ? `${totalImprovement.toFixed(0)}%`
                      : "—"}
                  </p>
                </div>
                <div className="h-10 w-10 rounded-full bg-green-500/10 flex items-center justify-center">
                  <TrendingUp className="h-5 w-5 text-green-500" />
                </div>
              </div>
            </CardContent>
          </Card>

          <Card data-testid="stat-model-size">
            <CardContent className="p-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm text-muted-foreground">Model Size</p>
                  <p className="text-2xl font-bold">2.4 GB</p>
                </div>
                <div className="h-10 w-10 rounded-full bg-blue-500/10 flex items-center justify-center">
                  <Database className="h-5 w-5 text-blue-500" />
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        <Tabs value={activeTab} onValueChange={setActiveTab}>
          <TabsList className="mb-6">
            <TabsTrigger value="analyze" className="gap-2" data-testid="tab-analyze">
              <Sparkles className="h-4 w-4" />
              Analyze Expression
            </TabsTrigger>
            <TabsTrigger value="issues" className="gap-2" data-testid="tab-issues">
              <AlertTriangle className="h-4 w-4" />
              All Issues ({issueLibrary.length})
            </TabsTrigger>
            <TabsTrigger value="diagnostics" className="gap-2" data-testid="tab-diagnostics">
              <BarChart3 className="h-4 w-4" />
              Model Diagnostics
            </TabsTrigger>
          </TabsList>

          <TabsContent value="analyze">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <Card>
                <CardHeader>
                  <CardTitle>DAX Expression</CardTitle>
                  <CardDescription>Enter your DAX measure or calculated column to analyze</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <Textarea
                    placeholder="Enter DAX expression here...

Example:
CALCULATE(
  SUM(Sales[Amount]),
  FILTER(
    ALL(Products),
    Products[Category] = 'Electronics'
  )
)"
                    value={expression}
                    onChange={(e) => setExpression(e.target.value)}
                    className="min-h-[300px] font-mono text-sm"
                    data-testid="input-expression"
                  />
                  <Button
                    onClick={handleAnalyze}
                    disabled={!expression || isAnalyzing}
                    className="w-full"
                    data-testid="button-analyze"
                  >
                    {isAnalyzing ? (
                      <>
                        <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                        Analyzing...
                      </>
                    ) : (
                      <>
                        <PlayCircle className="h-4 w-4 mr-2" />
                        Analyze Performance
                      </>
                    )}
                  </Button>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>Optimization Results</CardTitle>
                  <CardDescription>
                    {analysisResults.length > 0
                      ? `Found ${analysisResults.length} optimization opportunities`
                      : "Enter an expression to see optimization suggestions"}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  {analysisResults.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-12 text-center text-muted-foreground">
                      <Zap className="h-12 w-12 mb-4 opacity-50" />
                      <p className="text-sm">No analysis results yet</p>
                      <p className="text-xs">Enter a DAX expression and click Analyze</p>
                    </div>
                  ) : (
                    <ScrollArea className="h-[300px]">
                      <div className="space-y-3">
                        {analysisResults.map((issue) => (
                          <div
                            key={issue.id}
                            className={`p-3 rounded-lg border ${getSeverityColor(issue.severity)}`}
                            data-testid={`issue-${issue.id}`}
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="flex items-center gap-2">
                                {getSeverityIcon(issue.severity)}
                                <span className="font-medium text-sm">{issue.title}</span>
                              </div>
                              {issue.estimatedImprovement != null && (
                                <Badge variant="outline" className="text-xs">
                                  +{issue.estimatedImprovement}%
                                </Badge>
                              )}
                            </div>
                            <p className="text-xs text-muted-foreground mt-1">{issue.description}</p>
                            <Button
                              variant="ghost"
                              size="sm"
                              className="mt-2 h-7 text-xs"
                              onClick={() => toggleIssue(issue.id)}
                            >
                              {expandedIssues.includes(issue.id) ? "Hide" : "Show"} Details
                              {expandedIssues.includes(issue.id) ? (
                                <ChevronDown className="h-3 w-3 ml-1" />
                              ) : (
                                <ChevronRight className="h-3 w-3 ml-1" />
                              )}
                            </Button>
                            {expandedIssues.includes(issue.id) && (
                              <div className="mt-3 pt-3 border-t space-y-3">
                                <div>
                                  <span className="text-xs text-muted-foreground">Original:</span>
                                  <pre className="text-xs font-mono bg-background p-2 rounded mt-1 overflow-x-auto">
                                    {issue.originalCode}
                                  </pre>
                                </div>
                                <div>
                                  <span className="text-xs text-muted-foreground">Optimized:</span>
                                  <pre className="text-xs font-mono bg-green-50 dark:bg-green-950/30 p-2 rounded mt-1 overflow-x-auto">
                                    {issue.optimizedCode}
                                  </pre>
                                </div>
                                <p className="text-xs text-muted-foreground">{issue.explanation}</p>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </ScrollArea>
                  )}
                </CardContent>
              </Card>
            </div>
          </TabsContent>

          <TabsContent value="issues">
            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <CardTitle>All Optimization Issues</CardTitle>
                    <CardDescription>Review and fix performance issues across your model</CardDescription>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge className="bg-red-500/10 text-red-600">{criticalCount} Critical</Badge>
                    <Badge className="bg-yellow-500/10 text-yellow-600">{warningCount} Warnings</Badge>
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                <ScrollArea className="h-[500px]">
                  <div className="space-y-4">
                    {issueLibrary.length === 0 && (
                      <p className="text-sm text-muted-foreground text-center py-8" data-testid="text-no-issues">
                        No issues to display yet. Run an analysis on the Analyze Expression tab to surface optimization opportunities.
                      </p>
                    )}
                    {issueLibrary.map((issue) => (
                      <div
                        key={issue.id}
                        className="p-4 rounded-lg border"
                        data-testid={`all-issue-${issue.id}`}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
                          <div className="flex items-center gap-3">
                            <div className={`p-2 rounded-full ${getSeverityColor(issue.severity)}`}>
                              {getSeverityIcon(issue.severity)}
                            </div>
                            <div>
                              <h4 className="font-medium">{issue.title}</h4>
                              <div className="flex items-center gap-2 mt-1">
                                <Badge variant="outline" className="text-xs">
                                  {getCategoryIcon(issue.category)}
                                  <span className="ml-1">{issue.category.replace("_", " ")}</span>
                                </Badge>
                                <span className="text-xs text-muted-foreground">{issue.impact}</span>
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            {issue.estimatedImprovement != null && (
                              <Badge className="bg-green-500/10 text-green-600">
                                <TrendingUp className="h-3 w-3 mr-1" />
                                +{issue.estimatedImprovement}%
                              </Badge>
                            )}
                            <Button size="sm" variant="outline" data-testid={`button-apply-fix-${issue.id}`}>
                              Apply Fix
                            </Button>
                          </div>
                        </div>
                        
                        <p className="text-sm text-muted-foreground mb-3">{issue.description}</p>
                        
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                          <div>
                            <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                              <span className="text-xs font-medium text-red-600">Before</span>
                              <Button variant="ghost" size="sm" className="h-6" data-testid={`button-copy-before-${issue.id}`}>
                                <Copy className="h-3 w-3" />
                              </Button>
                            </div>
                            <pre className="text-xs font-mono bg-red-50 dark:bg-red-950/30 p-2 rounded border border-red-200 dark:border-red-800 overflow-x-auto">
                              {issue.originalCode}
                            </pre>
                          </div>
                          <div>
                            <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                              <span className="text-xs font-medium text-green-600">After</span>
                              <Button variant="ghost" size="sm" className="h-6" data-testid={`button-copy-after-${issue.id}`}>
                                <Copy className="h-3 w-3" />
                              </Button>
                            </div>
                            <pre className="text-xs font-mono bg-green-50 dark:bg-green-950/30 p-2 rounded border border-green-200 dark:border-green-800 overflow-x-auto">
                              {issue.optimizedCode}
                            </pre>
                          </div>
                        </div>
                        
                        <div className="mt-3 p-2 bg-muted/50 rounded text-xs text-muted-foreground">
                          <Info className="h-3 w-3 inline mr-1" />
                          {issue.explanation}
                        </div>
                      </div>
                    ))}
                  </div>
                </ScrollArea>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="diagnostics">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <Card>
                <CardHeader>
                  <CardTitle>Model Health Overview</CardTitle>
                  <CardDescription>Key metrics for your Power BI model</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="space-y-4">
                    {diagnostics.length === 0 && (
                      <p className="text-sm text-muted-foreground text-center py-8" data-testid="text-no-diagnostics">
                        Model diagnostics will appear here once connected to a Power BI model.
                      </p>
                    )}
                    {diagnostics.map((diagnostic, idx) => (
                      <div key={idx} className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg border">
                        <div>
                          <p className="font-medium text-sm">{diagnostic.metric}</p>
                          {diagnostic.recommendation && (
                            <p className="text-xs text-muted-foreground">{diagnostic.recommendation}</p>
                          )}
                        </div>
                        <span className={`font-mono font-bold ${getStatusColor(diagnostic.status)}`}>
                          {diagnostic.value}
                        </span>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>Performance Tips</CardTitle>
                  <CardDescription>Best practices for DAX optimization</CardDescription>
                </CardHeader>
                <CardContent>
                  <ScrollArea className="h-[400px]">
                    <div className="space-y-4">
                      <div className="p-3 rounded-lg border">
                        <div className="flex items-center gap-2 mb-2">
                          <Database className="h-4 w-4 text-blue-500" />
                          <h4 className="font-medium text-sm">Prefer Storage Engine</h4>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          Use simple column predicates in CALCULATE instead of FILTER with complex expressions. 
                          The storage engine can optimize single-column filters using column indexes.
                        </p>
                      </div>
                      
                      <div className="p-3 rounded-lg border">
                        <div className="flex items-center gap-2 mb-2">
                          <Cpu className="h-4 w-4 text-purple-500" />
                          <h4 className="font-medium text-sm">Minimize Context Transitions</h4>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          Avoid nested CALCULATE functions when possible. Each context transition adds overhead. 
                          Merge filters into a single CALCULATE call.
                        </p>
                      </div>
                      
                      <div className="p-3 rounded-lg border">
                        <div className="flex items-center gap-2 mb-2">
                          <MemoryStick className="h-4 w-4 text-green-500" />
                          <h4 className="font-medium text-sm">Reduce Cardinality</h4>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          High cardinality columns consume more memory and slow aggregations. 
                          Consider pre-aggregating data or removing unnecessary high-cardinality columns.
                        </p>
                      </div>
                      
                      <div className="p-3 rounded-lg border">
                        <div className="flex items-center gap-2 mb-2">
                          <TrendingUp className="h-4 w-4 text-yellow-500" />
                          <h4 className="font-medium text-sm">Use Variables</h4>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          Store intermediate results in VAR declarations to avoid recalculating the same expression multiple times. 
                          Variables are evaluated once and cached.
                        </p>
                      </div>
                      
                      <div className="p-3 rounded-lg border">
                        <div className="flex items-center gap-2 mb-2">
                          <Target className="h-4 w-4 text-red-500" />
                          <h4 className="font-medium text-sm">Avoid DISTINCTCOUNT on High Cardinality</h4>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          DISTINCTCOUNT on millions of unique values is expensive. 
                          Consider approximate solutions or pre-computing distinct counts in Power Query.
                        </p>
                      </div>
                    </div>
                  </ScrollArea>
                </CardContent>
              </Card>
            </div>
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}
