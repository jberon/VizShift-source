import { useState, useMemo } from "react";
import { useMutation } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import type { VariableBatchConversion, VariableConversion as ServerVariableConversion } from "@shared/analytics";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Separator } from "@/components/ui/separator";
import { useToast } from "@/hooks/use-toast";
import {
  Variable,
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
  Calendar,
  Settings,
  Calculator,
  Link2,
  FileCode,
  Table2,
  Gauge,
  Clock,
  Hash,
  Type,
  GitBranch,
  FileText,
  Upload,
  Trash2
} from "lucide-react";

interface QlikVariable {
  name: string;
  definition: string;
  type: "static" | "dynamic" | "input";
  usagePattern: string;
}

interface ConversionResult {
  originalName: string;
  originalDefinition: string;
  variableType: string;
  powerBIApproach: string;
  daxCode: string;
  notes: string[];
  warnings: string[];
  dependencies: string[];
  category: string;
}

interface ConversionRulePattern {
  qlik: string;
  dax: string;
  notes: string;
  category: string;
  approach: string;
}

const conversionRulesTable: ConversionRulePattern[] = [
  { qlik: "LET vToday = Today();", dax: "VAR _Today = TODAY()", notes: "Date function becomes DAX variable in measure", category: "Date Variables", approach: "DAX Variable" },
  { qlik: "SET vThreshold = 100;", dax: "Parameter table with value column", notes: "Static threshold as parameter table row", category: "Threshold/Config", approach: "Parameter Table" },
  { qlik: "LET vYear = Year(Today());", dax: "VAR _Year = YEAR(TODAY())", notes: "Current year calculation", category: "Date Variables", approach: "DAX Variable" },
  { qlik: "LET vMTD = MonthStart(Today());", dax: "VAR _MTD = STARTOFMONTH(TODAY())", notes: "Month-to-date start", category: "Date Variables", approach: "Date Table Measure" },
  { qlik: "LET vYTD = YearStart(Today());", dax: "VAR _YTD = STARTOFYEAR(TODAY())", notes: "Year-to-date start", category: "Date Variables", approach: "Date Table Measure" },
  { qlik: "SET vCurrency = 'USD';", dax: "VAR _Currency = \"USD\"", notes: "Static string value", category: "Static Values", approach: "DAX Variable" },
  { qlik: "$(vYear)", dax: "[Selected Year] or @_Year", notes: "Dollar sign expansion to measure reference", category: "Dollar Expansion", approach: "Measure Reference" },
  { qlik: "$(=vCalculation)", dax: "Nested CALCULATE or VAR", notes: "Expression evaluation expansion", category: "Dollar Expansion", approach: "Measure" },
  { qlik: "LET vSalesTarget = 1000000;", dax: "What-If Parameter or Parameter Table", notes: "User-adjustable target", category: "Threshold/Config", approach: "What-If Parameter" },
  { qlik: "SET vDateFormat = 'YYYY-MM-DD';", dax: "FORMAT(Date, \"YYYY-MM-DD\")", notes: "Format strings embedded in measures", category: "Format Strings", approach: "DAX Variable" },
  { qlik: "LET vPriorYear = $(vYear) - 1;", dax: "VAR _PriorYear = _Year - 1", notes: "Nested variable reference", category: "Calculated References", approach: "DAX Variable" },
  { qlik: "$(vField$(vIndex))", dax: "SWITCH or dynamic measure pattern", notes: "Dynamic field selection", category: "Advanced", approach: "DAX Pattern" },
  { qlik: "LET vMargin = vRevenue - vCost;", dax: "[Revenue Measure] - [Cost Measure]", notes: "Variable referencing other variables", category: "Calculated References", approach: "Measure" },
  { qlik: "SET vInputYear = ;", dax: "What-If Parameter slicer", notes: "User input variable - empty default", category: "User Inputs", approach: "What-If Parameter" },
  { qlik: "LET vQuarter = 'Q' & Ceil(Month(Today())/3);", dax: "VAR _Quarter = \"Q\" & CEILING(MONTH(TODAY())/3, 1)", notes: "Calculated quarter string", category: "Date Variables", approach: "DAX Variable" },
  { qlik: "SET vBasePath = 'lib://DataSource/';", dax: "N/A - handled by data source config", notes: "Connection paths not applicable", category: "System Config", approach: "Not Applicable" },
  { qlik: "$(vColor$(vStatus))", dax: "SWITCH measure for conditional formatting", notes: "Dynamic color selection", category: "Advanced", approach: "DAX Pattern" },
  { qlik: "LET vExchangeRate = 1.15;", dax: "Parameter table or What-If Parameter", notes: "Configurable rate value", category: "Threshold/Config", approach: "Parameter Table" },
  { qlik: "LET vLast12Months = AddMonths(Today(), -12);", dax: "VAR _Last12M = EDATE(TODAY(), -12)", notes: "Rolling 12 month start date", category: "Date Variables", approach: "Date Table Measure" },
  { qlik: "SET vNumberFormat = '#,##0.00';", dax: "FORMAT(value, \"#,##0.00\")", notes: "Number format string", category: "Format Strings", approach: "Embedded in Measure" },
  { qlik: "LET vMaxDate = Num(Today());", dax: "VAR _MaxDate = INT(TODAY())", notes: "Date as serial number", category: "Date Variables", approach: "DAX Variable" },
  { qlik: "$(=Count(DISTINCT Customer))", dax: "DISTINCTCOUNT(Customer[CustomerID])", notes: "Expression evaluation at runtime", category: "Dollar Expansion", approach: "Measure" },
  { qlik: "SET vSliderMin = 0;", dax: "What-If Parameter range minimum", notes: "Slider/input range bound", category: "User Inputs", approach: "What-If Parameter" },
  { qlik: "SET vSliderMax = 100;", dax: "What-If Parameter range maximum", notes: "Slider/input range bound", category: "User Inputs", approach: "What-If Parameter" },
  { qlik: "LET vFiscalYearStart = MakeDate($(vYear), 7, 1);", dax: "Fiscal calendar in Date table", notes: "Fiscal year calculation", category: "Date Variables", approach: "Date Table" },
  { qlik: "SET vAppTitle = 'Sales Dashboard';", dax: "Report title property or text box", notes: "UI text not in DAX", category: "Static Values", approach: "Report Property" },
  { qlik: "LET vWeekNum = Week(Today());", dax: "VAR _WeekNum = WEEKNUM(TODAY())", notes: "Week number calculation", category: "Date Variables", approach: "DAX Variable" },
  { qlik: "$(=If(vFlag, 'A', 'B'))", dax: "IF([Flag Measure], \"A\", \"B\")", notes: "Conditional expansion", category: "Dollar Expansion", approach: "Measure" },
  { qlik: "LET vPercentChange = (vCurrent - vPrevious) / vPrevious;", dax: "DIVIDE([Current] - [Previous], [Previous])", notes: "Percentage calculation with safe divide", category: "Calculated References", approach: "Measure" },
  { qlik: "SET vDefaultSelection = '*';", dax: "ALL() or slicer default", notes: "Default selection wildcard", category: "System Config", approach: "Filter Context" }
];

