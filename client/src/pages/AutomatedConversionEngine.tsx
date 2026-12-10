import { useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useToast } from "@/hooks/use-toast";
import { useDemoMode } from "@/contexts/DemoModeContext";
import { apiRequest } from "@/lib/queryClient";
import {
  Zap,
  Play,
  Code2,
  ArrowRight,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  Info,
  Download,
  Copy,
  RefreshCw,
  Target,
  TrendingUp,
  BarChart3,
  FileText,
  Settings,
  Loader2,
  ChevronDown,
  ChevronRight,
  Lightbulb,
  Shield,
  Clock
} from "lucide-react";

interface ConversionResult {
  id: string;
  originalExpression: string;
  convertedDax: string;
  confidence: "high" | "medium" | "low";
  confidenceScore: number;
  warnings: string[];
  suggestions: string[];
  patterns: string[];
  manualReviewRequired: boolean;
  estimatedEffort: string;
}

interface ConversionBatch {
  total: number;
  completed: number;
  high: number;
  medium: number;
  low: number;
  results: ConversionResult[];
}

const sampleExpressions = [
  "Sum({$<Year={2024}>} Sales)",
  "Sum({1<Region={'North'}>} Revenue) / Sum({1} Revenue)",
  "Count(DISTINCT {$<Status={'Active'}>} CustomerID)",
  "Sum({$<Year={$(vCurrentYear)}, Month={\"<=\" & $(vCurrentMonth)}>} Sales)",
  "Avg({$<ProductCategory={'Electronics'}>} Aggr(Sum(Sales), CustomerID))",
  "Sum({$<Date={\">=\" & Date(Today()-30)}>} OrderAmount)",
  "RangeSum(Above(Sum(Sales), 0, RowNo()))",
  "If(Sum(Sales) > 0, Sum(Profit) / Sum(Sales), 0)",
  "Dual(Month(Date), Num(Month(Date)))",
  "Sum({$<Year=P({$<Region={'West'}>} Year)>} Sales)"
];

