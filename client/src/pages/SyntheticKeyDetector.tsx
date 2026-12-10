import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useToast } from "@/hooks/use-toast";
import {
  Key,
  ArrowRight,
  Copy,
  Download,
  Play,
  AlertTriangle,
  CheckCircle2,
  Info,
  Lightbulb,
  BookOpen,
  RefreshCw,
  Database,
  Link2,
  Table2,
  AlertCircle,
  Layers,
  FileJson,
  FileSpreadsheet,
  GitBranch,
  Star
} from "lucide-react";
import { csvField } from "@shared/csv";
import type { SyntheticKeyAnalysis as DetectionResult } from "@shared/analytics";

const exampleScripts = [
  {
    name: "Basic Synthetic Key",
    script: `Sales:
LOAD
  OrderID,
  CustomerID,
  ProductID,
  OrderDate,
  Amount
FROM [Sales.qvd] (qvd);

Customers:
LOAD
  CustomerID,
  CustomerName,
  OrderDate,
  Region
FROM [Customers.qvd] (qvd);`,
    description: "CustomerID and OrderDate shared between tables"
  },
  {
    name: "Multiple Synthetic Keys",
    script: `Orders:
LOAD
  OrderID,
  CustomerID,
  ProductID,
  ShipDate,
  Region
FROM [Orders.qvd] (qvd);

Products:
LOAD
  ProductID,
  ProductName,
  Region,
  Category
FROM [Products.qvd] (qvd);

Shipments:
LOAD
  ShipmentID,
  OrderID,
  ShipDate,
  Region,
  Carrier
FROM [Shipments.qvd] (qvd);`,
    description: "Multiple tables share Region and other fields"
  },
  {
    name: "Complex Data Model",
    script: `FactSales:
LOAD
  TransactionID,
  CustomerKey,
  ProductKey,
  DateKey,
  StoreKey,
  Amount,
  Quantity
FROM [FactSales.qvd] (qvd);

DimCustomer:
LOAD
  CustomerKey,
  CustomerName,
  DateKey,
  StoreKey,
  Segment
FROM [DimCustomer.qvd] (qvd);

DimProduct:
LOAD
  ProductKey,
  ProductName,
  DateKey,
  Category
FROM [DimProduct.qvd] (qvd);

DimDate:
LOAD
  DateKey,
  Date,
  Month,
  Year,
  Quarter
FROM [DimDate.qvd] (qvd);`,
    description: "Dimension tables with overlapping keys"
  }
];

const syntheticKeyPatterns = [
  {
    pattern: "Multiple shared fields",
    description: "Two tables share more than one common field name",
    example: "Table A (CustomerID, OrderDate, Amount) + Table B (CustomerID, OrderDate, Name)",
    severity: "critical" as const,
    solution: "Create explicit composite key: CustomerID & '-' & OrderDate as CompositeKey"
  },
  {
    pattern: "Dimension overlap",
    description: "Multiple dimension tables share key fields",
    example: "DimCustomer and DimProduct both have DateKey and RegionKey",
    severity: "warning" as const,
    solution: "Use role-playing dimensions or rename keys with table prefix"
  },
  {
    pattern: "Fact table fan-out",
    description: "Fact table connects to multiple tables through same fields",
    example: "FactSales shares (DateKey, StoreKey) with both DimStore and DimDate",
    severity: "critical" as const,
    solution: "Restructure to proper star schema with single relationship per dimension"
  },
  {
    pattern: "Circular references",
    description: "Tables form a loop through shared fields",
    example: "A->B->C->A through shared composite fields",
    severity: "critical" as const,
    solution: "Break circular reference with link tables or qualify field names"
  }
];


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

