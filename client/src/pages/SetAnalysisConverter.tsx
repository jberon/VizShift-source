import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import type { SetAnalysisConversion } from "@shared/analytics";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useToast } from "@/hooks/use-toast";
import {
  Code2,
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
  Filter,
  Database,
  Calculator
} from "lucide-react";

interface ConversionResult {
  dax: string;
  steps: { step: number; description: string; before: string; after: string }[];
  warnings: string[];
  patternsUsed: string[];
  confidence: { level: "high" | "medium" | "low"; score: number };
}

const setAnalysisToDaxMappings = [
  { qlik: "{$}", dax: "Current selection context", notes: "Default - current selections apply", category: "Set Identifiers" },
  { qlik: "{$<Field={Value}>}", dax: "CALCULATE(..., Field = Value)", notes: "Basic field filter", category: "Basic Modifiers" },
  { qlik: "{$<Field=>}", dax: "CALCULATE(..., ALL(Field))", notes: "Clear field selection (all values)", category: "Basic Modifiers" },
  { qlik: "{$<Field1=, Field2=>}", dax: "CALCULATE(..., ALL(Field1), ALL(Field2))", notes: "Clear multiple field selections", category: "Basic Modifiers" },
  { qlik: "{1}", dax: "CALCULATE(..., ALL(Table))", notes: "Full set - ignore all selections", category: "Set Identifiers" },
  { qlik: "{1<Field={Value}>}", dax: "CALCULATE(..., ALL(Table), Field = Value)", notes: "Full set with filter", category: "Set Identifiers" },
  { qlik: "{$0}", dax: "Previous selection state", notes: "Alternate state - requires USERELATIONSHIP or variables", category: "Set Identifiers" },
  { qlik: "{$<Year={2024}>}", dax: "CALCULATE(..., Year = 2024)", notes: "Single value filter", category: "Basic Modifiers" },
  { qlik: "{$<Year={\"2023\",\"2024\"}>}", dax: "CALCULATE(..., Year IN {\"2023\", \"2024\"})", notes: "Multiple value filter", category: "Basic Modifiers" },
  { qlik: "{$<Year={$(vYear)}>}", dax: "CALCULATE(..., Year = @vYear)", notes: "Variable reference - use DAX variable", category: "Variables" },
  { qlik: "{$<Year={\">=2020\"}>}", dax: "CALCULATE(..., Year >= 2020)", notes: "Numeric comparison", category: "Comparisons" },
  { qlik: "{$<Year={\"<2024\"}>}", dax: "CALCULATE(..., Year < 2024)", notes: "Less than comparison", category: "Comparisons" },
  { qlik: "{$<Year={\">=2020\",\"<=2024\"}>}", dax: "CALCULATE(..., Year >= 2020 && Year <= 2024)", notes: "Range filter", category: "Comparisons" },
  { qlik: "{$<Year={\"<>2023\"}>}", dax: "CALCULATE(..., Year <> 2023)", notes: "Not equal comparison", category: "Comparisons" },
  { qlik: "{$<Name={\"*Smith*\"}>}", dax: "CALCULATE(..., CONTAINSSTRING(Name, \"Smith\"))", notes: "Wildcard search", category: "Wildcards" },
  { qlik: "{$<Name={\"A*\"}>}", dax: "CALCULATE(..., LEFT(Name, 1) = \"A\")", notes: "Starts with pattern", category: "Wildcards" },
  { qlik: "Set1 + Set2", dax: "Union of sets", notes: "Use UNION() or combine with OR logic", category: "Set Operators" },
  { qlik: "Set1 * Set2", dax: "Intersection of sets", notes: "Use INTERSECT() or combine with AND logic", category: "Set Operators" },
  { qlik: "Set1 - Set2", dax: "Exclusion from set", notes: "Use EXCEPT() or NOT IN logic", category: "Set Operators" },
  { qlik: "P({Set}Field)", dax: "VALUES(Field) with context", notes: "Possible values - use VALUES() function", category: "Element Functions" },
  { qlik: "E({Set}Field)", dax: "EXCEPT(ALL(Field), VALUES(Field))", notes: "Excluded values - values not in current selection", category: "Element Functions" },
  { qlik: "{$<Year=P({1}Year)>}", dax: "CALCULATE(..., FILTER(ALL(Year), ...))", notes: "Possible values in full set", category: "Element Functions" },
  { qlik: "{$<Customer=P({$<Product={\"A\"}>}Customer)>}", dax: "CALCULATE(..., FILTER(VALUES(Customer), ...))", notes: "Indirect selection pattern", category: "Advanced" },
  { qlik: "Aggr(Sum(Sales), Customer)", dax: "SUMMARIZE + ADDCOLUMNS pattern", notes: "Aggregation in different grain", category: "Advanced" },
  { qlik: "{$<Year=Year>}", dax: "Current Year selection", notes: "Self-referencing - maintains current selection", category: "Advanced" },
  { qlik: "{$<Date={\">=Today()-30\"}>}", dax: "CALCULATE(..., Date >= TODAY() - 30)", notes: "Relative date filter", category: "Date Patterns" },
  { qlik: "{$<Year={$(=Year(Today()))}>}", dax: "CALCULATE(..., Year = YEAR(TODAY()))", notes: "Dynamic year calculation", category: "Date Patterns" },
  { qlik: "{$<Month={1..6}>}", dax: "CALCULATE(..., Month >= 1 && Month <= 6)", notes: "Range with implicit values", category: "Comparisons" },
  { qlik: "{$<Flag={1}>}", dax: "CALCULATE(..., Flag = TRUE())", notes: "Boolean flag filter", category: "Basic Modifiers" },
  { qlik: "Sum({$-1}Sales)", dax: "CALCULATE(SUM(Sales), EXCEPT(...))", notes: "Exclude bookmark selection", category: "Set Operators" }
];