const demoConversionResults: ConversionResult[] = [
  {
    id: "conv-1",
    originalExpression: "Sum({$<Year={2024}>} Sales)",
    convertedDax: "CALCULATE(SUM(Sales[Amount]), Sales[Year] = 2024)",
    confidence: "high",
    confidenceScore: 98,
    warnings: [],
    suggestions: ["Consider using a date table relationship for Year filtering"],
    patterns: ["Basic Set Modifier", "Single Value Filter"],
    manualReviewRequired: false,
    estimatedEffort: "< 1 min"
  },
  {
    id: "conv-2",
    originalExpression: "Sum({1<Region={'North'}>} Revenue) / Sum({1} Revenue)",
    convertedDax: "DIVIDE(\n  CALCULATE(SUM(Sales[Revenue]), ALL(Sales), Sales[Region] = \"North\"),\n  CALCULATE(SUM(Sales[Revenue]), ALL(Sales))\n)",
    confidence: "high",
    confidenceScore: 95,
    warnings: [],
    suggestions: ["Using DIVIDE() for safe division handling"],
    patterns: ["Full Set {1}", "Ratio Calculation", "ALL() Pattern"],
    manualReviewRequired: false,
    estimatedEffort: "< 1 min"
  },
  {
    id: "conv-3",
    originalExpression: "Count(DISTINCT {$<Status={'Active'}>} CustomerID)",
    convertedDax: "CALCULATE(\n  DISTINCTCOUNT(Customers[CustomerID]),\n  Customers[Status] = \"Active\"\n)",
    confidence: "high",
    confidenceScore: 97,
    warnings: [],
    suggestions: ["DISTINCTCOUNT is the DAX equivalent of Count(DISTINCT)"],
    patterns: ["Distinct Count", "Status Filter"],
    manualReviewRequired: false,
    estimatedEffort: "< 1 min"
  },
  {
    id: "conv-4",
    originalExpression: "Sum({$<Year={$(vCurrentYear)}, Month={\"<=\" & $(vCurrentMonth)}>} Sales)",
    convertedDax: "VAR CurrentYear = YEAR(TODAY())\nVAR CurrentMonth = MONTH(TODAY())\nRETURN\nCALCULATE(\n  SUM(Sales[Amount]),\n  Sales[Year] = CurrentYear,\n  Sales[Month] <= CurrentMonth\n)",
    confidence: "medium",
    confidenceScore: 82,
    warnings: ["Variable references require verification of vCurrentYear and vCurrentMonth definitions"],
    suggestions: ["Consider using a proper Date table with YTD measures", "Create a 'Sales YTD' measure for reusability"],
    patterns: ["Variable Reference", "YTD Pattern", "Comparison Filter"],
    manualReviewRequired: true,
    estimatedEffort: "5-10 min"
  },
  {
    id: "conv-5",
    originalExpression: "Avg({$<ProductCategory={'Electronics'}>} Aggr(Sum(Sales), CustomerID))",
    convertedDax: "VAR CustomerSales = \n  ADDCOLUMNS(\n    VALUES(Customers[CustomerID]),\n    \"CustomerTotal\", CALCULATE(SUM(Sales[Amount]))\n  )\nRETURN\nAVERAGEX(\n  FILTER(CustomerSales, RELATED(Products[Category]) = \"Electronics\"),\n  [CustomerTotal]\n)",
    confidence: "medium",
    confidenceScore: 75,
    warnings: ["Aggr() pattern requires careful SUMMARIZE/ADDCOLUMNS translation", "Relationship between Sales and Products must be verified"],
    suggestions: ["Test with sample data to verify aggregation grain", "Consider creating an intermediate calculated table"],
    patterns: ["Aggr Function", "Nested Aggregation", "Category Filter"],
    manualReviewRequired: true,
    estimatedEffort: "15-30 min"
  },
  {
    id: "conv-6",
    originalExpression: "Sum({$<Date={\">=\" & Date(Today()-30)}>} OrderAmount)",
    convertedDax: "CALCULATE(\n  SUM(Orders[Amount]),\n  Orders[Date] >= TODAY() - 30\n)",
    confidence: "high",
    confidenceScore: 94,
    warnings: [],
    suggestions: ["Consider using DATESINPERIOD() for more explicit date handling"],
    patterns: ["Relative Date", "Comparison Filter"],
    manualReviewRequired: false,
    estimatedEffort: "< 1 min"
  },
  {
    id: "conv-7",
    originalExpression: "RangeSum(Above(Sum(Sales), 0, RowNo()))",
    convertedDax: "VAR CurrentRow = [Row Number]\nRETURN\nCALCULATE(\n  SUM(Sales[Amount]),\n  FILTER(\n    ALLSELECTED(DateTable),\n    [Row Number] <= CurrentRow\n  )\n)",
    confidence: "low",
    confidenceScore: 58,
    warnings: ["Running total pattern requires visual-level context", "RowNo() behavior differs between Qlik and Power BI", "May need custom sort column"],
    suggestions: ["Consider using WINDOW functions in Power BI 2023+", "Test in actual visual context", "Review with Power BI performance analyzer"],
    patterns: ["Running Total", "RangeSum", "Above Function", "Row Context"],
    manualReviewRequired: true,
    estimatedEffort: "30-60 min"
  },
  {
    id: "conv-8",
    originalExpression: "If(Sum(Sales) > 0, Sum(Profit) / Sum(Sales), 0)",
    convertedDax: "IF(\n  SUM(Sales[Amount]) > 0,\n  DIVIDE(SUM(Sales[Profit]), SUM(Sales[Amount])),\n  0\n)",
    confidence: "high",
    confidenceScore: 99,
    warnings: [],
    suggestions: ["DIVIDE() already handles division by zero - outer IF may be redundant"],
    patterns: ["Conditional Logic", "Safe Division"],
    manualReviewRequired: false,
    estimatedEffort: "< 1 min"
  },
  {
    id: "conv-9",
    originalExpression: "Dual(Month(Date), Num(Month(Date)))",
    convertedDax: "-- Power BI handles display/sort separately\n-- Create a Month column: FORMAT(Date[Date], \"MMMM\")\n-- Create a MonthNumber column: MONTH(Date[Date])\n-- Sort 'Month' by 'MonthNumber' in Model view",
    confidence: "medium",
    confidenceScore: 70,
    warnings: ["Dual() has no direct DAX equivalent", "Requires model-level column sort configuration"],
    suggestions: ["Create separate display and sort columns", "Configure 'Sort by Column' in Power BI Desktop"],
    patterns: ["Dual Function", "Display Formatting"],
    manualReviewRequired: true,
    estimatedEffort: "10-15 min"
  },
  {
    id: "conv-10",
    originalExpression: "Sum({$<Year=P({$<Region={'West'}>} Year)>} Sales)",
    convertedDax: "VAR WestYears = \n  CALCULATETABLE(\n    VALUES(Sales[Year]),\n    Sales[Region] = \"West\"\n  )\nRETURN\nCALCULATE(\n  SUM(Sales[Amount]),\n  Sales[Year] IN WestYears\n)",
    confidence: "medium",
    confidenceScore: 78,
    warnings: ["P() element function requires CALCULATETABLE pattern", "Indirect selection may behave differently in Power BI"],
    suggestions: ["Test bidirectional relationships as alternative", "Verify filter context propagation"],
    patterns: ["P() Element Function", "Indirect Selection", "Nested Set Analysis"],
    manualReviewRequired: true,
    estimatedEffort: "20-30 min"
  }
];

