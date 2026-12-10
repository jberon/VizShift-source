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
import type {
  CircularReferenceAnalysis,
  ResolutionStrategy as SharedResolutionStrategy,
} from "@shared/analytics";
import {
  RefreshCcw,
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
  Zap,
  CircleOff,
  Network,
  GitBranch,
  AlertCircle,
  Shield,
  Wrench,
  FileText
} from "lucide-react";

interface TableRelationship {
  from: string;
  to: string;
  key: string;
}

interface Cycle {
  tables: string[];
  keys: string[];
  severity: "low" | "medium" | "high" | "critical";
  description: string;
}

type AnalysisResult = Omit<CircularReferenceAnalysis, "resolutionStrategies"> & {
  resolutionStrategies: ResolutionStrategy[];
};

type ResolutionStrategy = Omit<SharedResolutionStrategy, "type"> & {
  type: SharedResolutionStrategy["type"] | "break";
};

const exampleScenarios = [
  {
    name: "Simple Triangle Loop",
    script: `Orders:
LOAD OrderID, CustomerID, ProductID FROM Orders.qvd;

Customers:
LOAD CustomerID, RegionID FROM Customers.qvd;

Regions:
LOAD RegionID, OrderID FROM Regions.qvd;`,
    description: "Classic circular reference: Orders → Customers → Regions → Orders"
  },
  {
    name: "Self-Referencing Table",
    script: `Employees:
LOAD EmployeeID, ManagerID, DepartmentID FROM Employees.qvd;

Departments:
LOAD DepartmentID, EmployeeID FROM Departments.qvd;`,
    description: "Department references employee who manages the department"
  },
  {
    name: "Complex Multi-Table Loop",
    script: `Sales:
LOAD SalesID, CustomerID FROM Sales.qvd;

Customers:
LOAD CustomerID, TerritoryID FROM Customers.qvd;

Territories:
LOAD TerritoryID, SalesRepID FROM Territories.qvd;

SalesReps:
LOAD SalesRepID, SalesID FROM SalesReps.qvd;`,
    description: "Four-table loop creating ambiguous aggregation paths"
  },
  {
    name: "Date Table Circular Reference",
    script: `Transactions:
LOAD TransactionID, DateKey, AccountID FROM Transactions.qvd;

Calendar:
LOAD DateKey, FiscalPeriodID FROM Calendar.qvd;

FiscalPeriods:
LOAD FiscalPeriodID, TransactionID FROM FiscalPeriods.qvd;`,
    description: "Date dimension creating unintended circular path"
  }
];

const resolutionTemplates: ResolutionStrategy[] = [
  {
    type: "qualify",
    title: "QUALIFY Statement",
    description: "Use QUALIFY to make field names unique per table, breaking automatic associations",
    example: `QUALIFY *;
// Load tables here
UNQUALIFY *;`,
    affectedTables: []
  },
  {
    type: "composite",
    title: "Composite Key",
    description: "Create a composite key combining multiple fields to create unique relationships",
    example: `LOAD *,
  TableName & '|' & KeyField AS CompositeKey
FROM Table.qvd;`,
    affectedTables: []
  },
  {
    type: "restructure",
    title: "Model Restructure",
    description: "Redesign the data model to eliminate circular paths, often using a star schema",
    example: `// Create fact table with foreign keys
// Create dimension tables without cross-references
// Use link tables where needed`,
    affectedTables: []
  },
  {
    type: "break",
    title: "Break Loop with Renamed Key",
    description: "Rename one of the keys in the loop to prevent automatic association",
    example: `LOAD *,
  OriginalKey AS OriginalKey_NoLink
FROM Table.qvd;
// Drop the original field after renaming`,
    affectedTables: []
  }
];