const sampleVariables = [
  { name: "vToday", definition: "LET vToday = Today();", type: "dynamic" as const, usagePattern: "Date calculations, filters" },
  { name: "vYTD", definition: "LET vYTD = YearStart(Today());", type: "dynamic" as const, usagePattern: "YTD comparisons" },
  { name: "vMTD", definition: "LET vMTD = MonthStart(Today());", type: "dynamic" as const, usagePattern: "MTD comparisons" },
  { name: "vThreshold", definition: "SET vThreshold = 5000;", type: "static" as const, usagePattern: "KPI thresholds, alerts" },
  { name: "vTargetRevenue", definition: "SET vTargetRevenue = 1000000;", type: "input" as const, usagePattern: "User-adjustable target" },
  { name: "vYear", definition: "LET vYear = Year(Today());", type: "dynamic" as const, usagePattern: "Year filters, labels" },
  { name: "vPriorYear", definition: "LET vPriorYear = $(vYear) - 1;", type: "dynamic" as const, usagePattern: "YoY comparisons" },
  { name: "vDateFormat", definition: "SET vDateFormat = 'MMM DD, YYYY';", type: "static" as const, usagePattern: "Date display formatting" },
  { name: "vCurrency", definition: "SET vCurrency = 'USD';", type: "static" as const, usagePattern: "Currency labels" },
  { name: "vExchangeRate", definition: "LET vExchangeRate = 1.08;", type: "static" as const, usagePattern: "Currency conversion" },
  { name: "vLast30Days", definition: "LET vLast30Days = Today() - 30;", type: "dynamic" as const, usagePattern: "Rolling period filters" },
  { name: "vFiscalYear", definition: "LET vFiscalYear = If(Month(Today())>=7, Year(Today())+1, Year(Today()));", type: "dynamic" as const, usagePattern: "Fiscal year calculations" }
];