export default function SyntheticKeyDetector() {
  const { toast } = useToast();
  const [qlikScript, setQlikScript] = useState("");
  const [detectionResult, setDetectionResult] = useState<DetectionResult | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [activeTab, setActiveTab] = useState("issues");

  const analyzeMutation = useMutation<DetectionResult, Error, string>({
    mutationFn: async (s: string) => {
      const res = await apiRequest("POST", "/api/analytics/synthetic-keys", { script: s });
      return res.json() as Promise<DetectionResult>;
    },
    onSuccess: (result) => {
      setDetectionResult(result);
      setActiveTab("issues");
      if (result.issues.length > 0) {
        toast({
          title: `${result.issues.length} Synthetic Key${result.issues.length > 1 ? "s" : ""} Detected`,
          description: `Found ${result.summary.criticalCount} critical, ${result.summary.warningCount} warning issues`,
          variant: result.summary.criticalCount > 0 ? "destructive" : "default",
        });
      } else if ((result.diagnostics?.length ?? 0) > 0 || result.truncated) {
        toast({
          title: "Manual Review Required",
          description: "Unsupported or ambiguous script semantics prevent a clean synthetic-key result.",
          variant: "destructive",
        });
      } else if (result.tables.length > 0) {
        toast({
          title: "Analysis Complete",
          description: `Analyzed ${result.tables.length} tables - no synthetic keys detected`,
        });
      }
    },
    onError: (err) => {
      toast({
        title: "Analysis failed",
        description: err.message,
        variant: "destructive",
      });
    },
  });
  const isAnalyzingMut = analyzeMutation.isPending || isAnalyzing;
  void isAnalyzingMut;

  const handleAnalyze = () => {
    if (!qlikScript.trim()) {
      toast({
        title: "No script entered",
        description: "Please enter a Qlik load script or table definitions to analyze",
        variant: "destructive"
      });
      return;
    }
    analyzeMutation.mutate(qlikScript);
  };

  const loadExample = (example: typeof exampleScripts[0]) => {
    setQlikScript(example.script);
    setDetectionResult(null);
    toast({
      title: "Example loaded",
      description: example.name
    });
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    toast({
      title: "Copied to clipboard",
      description: "Resolution copied successfully"
    });
  };

  const exportAsJson = () => {
    if (!detectionResult) return;
    const blob = new Blob([JSON.stringify(detectionResult, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "synthetic_key_analysis.json";
    a.click();
    URL.revokeObjectURL(url);
    toast({
      title: "Exported",
      description: "Analysis exported as JSON"
    });
  };

  const exportAsCsv = () => {
    if (!detectionResult) return;
    
    const headers = ["Synthetic Key", "Table 1", "Table 2", "Shared Fields", "Severity", "Impact", "Resolution"];
    const rows = detectionResult.issues.map(issue => [
      issue.syntheticKeyName,
      issue.tables[0],
      issue.tables[1],
      issue.sharedFields.join("; "),
      issue.severity.toUpperCase(),
      issue.impact,
      issue.resolution
    ]);
    
    const csv = [headers.join(","), ...rows.map(r => r.map(csvField).join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "synthetic_key_analysis.csv";
    a.click();
    URL.revokeObjectURL(url);
    toast({
      title: "Exported",
      description: "Analysis exported as CSV"
    });
  };

  return (
    <div className="container mx-auto p-6 max-w-7xl">
      <div className="mb-8">
        <div className="flex items-center gap-3 mb-2">
          <Key className="h-8 w-8 text-violet-500" />
          <h1 className="text-3xl font-bold" data-testid="text-page-title">Synthetic Key Detector</h1>
          <Badge className="bg-violet-500/10 text-violet-600 dark:text-violet-400 border-violet-500/30">Qlik Analysis</Badge>
        </div>
        <p className="text-muted-foreground text-lg">
          Detect and resolve synthetic keys in Qlik data models for successful Power BI migration
        </p>
      </div>

      <Card className="mb-6 border-violet-500/20">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div>
              <CardTitle className="flex items-center gap-2">
                <BookOpen className="h-5 w-5 text-violet-500" />
                Synthetic Key Patterns
              </CardTitle>
              <CardDescription>
                Common patterns that create synthetic keys in Qlik data models
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <ScrollArea className="h-48">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {syntheticKeyPatterns.map((pattern, idx) => (
                <div
                  key={idx}
                  className={`text-sm p-3 rounded border ${getSeverityColor(pattern.severity)}`}
                  data-testid={`pattern-card-${idx + 1}`}
                >
                  <div className="flex items-center gap-2 mb-2">
                    {getSeverityIcon(pattern.severity)}
                    <span className="font-medium">{pattern.pattern}</span>
                    <Badge variant="outline" className="text-xs capitalize">{pattern.severity}</Badge>
                  </div>
                  <p className="text-muted-foreground text-xs mb-2">{pattern.description}</p>
                  <div className="font-mono text-xs bg-background/50 p-2 rounded mb-2">
                    {pattern.example}
                  </div>
                  <div className="flex items-start gap-1.5 text-xs">
                    <Lightbulb className="h-3.5 w-3.5 mt-0.5 text-amber-500 shrink-0" />
                    <span>{pattern.solution}</span>
                  </div>
                </div>
              ))}
            </div>
          </ScrollArea>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-6">
        <Card className="border-violet-500/20">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Database className="h-5 w-5 text-violet-500" />
              Qlik Load Script / Table Definitions
            </CardTitle>
            <CardDescription>
              Paste your Qlik load script to analyze for synthetic keys
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Textarea
              className="font-mono text-sm h-56 resize-none mb-4"
              value={qlikScript}
              onChange={(e) => setQlikScript(e.target.value)}
              placeholder={`Sales:
LOAD
  OrderID,
  CustomerID,
  ProductID,
  OrderDate,
  Amount
FROM [Sales.qvd] (qvd);

Customers:
LOAD
  CustomerID,
  CustomerName,
  OrderDate,
  Region
FROM [Customers.qvd] (qvd);`}
              data-testid="input-qlik-script"
            />
            <div className="flex gap-2 mb-4">
              <Button
                onClick={handleAnalyze}
                disabled={isAnalyzing || !qlikScript.trim()}
                className="flex-1 bg-violet-600 hover:bg-violet-700"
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
                    Detect Synthetic Keys
                  </>
                )}
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  setQlikScript("");
                  setDetectionResult(null);
                }}
                data-testid="button-clear"
              >
                Clear
              </Button>
            </div>
            
            <div>
              <h4 className="text-sm font-medium mb-2 flex items-center gap-2">
                <Star className="h-4 w-4 text-violet-500" />
                Example Scripts
              </h4>
              <div className="grid gap-2">
                {exampleScripts.map((example, idx) => (
                  <Button
                    key={idx}
                    variant="outline"
                    size="sm"
                    className="justify-start h-auto py-2 hover:border-violet-500/50"
                    onClick={() => loadExample(example)}
                    data-testid={`button-example-${idx + 1}`}
                  >
                    <div className="text-left">
                      <div className="font-medium">{example.name}</div>
                      <div className="text-xs text-muted-foreground">{example.description}</div>
                    </div>
                  </Button>
                ))}
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="border-violet-500/20">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Table2 className="h-5 w-5 text-violet-500" />
              Analysis Results
            </CardTitle>
            <CardDescription>
              {detectionResult
                ? `${detectionResult.summary.totalTables} tables analyzed, ${detectionResult.summary.totalSyntheticKeys} synthetic keys found`
                : "Analyze a script to see results"}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {detectionResult ? (
              <>
                {(detectionResult.diagnostics?.length ?? 0) > 0 || detectionResult.truncated ? (
                  <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 mb-4" data-testid="synthetic-diagnostics-panel">
                    <div className="flex items-center gap-2 font-semibold text-amber-700 dark:text-amber-300">
                      <AlertTriangle className="h-5 w-5" />
                      Manual review required{detectionResult.truncated ? " — analysis was bounded/truncated" : ""}
                    </div>
                    <ul className="mt-2 list-disc pl-5 text-sm">
                      {detectionResult.diagnostics?.map((item, index) => (
                        <li key={`${item.code}-${index}`}>{item.message}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                <div className="grid grid-cols-4 gap-2 mb-4">
                  <div className="text-center p-2 bg-violet-500/10 rounded border border-violet-500/20">
                    <div className="text-2xl font-bold text-violet-600 dark:text-violet-400" data-testid="stat-total-tables">
                      {detectionResult.summary.totalTables}
                    </div>
                    <div className="text-xs text-muted-foreground">Tables</div>
                  </div>
                  <div className="text-center p-2 bg-red-500/10 rounded border border-red-500/20">
                    <div className="text-2xl font-bold text-red-600 dark:text-red-400" data-testid="stat-critical">
                      {detectionResult.summary.criticalCount}
                    </div>
                    <div className="text-xs text-muted-foreground">Critical</div>
                  </div>
                  <div className="text-center p-2 bg-amber-500/10 rounded border border-amber-500/20">
                    <div className="text-2xl font-bold text-amber-600 dark:text-amber-400" data-testid="stat-warning">
                      {detectionResult.summary.warningCount}
                    </div>
                    <div className="text-xs text-muted-foreground">Warning</div>
                  </div>
                  <div className="text-center p-2 bg-blue-500/10 rounded border border-blue-500/20">
                    <div className="text-2xl font-bold text-blue-600 dark:text-blue-400" data-testid="stat-info">
                      {detectionResult.summary.infoCount}
                    </div>
                    <div className="text-xs text-muted-foreground">Info</div>
                  </div>
                </div>

                <div className="flex gap-2 mb-4">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={exportAsJson}
                    data-testid="button-export-json"
                  >
                    <FileJson className="h-4 w-4 mr-1" />
                    Export JSON
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={exportAsCsv}
                    data-testid="button-export-csv"
                  >
                    <FileSpreadsheet className="h-4 w-4 mr-1" />
                    Export CSV
                  </Button>
                </div>

                <Tabs value={activeTab} onValueChange={setActiveTab}>
                  <TabsList className="grid w-full grid-cols-3">
                    <TabsTrigger value="issues" data-testid="tab-issues">
                      Issues ({detectionResult.issues.length})
                    </TabsTrigger>
                    <TabsTrigger value="tables" data-testid="tab-tables">
                      Tables ({detectionResult.tables.length})
                    </TabsTrigger>
                    <TabsTrigger value="visual" data-testid="tab-visual">
                      Visual
                    </TabsTrigger>
                  </TabsList>
                  
                  <TabsContent value="issues" className="mt-4">
                    <ScrollArea className="h-64">
                      {detectionResult.issues.length === 0 &&
                      (detectionResult.diagnostics?.length ?? 0) === 0 &&
                      !detectionResult.truncated ? (
                        <div className="flex flex-col items-center justify-center h-32 text-center">
                          <CheckCircle2 className="h-8 w-8 text-green-500 mb-2" />
                          <p className="text-sm font-medium">No Synthetic Keys Detected</p>
                          <p className="text-xs text-muted-foreground">Your data model is clean</p>
                        </div>
                      ) : detectionResult.issues.length === 0 ? (
                        <div className="flex flex-col items-center justify-center h-32 text-center text-amber-700 dark:text-amber-300">
                          <AlertTriangle className="h-8 w-8 mb-2" />
                          <p className="text-sm font-medium">Clean result not asserted</p>
                          <p className="text-xs">Resolve the manual-review findings above and analyze again.</p>
                        </div>
                      ) : (
                        <div className="space-y-3">
                          {detectionResult.issues.map((issue) => (
                            <div
                              key={issue.id}
                              className={`p-3 rounded-lg border ${getSeverityColor(issue.severity)}`}
                              data-testid={`issue-card-${issue.id}`}
                            >
                              <div className="flex items-center justify-between mb-2">
                                <div className="flex items-center gap-2">
                                  {getSeverityIcon(issue.severity)}
                                  <span className="font-mono font-medium">{issue.syntheticKeyName}</span>
                                  <Badge variant="outline" className="text-xs capitalize">{issue.severity}</Badge>
                                </div>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => copyToClipboard(issue.resolution)}
                                  data-testid={`button-copy-resolution-${issue.id}`}
                                >
                                  <Copy className="h-3.5 w-3.5" />
                                </Button>
                              </div>
                              
                              <div className="flex items-center gap-2 mb-2 text-sm">
                                <Badge variant="secondary" className="bg-violet-500/10 text-violet-600 dark:text-violet-400">
                                  {issue.tables[0]}
                                </Badge>
                                <Link2 className="h-4 w-4 text-muted-foreground" />
                                <Badge variant="secondary" className="bg-violet-500/10 text-violet-600 dark:text-violet-400">
                                  {issue.tables[1]}
                                </Badge>
                              </div>
                              
                              <div className="text-xs mb-2">
                                <span className="text-muted-foreground">Shared Fields: </span>
                                <span className="font-mono">{issue.sharedFields.join(", ")}</span>
                              </div>
                              
                              <div className="text-xs text-muted-foreground mb-2">
                                <strong>Impact:</strong> {issue.impact}
                              </div>
                              
                              <div className="text-xs bg-background/50 p-2 rounded mb-2">
                                <div className="flex items-start gap-1.5">
                                  <Lightbulb className="h-3.5 w-3.5 mt-0.5 text-amber-500 shrink-0" />
                                  <div>
                                    <strong>Qlik Resolution:</strong> {issue.resolution}
                                  </div>
                                </div>
                              </div>
                              
                              <div className="text-xs bg-blue-500/5 p-2 rounded border border-blue-500/20">
                                <div className="flex items-start gap-1.5">
                                  <GitBranch className="h-3.5 w-3.5 mt-0.5 text-blue-500 shrink-0" />
                                  <div>
                                    <strong>Power BI Star Schema:</strong> {issue.starSchemaRecommendation}
                                  </div>
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </ScrollArea>
                  </TabsContent>
                  
                  <TabsContent value="tables" className="mt-4">
                    <ScrollArea className="h-64">
                      <div className="space-y-3">
                        {detectionResult.tables.map((table, idx) => (
                          <div
                            key={idx}
                            className="p-3 rounded-lg border bg-card"
                            data-testid={`table-card-${table.name}`}
                          >
                            <div className="flex items-center gap-2 mb-2">
                              <Table2 className="h-4 w-4 text-violet-500" />
                              <span className="font-medium">{table.name}</span>
                              <Badge variant="secondary" className="text-xs">
                                {table.fields.length} fields
                              </Badge>
                            </div>
                            <div className="flex flex-wrap gap-1">
                              {table.fields.map((field, fidx) => {
                                const isShared = detectionResult.issues.some(issue =>
                                  issue.tables.includes(table.name) &&
                                  issue.sharedFields.some(sf => sf.toLowerCase() === field.toLowerCase())
                                );
                                return (
                                  <Badge
                                    key={fidx}
                                    variant="outline"
                                    className={`text-xs font-mono ${isShared ? 'border-amber-500 text-amber-600 dark:text-amber-400 bg-amber-500/10' : ''}`}
                                  >
                                    {field}
                                    {isShared && <AlertTriangle className="h-3 w-3 ml-1" />}
                                  </Badge>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    </ScrollArea>
                  </TabsContent>
                  
                  <TabsContent value="visual" className="mt-4">
                    <ScrollArea className="h-64">
                      <div className="flex flex-col items-center py-4">
                        {detectionResult.tables.length > 0 ? (
                          <div className="relative w-full">
                            <div className="flex flex-wrap justify-center gap-4">
                              {detectionResult.tables.map((table, idx) => {
                                const hasIssue = detectionResult.issues.some(i => i.tables.includes(table.name));
                                return (
                                  <div
                                    key={idx}
                                    className={`p-3 rounded-lg border-2 bg-card min-w-[140px] text-center ${
                                      hasIssue ? 'border-amber-500' : 'border-violet-500/30'
                                    }`}
                                    data-testid={`visual-table-${table.name}`}
                                  >
                                    <Database className={`h-6 w-6 mx-auto mb-1 ${hasIssue ? 'text-amber-500' : 'text-violet-500'}`} />
                                    <div className="font-medium text-sm">{table.name}</div>
                                    <div className="text-xs text-muted-foreground">{table.fields.length} fields</div>
                                    {hasIssue && (
                                      <Badge variant="outline" className="mt-1 text-xs border-amber-500 text-amber-600">
                                        Synthetic Key
                                      </Badge>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                            
                            {detectionResult.issues.length > 0 && (
                              <div className="mt-6 p-4 bg-amber-500/10 rounded-lg border border-amber-500/30">
                                <div className="flex items-center gap-2 mb-2">
                                  <AlertTriangle className="h-5 w-5 text-amber-500" />
                                  <span className="font-medium">Synthetic Key Connections</span>
                                </div>
                                <div className="space-y-2">
                                  {detectionResult.issues.map((issue) => (
                                    <div key={issue.id} className="flex items-center gap-2 text-sm">
                                      <Badge variant="secondary">{issue.tables[0]}</Badge>
                                      <ArrowRight className="h-4 w-4" />
                                      <span className="font-mono text-amber-600">{issue.syntheticKeyName}</span>
                                      <ArrowRight className="h-4 w-4" />
                                      <Badge variant="secondary">{issue.tables[1]}</Badge>
                                      <span className="text-xs text-muted-foreground">
                                        ({issue.sharedFields.join(", ")})
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="text-center text-muted-foreground py-8">
                            <Layers className="h-12 w-12 mx-auto mb-2 opacity-50" />
                            <p>No tables to visualize</p>
                          </div>
                        )}
                      </div>
                    </ScrollArea>
                  </TabsContent>
                </Tabs>
              </>
            ) : (
              <div className="flex flex-col items-center justify-center h-64 text-center">
                <Key className="h-12 w-12 text-violet-500/50 mb-3" />
                <p className="text-muted-foreground">
                  Paste a Qlik load script and click "Detect Synthetic Keys" to analyze
                </p>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Card className="border-violet-500/20">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Lightbulb className="h-5 w-5 text-violet-500" />
            Understanding Synthetic Keys
          </CardTitle>
          <CardDescription>
            What synthetic keys are and why they matter for your migration
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div>
              <h4 className="font-medium mb-2 flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-amber-500" />
                What are Synthetic Keys?
              </h4>
              <ul className="text-sm text-muted-foreground space-y-2">
                <li className="flex items-start gap-2">
                  <span className="text-violet-500 mt-1">•</span>
                  <span>Created when multiple tables share more than one common field</span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="text-violet-500 mt-1">•</span>
                  <span>Named like <code className="bg-muted px-1 rounded">$Syn 1</code>, <code className="bg-muted px-1 rounded">$Syn 2</code> in Qlik data models</span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="text-violet-500 mt-1">•</span>
                  <span>Qlik automatically creates them to manage complex relationships</span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="text-violet-500 mt-1">•</span>
                  <span>Often indicate data model design issues that need attention</span>
                </li>
              </ul>
            </div>
            
            <div>
              <h4 className="font-medium mb-2 flex items-center gap-2">
                <AlertCircle className="h-4 w-4 text-red-500" />
                Why They're Problematic
              </h4>
              <ul className="text-sm text-muted-foreground space-y-2">
                <li className="flex items-start gap-2">
                  <span className="text-red-500 mt-1">•</span>
                  <span><strong>Performance:</strong> Slow down calculations and increase memory usage</span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="text-red-500 mt-1">•</span>
                  <span><strong>Accuracy:</strong> Can cause unexpected aggregation results</span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="text-red-500 mt-1">•</span>
                  <span><strong>Migration:</strong> Power BI doesn't support synthetic keys - must be resolved</span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="text-red-500 mt-1">•</span>
                  <span><strong>Maintenance:</strong> Make data models harder to understand and debug</span>
                </li>
              </ul>
            </div>
            
            <div>
              <h4 className="font-medium mb-2 flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-green-500" />
                Qlik Resolution Strategies
              </h4>
              <ul className="text-sm text-muted-foreground space-y-2">
                <li className="flex items-start gap-2">
                  <span className="text-green-500 mt-1">1.</span>
                  <span><strong>Composite Keys:</strong> Concatenate shared fields into a single key</span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="text-green-500 mt-1">2.</span>
                  <span><strong>Qualify:</strong> Use QUALIFY statement to prefix field names</span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="text-green-500 mt-1">3.</span>
                  <span><strong>Rename:</strong> Give unique names to shared fields in one table</span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="text-green-500 mt-1">4.</span>
                  <span><strong>Link Tables:</strong> Create explicit link/bridge tables</span>
                </li>
              </ul>
            </div>
            
            <div>
              <h4 className="font-medium mb-2 flex items-center gap-2">
                <GitBranch className="h-4 w-4 text-blue-500" />
                Power BI Star Schema Approach
              </h4>
              <ul className="text-sm text-muted-foreground space-y-2">
                <li className="flex items-start gap-2">
                  <span className="text-blue-500 mt-1">1.</span>
                  <span><strong>Single Relationships:</strong> Each table pair has one relationship</span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="text-blue-500 mt-1">2.</span>
                  <span><strong>Dimension Tables:</strong> Use surrogate keys instead of natural keys</span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="text-blue-500 mt-1">3.</span>
                  <span><strong>Bridge Tables:</strong> Handle many-to-many with intermediate tables</span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="text-blue-500 mt-1">4.</span>
                  <span><strong>Role-Playing:</strong> Use inactive relationships for date dimensions</span>
                </li>
              </ul>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
