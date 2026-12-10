import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import type { QvdOptimizationResult } from "@shared/analytics";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Progress } from "@/components/ui/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ScrollArea } from "@/components/ui/scroll-area";
import { 
  FileSearch, 
  AlertTriangle, 
  CheckCircle2, 
  XCircle,
  Zap,
  Database,
  RefreshCw,
  Play,
  FileCode,
  ArrowRight,
  Lightbulb,
  TrendingUp,
  Copy,
  Info,
  Layers
} from "lucide-react";

interface OptimizationIssue {
  id: string;
  pattern: string;
  line: number;
  code: string;
  severity: "high" | "medium" | "low";
  impact: string;
  pbiRecommendation: string;
}

type AnalysisResult = {
  score: number;
  issues: OptimizationIssue[];
  optimizedLoads: number;
  nonOptimizedLoads: number;
  residentLoads: number;
  applyMapCount: number;
  concatenateCount: number;
  whereClauseCount: number;
  fieldRenames: number;
};

const qvdOptimizationRules = [
  { id: 1, rule: "Direct Field Load", description: "LOAD Field1, Field2 FROM file.qvd", status: "optimized", impact: "Full QVD optimization retained", pbiEquivalent: "Import mode with no transformations" },
  { id: 2, rule: "Field Transformation", description: "Upper(Field), Trim(Field), etc.", status: "breaks", impact: "Forces full table scan instead of optimized read", pbiEquivalent: "Use Power Query M transformations" },
  { id: 3, rule: "WHERE Clause", description: "LOAD * FROM file.qvd WHERE condition", status: "breaks", impact: "Breaks optimization, requires full scan", pbiEquivalent: "Filter in Power Query or DAX" },
  { id: 4, rule: "Field Renaming", description: "Field as NewName", status: "optimized", impact: "Renaming alone preserves optimization", pbiEquivalent: "Column rename in Power Query" },
  { id: 5, rule: "Calculated Fields", description: "Field1 + Field2 as Total", status: "breaks", impact: "Any calculation breaks optimization", pbiEquivalent: "DAX calculated columns" },
  { id: 6, rule: "Resident Load", description: "LOAD * RESIDENT TableName", status: "neutral", impact: "In-memory operation, no file I/O", pbiEquivalent: "Reference queries in Power Query" },
  { id: 7, rule: "ApplyMap Function", description: "ApplyMap('MapTable', Key)", status: "breaks", impact: "Lookup during load breaks optimization", pbiEquivalent: "Relationship-based lookups or RELATED()" },
  { id: 8, rule: "Concatenate", description: "Concatenate LOAD * FROM file.qvd", status: "optimized", impact: "Appending maintains optimization if no transforms", pbiEquivalent: "Append Queries in Power Query" },
  { id: 9, rule: "Join Load", description: "Join LOAD * FROM file.qvd", status: "breaks", impact: "Joining during load breaks optimization", pbiEquivalent: "Merge Queries in Power Query" },
  { id: 10, rule: "Exists() Function", description: "WHERE Exists(KeyField)", status: "breaks", impact: "Existence check requires full scan", pbiEquivalent: "Inner join or filter context" },
  { id: 11, rule: "Preceding Load", description: "LOAD Upper(Field) LOAD Field FROM", status: "optimized", impact: "Second LOAD is optimized, first transforms", pbiEquivalent: "Staged Power Query transformations" },
  { id: 12, rule: "AutoNumber", description: "AutoNumber(Field)", status: "breaks", impact: "Synthetic key generation breaks optimization", pbiEquivalent: "INDEX column in Power Query" },
  { id: 13, rule: "Date Functions", description: "Year(Date), Month(Date)", status: "breaks", impact: "Date parsing breaks optimization", pbiEquivalent: "Date table relationships" },
  { id: 14, rule: "String Functions", description: "Left(), Right(), Mid(), SubField()", status: "breaks", impact: "String manipulation breaks optimization", pbiEquivalent: "Text.Start, Text.Middle in M" },
  { id: 15, rule: "Null Handling", description: "If(IsNull(Field), 0, Field)", status: "breaks", impact: "Null checks during load break optimization", pbiEquivalent: "Table.ReplaceValue or ?? operator" },
  { id: 16, rule: "Type Conversion", description: "Num#(), Date#(), Text()", status: "breaks", impact: "Type casting breaks optimization", pbiEquivalent: "Change Type in Power Query" },
  { id: 17, rule: "Mapping Table", description: "Mapping LOAD * FROM file.qvd", status: "optimized", impact: "Mapping loads are optimized", pbiEquivalent: "Lookup table for merges" },
  { id: 18, rule: "Star Field (*)", description: "LOAD * FROM file.qvd", status: "optimized", impact: "Loading all fields is optimized", pbiEquivalent: "Import all columns" },
  { id: 19, rule: "Aggregate Functions", description: "Sum(), Count(), Avg() in LOAD", status: "breaks", impact: "GROUP BY operations break optimization", pbiEquivalent: "Table.Group in Power Query" },
  { id: 20, rule: "IntervalMatch", description: "IntervalMatch(Date, StartDate, EndDate)", status: "breaks", impact: "Interval matching breaks optimization", pbiEquivalent: "Custom M function or DAX pattern" },
];