function CycleGraph({ cycle }: { cycle: Cycle }) {
  const tables = cycle.tables.slice(0, -1);
  const angleStep = (2 * Math.PI) / tables.length;
  const radius = 80;
  const centerX = 120;
  const centerY = 100;
  
  const positions = tables.map((_, i) => ({
    x: centerX + radius * Math.cos(angleStep * i - Math.PI / 2),
    y: centerY + radius * Math.sin(angleStep * i - Math.PI / 2)
  }));
  
  return (
    <svg width="240" height="200" className="mx-auto">
      {positions.map((pos, i) => {
        const nextPos = positions[(i + 1) % positions.length];
        return (
          <g key={`arrow-${i}`}>
            <line
              x1={pos.x}
              y1={pos.y}
              x2={nextPos.x}
              y2={nextPos.y}
              stroke="rgb(139, 92, 246)"
              strokeWidth="2"
              markerEnd="url(#arrowhead)"
            />
            <text
              x={(pos.x + nextPos.x) / 2}
              y={(pos.y + nextPos.y) / 2 - 5}
              textAnchor="middle"
              className="fill-muted-foreground text-[10px]"
            >
              {cycle.keys[i] || ''}
            </text>
          </g>
        );
      })}
      
      <defs>
        <marker
          id="arrowhead"
          markerWidth="10"
          markerHeight="7"
          refX="9"
          refY="3.5"
          orient="auto"
        >
          <polygon points="0 0, 10 3.5, 0 7" fill="rgb(139, 92, 246)" />
        </marker>
      </defs>
      
      {positions.map((pos, i) => (
        <g key={`node-${i}`}>
          <circle
            cx={pos.x}
            cy={pos.y}
            r="25"
            className="fill-violet-500/20 stroke-violet-500"
            strokeWidth="2"
          />
          <text
            x={pos.x}
            y={pos.y}
            textAnchor="middle"
            dominantBaseline="middle"
            className="fill-violet-500 text-xs font-medium"
          >
            {tables[i].length > 8 ? tables[i].slice(0, 6) + '..' : tables[i]}
          </text>
        </g>
      ))}
    </svg>
  );
}