export default function VariableConverter() {
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState("single");
  const [singleVariable, setSingleVariable] = useState<QlikVariable>({
    name: "vToday",
    definition: "LET vToday = Today();",
    type: "dynamic",
    usagePattern: "Date calculations"
  });
  const [batchInput, setBatchInput] = useState("");
  const [conversionResults, setConversionResults] = useState<ConversionResult[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<string>("all");

  const filteredRules = useMemo(() => {
    if (selectedCategory === "all") return conversionRulesTable;
    return conversionRulesTable.filter(r => r.category === selectedCategory);
  }, [selectedCategory]);

  const categories = useMemo(() => {
    return ["all", ...Array.from(new Set(conversionRulesTable.map(r => r.category)))];
  }, []);

  const conversionMutation = useMutation<VariableBatchConversion, Error, { mode: "single" | "batch"; variable?: QlikVariable; batch?: string }>({
    mutationFn: async (payload) => {
      const res = await apiRequest("POST", "/api/analytics/variable-conversion", payload);
      return (await res.json()) as VariableBatchConversion;
    },
    onSuccess: (data, variables) => {
      setConversionResults(data.results as unknown as ConversionResult[]);
      if (variables.mode === "batch" && data.parsedCount === 0) {
        toast({
          title: "No Variables Found",
          description: "Could not parse any variables from the input. Use LET or SET syntax.",
          variant: "destructive",
        });
        return;
      }
      toast({
        title: variables.mode === "single" ? "Conversion Complete" : "Batch Conversion Complete",
        description:
          variables.mode === "single"
            ? `Variable ${variables.variable?.name ?? ""} has been converted`
            : `${data.parsedCount} variables converted`,
      });
    },
    onError: (err) => {
      toast({
        title: "Conversion failed",
        description: err instanceof Error ? err.message : "Unable to convert",
        variant: "destructive",
      });
    },
  });

  const convertSingle = () => {
    conversionMutation.mutate({ mode: "single", variable: singleVariable });
  };

  const convertBatch = () => {
    conversionMutation.mutate({ mode: "batch", batch: batchInput });
  };

  const loadSample = (sample: typeof sampleVariables[0]) => {
    setSingleVariable({
      name: sample.name,
      definition: sample.definition,
      type: sample.type,
      usagePattern: sample.usagePattern
    });
  };

  const loadAllSamples = () => {
    const batchText = sampleVariables.map(s => s.definition).join("\n");
    setBatchInput(batchText);
    setActiveTab("batch");
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    toast({ title: "Copied to clipboard" });
  };

  const exportAsDax = () => {
    if (conversionResults.length === 0) {
      toast({ title: "No results to export", variant: "destructive" });
      return;
    }
    
    let daxScript = "// Converted DAX from Qlik Variables\n";
    daxScript += `// Generated: ${new Date().toISOString()}\n\n`;
    
    const byCategory: Record<string, ConversionResult[]> = {};
    for (const result of conversionResults) {
      if (!byCategory[result.category]) byCategory[result.category] = [];
      byCategory[result.category].push(result);
    }
    
    for (const [category, results] of Object.entries(byCategory)) {
      daxScript += `// ========== ${category} ==========\n\n`;
      for (const result of results) {
        daxScript += `// Original: ${result.originalDefinition}\n`;
        if (result.warnings.length > 0) {
          daxScript += `// Warnings: ${result.warnings.join("; ")}\n`;
        }
        daxScript += `${result.daxCode}\n\n`;
      }
    }
    
    const blob = new Blob([daxScript], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "converted_variables.dax";
    a.click();
    URL.revokeObjectURL(url);
    
    toast({ title: "DAX script exported" });
  };

  const clearResults = () => {
    setConversionResults([]);
  };

  const dependencyGraph = useMemo(() => {
    const graph: Record<string, string[]> = {};
    for (const result of conversionResults) {
      graph[result.originalName] = result.dependencies;
    }
    return graph;
  }, [conversionResults]);

  const getCategoryIcon = (category: string) => {
    switch (category) {
      case "Date Variables": return <Calendar className="h-4 w-4" />;
      case "Threshold/Config": return <Settings className="h-4 w-4" />;
      case "User Inputs": return <Gauge className="h-4 w-4" />;
      case "Dollar Expansion": return <Hash className="h-4 w-4" />;
      case "Calculated References": return <Calculator className="h-4 w-4" />;
      case "Static Values": return <Type className="h-4 w-4" />;
      case "Format Strings": return <FileText className="h-4 w-4" />;
      case "System Config": return <Settings className="h-4 w-4" />;
      case "Advanced": return <Zap className="h-4 w-4" />;
      default: return <Variable className="h-4 w-4" />;
    }
  };

  return (
    <div className="container mx-auto p-6 max-w-7xl">
      <div className="mb-8">
        <div className="flex items-center gap-3 mb-2">
          <Variable className="h-8 w-8 text-primary" />
          <h1 className="text-3xl font-bold" data-testid="text-page-title">Variable to Measure/Parameter Converter</h1>
          <Badge variant="default" className="bg-green-600">Qlik to Power BI</Badge>
        </div>
        <p className="text-muted-foreground text-lg">
          Convert Qlik variables to Power BI measures, DAX variables, and What-If parameters
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <FileCode className="h-5 w-5" />
                Variable Input
              </CardTitle>
              <CardDescription>Enter Qlik variables for conversion to Power BI equivalents</CardDescription>
            </CardHeader>
            <CardContent>
              <Tabs value={activeTab} onValueChange={setActiveTab}>
                <TabsList className="mb-4">
                  <TabsTrigger value="single" data-testid="tab-single">Single Variable</TabsTrigger>
                  <TabsTrigger value="batch" data-testid="tab-batch">Batch Conversion</TabsTrigger>
                </TabsList>

                <TabsContent value="single" className="space-y-4">
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="var-name">Variable Name</Label>
                      <Input
                        id="var-name"
                        data-testid="input-variable-name"
                        value={singleVariable.name}
                        onChange={(e) => setSingleVariable({ ...singleVariable, name: e.target.value })}
                        placeholder="vToday"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="var-type">Variable Type</Label>
                      <Select
                        value={singleVariable.type}
                        onValueChange={(v) => setSingleVariable({ ...singleVariable, type: v as QlikVariable["type"] })}
                      >
                        <SelectTrigger data-testid="select-variable-type">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="static">Static (SET)</SelectItem>
                          <SelectItem value="dynamic">Dynamic (LET)</SelectItem>
                          <SelectItem value="input">User Input</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="var-def">Definition/Expression</Label>
                    <Textarea
                      id="var-def"
                      data-testid="input-variable-definition"
                      value={singleVariable.definition}
                      onChange={(e) => setSingleVariable({ ...singleVariable, definition: e.target.value })}
                      placeholder="LET vToday = Today();"
                      className="font-mono text-sm"
                      rows={3}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="var-usage">Usage Pattern (optional)</Label>
                    <Input
                      id="var-usage"
                      data-testid="input-usage-pattern"
                      value={singleVariable.usagePattern}
                      onChange={(e) => setSingleVariable({ ...singleVariable, usagePattern: e.target.value })}
                      placeholder="Date filters, calculations, etc."
                    />
                  </div>
                  <Button onClick={convertSingle} disabled={conversionMutation.isPending} data-testid="button-convert-single">
                    {conversionMutation.isPending ? <RefreshCw className="h-4 w-4 mr-2 animate-spin" /> : <Play className="h-4 w-4 mr-2" />}
                    Convert Variable
                  </Button>
                </TabsContent>

                <TabsContent value="batch" className="space-y-4">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Label htmlFor="batch-input">Paste Multiple Variables</Label>
                      <Button variant="outline" size="sm" onClick={loadAllSamples} data-testid="button-load-samples">
                        <Upload className="h-4 w-4 mr-1" />
                        Load Samples
                      </Button>
                    </div>
                    <Textarea
                      id="batch-input"
                      data-testid="input-batch-variables"
                      value={batchInput}
                      onChange={(e) => setBatchInput(e.target.value)}
                      placeholder={`LET vToday = Today();\nLET vYear = Year(Today());\nSET vThreshold = 1000;\n...`}
                      className="font-mono text-sm min-h-[200px]"
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <Button onClick={convertBatch} disabled={conversionMutation.isPending || !batchInput.trim()} data-testid="button-convert-batch">
                      {conversionMutation.isPending ? <RefreshCw className="h-4 w-4 mr-2 animate-spin" /> : <Play className="h-4 w-4 mr-2" />}
                      Convert All Variables
                    </Button>
                    <Button variant="outline" onClick={() => setBatchInput("")} data-testid="button-clear-batch">
                      <Trash2 className="h-4 w-4 mr-1" />
                      Clear
                    </Button>
                  </div>
                </TabsContent>
              </Tabs>
            </CardContent>
          </Card>

          {conversionResults.length > 0 && (
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <CardTitle className="flex items-center gap-2">
                    <CheckCircle2 className="h-5 w-5 text-green-500" />
                    Conversion Results
                    <Badge variant="secondary">{conversionResults.length} variable{conversionResults.length > 1 ? "s" : ""}</Badge>
                  </CardTitle>
                  <div className="flex items-center gap-2">
                    <Button variant="outline" size="sm" onClick={exportAsDax} data-testid="button-export-dax">
                      <Download className="h-4 w-4 mr-1" />
                      Export DAX
                    </Button>
                    <Button variant="ghost" size="sm" onClick={clearResults} data-testid="button-clear-results">
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                <ScrollArea className="h-[500px] pr-4">
                  <div className="space-y-4">
                    {conversionResults.map((result, idx) => (
                      <Card key={idx} className="border-l-4 border-l-primary" data-testid={`result-card-${idx}`}>
                        <CardHeader className="pb-2">
                          <div className="flex items-center justify-between flex-wrap gap-2">
                            <div className="flex items-center gap-2">
                              {getCategoryIcon(result.category)}
                              <span className="font-mono font-semibold" data-testid={`result-name-${idx}`}>{result.originalName}</span>
                              <Badge variant="outline" data-testid={`category-badge-${idx}`}>{result.category}</Badge>
                            </div>
                            <Badge data-testid={`approach-badge-${idx}`}>{result.powerBIApproach}</Badge>
                          </div>
                        </CardHeader>
                        <CardContent className="space-y-3">
                          <div>
                            <Label className="text-xs text-muted-foreground">Original Qlik Syntax</Label>
                            <div className="font-mono text-sm bg-muted p-2 rounded-md flex items-center justify-between gap-2" data-testid={`qlik-syntax-${idx}`}>
                              <code className="break-all">{result.originalDefinition}</code>
                              <Button variant="ghost" size="icon" onClick={() => copyToClipboard(result.originalDefinition)} data-testid={`button-copy-original-${idx}`}>
                                <Copy className="h-4 w-4" />
                              </Button>
                            </div>
                          </div>
                          
                          <div className="flex items-center gap-2 text-muted-foreground">
                            <ArrowRight className="h-4 w-4" />
                            <span className="text-sm">Power BI: {result.powerBIApproach}</span>
                          </div>
                          
                          <div>
                            <Label className="text-xs text-muted-foreground">DAX Code</Label>
                            <div className="font-mono text-sm bg-muted p-3 rounded-md relative" data-testid={`dax-output-${idx}`}>
                              <pre className="whitespace-pre-wrap text-xs">{result.daxCode}</pre>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="absolute top-1 right-1"
                                onClick={() => copyToClipboard(result.daxCode)}
                                data-testid={`button-copy-dax-${idx}`}
                              >
                                <Copy className="h-4 w-4" />
                              </Button>
                            </div>
                          </div>
                          
                          {result.notes.length > 0 && (
                            <div className="space-y-1" data-testid={`notes-${idx}`}>
                              {result.notes.map((note, i) => (
                                <div key={i} className="flex items-start gap-2 text-sm">
                                  <Info className="h-4 w-4 text-blue-500 mt-0.5 flex-shrink-0" />
                                  <span>{note}</span>
                                </div>
                              ))}
                            </div>
                          )}
                          
                          {result.warnings.length > 0 && (
                            <div className="space-y-1" data-testid={`warnings-${idx}`}>
                              {result.warnings.map((warning, i) => (
                                <div key={i} className="flex items-start gap-2 text-sm text-amber-600">
                                  <AlertTriangle className="h-4 w-4 mt-0.5 flex-shrink-0" />
                                  <span>{warning}</span>
                                </div>
                              ))}
                            </div>
                          )}
                          
                          {result.dependencies.length > 0 && (
                            <div className="flex items-center gap-2 flex-wrap" data-testid={`dependencies-${idx}`}>
                              <Link2 className="h-4 w-4 text-muted-foreground" />
                              <span className="text-sm text-muted-foreground">Dependencies:</span>
                              {result.dependencies.map((dep, i) => (
                                <Badge key={i} variant="outline" className="font-mono text-xs" data-testid={`dependency-badge-${idx}-${i}`}>{dep}</Badge>
                              ))}
                            </div>
                          )}
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                </ScrollArea>
              </CardContent>
            </Card>
          )}

          {conversionResults.length > 1 && Object.keys(dependencyGraph).some(k => dependencyGraph[k].length > 0) && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <GitBranch className="h-5 w-5" />
                  Variable Dependency Analysis
                </CardTitle>
                <CardDescription>Understanding variable relationships for correct conversion order</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-2">
                  {Object.entries(dependencyGraph).filter(([, deps]) => deps.length > 0).map(([name, deps]) => (
                    <div key={name} className="flex items-center gap-2 p-2 bg-muted rounded-md">
                      <Badge variant="secondary" className="font-mono">{name}</Badge>
                      <ArrowRight className="h-4 w-4 text-muted-foreground" />
                      <span className="text-sm text-muted-foreground">depends on:</span>
                      {deps.map((dep, i) => (
                        <Badge key={i} variant="outline" className="font-mono">{dep}</Badge>
                      ))}
                    </div>
                  ))}
                </div>
                <div className="mt-4 p-3 bg-amber-50 dark:bg-amber-950/30 rounded-md">
                  <div className="flex items-start gap-2">
                    <Lightbulb className="h-5 w-5 text-amber-600 mt-0.5" />
                    <div className="text-sm">
                      <p className="font-medium text-amber-700 dark:text-amber-400">Conversion Order Recommendation</p>
                      <p className="text-muted-foreground">Convert variables with no dependencies first, then work through dependent variables in order.</p>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          )}
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-lg">
                <Lightbulb className="h-5 w-5" />
                Sample Variables
              </CardTitle>
              <CardDescription>Click to load common patterns</CardDescription>
            </CardHeader>
            <CardContent>
              <ScrollArea className="h-[300px]">
                <div className="space-y-2 pr-2">
                  {sampleVariables.map((sample, idx) => (
                    <Button
                      key={idx}
                      variant="ghost"
                      className="w-full justify-start h-auto py-2 px-3 text-left"
                      onClick={() => loadSample(sample)}
                      data-testid={`button-sample-${idx}`}
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-medium text-sm">{sample.name}</span>
                          <Badge variant="outline" className="text-xs">{sample.type}</Badge>
                        </div>
                        <div className="text-xs text-muted-foreground font-mono truncate">{sample.definition}</div>
                      </div>
                    </Button>
                  ))}
                </div>
              </ScrollArea>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-lg">
                <BookOpen className="h-5 w-5" />
                Classification Guide
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-3 text-sm">
                <div className="flex items-start gap-2">
                  <Calendar className="h-4 w-4 text-blue-500 mt-0.5" />
                  <div>
                    <p className="font-medium">Date Variables</p>
                    <p className="text-muted-foreground text-xs">→ Date table measures or DAX variables</p>
                  </div>
                </div>
                <div className="flex items-start gap-2">
                  <Calculator className="h-4 w-4 text-purple-500 mt-0.5" />
                  <div>
                    <p className="font-medium">Dynamic Calculations</p>
                    <p className="text-muted-foreground text-xs">→ DAX Measures</p>
                  </div>
                </div>
                <div className="flex items-start gap-2">
                  <Gauge className="h-4 w-4 text-orange-500 mt-0.5" />
                  <div>
                    <p className="font-medium">User Inputs</p>
                    <p className="text-muted-foreground text-xs">→ What-If Parameters</p>
                  </div>
                </div>
                <div className="flex items-start gap-2">
                  <Settings className="h-4 w-4 text-gray-500 mt-0.5" />
                  <div>
                    <p className="font-medium">Thresholds/Config</p>
                    <p className="text-muted-foreground text-xs">→ Parameter Tables</p>
                  </div>
                </div>
                <div className="flex items-start gap-2">
                  <Type className="h-4 w-4 text-green-500 mt-0.5" />
                  <div>
                    <p className="font-medium">Static Values</p>
                    <p className="text-muted-foreground text-xs">→ DAX Variables or constants</p>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      <Separator className="my-8" />

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between flex-wrap gap-4">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Table2 className="h-5 w-5" />
                Conversion Rules Reference
                <Badge variant="secondary">{conversionRulesTable.length} patterns</Badge>
              </CardTitle>
              <CardDescription>Complete mapping of Qlik variable patterns to Power BI equivalents</CardDescription>
            </div>
            <Select value={selectedCategory} onValueChange={setSelectedCategory}>
              <SelectTrigger className="w-[200px]" data-testid="select-category-filter">
                <SelectValue placeholder="Filter by category" />
              </SelectTrigger>
              <SelectContent>
                {categories.map((cat) => (
                  <SelectItem key={cat} value={cat}>
                    {cat === "all" ? "All Categories" : cat}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </CardHeader>
        <CardContent>
          <ScrollArea className="h-[500px]">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-[250px]">Qlik Pattern</TableHead>
                  <TableHead className="w-[250px]">DAX Equivalent</TableHead>
                  <TableHead>Approach</TableHead>
                  <TableHead>Category</TableHead>
                  <TableHead>Notes</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredRules.map((rule, idx) => (
                  <TableRow key={idx} data-testid={`rule-row-${idx}`}>
                    <TableCell className="font-mono text-xs">{rule.qlik}</TableCell>
                    <TableCell className="font-mono text-xs">{rule.dax}</TableCell>
                    <TableCell>
                      <Badge variant="outline" className="text-xs">{rule.approach}</Badge>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1">
                        {getCategoryIcon(rule.category)}
                        <span className="text-xs">{rule.category}</span>
                      </div>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">{rule.notes}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </ScrollArea>
        </CardContent>
      </Card>
    </div>
  );
}