const sampleQvdScript = `// QVD Load Script for Analysis
// This script demonstrates various optimization patterns

// Optimized load - direct field selection
Customers:
LOAD
    CustomerID,
    CustomerName,
    Region,
    Country
FROM [lib://DataFiles/Customers.qvd]
(qvd);

// Non-optimized - field transformation
Products:
LOAD
    ProductID,
    Upper(ProductName) as ProductName,
    Trim(Category) as Category,
    Round(Price, 2) as Price
FROM [lib://DataFiles/Products.qvd]
(qvd);

// Non-optimized - WHERE clause
RecentOrders:
LOAD
    OrderID,
    CustomerID,
    OrderDate,
    Amount
FROM [lib://DataFiles/Orders.qvd]
(qvd)
WHERE Year(OrderDate) >= 2023;

// Mapping table for lookups
StatusMap:
Mapping LOAD * Inline [
StatusCode, StatusName
1, Pending
2, Shipped
3, Delivered
];

// Non-optimized - ApplyMap usage
OrderDetails:
LOAD
    OrderID,
    ProductID,
    Quantity,
    ApplyMap('StatusMap', StatusCode, 'Unknown') as Status
FROM [lib://DataFiles/OrderDetails.qvd]
(qvd);

// Resident load
OrderSummary:
LOAD
    CustomerID,
    Sum(Amount) as TotalAmount,
    Count(OrderID) as OrderCount
RESIDENT RecentOrders
GROUP BY CustomerID;

// Concatenate operation
AllTransactions:
LOAD * FROM [lib://DataFiles/Sales2022.qvd] (qvd);

Concatenate(AllTransactions)
LOAD * FROM [lib://DataFiles/Sales2023.qvd] (qvd);

// Join operation
CustomerOrders:
LOAD
    CustomerID,
    CustomerName
FROM [lib://DataFiles/Customers.qvd]
(qvd);

Left Join(CustomerOrders)
LOAD
    CustomerID,
    OrderID,
    OrderDate
FROM [lib://DataFiles/Orders.qvd]
(qvd)
WHERE Exists(CustomerID);`;