const exampleExpressions = [
  {
    name: "Basic Year Filter",
    qlik: "Sum({$<Year={2024}>} Sales)",
    description: "Filter sales to year 2024"
  },
  {
    name: "Clear All Selections",
    qlik: "Sum({$<Year=, Month=>} Sales)",
    description: "Show sales ignoring Year and Month selections"
  },
  {
    name: "Full Set with Filter",
    qlik: "Sum({1<Year={2024}>} Sales)",
    description: "All sales for 2024, ignoring other selections"
  },
  {
    name: "Multiple Values",
    qlik: "Sum({$<Year={\"2023\",\"2024\"}>} Sales)",
    description: "Sales for 2023 and 2024"
  },
  {
    name: "Variable Reference",
    qlik: "Sum({$<Year={$(vYear)}>} Sales)",
    description: "Use a variable for the year filter"
  },
  {
    name: "Comparison Filter",
    qlik: "Sum({$<Amount={\">=1000\"}>} Sales)",
    description: "Sales where amount is at least 1000"
  },
  {
    name: "Wildcard Search",
    qlik: "Sum({$<Product={\"*Widget*\"}>} Sales)",
    description: "Products containing 'Widget'"
  },
  {
    name: "Complex Nested",
    qlik: "Sum({$<Customer=P({$<Product={\"Premium\"}>}Customer)>} Sales)",
    description: "Customers who bought Premium products"
  }
];