export default function AutomatedConversionEngine() {
  const { toast } = useToast();
  const { isDemoMode } = useDemoMode();
  const [activeTab, setActiveTab] = useState("input");
  const [inputExpressions, setInputExpressions] = useState("");
  const [isConverting, setIsConverting] = useState(false);
  const [batch, setBatch] = useState<ConversionBatch | null>(null);
  const [expandedResults, setExpandedResults] = useState<string[]>([]);

  const handleLoadSamples = () => {
    setInputExpressions(sampleExpressions.join("\n"));
    toast({
      title: "Sample Expressions Loaded",
      description: `${sampleExpressions.length} Qlik expressions ready for conversion.`
    });
  };

  const handleConvert = async () => {
    const expressions = inputExpressions.split("\n").filter(e => e.trim());
    if (expressions.length === 0) {
      toast({
        title: "No Expressions",
        description: "Please enter Qlik expressions to convert.",
        variant: "destructive"
      });
      return;
    }

    setIsConverting(true);
    setBatch(null);
    setActiveTab("progress");

    try {
      let results: ConversionResult[];

      if (isDemoMode) {
        await new Promise(resolve => setTimeout(resolve, 2000));
        results = demoConversionResults.slice(0, Math.min(expressions.length, demoConversionResults.length));
      } else {
        const requestBody = {
          expressions: expressions.map((expr, idx) => ({
            id: `expr-${idx}`,
            expression: expr,
            type: "auto"
          }))
        };

        const res = await apiRequest("POST", "/api/expressions/batch-convert", requestBody);
        const data = await res.json();

        results = data.results.map((result: Record<string, unknown>) => ({
          id: result.id as string,
          originalExpression: result.originalExpression as string,
          convertedDax: result.convertedExpression as string,
          confidence: (result.confidenceLevel === "manual" ? "low" : result.confidenceLevel) as "high" | "medium" | "low",
          confidenceScore: result.confidenceScore as number,
          warnings: (result.warnings as string[]) || [],
          suggestions: [],
          patterns: (result.patternsUsed as string[]) || [],
          manualReviewRequired: result.manualReviewRequired as boolean,
          estimatedEffort: result.confidenceLevel === "high" ? "< 1 min" : 
                          result.confidenceLevel === "medium" ? "5-10 min" : "30-60 min"
        }));
      }

      const highCount = results.filter(r => r.confidence === "high").length;
      const mediumCount = results.filter(r => r.confidence === "medium").length;
      const lowCount = results.filter(r => r.confidence === "low").length;

      setBatch({
        total: results.length,
        completed: results.length,
        high: highCount,
        medium: mediumCount,
        low: lowCount,
        results
      });

      setIsConverting(false);
      setActiveTab("results");

      toast({
        title: "Conversion Complete",
        description: `${results.length} expressions converted. ${highCount} high confidence, ${mediumCount} medium, ${lowCount} require manual review.`
      });
    } catch (error) {
      setIsConverting(false);
      const errorMessage = error instanceof Error ? error.message : "An error occurred during conversion";
      toast({
        title: "Conversion Failed",
        description: errorMessage,
        variant: "destructive"
      });
    }
  };

  const toggleExpanded = (id: string) => {
    setExpandedResults(prev => 
      prev.includes(id) ? prev.filter(i => i !== id) : [...prev, id]
    );
  };

  const handleCopyDax = (dax: string) => {
    navigator.clipboard.writeText(dax);
    toast({
      title: "Copied",
      description: "DAX expression copied to clipboard."
    });
  };

  const getConfidenceBadge = (confidence: "high" | "medium" | "low") => {
    switch (confidence) {
      case "high":
        return <Badge className="bg-green-500/10 text-green-500">High Confidence</Badge>;
      case "medium":
        return <Badge className="bg-amber-500/10 text-amber-500">Medium Confidence</Badge>;
      case "low":
        return <Badge className="bg-red-500/10 text-red-500">Low Confidence</Badge>;
    }
  };

  const getConfidenceIcon = (confidence: "high" | "medium" | "low") => {
    switch (confidence) {
      case "high":
        return <CheckCircle2 className="h-5 w-5 text-green-500" />;
      case "medium":
        return <AlertTriangle className="h-5 w-5 text-amber-500" />;
      case "low":
        return <AlertCircle className="h-5 w-5 text-red-500" />;
    }
  };

  return (
    <ScrollArea className="h-[calc(100vh-4rem)]">
      <div className="p-6 space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <div className="flex items-center gap-3 mb-2">
              <div className="p-2 rounded-lg bg-cyan-500/10">
                <Zap className="h-6 w-6 text-cyan-500" />
              </div>
              <h1 className="text-2xl font-bold">Automated Conversion Engine</h1>
              <Badge className="bg-cyan-500/10 text-cyan-500">
                Automation
              </Badge>
              <Badge variant="outline" className="gap-1">
                <Target className="h-3 w-3" />
                70%+ Auto-Convert
              </Badge>
            </div>
            <p className="text-muted-foreground">
              Bulk convert Qlik expressions to DAX with confidence scoring and intelligent pattern matching
            </p>
          </div>
        </div>

        {batch && (
          <div className="grid grid-cols-5 gap-4">
            <Card>
              <CardContent className="p-4 text-center">
                <p className="text-3xl font-bold">{batch.total}</p>
                <p className="text-sm text-muted-foreground">Total Expressions</p>
              </CardContent>
            </Card>
            <Card className="border-green-500/20 bg-green-500/5">
              <CardContent className="p-4 text-center">
                <p className="text-3xl font-bold text-green-600">{batch.high}</p>
                <p className="text-sm text-muted-foreground">High Confidence</p>
              </CardContent>
            </Card>
            <Card className="border-amber-500/20 bg-amber-500/5">
              <CardContent className="p-4 text-center">
                <p className="text-3xl font-bold text-amber-600">{batch.medium}</p>
                <p className="text-sm text-muted-foreground">Medium Confidence</p>
              </CardContent>
            </Card>
            <Card className="border-red-500/20 bg-red-500/5">
              <CardContent className="p-4 text-center">
                <p className="text-3xl font-bold text-red-600">{batch.low}</p>
                <p className="text-sm text-muted-foreground">Low Confidence</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4 text-center">
                <p className="text-3xl font-bold">{Math.round((batch.high / batch.total) * 100)}%</p>
                <p className="text-sm text-muted-foreground">Auto-Convert Rate</p>
              </CardContent>
            </Card>
          </div>
        )}

        <Tabs value={activeTab} onValueChange={setActiveTab}>
          <TabsList>
            <TabsTrigger value="input" data-testid="tab-input">
              <Code2 className="h-4 w-4 mr-2" />
              Input Expressions
            </TabsTrigger>
            <TabsTrigger value="progress" disabled={!isConverting && !batch} data-testid="tab-progress">
              <RefreshCw className="h-4 w-4 mr-2" />
              Conversion Progress
            </TabsTrigger>
            <TabsTrigger value="results" disabled={!batch} data-testid="tab-results">
              <CheckCircle2 className="h-4 w-4 mr-2" />
              Results
            </TabsTrigger>
            <TabsTrigger value="patterns" data-testid="tab-patterns">
              <Lightbulb className="h-4 w-4 mr-2" />
              Pattern Library
            </TabsTrigger>
          </TabsList>

          <TabsContent value="input" className="space-y-4">
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle>Qlik Expressions</CardTitle>
                    <CardDescription>
                      Enter Qlik expressions (one per line) for automated DAX conversion
                    </CardDescription>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button variant="outline" size="sm" onClick={handleLoadSamples} data-testid="button-load-samples">
                      <FileText className="h-4 w-4 mr-2" />
                      Load Samples
                    </Button>
                    <Button 
                      onClick={handleConvert}
                      disabled={isConverting || !inputExpressions.trim()}
                      data-testid="button-convert"
                    >
                      {isConverting ? (
                        <>
                          <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                          Converting...
                        </>
                      ) : (
                        <>
                          <Play className="h-4 w-4 mr-2" />
                          Start Conversion
                        </>
                      )}
                    </Button>
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                <Textarea
                  placeholder="Sum({$<Year={2024}>} Sales)&#10;Count(DISTINCT CustomerID)&#10;Avg({$<Status={'Active'}>} Amount)"
                  className="min-h-[300px] font-mono text-sm"
                  value={inputExpressions}
                  onChange={(e) => setInputExpressions(e.target.value)}
                  data-testid="textarea-expressions"
                />
                <div className="flex items-center justify-between mt-4 text-sm text-muted-foreground">
                  <span>
                    {inputExpressions.split("\n").filter(e => e.trim()).length} expressions ready
                  </span>
                  <div className="flex items-center gap-4">
                    <span className="flex items-center gap-1">
                      <CheckCircle2 className="h-4 w-4 text-green-500" />
                      High: Auto-convert
                    </span>
                    <span className="flex items-center gap-1">
                      <AlertTriangle className="h-4 w-4 text-amber-500" />
                      Medium: Minor review
                    </span>
                    <span className="flex items-center gap-1">
                      <AlertCircle className="h-4 w-4 text-red-500" />
                      Low: Manual review
                    </span>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Shield className="h-5 w-5" />
                  Conversion Accuracy
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-3 gap-4">
                  <div className="p-4 rounded-lg bg-green-500/5 border border-green-500/20">
                    <div className="flex items-center gap-2 mb-2">
                      <CheckCircle2 className="h-5 w-5 text-green-500" />
                      <span className="font-medium">High Confidence (90-100%)</span>
                    </div>
                    <p className="text-sm text-muted-foreground">
                      Direct pattern match. Ready for production use with minimal validation.
                    </p>
                  </div>
                  <div className="p-4 rounded-lg bg-amber-500/5 border border-amber-500/20">
                    <div className="flex items-center gap-2 mb-2">
                      <AlertTriangle className="h-5 w-5 text-amber-500" />
                      <span className="font-medium">Medium Confidence (70-89%)</span>
                    </div>
                    <p className="text-sm text-muted-foreground">
                      Pattern recognized with variations. Verify variable references and context.
                    </p>
                  </div>
                  <div className="p-4 rounded-lg bg-red-500/5 border border-red-500/20">
                    <div className="flex items-center gap-2 mb-2">
                      <AlertCircle className="h-5 w-5 text-red-500" />
                      <span className="font-medium">Low Confidence (&lt;70%)</span>
                    </div>
                    <p className="text-sm text-muted-foreground">
                      Complex pattern requiring manual translation. Review suggested alternatives.
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="progress" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <RefreshCw className={`h-5 w-5 ${isConverting ? "animate-spin" : ""}`} />
                  Conversion Progress
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-6">
                {isConverting ? (
                  <div className="flex flex-col items-center justify-center py-8 gap-3 text-center">
                    <Loader2 className="h-8 w-8 animate-spin text-primary" />
                    <p className="font-medium">Converting expressions…</p>
                    <p className="text-sm text-muted-foreground max-w-md">
                      Analyzing expression patterns and generating DAX equivalents. This
                      runs as a single batch request — results appear when it completes.
                    </p>
                  </div>
                ) : batch ? (
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                    <div className="p-3 rounded-lg bg-muted/50 text-center">
                      <p className="text-lg font-semibold" data-testid="text-count-total">{batch.total}</p>
                      <p className="text-xs text-muted-foreground">Submitted</p>
                    </div>
                    <div className="p-3 rounded-lg bg-muted/50 text-center">
                      <p className="text-lg font-semibold text-green-600" data-testid="text-count-high">{batch.high}</p>
                      <p className="text-xs text-muted-foreground">High Confidence</p>
                    </div>
                    <div className="p-3 rounded-lg bg-muted/50 text-center">
                      <p className="text-lg font-semibold text-yellow-600" data-testid="text-count-medium">{batch.medium}</p>
                      <p className="text-xs text-muted-foreground">Medium Confidence</p>
                    </div>
                    <div className="p-3 rounded-lg bg-muted/50 text-center">
                      <p className="text-lg font-semibold text-red-600" data-testid="text-count-low">{batch.low}</p>
                      <p className="text-xs text-muted-foreground">Needs Review</p>
                    </div>
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground text-center py-8">
                    No conversion has been run yet.
                  </p>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="results" className="space-y-4">
            {batch && (
              <>
                <div className="flex items-center justify-between">
                  <h2 className="text-lg font-semibold">Conversion Results</h2>
                  <div className="flex items-center gap-2">
                    <Button variant="outline" size="sm" data-testid="button-export-results">
                      <Download className="h-4 w-4 mr-2" />
                      Export All
                    </Button>
                    <Button variant="outline" size="sm" data-testid="button-copy-all">
                      <Copy className="h-4 w-4 mr-2" />
                      Copy High Confidence
                    </Button>
                  </div>
                </div>

                <div className="space-y-3">
                  {batch.results.map((result) => (
                    <Card key={result.id} className={`transition-all ${
                      result.confidence === "high" ? "border-green-500/30" :
                      result.confidence === "medium" ? "border-amber-500/30" :
                      "border-red-500/30"
                    }`}>
                      <div 
                        className="p-4 cursor-pointer"
                        onClick={() => toggleExpanded(result.id)}
                        data-testid={`result-card-${result.id}`}
                      >
                        <div className="flex items-start gap-4">
                          {getConfidenceIcon(result.confidence)}
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 mb-2 flex-wrap">
                              {getConfidenceBadge(result.confidence)}
                              <Badge variant="outline">{result.confidenceScore}%</Badge>
                              {result.manualReviewRequired && (
                                <Badge variant="secondary" className="gap-1">
                                  <AlertTriangle className="h-3 w-3" />
                                  Review Required
                                </Badge>
                              )}
                              <span className="text-xs text-muted-foreground flex items-center gap-1">
                                <Clock className="h-3 w-3" />
                                {result.estimatedEffort}
                              </span>
                            </div>
                            <div className="grid grid-cols-2 gap-4">
                              <div>
                                <p className="text-xs text-muted-foreground mb-1">Qlik Expression</p>
                                <code className="text-sm text-violet-600 dark:text-violet-400 block truncate">
                                  {result.originalExpression}
                                </code>
                              </div>
                              <div>
                                <p className="text-xs text-muted-foreground mb-1">DAX Output</p>
                                <code className="text-sm text-cyan-600 dark:text-cyan-400 block truncate">
                                  {result.convertedDax.split("\n")[0]}...
                                </code>
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <Button 
                              variant="ghost" 
                              size="sm"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleCopyDax(result.convertedDax);
                              }}
                              data-testid={`button-copy-${result.id}`}
                            >
                              <Copy className="h-4 w-4" />
                            </Button>
                            {expandedResults.includes(result.id) ? (
                              <ChevronDown className="h-4 w-4 text-muted-foreground" />
                            ) : (
                              <ChevronRight className="h-4 w-4 text-muted-foreground" />
                            )}
                          </div>
                        </div>
                      </div>

                      {expandedResults.includes(result.id) && (
                        <CardContent className="pt-0 border-t">
                          <div className="grid grid-cols-2 gap-6 pt-4">
                            <div>
                              <h4 className="text-sm font-medium mb-2 flex items-center gap-2">
                                <Code2 className="h-4 w-4 text-violet-500" />
                                Original Qlik Expression
                              </h4>
                              <pre className="p-3 rounded-lg bg-violet-500/5 text-sm font-mono overflow-x-auto">
                                {result.originalExpression}
                              </pre>
                            </div>
                            <div>
                              <h4 className="text-sm font-medium mb-2 flex items-center gap-2">
                                <ArrowRight className="h-4 w-4 text-cyan-500" />
                                Converted DAX
                              </h4>
                              <pre className="p-3 rounded-lg bg-cyan-500/5 text-sm font-mono overflow-x-auto whitespace-pre-wrap">
                                {result.convertedDax}
                              </pre>
                            </div>
                          </div>

                          <div className="grid grid-cols-3 gap-4 mt-4">
                            <div>
                              <h4 className="text-sm font-medium mb-2">Patterns Detected</h4>
                              <div className="flex flex-wrap gap-1">
                                {result.patterns.map((pattern, i) => (
                                  <Badge key={i} variant="secondary">{pattern}</Badge>
                                ))}
                              </div>
                            </div>
                            {result.warnings.length > 0 && (
                              <div>
                                <h4 className="text-sm font-medium mb-2 text-amber-600">Warnings</h4>
                                <ul className="text-sm space-y-1">
                                  {result.warnings.map((warning, i) => (
                                    <li key={i} className="flex items-start gap-2 text-muted-foreground">
                                      <AlertTriangle className="h-3 w-3 mt-1 text-amber-500 flex-shrink-0" />
                                      {warning}
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            )}
                            {result.suggestions.length > 0 && (
                              <div>
                                <h4 className="text-sm font-medium mb-2 text-blue-600">Suggestions</h4>
                                <ul className="text-sm space-y-1">
                                  {result.suggestions.map((suggestion, i) => (
                                    <li key={i} className="flex items-start gap-2 text-muted-foreground">
                                      <Lightbulb className="h-3 w-3 mt-1 text-blue-500 flex-shrink-0" />
                                      {suggestion}
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            )}
                          </div>
                        </CardContent>
                      )}
                    </Card>
                  ))}
                </div>
              </>
            )}
          </TabsContent>

          <TabsContent value="patterns" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Lightbulb className="h-5 w-5" />
                  Supported Conversion Patterns
                </CardTitle>
                <CardDescription>
                  The engine recognizes these Qlik patterns and converts them with high accuracy
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-3">
                    <h3 className="font-medium text-green-600 flex items-center gap-2">
                      <CheckCircle2 className="h-4 w-4" />
                      High Confidence Patterns
                    </h3>
                    <div className="space-y-2">
                      {[
                        "Basic Set Modifiers ({$<Field={Value}>})",
                        "Full Set ({1}) and Clear Field ({$<Field=>})",
                        "Simple Aggregations (Sum, Count, Avg, Min, Max)",
                        "DISTINCT counts",
                        "Basic IF/THEN/ELSE logic",
                        "Simple date comparisons",
                        "Single value filters",
                        "Multiple value lists"
                      ].map((pattern, i) => (
                        <div key={i} className="flex items-center gap-2 p-2 rounded bg-green-500/5">
                          <CheckCircle2 className="h-3 w-3 text-green-500" />
                          <span className="text-sm">{pattern}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className="space-y-3">
                    <h3 className="font-medium text-amber-600 flex items-center gap-2">
                      <AlertTriangle className="h-4 w-4" />
                      Patterns Requiring Review
                    </h3>
                    <div className="space-y-2">
                      {[
                        "Aggr() nested aggregations",
                        "Variable references ($(vName))",
                        "P() and E() element functions",
                        "Set operators (+, *, -)",
                        "Running totals (RangeSum, Above)",
                        "Dual() display formatting",
                        "Alternate states",
                        "Complex nested set analysis"
                      ].map((pattern, i) => (
                        <div key={i} className="flex items-center gap-2 p-2 rounded bg-amber-500/5">
                          <AlertTriangle className="h-3 w-3 text-amber-500" />
                          <span className="text-sm">{pattern}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>
    </ScrollArea>
  );
}