export default function QvdOptimizationAnalyzer() {
  const { toast } = useToast();
  const [script, setScript] = useState(sampleQvdScript);
  const [analysisResult, setAnalysisResult] = useState<AnalysisResult | null>(null);

  const analyzeMutation = useMutation({
    mutationFn: async (input: string) => {
      const res = await apiRequest("POST", "/api/analytics/qvd-optimization-analyze", { script: input });
      return (await res.json()) as QvdOptimizationResult;
    },
    onSuccess: (data) => {
      setAnalysisResult({
        score: data.score,
        issues: data.issues,
        optimizedLoads: data.summary.optimizedLoads,
        nonOptimizedLoads: data.summary.nonOptimizedLoads,
        residentLoads: data.summary.residentLoads,
        applyMapCount: data.summary.applyMapCount,
        concatenateCount: data.summary.concatenateCount,
        whereClauseCount: data.summary.whereClauseCount,
        fieldRenames: data.summary.fieldRenames,
      });
    },
    onError: (err) => {
      toast({ title: "Analysis failed", description: err instanceof Error ? err.message : "Unknown error", variant: "destructive" });
    },
  });

  const isAnalyzing = analyzeMutation.isPending;

  const analyzeScript = () => {
    analyzeMutation.mutate(script);
  };

  const _legacyInline = () => {
    setTimeout(() => {
      const issues: OptimizationIssue[] = [];
      const lines = script.split('\n');
      
      let optimizedLoads = 0;
      let nonOptimizedLoads = 0;
      let residentLoads = 0;
      let applyMapCount = 0;
      let concatenateCount = 0;
      let whereClauseCount = 0;
      let fieldRenames = 0;

      lines.forEach((line, index) => {
        const lineNum = index + 1;
        const trimmedLine = line.trim();
        
        if (/Upper\s*\(/i.test(trimmedLine) || /Trim\s*\(/i.test(trimmedLine) || /Lower\s*\(/i.test(trimmedLine)) {
          nonOptimizedLoads++;
          issues.push({
            id: `transform-${lineNum}`,
            pattern: "Field Transformation",
            line: lineNum,
            code: trimmedLine,
            severity: "high",
            impact: "String functions break QVD optimization, requiring full table scan",
            pbiRecommendation: "Use Text.Upper, Text.Trim in Power Query M language"
          });
        }
        
        if (/Round\s*\(/i.test(trimmedLine)) {
          nonOptimizedLoads++;
          issues.push({
            id: `round-${lineNum}`,
            pattern: "Numeric Transformation",
            line: lineNum,
            code: trimmedLine,
            severity: "medium",
            impact: "Numeric functions break QVD optimization",
            pbiRecommendation: "Use Number.Round in Power Query or ROUND in DAX"
          });
        }
        
        if (/WHERE\s+/i.test(trimmedLine) && !/WHERE\s+Exists/i.test(trimmedLine)) {
          whereClauseCount++;
          issues.push({
            id: `where-${lineNum}`,
            pattern: "WHERE Clause",
            line: lineNum,
            code: trimmedLine,
            severity: "high",
            impact: "WHERE clause forces full QVD scan instead of optimized read",
            pbiRecommendation: "Filter data in Power Query using Table.SelectRows or in DAX with CALCULATE"
          });
        }
        
        if (/WHERE\s+Exists\s*\(/i.test(trimmedLine)) {
          whereClauseCount++;
          issues.push({
            id: `exists-${lineNum}`,
            pattern: "Exists() Filter",
            line: lineNum,
            code: trimmedLine,
            severity: "high",
            impact: "Exists() check requires full scan and breaks optimization",
            pbiRecommendation: "Use Inner Join in Power Query or TREATAS in DAX"
          });
        }
        
        if (/ApplyMap\s*\(/i.test(trimmedLine)) {
          applyMapCount++;
          issues.push({
            id: `applymap-${lineNum}`,
            pattern: "ApplyMap Lookup",
            line: lineNum,
            code: trimmedLine,
            severity: "medium",
            impact: "ApplyMap during load breaks optimization",
            pbiRecommendation: "Create relationships between tables and use RELATED() or LOOKUPVALUE()"
          });
        }
        
        if (/RESIDENT\s+/i.test(trimmedLine)) {
          residentLoads++;
          issues.push({
            id: `resident-${lineNum}`,
            pattern: "Resident Load",
            line: lineNum,
            code: trimmedLine,
            severity: "low",
            impact: "Resident loads are in-memory operations, not file I/O related",
            pbiRecommendation: "Use Reference queries or duplicate tables in Power Query"
          });
        }
        
        if (/Concatenate/i.test(trimmedLine)) {
          concatenateCount++;
          issues.push({
            id: `concat-${lineNum}`,
            pattern: "Concatenate Operation",
            line: lineNum,
            code: trimmedLine,
            severity: "low",
            impact: "Concatenate preserves optimization if no transformations applied",
            pbiRecommendation: "Use Append Queries in Power Query Editor"
          });
        }
        
        if (/Left\s+Join|Right\s+Join|Inner\s+Join|Outer\s+Join/i.test(trimmedLine)) {
          nonOptimizedLoads++;
          issues.push({
            id: `join-${lineNum}`,
            pattern: "Join Operation",
            line: lineNum,
            code: trimmedLine,
            severity: "medium",
            impact: "Join operations during load break optimization",
            pbiRecommendation: "Use Merge Queries in Power Query or create relationships in model"
          });
        }
        
        if (/Year\s*\(|Month\s*\(|Day\s*\(/i.test(trimmedLine)) {
          nonOptimizedLoads++;
          issues.push({
            id: `date-${lineNum}`,
            pattern: "Date Function",
            line: lineNum,
            code: trimmedLine,
            severity: "high",
            impact: "Date functions break optimization, requiring full scan",
            pbiRecommendation: "Use a separate Date table with relationships, extract in Power Query"
          });
        }
        
        if (/\bas\s+\w+/i.test(trimmedLine) && !/Upper|Trim|Round|ApplyMap|Year|Month|Day/i.test(trimmedLine)) {
          fieldRenames++;
        }
        
        if (/LOAD\s+\*\s+FROM.*\.qvd/i.test(trimmedLine) && !/WHERE|JOIN/i.test(script.substring(index * 50, (index + 3) * 50))) {
          optimizedLoads++;
        }
      });

      const totalLoads = optimizedLoads + nonOptimizedLoads + 1;
      const optimizationRatio = optimizedLoads / Math.max(totalLoads, 1);
      const issuesPenalty = issues.filter(i => i.severity === "high").length * 10 +
                           issues.filter(i => i.severity === "medium").length * 5 +
                           issues.filter(i => i.severity === "low").length * 2;
      const score = Math.max(0, Math.min(100, Math.round((optimizationRatio * 70) + 30 - issuesPenalty)));

      void score; void issues; void optimizedLoads; void nonOptimizedLoads;
      void residentLoads; void applyMapCount; void concatenateCount;
      void whereClauseCount; void fieldRenames;
    }, 1500);
  };

  const getScoreColor = (score: number) => {
    if (score >= 80) return "text-green-600";
    if (score >= 50) return "text-yellow-600";
    return "text-red-600";
  };

  const getScoreBg = (score: number) => {
    if (score >= 80) return "bg-green-100 dark:bg-green-950";
    if (score >= 50) return "bg-yellow-100 dark:bg-yellow-950";
    return "bg-red-100 dark:bg-red-950";
  };

  const getSeverityBadge = (severity: "high" | "medium" | "low") => {
    switch (severity) {
      case "high":
        return <Badge variant="destructive" data-testid="badge-severity-high">High Impact</Badge>;
      case "medium":
        return <Badge variant="secondary" className="bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-200" data-testid="badge-severity-medium">Medium</Badge>;
      case "low":
        return <Badge variant="outline" data-testid="badge-severity-low">Low</Badge>;
    }
  };

  const getStatusIcon = (status: string) => {
    switch (status) {
      case "optimized":
        return <CheckCircle2 className="h-4 w-4 text-green-600" />;
      case "breaks":
        return <XCircle className="h-4 w-4 text-red-600" />;
      default:
        return <AlertTriangle className="h-4 w-4 text-yellow-600" />;
    }
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case "optimized":
        return <Badge className="bg-green-600">Optimized</Badge>;
      case "breaks":
        return <Badge variant="destructive">Breaks Optimization</Badge>;
      default:
        return <Badge variant="secondary">Neutral</Badge>;
    }
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
  };

  return (
    <div className="container mx-auto p-6 max-w-7xl">
      <div className="mb-8">
        <div className="flex items-center gap-3 mb-2 flex-wrap">
          <FileSearch className="h-8 w-8 text-primary" />
          <h1 className="text-3xl font-bold" data-testid="text-page-title">QVD Optimization Analyzer</h1>
          <Badge variant="default" className="bg-blue-600">Performance Tool</Badge>
        </div>
        <p className="text-muted-foreground text-lg">
          Analyze QVD load scripts to identify optimization patterns that impact Power BI migration performance
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-6">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <FileCode className="h-5 w-5" />
              QVD Load Script
            </CardTitle>
            <CardDescription>
              Paste your Qlik load script to analyze optimization patterns
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Textarea 
              className="font-mono text-sm h-96 resize-none"
              value={script}
              onChange={(e) => setScript(e.target.value)}
              placeholder="Paste your Qlik QVD load script here..."
              data-testid="input-script"
            />
            <div className="flex gap-2 mt-4">
              <Button 
                onClick={analyzeScript} 
                disabled={isAnalyzing || !script.trim()}
                className="flex-1"
                data-testid="button-analyze"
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
                onClick={() => setScript(sampleQvdScript)}
                data-testid="button-load-sample"
              >
                Load Sample
              </Button>
              <Button 
                variant="outline"
                size="icon"
                onClick={() => copyToClipboard(script)}
                data-testid="button-copy-script"
              >
                <Copy className="h-4 w-4" />
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Zap className="h-5 w-5" />
              Optimization Score
            </CardTitle>
          </CardHeader>
          <CardContent>
            {analysisResult ? (
              <div className="space-y-6">
                <div className={`text-center p-6 rounded-lg ${getScoreBg(analysisResult.score)}`}>
                  <div className={`text-6xl font-bold ${getScoreColor(analysisResult.score)}`} data-testid="text-score">
                    {analysisResult.score}
                  </div>
                  <div className="text-muted-foreground mt-2">Optimization Score</div>
                  <Progress 
                    value={analysisResult.score} 
                    className="mt-4 h-3"
                    data-testid="progress-score"
                  />
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div className="p-4 bg-green-50 dark:bg-green-950/30 rounded-lg border border-green-200 dark:border-green-800">
                    <div className="flex items-center gap-2">
                      <CheckCircle2 className="h-5 w-5 text-green-600" />
                      <span className="font-medium">Optimized Loads</span>
                    </div>
                    <div className="text-2xl font-bold text-green-600 mt-2" data-testid="text-optimized-loads">
                      {analysisResult.optimizedLoads}
                    </div>
                  </div>
                  <div className="p-4 bg-red-50 dark:bg-red-950/30 rounded-lg border border-red-200 dark:border-red-800">
                    <div className="flex items-center gap-2">
                      <XCircle className="h-5 w-5 text-red-600" />
                      <span className="font-medium">Non-Optimized</span>
                    </div>
                    <div className="text-2xl font-bold text-red-600 mt-2" data-testid="text-non-optimized-loads">
                      {analysisResult.nonOptimizedLoads}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <div className="text-center p-3 bg-muted rounded-lg">
                    <div className="text-lg font-semibold" data-testid="text-resident-count">{analysisResult.residentLoads}</div>
                    <div className="text-xs text-muted-foreground">Resident Loads</div>
                  </div>
                  <div className="text-center p-3 bg-muted rounded-lg">
                    <div className="text-lg font-semibold" data-testid="text-applymap-count">{analysisResult.applyMapCount}</div>
                    <div className="text-xs text-muted-foreground">ApplyMap</div>
                  </div>
                  <div className="text-center p-3 bg-muted rounded-lg">
                    <div className="text-lg font-semibold" data-testid="text-where-count">{analysisResult.whereClauseCount}</div>
                    <div className="text-xs text-muted-foreground">WHERE Clauses</div>
                  </div>
                  <div className="text-center p-3 bg-muted rounded-lg">
                    <div className="text-lg font-semibold" data-testid="text-concat-count">{analysisResult.concatenateCount}</div>
                    <div className="text-xs text-muted-foreground">Concatenate</div>
                  </div>
                  <div className="text-center p-3 bg-muted rounded-lg">
                    <div className="text-lg font-semibold" data-testid="text-rename-count">{analysisResult.fieldRenames}</div>
                    <div className="text-xs text-muted-foreground">Field Renames</div>
                  </div>
                  <div className="text-center p-3 bg-muted rounded-lg">
                    <div className="text-lg font-semibold" data-testid="text-issues-count">{analysisResult.issues.length}</div>
                    <div className="text-xs text-muted-foreground">Total Issues</div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="h-80 flex items-center justify-center text-muted-foreground">
                <div className="text-center">
                  <FileSearch className="h-12 w-12 mx-auto mb-4 opacity-50" />
                  <p>Paste a QVD load script and click Analyze</p>
                  <p className="text-sm">to see optimization score and issues</p>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {analysisResult && analysisResult.issues.length > 0 && (
        <Card className="mb-6">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-yellow-600" />
              Detected Issues & Power BI Recommendations
            </CardTitle>
            <CardDescription>
              Issues found in your script with equivalent Power BI patterns
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ScrollArea className="h-96">
              <div className="space-y-4">
                {analysisResult.issues.map((issue) => (
                  <Card key={issue.id} className="border-l-4" style={{
                    borderLeftColor: issue.severity === "high" ? "#dc2626" : 
                                     issue.severity === "medium" ? "#ca8a04" : "#6b7280"
                  }} data-testid={`issue-card-${issue.id}`}>
                    <CardContent className="pt-4">
                      <div className="flex items-start justify-between gap-4 flex-wrap">
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 mb-2 flex-wrap">
                            <Badge variant="outline">{issue.pattern}</Badge>
                            {getSeverityBadge(issue.severity)}
                            <span className="text-xs text-muted-foreground">Line {issue.line}</span>
                          </div>
                          <pre className="text-xs bg-muted p-2 rounded font-mono overflow-x-auto mb-3" data-testid={`issue-code-${issue.id}`}>
                            {issue.code}
                          </pre>
                          <div className="space-y-2">
                            <div className="flex items-start gap-2">
                              <XCircle className="h-4 w-4 text-red-600 mt-0.5 flex-shrink-0" />
                              <span className="text-sm">{issue.impact}</span>
                            </div>
                            <div className="flex items-start gap-2">
                              <Lightbulb className="h-4 w-4 text-blue-600 mt-0.5 flex-shrink-0" />
                              <span className="text-sm text-blue-700 dark:text-blue-400">
                                <strong>Power BI:</strong> {issue.pbiRecommendation}
                              </span>
                            </div>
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
      )}

      <Tabs defaultValue="rules" className="mb-6">
        <TabsList data-testid="tabs-reference">
          <TabsTrigger value="rules" data-testid="tab-rules">Optimization Rules</TabsTrigger>
          <TabsTrigger value="pbi-modes" data-testid="tab-pbi-modes">Power BI Modes</TabsTrigger>
          <TabsTrigger value="best-practices" data-testid="tab-best-practices">Best Practices</TabsTrigger>
        </TabsList>

        <TabsContent value="rules">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <CardTitle className="flex items-center gap-2">
                  <Database className="h-5 w-5" />
                  QVD Optimization Rules Reference
                </CardTitle>
                <Badge variant="outline">{qvdOptimizationRules.length} rules</Badge>
              </div>
              <CardDescription>
                Complete reference of patterns that affect QVD optimization
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ScrollArea className="h-[500px]">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-12">#</TableHead>
                      <TableHead>Rule</TableHead>
                      <TableHead>Pattern Example</TableHead>
                      <TableHead className="w-32">Status</TableHead>
                      <TableHead>Impact</TableHead>
                      <TableHead>Power BI Equivalent</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {qvdOptimizationRules.map((rule) => (
                      <TableRow key={rule.id} data-testid={`rule-row-${rule.id}`}>
                        <TableCell className="font-medium">{rule.id}</TableCell>
                        <TableCell className="font-medium">{rule.rule}</TableCell>
                        <TableCell>
                          <code className="text-xs bg-muted px-1.5 py-0.5 rounded">{rule.description}</code>
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-2">
                            {getStatusIcon(rule.status)}
                            {getStatusBadge(rule.status)}
                          </div>
                        </TableCell>
                        <TableCell className="text-sm text-muted-foreground">{rule.impact}</TableCell>
                        <TableCell className="text-sm">{rule.pbiEquivalent}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </ScrollArea>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="pbi-modes">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <TrendingUp className="h-5 w-5" />
                Power BI Data Mode Recommendations
              </CardTitle>
              <CardDescription>
                Choose the right data mode based on your QVD optimization analysis
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                <Card className="border-2 border-green-200 dark:border-green-800" data-testid="card-import-mode">
                  <CardHeader className="pb-2">
                    <div className="flex items-center gap-2">
                      <CheckCircle2 className="h-6 w-6 text-green-600" />
                      <CardTitle className="text-lg">Import Mode</CardTitle>
                    </div>
                    <Badge className="bg-green-600 w-fit">Recommended</Badge>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <p className="text-sm text-muted-foreground">
                      Best for optimized QVD loads with minimal transformations
                    </p>
                    <div className="space-y-2">
                      <div className="flex items-center gap-2 text-sm">
                        <CheckCircle2 className="h-4 w-4 text-green-600" />
                        Fast query performance
                      </div>
                      <div className="flex items-center gap-2 text-sm">
                        <CheckCircle2 className="h-4 w-4 text-green-600" />
                        Full DAX capabilities
                      </div>
                      <div className="flex items-center gap-2 text-sm">
                        <CheckCircle2 className="h-4 w-4 text-green-600" />
                        Scheduled refresh
                      </div>
                      <div className="flex items-center gap-2 text-sm">
                        <AlertTriangle className="h-4 w-4 text-yellow-600" />
                        Data stored in model
                      </div>
                    </div>
                    <div className="pt-2 border-t">
                      <div className="text-xs font-medium text-muted-foreground mb-1">Use when:</div>
                      <ul className="text-xs space-y-1 text-muted-foreground">
                        <li>- QVD optimization score &gt; 70</li>
                        <li>- Data size &lt; 1GB</li>
                        <li>- Need complex calculations</li>
                      </ul>
                    </div>
                  </CardContent>
                </Card>

                <Card className="border-2 border-yellow-200 dark:border-yellow-800" data-testid="card-directquery-mode">
                  <CardHeader className="pb-2">
                    <div className="flex items-center gap-2">
                      <Zap className="h-6 w-6 text-yellow-600" />
                      <CardTitle className="text-lg">DirectQuery</CardTitle>
                    </div>
                    <Badge variant="secondary" className="bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-200 w-fit">Alternative</Badge>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <p className="text-sm text-muted-foreground">
                      For real-time data requirements with source transformations
                    </p>
                    <div className="space-y-2">
                      <div className="flex items-center gap-2 text-sm">
                        <CheckCircle2 className="h-4 w-4 text-green-600" />
                        Real-time data
                      </div>
                      <div className="flex items-center gap-2 text-sm">
                        <CheckCircle2 className="h-4 w-4 text-green-600" />
                        No data storage
                      </div>
                      <div className="flex items-center gap-2 text-sm">
                        <AlertTriangle className="h-4 w-4 text-yellow-600" />
                        Limited DAX support
                      </div>
                      <div className="flex items-center gap-2 text-sm">
                        <AlertTriangle className="h-4 w-4 text-yellow-600" />
                        Source dependency
                      </div>
                    </div>
                    <div className="pt-2 border-t">
                      <div className="text-xs font-medium text-muted-foreground mb-1">Use when:</div>
                      <ul className="text-xs space-y-1 text-muted-foreground">
                        <li>- Need real-time data</li>
                        <li>- Data size &gt; 10GB</li>
                        <li>- Security row-level filtering</li>
                      </ul>
                    </div>
                  </CardContent>
                </Card>

                <Card className="border-2 border-blue-200 dark:border-blue-800" data-testid="card-dataflows-mode">
                  <CardHeader className="pb-2">
                    <div className="flex items-center gap-2">
                      <Layers className="h-6 w-6 text-blue-600" />
                      <CardTitle className="text-lg">Dataflows</CardTitle>
                    </div>
                    <Badge className="bg-blue-600 w-fit">Enterprise</Badge>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <p className="text-sm text-muted-foreground">
                      Centralized data preparation similar to QVD pattern
                    </p>
                    <div className="space-y-2">
                      <div className="flex items-center gap-2 text-sm">
                        <CheckCircle2 className="h-4 w-4 text-green-600" />
                        Reusable transformations
                      </div>
                      <div className="flex items-center gap-2 text-sm">
                        <CheckCircle2 className="h-4 w-4 text-green-600" />
                        Centralized logic
                      </div>
                      <div className="flex items-center gap-2 text-sm">
                        <CheckCircle2 className="h-4 w-4 text-green-600" />
                        CDM integration
                      </div>
                      <div className="flex items-center gap-2 text-sm">
                        <AlertTriangle className="h-4 w-4 text-yellow-600" />
                        Premium required
                      </div>
                    </div>
                    <div className="pt-2 border-t">
                      <div className="text-xs font-medium text-muted-foreground mb-1">Use when:</div>
                      <ul className="text-xs space-y-1 text-muted-foreground">
                        <li>- Multiple datasets share logic</li>
                        <li>- Complex ETL requirements</li>
                        <li>- Enterprise governance</li>
                      </ul>
                    </div>
                  </CardContent>
                </Card>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="best-practices">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Info className="h-5 w-5" />
                Migration Best Practices
              </CardTitle>
              <CardDescription>
                Guidelines for converting QVD patterns to Power BI
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-4">
                  <h3 className="font-semibold flex items-center gap-2">
                    <CheckCircle2 className="h-5 w-5 text-green-600" />
                    Do This
                  </h3>
                  <div className="space-y-3">
                    <div className="p-3 bg-green-50 dark:bg-green-950/30 rounded-lg border border-green-200 dark:border-green-800">
                      <div className="font-medium text-sm">Keep transformations in Power Query</div>
                      <div className="text-xs text-muted-foreground mt-1">
                        Move field transformations from QVD load to Power Query M steps
                      </div>
                    </div>
                    <div className="p-3 bg-green-50 dark:bg-green-950/30 rounded-lg border border-green-200 dark:border-green-800">
                      <div className="font-medium text-sm">Use relationships instead of ApplyMap</div>
                      <div className="text-xs text-muted-foreground mt-1">
                        Create proper table relationships and use RELATED() or LOOKUPVALUE()
                      </div>
                    </div>
                    <div className="p-3 bg-green-50 dark:bg-green-950/30 rounded-lg border border-green-200 dark:border-green-800">
                      <div className="font-medium text-sm">Implement Date tables</div>
                      <div className="text-xs text-muted-foreground mt-1">
                        Use a dedicated Date table instead of inline date functions
                      </div>
                    </div>
                    <div className="p-3 bg-green-50 dark:bg-green-950/30 rounded-lg border border-green-200 dark:border-green-800">
                      <div className="font-medium text-sm">Stage transformations in Dataflows</div>
                      <div className="text-xs text-muted-foreground mt-1">
                        Use Dataflows for complex, reusable transformation logic
                      </div>
                    </div>
                  </div>
                </div>

                <div className="space-y-4">
                  <h3 className="font-semibold flex items-center gap-2">
                    <XCircle className="h-5 w-5 text-red-600" />
                    Avoid This
                  </h3>
                  <div className="space-y-3">
                    <div className="p-3 bg-red-50 dark:bg-red-950/30 rounded-lg border border-red-200 dark:border-red-800">
                      <div className="font-medium text-sm">Calculated columns for simple lookups</div>
                      <div className="text-xs text-muted-foreground mt-1">
                        Calculated columns consume memory; prefer relationships
                      </div>
                    </div>
                    <div className="p-3 bg-red-50 dark:bg-red-950/30 rounded-lg border border-red-200 dark:border-red-800">
                      <div className="font-medium text-sm">Row-by-row operations in DAX</div>
                      <div className="text-xs text-muted-foreground mt-1">
                        Avoid iterator functions when bulk operations are possible
                      </div>
                    </div>
                    <div className="p-3 bg-red-50 dark:bg-red-950/30 rounded-lg border border-red-200 dark:border-red-800">
                      <div className="font-medium text-sm">Duplicating transformation logic</div>
                      <div className="text-xs text-muted-foreground mt-1">
                        Centralize transformations in one location (Dataflow or PQ)
                      </div>
                    </div>
                    <div className="p-3 bg-red-50 dark:bg-red-950/30 rounded-lg border border-red-200 dark:border-red-800">
                      <div className="font-medium text-sm">Wide tables with many columns</div>
                      <div className="text-xs text-muted-foreground mt-1">
                        Normalize data into star schema for better compression
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div className="mt-6 p-4 bg-muted rounded-lg">
                <h4 className="font-semibold flex items-center gap-2 mb-3">
                  <ArrowRight className="h-5 w-5" />
                  Pattern Conversion Quick Reference
                </h4>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <div className="flex items-center gap-2 text-sm">
                      <span className="font-mono text-blue-600">Resident Load</span>
                      <ArrowRight className="h-3 w-3" />
                      <span className="font-mono text-green-600">Reference Query</span>
                    </div>
                    <div className="flex items-center gap-2 text-sm">
                      <span className="font-mono text-blue-600">ApplyMap</span>
                      <ArrowRight className="h-3 w-3" />
                      <span className="font-mono text-green-600">RELATED() / Merge</span>
                    </div>
                    <div className="flex items-center gap-2 text-sm">
                      <span className="font-mono text-blue-600">Concatenate</span>
                      <ArrowRight className="h-3 w-3" />
                      <span className="font-mono text-green-600">Append Queries</span>
                    </div>
                  </div>
                  <div className="space-y-2">
                    <div className="flex items-center gap-2 text-sm">
                      <span className="font-mono text-blue-600">Join</span>
                      <ArrowRight className="h-3 w-3" />
                      <span className="font-mono text-green-600">Merge Queries</span>
                    </div>
                    <div className="flex items-center gap-2 text-sm">
                      <span className="font-mono text-blue-600">WHERE Exists</span>
                      <ArrowRight className="h-3 w-3" />
                      <span className="font-mono text-green-600">Inner Join</span>
                    </div>
                    <div className="flex items-center gap-2 text-sm">
                      <span className="font-mono text-blue-600">Preceding Load</span>
                      <ArrowRight className="h-3 w-3" />
                      <span className="font-mono text-green-600">Staged PQ Steps</span>
                    </div>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