export default function SetAnalysisConverter() {
  const { toast } = useToast();
  const [qlikExpression, setQlikExpression] = useState("");
  const [conversionResult, setConversionResult] = useState<ConversionResult | null>(null);
  const [activeTab, setActiveTab] = useState("output");

  const convertMutation = useMutation<SetAnalysisConversion, Error, string>({
    mutationFn: async (expression: string) => {
      const res = await apiRequest("POST", "/api/analytics/set-analysis-conversion", { expression });
      return (await res.json()) as SetAnalysisConversion;
    },
    onSuccess: (result) => {
      setConversionResult(result);
      setActiveTab("output");
    },
    onError: (err) => {
      toast({
        title: "Conversion failed",
        description: err instanceof Error ? err.message : "Unable to convert expression",
        variant: "destructive",
      });
    },
  });

  const handleConvert = () => {
    if (!qlikExpression.trim()) {
      toast({
        title: "No expression entered",
        description: "Please enter a Qlik Set Analysis expression to convert",
        variant: "destructive"
      });
      return;
    }
    convertMutation.mutate(qlikExpression);
  };

  const loadExample = (example: typeof exampleExpressions[0]) => {
    setQlikExpression(example.qlik);
    setConversionResult(null);
    toast({
      title: "Example loaded",
      description: example.name
    });
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    toast({
      title: "Copied to clipboard",
      description: "DAX expression copied successfully"
    });
  };

  const downloadDax = () => {
    if (!conversionResult) return;
    const blob = new Blob([conversionResult.dax], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "converted_dax.txt";
    a.click();
    URL.revokeObjectURL(url);
  };

  const categories = Array.from(new Set(setAnalysisToDaxMappings.map(m => m.category)));

  return (
    <div className="container mx-auto p-6 max-w-7xl">
      <div className="mb-8">
        <div className="flex items-center gap-3 mb-2">
          <Calculator className="h-8 w-8 text-primary" />
          <h1 className="text-3xl font-bold" data-testid="text-page-title">Set Analysis Converter</h1>
          <Badge variant="default" className="bg-blue-600">Qlik to DAX</Badge>
        </div>
        <p className="text-muted-foreground text-lg">
          Convert Qlik Set Analysis expressions to Power BI DAX with step-by-step explanations
        </p>
      </div>

      <Card className="mb-6">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div>
              <CardTitle className="flex items-center gap-2">
                <BookOpen className="h-5 w-5" />
                Pattern Reference
              </CardTitle>
              <CardDescription>
                {setAnalysisToDaxMappings.length} Set Analysis patterns with DAX equivalents
              </CardDescription>
            </div>
            <div className="flex gap-1 flex-wrap">
              {categories.map(cat => (
                <Badge key={cat} variant="outline" data-testid={`badge-category-${cat.replace(/\s+/g, '-').toLowerCase()}`}>{cat}</Badge>
              ))}
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <ScrollArea className="h-48">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
              {setAnalysisToDaxMappings.map((mapping, idx) => (
                <div
                  key={idx}
                  className="text-xs p-2 bg-muted rounded border"
                  title={mapping.notes}
                  data-testid={`mapping-row-${idx + 1}`}
                >
                  <div className="flex items-center gap-1 mb-1">
                    <Badge variant="secondary" className="text-[10px] px-1">{mapping.category}</Badge>
                  </div>
                  <div className="font-mono text-blue-600 dark:text-blue-400 truncate">{mapping.qlik}</div>
                  <div className="flex items-center gap-1 my-0.5">
                    <ArrowRight className="h-3 w-3 text-muted-foreground" />
                  </div>
                  <div className="font-mono text-green-600 dark:text-green-400 truncate">{mapping.dax}</div>
                  <div className="text-muted-foreground mt-1 truncate">{mapping.notes}</div>
                </div>
              ))}
            </div>
          </ScrollArea>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-6">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Code2 className="h-5 w-5" />
              Qlik Set Analysis Expression
            </CardTitle>
            <CardDescription>
              Enter your Qlik expression with set modifiers
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Textarea
              className="font-mono text-sm h-40 resize-none mb-4"
              value={qlikExpression}
              onChange={(e) => setQlikExpression(e.target.value)}
              placeholder="Sum({$<Year={2024}>} Sales)"
              data-testid="input-set-analysis"
            />
            <div className="flex gap-2 mb-4">
              <Button
                onClick={handleConvert}
                disabled={convertMutation.isPending || !qlikExpression.trim()}
                className="flex-1"
                data-testid="button-convert"
              >
                {convertMutation.isPending ? (
                  <>
                    <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                    Converting...
                  </>
                ) : (
                  <>
                    <Play className="h-4 w-4 mr-2" />
                    Convert to DAX
                  </>
                )}
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  setQlikExpression("");
                  setConversionResult(null);
                }}
                data-testid="button-clear"
              >
                Clear
              </Button>
            </div>

            <div>
              <div className="flex items-center gap-2 mb-2">
                <Lightbulb className="h-4 w-4 text-yellow-500" />
                <span className="text-sm font-medium">Try an Example</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {exampleExpressions.map((example, idx) => (
                  <Button
                    key={idx}
                    variant="outline"
                    size="sm"
                    className="justify-start text-left h-auto py-2"
                    onClick={() => loadExample(example)}
                    data-testid={`example-${idx + 1}`}
                  >
                    <div>
                      <div className="font-medium text-xs">{example.name}</div>
                      <div className="text-[10px] text-muted-foreground truncate max-w-[150px]">
                        {example.description}
                      </div>
                    </div>
                  </Button>
                ))}
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2">
                <Database className="h-5 w-5" />
                DAX Output
              </span>
              {conversionResult && (
                <Badge
                  variant={
                    conversionResult.confidence.level === "high"
                      ? "default"
                      : conversionResult.confidence.level === "medium"
                      ? "secondary"
                      : "outline"
                  }
                  className="text-xs font-normal"
                  data-testid="badge-confidence"
                >
                  Confidence: {conversionResult.confidence.level} ({conversionResult.confidence.score})
                </Badge>
              )}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {conversionResult ? (
              <Tabs value={activeTab} onValueChange={setActiveTab}>
                <TabsList className="mb-4" data-testid="tabs-output">
                  <TabsTrigger value="output" data-testid="tab-output">
                    <Zap className="h-3 w-3 mr-1" />
                    DAX
                  </TabsTrigger>
                  <TabsTrigger value="steps" data-testid="tab-steps">
                    <Info className="h-3 w-3 mr-1" />
                    Steps
                  </TabsTrigger>
                  <TabsTrigger value="patterns" data-testid="tab-patterns">
                    <Filter className="h-3 w-3 mr-1" />
                    Patterns
                  </TabsTrigger>
                </TabsList>

                <TabsContent value="output">
                  <div className="relative">
                    <Textarea
                      className="font-mono text-sm h-56 resize-none"
                      value={conversionResult.dax}
                      readOnly
                      data-testid="text-dax-output"
                    />
                    <div className="absolute top-2 right-2 flex gap-1">
                      <Button
                        size="icon"
                        variant="ghost"
                        onClick={() => copyToClipboard(conversionResult.dax)}
                        data-testid="button-copy"
                      >
                        <Copy className="h-4 w-4" />
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        onClick={downloadDax}
                        data-testid="button-download"
                      >
                        <Download className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                </TabsContent>

                <TabsContent value="steps">
                  <ScrollArea className="h-56">
                    <div className="space-y-3">
                      {conversionResult.steps.map((step, idx) => (
                        <div
                          key={idx}
                          className="p-3 border rounded-lg bg-muted/50"
                          data-testid={`step-${idx + 1}`}
                        >
                          <div className="flex items-center gap-2 mb-2">
                            <Badge variant="default">Step {step.step}</Badge>
                            <span className="text-sm font-medium">{step.description}</span>
                          </div>
                          <div className="grid grid-cols-2 gap-2 text-xs">
                            <div>
                              <span className="text-muted-foreground">Before:</span>
                              <div className="font-mono bg-background p-1 rounded mt-1 truncate">
                                {step.before}
                              </div>
                            </div>
                            <div>
                              <span className="text-muted-foreground">After:</span>
                              <div className="font-mono bg-background p-1 rounded mt-1 truncate">
                                {step.after}
                              </div>
                            </div>
                          </div>
                        </div>
                      ))}
                      {conversionResult.steps.length === 0 && (
                        <div className="text-center text-muted-foreground py-8">
                          No conversion steps available
                        </div>
                      )}
                    </div>
                  </ScrollArea>
                </TabsContent>

                <TabsContent value="patterns">
                  <ScrollArea className="h-56">
                    <div className="space-y-2">
                      {conversionResult.patternsUsed.length > 0 ? (
                        conversionResult.patternsUsed.map((pattern, idx) => (
                          <div
                            key={idx}
                            className="flex items-center gap-2 p-2 border rounded"
                            data-testid={`pattern-${idx + 1}`}
                          >
                            <CheckCircle2 className="h-4 w-4 text-green-500 flex-shrink-0" />
                            <span className="text-sm">{pattern}</span>
                          </div>
                        ))
                      ) : (
                        <div className="text-center text-muted-foreground py-8">
                          No patterns identified
                        </div>
                      )}
                    </div>
                  </ScrollArea>
                </TabsContent>
              </Tabs>
            ) : (
              <div className="h-72 flex items-center justify-center text-muted-foreground">
                <div className="text-center">
                  <Code2 className="h-12 w-12 mx-auto mb-4 opacity-50" />
                  <p>Enter a Qlik Set Analysis expression</p>
                  <p className="text-sm">and click Convert to see DAX output</p>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {conversionResult && conversionResult.warnings.length > 0 && (
        <Card className="mb-6 border-yellow-300 dark:border-yellow-700 bg-yellow-50 dark:bg-yellow-950/20">
          <CardHeader className="pb-2">
            <CardTitle className="text-lg flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-yellow-600 dark:text-yellow-400" />
              Conversion Warnings
            </CardTitle>
            <CardDescription>
              These items may require manual review or adjustment
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="space-y-2">
              {conversionResult.warnings.map((warning, idx) => (
                <li
                  key={idx}
                  className="text-sm flex items-start gap-2"
                  data-testid={`text-warning-${idx + 1}`}
                >
                  <span className="w-1.5 h-1.5 bg-yellow-600 dark:bg-yellow-400 rounded-full mt-2 flex-shrink-0" />
                  <span>{warning}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Info className="h-5 w-5" />
            Set Analysis to DAX Conversion Guide
          </CardTitle>
          <CardDescription>
            Key concepts when converting Qlik Set Analysis to Power BI DAX
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            <div className="p-4 border rounded-lg" data-testid="guide-card-core-concept">
              <h3 className="font-semibold mb-2 flex items-center gap-2">
                <Badge variant="default">Core Concept</Badge>
              </h3>
              <p className="text-sm text-muted-foreground mb-2">
                Set Analysis modifies filter context in Qlik. In DAX, use CALCULATE() to modify filter context.
              </p>
              <div className="font-mono text-xs bg-muted p-2 rounded">
                {`{$<Field=Value>}`} → CALCULATE(..., Filter)
              </div>
            </div>

            <div className="p-4 border rounded-lg" data-testid="guide-card-clear-selections">
              <h3 className="font-semibold mb-2 flex items-center gap-2">
                <Badge variant="secondary">Clear Selections</Badge>
              </h3>
              <p className="text-sm text-muted-foreground mb-2">
                Empty assignment in Qlik clears a filter. In DAX, use ALL() to remove filters.
              </p>
              <div className="font-mono text-xs bg-muted p-2 rounded">
                {`{$<Field=>}`} → ALL(Field)
              </div>
            </div>

            <div className="p-4 border rounded-lg" data-testid="guide-card-full-set">
              <h3 className="font-semibold mb-2 flex items-center gap-2">
                <Badge variant="outline">Full Set</Badge>
              </h3>
              <p className="text-sm text-muted-foreground mb-2">
                {`{1}`} in Qlik means all data. In DAX, use ALL(Table) to ignore all filters.
              </p>
              <div className="font-mono text-xs bg-muted p-2 rounded">
                {`{1}`} → ALL(TableName)
              </div>
            </div>

            <div className="p-4 border rounded-lg" data-testid="guide-card-multiple-values">
              <h3 className="font-semibold mb-2 flex items-center gap-2">
                <Badge variant="default">Multiple Values</Badge>
              </h3>
              <p className="text-sm text-muted-foreground mb-2">
                Comma-separated values become an IN clause in DAX.
              </p>
              <div className="font-mono text-xs bg-muted p-2 rounded">
                {`{"A","B"}`} → IN {`{"A","B"}`}
              </div>
            </div>

            <div className="p-4 border rounded-lg" data-testid="guide-card-comparisons">
              <h3 className="font-semibold mb-2 flex items-center gap-2">
                <Badge variant="secondary">Comparisons</Badge>
              </h3>
              <p className="text-sm text-muted-foreground mb-2">
                String-based comparisons convert directly to DAX operators.
              </p>
              <div className="font-mono text-xs bg-muted p-2 rounded">
                {`{">=100"}`} → Field {`>=`} 100
              </div>
            </div>

            <div className="p-4 border rounded-lg" data-testid="guide-card-wildcards">
              <h3 className="font-semibold mb-2 flex items-center gap-2">
                <Badge variant="outline">Wildcards</Badge>
              </h3>
              <p className="text-sm text-muted-foreground mb-2">
                Qlik wildcards use *. In DAX, use CONTAINSSTRING or LEFT/RIGHT.
              </p>
              <div className="font-mono text-xs bg-muted p-2 rounded">
                {`{"*text*"}`} → CONTAINSSTRING()
              </div>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
