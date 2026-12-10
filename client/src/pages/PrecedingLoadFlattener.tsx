import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import type { PrecedingLoadFlattening } from "@shared/analytics";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import {
  Layers,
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
  ArrowDown,
  ChevronDown,
  ChevronRight,
  Code2,
  FileCode,
  Zap
} from "lucide-react";

type OutputFormat = "powerquery" | "sql" | "dax";

interface LoadStatement {
  level: number;
  fields: string[];
  transformations: string[];
  source: string;
  rawText: string;
}

interface FlatteningResult {
  powerQuery: string;
  sql: string;
  dax: string;
  steps: { step: number; level: number; description: string; fields: string[]; transformations: string[] }[];
  warnings: string[];
  loadCount: number;
}

const precedingLoadPatterns = [
  { 
    pattern: "LOAD Field1, Field2 FROM Table", 
    description: "Basic single load from table",
    category: "Basic"
  },
  { 
    pattern: "LOAD Upper(Name) as Name\nLOAD * FROM Table", 
    description: "Simple preceding load with transformation",
    category: "Transformation"
  },
  { 
    pattern: "LOAD *, Field1+Field2 as Total\nLOAD * FROM Table", 
    description: "Calculated field in preceding load",
    category: "Calculation"
  },
  { 
    pattern: "LOAD Field1, Sum(Amount) as TotalAmt\nGROUP BY Field1\nLOAD * FROM Table", 
    description: "Aggregation in preceding load",
    category: "Aggregation"
  },
  { 
    pattern: "LOAD *, If(Amount>100,'High','Low') as Category\nLOAD * FROM Table", 
    description: "Conditional logic in preceding load",
    category: "Conditional"
  },
  { 
    pattern: "LOAD Trim(Field) as Field\nLOAD Upper(Field) as Field\nLOAD * FROM Table", 
    description: "Multiple stacked transformations",
    category: "Multi-Level"
  },
  { 
    pattern: "LOAD *, Date(Date#(DateField,'YYYYMMDD')) as FormattedDate\nLOAD * FROM Table", 
    description: "Date parsing and formatting",
    category: "Date"
  },
  { 
    pattern: "LOAD Resident TableName WHERE Condition", 
    description: "Resident load with filter",
    category: "Resident"
  }
];

const exampleScripts = [
  {
    name: "Simple Preceding Load",
    qlik: `LOAD
    Upper(CustomerName) as CustomerName,
    CustomerID,
    Region
;
LOAD
    CustomerName,
    CustomerID,
    Region
FROM [lib://DataSource/Customers.qvd] (qvd);`,
    description: "Converts customer names to uppercase"
  },
  {
    name: "Multiple Stacked Loads",
    qlik: `LOAD
    *,
    If(TotalSales > 10000, 'High', 'Low') as SalesCategory
;
LOAD
    *,
    Quantity * UnitPrice as TotalSales
;
LOAD
    OrderID,
    ProductName,
    Quantity,
    UnitPrice
FROM [lib://DataSource/Orders.qvd] (qvd);`,
    description: "Calculates total and categorizes sales"
  },
  {
    name: "Preceding with Aggregation",
    qlik: `LOAD
    CustomerID,
    Sum(Amount) as TotalAmount,
    Count(OrderID) as OrderCount
GROUP BY CustomerID
;
LOAD
    CustomerID,
    OrderID,
    Amount
FROM [lib://DataSource/Sales.qvd] (qvd);`,
    description: "Aggregates sales by customer"
  },
  {
    name: "Mixed Transformations",
    qlik: `LOAD
    *,
    Year(OrderDate) as OrderYear,
    Month(OrderDate) as OrderMonth
;
LOAD
    Trim(CustomerName) as CustomerName,
    Date(Date#(RawDate, 'YYYYMMDD')) as OrderDate,
    Amount
;
LOAD
    CustomerName,
    RawDate,
    Amount
FROM [lib://DataSource/Orders.csv] (txt, codepage is 1252, embedded labels, delimiter is ',');`,
    description: "Combines text cleanup, date parsing, and date extraction"
  }
];