export default function CircularReferenceAnalyzer() {
  const { toast } = useToast();
  const [script, setScript] = useState("");
  const [analysisResult, setAnalysisResult] = useState<AnalysisResult | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [activeTab, setActiveTab] = useState("cycles");

  const analyzeMutation = useMutation<AnalysisResult, Error, string>({
    mutationFn: async (s: string) => {
      const res = await apiRequest("POST", "/api/analytics/circular-references", { script: s });
      return res.json() as Promise<AnalysisResult>;
    },
    onSuccess: (result) => {
      setAnalysisResult(result);
      setActiveTab("cycles");
      if (result.cycles.length > 0) {
        toast({
          title: "Circular References Detected",
          description: `Found ${result.cycles.length} circular reference(s) in your data model`,
          variant: "destructive",
        });
      } else if ((result.diagnostics?.length ?? 0) > 0 || result.truncated) {
        toast({
          title: "Manual Review Required",
          description: "The script contains unsupported or ambiguous model semantics; a clean result cannot be asserted.",
          variant: "destructive",
        });
      } else {
        toast({
          title: "No Circular References",
          description: "Your data model appears to be free of circular references",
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
    if (!script.trim()) {
      toast({
        title: "No script entered",
        description: "Please enter a Qlik load script or table relationship definitions",
        variant: "destructive",
      });
      return;
    }
    analyzeMutation.mutate(script);
  };

  const loadExample = (example: typeof exampleScenarios[0]) => {
    setScript(example.script);
    setAnalysisResult(null);
    toast({
      title: "Example loaded",
      description: example.name
    });
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    toast({
      title: "Copied to clipboard",
      description: "Code copied successfully"
    });
  };

  const exportReport = () => {
    if (!analysisResult) return;
    
    let report = "CIRCULAR REFERENCE ANALYSIS REPORT\n";
    report += "=".repeat(50) + "\n\n";
    report += `Total Tables: ${analysisResult.totalTables}\n`;
    report += `Total Relationships: ${analysisResult.totalRelationships}\n`;
    report += `Circular References Found: ${analysisResult.cycles.length}\n\n`;
    
    if (analysisResult.cycles.length > 0) {
      report += "DETECTED CYCLES\n";
      report += "-".repeat(30) + "\n";
      analysisResult.cycles.forEach((cycle, i) => {
        report += `\n${i + 1}. ${cycle.tables.join(' → ')}\n`;
        report += `   Severity: ${cycle.severity.toUpperCase()}\n`;
        report += `   Keys: ${cycle.keys.join(', ')}\n`;
        report += `   ${cycle.description}\n`;
      });
      
      report += "\n\nRESOLUTION STRATEGIES\n";
      report += "-".repeat(30) + "\n";
      analysisResult.resolutionStrategies.forEach((strategy, i) => {
        report += `\n${i + 1}. ${strategy.title}\n`;
        report += `   Type: ${strategy.type}\n`;
        report += `   ${strategy.description}\n`;
        report += `   Example:\n${strategy.example.split('\n').map(l => '   ' + l).join('\n')}\n`;
      });
    }
    
    report += "\n\n" + "=".repeat(50);
    report += "\nGenerated by Qlik-to-Power BI Migration Tool";
    
    const blob = new Blob([report], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "circular_reference_report.txt";
    a.click();
    URL.revokeObjectURL(url);
  };

  const getSeverityColor = (severity: Cycle["severity"]) => {
    switch (severity) {
      case "critical": return "bg-red-500/10 text-red-500 border-red-500/30";
      case "high": return "bg-orange-500/10 text-orange-500 border-orange-500/30";
      case "medium": return "bg-yellow-500/10 text-yellow-500 border-yellow-500/30";
      default: return "bg-blue-500/10 text-blue-500 border-blue-500/30";
    }
  };

  return (
    <div className="container mx-auto p-6 max-w-7xl">
      <div className="mb-8">
        <div className="flex items-center gap-3 mb-2">
          <RefreshCcw className="h-8 w-8 text-violet-500" />
          <h1 className="text-3xl font-bold" data-testid="text-page-title">Circular Reference Analyzer</h1>
          <Badge className="bg-violet-500/10 text-violet-500 border-violet-500/30">Qlik Data Model</Badge>
        </div>
        <p className="text-muted-foreground text-lg">
          Detect and resolve circular references in Qlik associative data models for Power BI migration
        </p>
      </div>

      <Card className="mb-6 border-violet-500/20">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div>
              <CardTitle className="flex items-center gap-2">
                <BookOpen className="h-5 w-5 text-violet-500" />
                Example Scenarios
              </CardTitle>
              <CardDescription>
                Load common circular reference patterns to analyze
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
            {exampleScenarios.map((scenario, idx) => (
              <Card
                key={idx}
                className="cursor-pointer hover-elevate border-violet-500/10"
                onClick={() => loadExample(scenario)}
                data-testid={`button-example-${idx + 1}`}
              >
                <CardContent className="p-4">
                  <div className="flex items-start gap-2 mb-2">
                    <CircleOff className="h-4 w-4 text-violet-500 mt-0.5" />
                    <h4 className="font-medium text-sm">{scenario.name}</h4>
                  </div>
                  <p className="text-xs text-muted-foreground">{scenario.description}</p>
                </CardContent>
              </Card>
            ))}
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-6">
        <Card className="border-violet-500/20">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <FileText className="h-5 w-5 text-violet-500" />
              Qlik Load Script / Table Definitions
            </CardTitle>
            <CardDescription>
              Paste your Qlik load script or table relationship definitions
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Textarea
              className="font-mono text-sm h-64 resize-none mb-4"
              value={script}
              onChange={(e) => setScript(e.target.value)}
              placeholder={`Orders:
LOAD OrderID, CustomerID FROM Orders.qvd;

Customers:
LOAD CustomerID, OrderID FROM Customers.qvd;`}
              data-testid="input-load-script"
            />
            <div className="flex gap-2">
              <Button
                onClick={handleAnalyze}
                disabled={isAnalyzing || !script.trim()}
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
                    Analyze for Circular References
                  </>
                )}
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  setScript("");
                  setAnalysisResult(null);
                }}
                data-testid="button-clear"
              >
                Clear
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card className="border-violet-500/20">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Network className="h-5 w-5 text-violet-500" />
              Analysis Results
            </CardTitle>
            <CardDescription>
              Detected relationships and circular references
            </CardDescription>
          </CardHeader>
          <CardContent>
            {!analysisResult ? (
              <div className="h-64 flex items-center justify-center text-muted-foreground">
                <div className="text-center">
                  <CircleOff className="h-12 w-12 mx-auto mb-3 opacity-50" />
                  <p>Enter a load script and click Analyze</p>
                </div>
              </div>
            ) : (
              <div>
                <div className="grid grid-cols-3 gap-3 mb-4">
                  <div className="bg-violet-500/10 rounded-lg p-3 text-center">
                    <div className="text-2xl font-bold text-violet-500" data-testid="text-total-tables">
                      {analysisResult.totalTables}
                    </div>
                    <div className="text-xs text-muted-foreground">Tables</div>
                  </div>
                  <div className="bg-violet-500/10 rounded-lg p-3 text-center">
                    <div className="text-2xl font-bold text-violet-500" data-testid="text-total-relationships">
                      {analysisResult.totalRelationships}
                    </div>
                    <div className="text-xs text-muted-foreground">Relationships</div>
                  </div>
                  <div className={`rounded-lg p-3 text-center ${analysisResult.cycles.length > 0 ? 'bg-red-500/10' : (analysisResult.diagnostics?.length ?? 0) > 0 || analysisResult.truncated ? 'bg-amber-500/10' : 'bg-green-500/10'}`}>
                    <div className={`text-2xl font-bold ${analysisResult.cycles.length > 0 ? 'text-red-500' : (analysisResult.diagnostics?.length ?? 0) > 0 || analysisResult.truncated ? 'text-amber-500' : 'text-green-500'}`} data-testid="text-cycles-found">
                      {analysisResult.cycles.length}
                    </div>
                    <div className="text-xs text-muted-foreground">Cycles Found</div>
                  </div>
                </div>

                {(analysisResult.diagnostics?.length ?? 0) > 0 || analysisResult.truncated ? (
                  <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 mb-3" data-testid="circular-diagnostics-panel">
                    <div className="flex items-center gap-2 font-semibold text-amber-700 dark:text-amber-300">
                      <AlertTriangle className="h-5 w-5" />
                      Manual review required{analysisResult.truncated ? " — analysis was bounded/truncated" : ""}
                    </div>
                    <ul className="mt-2 list-disc pl-5 text-sm">
                      {analysisResult.diagnostics?.map((item, index) => (
                        <li key={`${item.code}-${index}`}>{item.message}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {analysisResult.cycles.length > 0 ? (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2 text-sm text-red-500 mb-2">
                      <AlertTriangle className="h-4 w-4" />
                      <span>Circular references detected - requires resolution</span>
                    </div>
                    {analysisResult.cycles.map((cycle, i) => (
                      <div key={i} className={`p-2 rounded border ${getSeverityColor(cycle.severity)}`} data-testid={`cycle-item-${i + 1}`}>
                        <div className="flex items-center justify-between">
                          <span className="font-mono text-sm">{cycle.tables.join(' → ')}</span>
                          <Badge variant="outline" className={getSeverityColor(cycle.severity)}>
                            {cycle.severity}
                          </Badge>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (analysisResult.diagnostics?.length ?? 0) === 0 && !analysisResult.truncated ? (
                  <div className="flex items-center gap-2 text-green-500">
                    <CheckCircle2 className="h-5 w-5" />
                    <span>No circular references detected</span>
                  </div>
                ) : null}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {analysisResult && analysisResult.cycles.length > 0 && (
        <Card className="mb-6 border-violet-500/20">
          <CardHeader>
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <Wrench className="h-5 w-5 text-violet-500" />
                  Detailed Analysis & Resolution
                </CardTitle>
                <CardDescription>
                  Visual representation and Power BI migration strategies
                </CardDescription>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={exportReport}
                className="border-violet-500/30 text-violet-500"
                data-testid="button-export-report"
              >
                <Download className="h-4 w-4 mr-2" />
                Export Report
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            <Tabs value={activeTab} onValueChange={setActiveTab}>
              <TabsList className="mb-4">
                <TabsTrigger value="cycles" data-testid="tab-cycles">
                  <CircleOff className="h-4 w-4 mr-2" />
                  Cycle Visualization
                </TabsTrigger>
                <TabsTrigger value="strategies" data-testid="tab-strategies">
                  <Lightbulb className="h-4 w-4 mr-2" />
                  Resolution Strategies
                </TabsTrigger>
                <TabsTrigger value="powerbi" data-testid="tab-powerbi">
                  <Zap className="h-4 w-4 mr-2" />
                  Power BI Solutions
                </TabsTrigger>
              </TabsList>

              <TabsContent value="cycles">
                <ScrollArea className="h-[400px]">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {analysisResult.cycles.map((cycle, i) => (
                      <Card key={i} className={`${getSeverityColor(cycle.severity)} border`} data-testid={`cycle-card-${i + 1}`}>
                        <CardHeader className="pb-2">
                          <div className="flex items-center justify-between">
                            <CardTitle className="text-base">Cycle {i + 1}</CardTitle>
                            <Badge variant="outline" className={getSeverityColor(cycle.severity)}>
                              {cycle.severity}
                            </Badge>
                          </div>
                        </CardHeader>
                        <CardContent>
                          <CycleGraph cycle={cycle} />
                          <div className="mt-4 p-3 bg-background/50 rounded text-sm">
                            <p className="text-muted-foreground">{cycle.description}</p>
                            <div className="mt-2 flex flex-wrap gap-1">
                              {cycle.keys.filter(k => k).map((key, j) => (
                                <Badge key={j} variant="secondary" className="text-xs">
                                  {key}
                                </Badge>
                              ))}
                            </div>
                          </div>
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                </ScrollArea>
              </TabsContent>

              <TabsContent value="strategies">
                <ScrollArea className="h-[400px]">
                  <div className="space-y-4">
                    {analysisResult.resolutionStrategies.map((strategy, i) => (
                      <Card key={i} className="border-violet-500/10" data-testid={`strategy-card-${i + 1}`}>
                        <CardHeader className="pb-2">
                          <div className="flex items-center justify-between">
                            <CardTitle className="text-base flex items-center gap-2">
                              {strategy.type === "qualify" && <Shield className="h-4 w-4 text-violet-500" />}
                              {strategy.type === "composite" && <GitBranch className="h-4 w-4 text-violet-500" />}
                              {strategy.type === "restructure" && <Network className="h-4 w-4 text-violet-500" />}
                              {strategy.type === "break" && <CircleOff className="h-4 w-4 text-violet-500" />}
                              {strategy.title}
                            </CardTitle>
                            <Badge className="bg-violet-500/10 text-violet-500">{strategy.type}</Badge>
                          </div>
                        </CardHeader>
                        <CardContent>
                          <p className="text-sm text-muted-foreground mb-3">{strategy.description}</p>
                          <div className="relative">
                            <pre className="bg-muted p-3 rounded text-xs overflow-x-auto font-mono">
                              {strategy.example}
                            </pre>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="absolute top-2 right-2"
                              onClick={() => copyToClipboard(strategy.example)}
                              data-testid={`button-copy-strategy-${i + 1}`}
                            >
                              <Copy className="h-3 w-3" />
                            </Button>
                          </div>
                          {strategy.affectedTables.length > 0 && (
                            <div className="mt-2 flex items-center gap-2">
                              <span className="text-xs text-muted-foreground">Affected:</span>
                              {strategy.affectedTables.map((table, j) => (
                                <Badge key={j} variant="outline" className="text-xs">
                                  {table}
                                </Badge>
                              ))}
                            </div>
                          )}
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                </ScrollArea>
              </TabsContent>

              <TabsContent value="powerbi">
                <ScrollArea className="h-[400px]">
                  <div className="space-y-4">
                    <Card className="border-blue-500/20">
                      <CardHeader className="pb-2">
                        <CardTitle className="text-base flex items-center gap-2">
                          <Info className="h-4 w-4 text-blue-500" />
                          Power BI Relationship Model
                        </CardTitle>
                      </CardHeader>
                      <CardContent>
                        <p className="text-sm text-muted-foreground mb-3">
                          Unlike Qlik's automatic associative model, Power BI uses explicit relationships with defined cardinality and cross-filter direction.
                        </p>
                        <div className="bg-muted p-3 rounded text-sm space-y-2">
                          <div className="flex items-center gap-2">
                            <ArrowRight className="h-4 w-4 text-blue-500" />
                            <span>Use single-direction relationships to prevent ambiguity</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <ArrowRight className="h-4 w-4 text-blue-500" />
                            <span>Set cross-filter direction to "Single" by default</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <ArrowRight className="h-4 w-4 text-blue-500" />
                            <span>Use inactive relationships with USERELATIONSHIP() for alternate paths</span>
                          </div>
                        </div>
                      </CardContent>
                    </Card>

                    <Card className="border-green-500/20">
                      <CardHeader className="pb-2">
                        <CardTitle className="text-base flex items-center gap-2">
                          <CheckCircle2 className="h-4 w-4 text-green-500" />
                          Recommended Power BI Structure
                        </CardTitle>
                      </CardHeader>
                      <CardContent>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                          <div className="bg-muted p-3 rounded">
                            <h4 className="font-medium text-sm mb-2">Star Schema Approach</h4>
                            <pre className="text-xs font-mono">
{`// Fact Table at center
// Dimension tables connected
// No dimension-to-dimension links
// Single active path to each dim`}
                            </pre>
                          </div>
                          <div className="bg-muted p-3 rounded">
                            <h4 className="font-medium text-sm mb-2">Bridge Table Pattern</h4>
                            <pre className="text-xs font-mono">
{`// For many-to-many scenarios
// Create bridge/junction table
// Use bidirectional filter
// with security concerns noted`}
                            </pre>
                          </div>
                        </div>
                      </CardContent>
                    </Card>

                    <Card className="border-orange-500/20">
                      <CardHeader className="pb-2">
                        <CardTitle className="text-base flex items-center gap-2">
                          <AlertCircle className="h-4 w-4 text-orange-500" />
                          DAX Patterns for Circular Logic
                        </CardTitle>
                      </CardHeader>
                      <CardContent>
                        <p className="text-sm text-muted-foreground mb-3">
                          When you need to traverse multiple paths, use DAX measures instead of bidirectional relationships:
                        </p>
                        <pre className="bg-muted p-3 rounded text-xs overflow-x-auto font-mono">
{`// Using TREATAS for virtual relationships
CrossFilteredSales = 
CALCULATE(
    SUM(Sales[Amount]),
    TREATAS(
        VALUES(Dimension[Key]),
        FactTable[ForeignKey]
    )
)

// Using USERELATIONSHIP for inactive paths
AlternatePath = 
CALCULATE(
    SUM(Sales[Amount]),
    USERELATIONSHIP(
        Sales[AlternateKey],
        Dimension[Key]
    )
)`}
                        </pre>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="mt-2"
                          onClick={() => copyToClipboard(`// Using TREATAS for virtual relationships
CrossFilteredSales = 
CALCULATE(
    SUM(Sales[Amount]),
    TREATAS(
        VALUES(Dimension[Key]),
        FactTable[ForeignKey]
    )
)`)}
                          data-testid="button-copy-dax-pattern"
                        >
                          <Copy className="h-3 w-3 mr-2" />
                          Copy DAX Pattern
                        </Button>
                      </CardContent>
                    </Card>
                  </div>
                </ScrollArea>
              </TabsContent>
            </Tabs>
          </CardContent>
        </Card>
      )}

      <Card className="border-violet-500/20">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Info className="h-5 w-5 text-violet-500" />
            Understanding Circular References
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="bg-violet-500/10 p-4 rounded-lg">
              <h4 className="font-medium text-violet-500 mb-2">What Are They?</h4>
              <p className="text-sm text-muted-foreground">
                Circular references occur when table joins create a loop (A → B → C → A). In Qlik's associative model, 
                these cause ambiguous aggregation paths and incorrect calculations.
              </p>
            </div>
            <div className="bg-violet-500/10 p-4 rounded-lg">
              <h4 className="font-medium text-violet-500 mb-2">Common Causes</h4>
              <ul className="text-sm text-muted-foreground space-y-1">
                <li>• Shared key fields across multiple tables</li>
                <li>• Many-to-many relationships</li>
                <li>• Self-referencing hierarchies</li>
                <li>• Denormalized source data</li>
              </ul>
            </div>
            <div className="bg-violet-500/10 p-4 rounded-lg">
              <h4 className="font-medium text-violet-500 mb-2">Resolution Methods</h4>
              <ul className="text-sm text-muted-foreground space-y-1">
                <li>• QUALIFY/UNQUALIFY statements</li>
                <li>• Composite keys</li>
                <li>• Link tables</li>
                <li>• Model restructuring</li>
              </ul>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