export default function PrecedingLoadFlattener() {
  const { toast } = useToast();
  const [qlikScript, setQlikScript] = useState("");
  const [flatteningResult, setFlatteningResult] = useState<FlatteningResult | null>(null);
  const [activeTab, setActiveTab] = useState("output");
  const [outputFormat, setOutputFormat] = useState<OutputFormat>("powerquery");

  const flattenMutation = useMutation<PrecedingLoadFlattening, Error, string>({
    mutationFn: async (script: string) => {
      const res = await apiRequest("POST", "/api/analytics/preceding-load-flatten", { script });
      return (await res.json()) as PrecedingLoadFlattening;
    },
    onSuccess: (result) => {
      setFlatteningResult(result as unknown as FlatteningResult);
      setActiveTab("output");
    },
    onError: (err) => {
      toast({
        title: "Flattening failed",
        description: err instanceof Error ? err.message : "Unable to flatten script",
        variant: "destructive",
      });
    },
  });

  const handleFlatten = () => {
    if (!qlikScript.trim()) {
      toast({
        title: "No script entered",
        description: "Please enter a Qlik load script with preceding loads",
        variant: "destructive"
      });
      return;
    }
    flattenMutation.mutate(qlikScript);
  };

  const loadExample = (example: typeof exampleScripts[0]) => {
    setQlikScript(example.qlik);
    setFlatteningResult(null);
    toast({
      title: "Example loaded",
      description: example.name
    });
  };

  const getOutputCode = (): string => {
    if (!flatteningResult) return "";
    switch (outputFormat) {
      case "powerquery": return flatteningResult.powerQuery;
      case "sql": return flatteningResult.sql;
      case "dax": return flatteningResult.dax;
      default: return flatteningResult.powerQuery;
    }
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    toast({
      title: "Copied to clipboard",
      description: `${outputFormat.toUpperCase()} code copied successfully`
    });
  };

  const downloadCode = () => {
    if (!flatteningResult) return;
    const code = getOutputCode();
    const extensions = { powerquery: "pq", sql: "sql", dax: "dax" };
    const blob = new Blob([code], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `flattened_load.${extensions[outputFormat]}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const categories = Array.from(new Set(precedingLoadPatterns.map(p => p.category)));

  return (
    <div className="container mx-auto p-6 max-w-7xl">
      <div className="mb-8">
        <div className="flex items-center gap-3 mb-2">
          <Layers className="h-8 w-8 text-violet-500" />
          <h1 className="text-3xl font-bold" data-testid="text-page-title">Preceding Load Flattener</h1>
          <Badge variant="default" className="bg-violet-600">Qlik to Power BI</Badge>
        </div>
        <p className="text-muted-foreground text-lg">
          Flatten nested Qlik LOAD statements into single-step Power Query M, SQL, or DAX transformations
        </p>
      </div>

      <Card className="mb-6 border-violet-500/20">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div>
              <CardTitle className="flex items-center gap-2">
                <BookOpen className="h-5 w-5 text-violet-500" />
                Preceding Load Patterns
              </CardTitle>
              <CardDescription>
                Common Qlik preceding load patterns and their purposes
              </CardDescription>
            </div>
            <div className="flex gap-1 flex-wrap">
              {categories.map(cat => (
                <Badge 
                  key={cat} 
                  variant="outline" 
                  className="border-violet-500/30 text-violet-600 dark:text-violet-400"
                  data-testid={`badge-category-${cat.toLowerCase()}`}
                >
                  {cat}
                </Badge>
              ))}
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <ScrollArea className="h-40">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-2">
              {precedingLoadPatterns.map((pattern, idx) => (
                <div
                  key={idx}
                  className="text-xs p-2 bg-violet-500/10 rounded border border-violet-500/20"
                  data-testid={`pattern-row-${idx + 1}`}
                >
                  <div className="flex items-center gap-1 mb-1">
                    <Badge variant="secondary" className="text-[10px] px-1 bg-violet-500/20 text-violet-700 dark:text-violet-300">
                      {pattern.category}
                    </Badge>
                  </div>
                  <div className="font-mono text-violet-600 dark:text-violet-400 text-[10px] whitespace-pre-wrap mb-1">
                    {pattern.pattern.split('\n').slice(0, 2).join('\n')}
                    {pattern.pattern.split('\n').length > 2 && '...'}
                  </div>
                  <div className="text-muted-foreground">{pattern.description}</div>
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
              <Code2 className="h-5 w-5 text-violet-500" />
              Qlik Load Script
            </CardTitle>
            <CardDescription>
              Enter your Qlik script with preceding LOAD statements
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Textarea
              className="font-mono text-sm h-52 resize-none mb-4"
              value={qlikScript}
              onChange={(e) => setQlikScript(e.target.value)}
              placeholder={`LOAD\n    Upper(CustomerName) as CustomerName,\n    CustomerID\n;\nLOAD\n    CustomerName,\n    CustomerID\nFROM [lib://Data/Customers.qvd] (qvd);`}
              data-testid="input-qlik-script"
            />
            <div className="flex gap-2 mb-4">
              <Button
                onClick={handleFlatten}
                disabled={flattenMutation.isPending || !qlikScript.trim()}
                className="flex-1 bg-violet-600 hover:bg-violet-700"
                data-testid="button-flatten"
              >
                {flattenMutation.isPending ? (
                  <>
                    <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                    Processing...
                  </>
                ) : (
                  <>
                    <Play className="h-4 w-4 mr-2" />
                    Flatten Loads
                  </>
                )}
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  setQlikScript("");
                  setFlatteningResult(null);
                }}
                data-testid="button-clear"
              >
                Clear
              </Button>
            </div>

            <div className="space-y-2">
              <div className="text-sm font-medium flex items-center gap-2">
                <Lightbulb className="h-4 w-4 text-violet-500" />
                Example Scripts
              </div>
              <div className="grid grid-cols-2 gap-2">
                {exampleScripts.map((example, idx) => (
                  <Button
                    key={idx}
                    variant="outline"
                    size="sm"
                    className="justify-start text-xs h-auto py-2 border-violet-500/30 hover:bg-violet-500/10"
                    onClick={() => loadExample(example)}
                    data-testid={`button-example-${idx + 1}`}
                  >
                    <ChevronRight className="h-3 w-3 mr-1 shrink-0" />
                    <span className="truncate">{example.name}</span>
                  </Button>
                ))}
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="border-violet-500/20">
          <CardHeader>
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <FileCode className="h-5 w-5 text-violet-500" />
                  Flattened Output
                </CardTitle>
                <CardDescription>
                  Single-step transformation code
                </CardDescription>
              </div>
              {flatteningResult && (
                <div className="flex items-center gap-2">
                  <Select value={outputFormat} onValueChange={(v) => setOutputFormat(v as OutputFormat)}>
                    <SelectTrigger className="w-36" data-testid="select-output-format">
                      <SelectValue placeholder="Format" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="powerquery">Power Query M</SelectItem>
                      <SelectItem value="sql">SQL</SelectItem>
                      <SelectItem value="dax">DAX</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>
          </CardHeader>
          <CardContent>
            <Tabs value={activeTab} onValueChange={setActiveTab}>
              <TabsList className="grid w-full grid-cols-3 mb-4">
                <TabsTrigger value="output" data-testid="tab-output">
                  <Code2 className="h-4 w-4 mr-1" />
                  Output
                </TabsTrigger>
                <TabsTrigger value="steps" data-testid="tab-steps">
                  <ArrowDown className="h-4 w-4 mr-1" />
                  Steps
                </TabsTrigger>
                <TabsTrigger value="warnings" data-testid="tab-warnings">
                  <AlertTriangle className="h-4 w-4 mr-1" />
                  Warnings
                  {flatteningResult?.warnings.length ? (
                    <Badge variant="secondary" className="ml-1 bg-amber-500/20 text-amber-700 dark:text-amber-400">
                      {flatteningResult.warnings.length}
                    </Badge>
                  ) : null}
                </TabsTrigger>
              </TabsList>

              <TabsContent value="output" className="mt-0">
                {flatteningResult ? (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <CheckCircle2 className="h-4 w-4 text-green-500" />
                        <span className="text-sm text-muted-foreground">
                          Flattened {flatteningResult.loadCount} LOAD statement{flatteningResult.loadCount !== 1 ? 's' : ''}
                        </span>
                      </div>
                      <div className="flex gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => copyToClipboard(getOutputCode())}
                          data-testid="button-copy-output"
                        >
                          <Copy className="h-4 w-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={downloadCode}
                          data-testid="button-download-output"
                        >
                          <Download className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                    <ScrollArea className="h-48">
                      <pre className="font-mono text-sm p-3 bg-violet-500/10 rounded border border-violet-500/20 whitespace-pre-wrap">
                        {getOutputCode()}
                      </pre>
                    </ScrollArea>
                  </div>
                ) : (
                  <div className="h-48 flex items-center justify-center text-muted-foreground">
                    <div className="text-center">
                      <Layers className="h-12 w-12 mx-auto mb-2 opacity-50" />
                      <p>Enter a Qlik script and click "Flatten Loads"</p>
                    </div>
                  </div>
                )}
              </TabsContent>

              <TabsContent value="steps" className="mt-0">
                {flatteningResult && flatteningResult.steps.length > 0 ? (
                  <ScrollArea className="h-48">
                    <div className="space-y-2">
                      {flatteningResult.steps.map((step, idx) => (
                        <div
                          key={idx}
                          className="p-2 bg-violet-500/10 rounded border border-violet-500/20"
                          data-testid={`step-row-${idx + 1}`}
                        >
                          <div className="flex items-center gap-2 mb-1">
                            <Badge className="bg-violet-600">{step.step}</Badge>
                            <span className="text-sm font-medium">{step.description}</span>
                          </div>
                          {step.fields.length > 0 && (
                            <div className="text-xs text-muted-foreground mb-1">
                              <span className="font-medium">Fields:</span> {step.fields.slice(0, 5).join(', ')}
                              {step.fields.length > 5 && ` +${step.fields.length - 5} more`}
                            </div>
                          )}
                          {step.transformations.length > 0 && (
                            <div className="text-xs">
                              <span className="font-medium text-violet-600 dark:text-violet-400">Transformations:</span>
                              <ul className="ml-4 mt-1">
                                {step.transformations.map((t, tidx) => (
                                  <li key={tidx} className="font-mono text-[10px]">{t}</li>
                                ))}
                              </ul>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </ScrollArea>
                ) : (
                  <div className="h-48 flex items-center justify-center text-muted-foreground">
                    <p>No steps to display</p>
                  </div>
                )}
              </TabsContent>

              <TabsContent value="warnings" className="mt-0">
                {flatteningResult?.warnings.length ? (
                  <ScrollArea className="h-48">
                    <div className="space-y-2">
                      {flatteningResult.warnings.map((warning, idx) => (
                        <div
                          key={idx}
                          className="flex items-start gap-2 p-2 bg-amber-500/10 rounded border border-amber-500/20"
                          data-testid={`warning-row-${idx + 1}`}
                        >
                          <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0 mt-0.5" />
                          <span className="text-sm">{warning}</span>
                        </div>
                      ))}
                    </div>
                  </ScrollArea>
                ) : (
                  <div className="h-48 flex items-center justify-center text-muted-foreground">
                    <div className="text-center">
                      <CheckCircle2 className="h-12 w-12 mx-auto mb-2 text-green-500 opacity-50" />
                      <p>No warnings</p>
                    </div>
                  </div>
                )}
              </TabsContent>
            </Tabs>
          </CardContent>
        </Card>
      </div>

      <Card className="border-violet-500/20">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Info className="h-5 w-5 text-violet-500" />
            Understanding Preceding Loads
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-4 bg-violet-500/10 rounded-lg border border-violet-500/20">
              <div className="flex items-center gap-2 mb-2">
                <Layers className="h-5 w-5 text-violet-500" />
                <h3 className="font-semibold">What Are Preceding Loads?</h3>
              </div>
              <p className="text-sm text-muted-foreground">
                Multiple LOAD statements stacked on top of each other. Each outer load transforms the result of the inner load below it.
              </p>
            </div>
            <div className="p-4 bg-violet-500/10 rounded-lg border border-violet-500/20">
              <div className="flex items-center gap-2 mb-2">
                <ArrowDown className="h-5 w-5 text-violet-500" />
                <h3 className="font-semibold">Execution Order</h3>
              </div>
              <p className="text-sm text-muted-foreground">
                The innermost LOAD (bottom) executes first, loading from the data source. Each outer load transforms the previous result sequentially.
              </p>
            </div>
            <div className="p-4 bg-violet-500/10 rounded-lg border border-violet-500/20">
              <div className="flex items-center gap-2 mb-2">
                <Zap className="h-5 w-5 text-violet-500" />
                <h3 className="font-semibold">Why Flatten?</h3>
              </div>
              <p className="text-sm text-muted-foreground">
                Power BI prefers single-step transformations. Flattening makes the logic clearer and easier to maintain in Power Query M or SQL.
              </p>
            </div>
            <div className="p-4 bg-violet-500/10 rounded-lg border border-violet-500/20">
              <div className="flex items-center gap-2 mb-2">
                <Database className="h-5 w-5 text-violet-500" />
                <h3 className="font-semibold">Common Use Cases</h3>
              </div>
              <p className="text-sm text-muted-foreground">
                Text transformations, calculated fields, aggregations, date parsing, and conditional logic are often stacked in Qlik.
              </p>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
