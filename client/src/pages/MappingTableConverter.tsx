import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import type { MappingConversionResult } from "@shared/analytics";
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
  Table2,
  Database,
  Replace
} from "lucide-react";


const mappingPatterns = [
  { qlik: "MAPPING LOAD Key, Value FROM file.qvd", powerQuery: "Table.AddColumn(Source, \"Lookup\", each Table.First(...))", dax: "Create lookup table in Power BI", notes: "Basic mapping table from file", category: "MAPPING LOAD" },
  { qlik: "MAPPING LOAD Key, Value RESIDENT Table", powerQuery: "Reference existing table as lookup", dax: "Use existing table for relationships", notes: "Mapping from resident table", category: "MAPPING LOAD" },
  { qlik: "MAPPING LOAD Key, Value INLINE [...]", powerQuery: "#table({\"Key\",\"Value\"}, {{...}})", dax: "DATATABLE(\"Key\", STRING, \"Value\", STRING, ...)", notes: "Inline mapping definition", category: "MAPPING LOAD" },
  { qlik: "MAPPING LOAD Key, Concat(Values) GROUP BY Key", powerQuery: "Table.Group + Text.Combine", dax: "CONCATENATEX grouped in lookup", notes: "Aggregated mapping values", category: "MAPPING LOAD" },
  { qlik: "MAPPING LOAD Upper(Key), Value", powerQuery: "Text.Upper on key column", dax: "UPPER in lookup reference", notes: "Case transformation in mapping", category: "MAPPING LOAD" },
  { qlik: "APPLYMAP('MapName', Field)", powerQuery: "Table.AddColumn with Table.First lookup", dax: "LOOKUPVALUE(Value, Key, Field)", notes: "Basic value lookup", category: "APPLYMAP" },
  { qlik: "APPLYMAP('MapName', Field, 'Default')", powerQuery: "try...otherwise pattern", dax: "LOOKUPVALUE(...) with alternate", notes: "Lookup with default value", category: "APPLYMAP" },
  { qlik: "APPLYMAP('MapName', Field, Field)", powerQuery: "Coalesce with original", dax: "COALESCE(LOOKUPVALUE(...), Field)", notes: "Return original if not found", category: "APPLYMAP" },
  { qlik: "APPLYMAP('MapName', Field, Null())", powerQuery: "null if not found", dax: "LOOKUPVALUE with BLANK()", notes: "Return null for missing", category: "APPLYMAP" },
  { qlik: "APPLYMAP('MapName', Upper(Field))", powerQuery: "Text.Upper before lookup", dax: "LOOKUPVALUE(..., Key, UPPER(Field))", notes: "Transform field before lookup", category: "APPLYMAP" },
  { qlik: "APPLYMAP('Map1', APPLYMAP('Map2', Field))", powerQuery: "Nested Table.AddColumn calls", dax: "LOOKUPVALUE(LOOKUPVALUE(...))", notes: "Nested/chained lookups", category: "Nested APPLYMAP" },
  { qlik: "APPLYMAP('MapName', Field1 & '-' & Field2)", powerQuery: "Concatenate then lookup", dax: "LOOKUPVALUE(..., Key, Field1 & \"-\" & Field2)", notes: "Composite key lookup", category: "APPLYMAP" },
  { qlik: "If(Len(APPLYMAP(...))>0, ...)", powerQuery: "Check for non-null result", dax: "IF(NOT ISBLANK(LOOKUPVALUE(...)), ...)", notes: "Conditional on lookup result", category: "Conditional" },
  { qlik: "MAPSUBSTRING('MapName', Field)", powerQuery: "Text.Replace with each mapping pair", dax: "SUBSTITUTE chain or custom function", notes: "Replace substrings using mapping", category: "MAPSUBSTRING" },
  { qlik: "MAPSUBSTRING('MapName', Field) with multiple values", powerQuery: "List.Accumulate with Text.Replace", dax: "Nested SUBSTITUTE functions", notes: "Multiple substring replacements", category: "MAPSUBSTRING" },
  { qlik: "APPLYMAP('MapName', Left(Field, 3))", powerQuery: "Text.Start before lookup", dax: "LOOKUPVALUE(..., Key, LEFT(Field, 3))", notes: "Partial field lookup", category: "APPLYMAP" },
  { qlik: "APPLYMAP('MapName', Date(Floor(DateField)))", powerQuery: "Date.From before lookup", dax: "LOOKUPVALUE with date functions", notes: "Date-based mapping", category: "APPLYMAP" },
  { qlik: "APPLYMAP('MapName', Num(Field, '000'))", powerQuery: "Number.ToText formatted lookup", dax: "FORMAT in lookup expression", notes: "Formatted number lookup", category: "APPLYMAP" },
  { qlik: "APPLYMAP('MapName', Field, 0) + Offset", powerQuery: "Add offset after lookup", dax: "LOOKUPVALUE(...) + Offset", notes: "Numeric mapping with offset", category: "APPLYMAP" },
  { qlik: "APPLYMAP('RangeMap', Class(Field, 10))", powerQuery: "Bin then lookup", dax: "SWITCH(TRUE(), Field < 10, ..., ...)", notes: "Range-based mapping", category: "Range Mapping" },
  { qlik: "Dual(APPLYMAP('MapName', Code), Code)", powerQuery: "Keep both value and code", dax: "Create calculated column with both", notes: "Dual value mapping", category: "Advanced" },
  { qlik: "APPLYMAP('MapName', Field, Peek('PrevValue'))", powerQuery: "Use previous row if missing", dax: "Window function fallback", notes: "Use previous row as default", category: "Advanced" },
  { qlik: "Pick(Match(Type, 'A','B'), APPLYMAP('Map1',F), APPLYMAP('Map2',F))", powerQuery: "Conditional lookup selection", dax: "SWITCH(Type, \"A\", LOOKUPVALUE(...), ...)", notes: "Conditional map selection", category: "Conditional" },
  { qlik: "MAPPING LOAD * WHERE Condition", powerQuery: "Table.SelectRows before reference", dax: "Filter lookup table", notes: "Filtered mapping table", category: "MAPPING LOAD" },
  { qlik: "APPLYMAP('MapName', MonthName(Date))", powerQuery: "Date.MonthName before lookup", dax: "LOOKUPVALUE with FORMAT(Date, \"MMMM\")", notes: "Month name mapping", category: "Date Mapping" }
];

const exampleExpressions = [
  {
    name: "Basic APPLYMAP",
    qlik: "APPLYMAP('CountryMap', CountryCode, 'Unknown')",
    description: "Look up country name from code with default"
  },
  {
    name: "MAPPING LOAD Inline",
    qlik: "CountryMap:\nMAPPING LOAD * INLINE [\nKey, Value\nUS, United States\nUK, United Kingdom\nDE, Germany\n];",
    description: "Create inline mapping table"
  },
  {
    name: "Nested APPLYMAP",
    qlik: "APPLYMAP('RegionMap', APPLYMAP('CountryMap', CountryCode))",
    description: "Chain lookups - code to country to region"
  },
  {
    name: "MAPSUBSTRING",
    qlik: "MAPSUBSTRING('CleanupMap', ProductDescription)",
    description: "Replace multiple substrings in text"
  },
  {
    name: "Composite Key Lookup",
    qlik: "APPLYMAP('PriceMap', Region & '|' & ProductCode, 0)",
    description: "Lookup using concatenated key"
  },
  {
    name: "Case-Insensitive Lookup",
    qlik: "APPLYMAP('StatusMap', Upper(StatusCode), 'Pending')",
    description: "Normalize case before lookup"
  },
  {
    name: "Date-Based Mapping",
    qlik: "APPLYMAP('FiscalPeriodMap', Year(Date)*100+Month(Date))",
    description: "Map date to fiscal period"
  },
  {
    name: "Conditional Map Selection",
    qlik: "If(Type='A', APPLYMAP('MapA', Code), APPLYMAP('MapB', Code))",
    description: "Choose mapping based on condition"
  }
];

type ConversionResult = MappingConversionResult;

export default function MappingTableConverter() {
  const { toast } = useToast();
  const [qlikExpression, setQlikExpression] = useState("");
  const [conversionResult, setConversionResult] = useState<ConversionResult | null>(null);
  const [activeTab, setActiveTab] = useState("powerquery");
  const [outputTab, setOutputTab] = useState("output");

  const convertMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/analytics/mapping-conversion", { expression: qlikExpression });
      return (await res.json()) as ConversionResult;
    },
    onSuccess: (data) => {
      setConversionResult(data);
      setOutputTab("output");
    },
    onError: (e: Error) => toast({ title: "Conversion failed", description: e.message, variant: "destructive" }),
  });

  const handleConvert = () => {
    if (!qlikExpression.trim()) {
      toast({
        title: "No expression entered",
        description: "Please enter a Qlik mapping expression to convert",
        variant: "destructive"
      });
      return;
    }
    convertMutation.mutate();
  };
  const isConverting = convertMutation.isPending;

  const loadExample = (example: typeof exampleExpressions[0]) => {
    setQlikExpression(example.qlik);
    setConversionResult(null);
    toast({
      title: "Example loaded",
      description: example.name
    });
  };

  const copyToClipboard = (text: string, type: string) => {
    navigator.clipboard.writeText(text);
    toast({
      title: "Copied to clipboard",
      description: `${type} code copied successfully`
    });
  };

  const downloadCode = (code: string, filename: string) => {
    const blob = new Blob([code], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const categories = Array.from(new Set(mappingPatterns.map(m => m.category)));

  return (
    <div className="container mx-auto p-6 max-w-7xl">
      <div className="mb-8">
        <div className="flex items-center gap-3 mb-2">
          <Table2 className="h-8 w-8 text-violet-500" />
          <h1 className="text-3xl font-bold" data-testid="text-page-title">Mapping Table Converter</h1>
          <Badge variant="default" className="bg-violet-500">Qlik to Power BI</Badge>
        </div>
        <p className="text-muted-foreground text-lg">
          Convert Qlik MAPPING LOAD and APPLYMAP functions to Power BI equivalents
        </p>
      </div>

      <Card className="mb-6 border-violet-500/20">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div>
              <CardTitle className="flex items-center gap-2">
                <BookOpen className="h-5 w-5 text-violet-500" />
                Pattern Reference
              </CardTitle>
              <CardDescription>
                {mappingPatterns.length} Mapping patterns with Power BI equivalents
              </CardDescription>
            </div>
            <div className="flex gap-1 flex-wrap">
              {categories.map(cat => (
                <Badge key={cat} variant="outline" className="border-violet-500/30 text-violet-600 dark:text-violet-400" data-testid={`badge-category-${cat.replace(/\s+/g, '-').toLowerCase()}`}>{cat}</Badge>
              ))}
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <ScrollArea className="h-48">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
              {mappingPatterns.map((mapping, idx) => (
                <div
                  key={idx}
                  className="text-xs p-2 bg-violet-500/5 rounded border border-violet-500/10"
                  title={mapping.notes}
                  data-testid={`mapping-row-${idx + 1}`}
                >
                  <div className="flex items-center gap-1 mb-1">
                    <Badge variant="secondary" className="text-[10px] px-1 bg-violet-500/10 text-violet-600 dark:text-violet-400">{mapping.category}</Badge>
                  </div>
                  <div className="font-mono text-violet-600 dark:text-violet-400 truncate">{mapping.qlik}</div>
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
        <Card className="border-violet-500/20">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Code2 className="h-5 w-5 text-violet-500" />
              Qlik Mapping Expression
            </CardTitle>
            <CardDescription>
              Enter your MAPPING LOAD, APPLYMAP, or MAPSUBSTRING expression
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Textarea
              className="font-mono text-sm h-40 resize-none mb-4 border-violet-500/20 focus:border-violet-500"
              value={qlikExpression}
              onChange={(e) => setQlikExpression(e.target.value)}
              placeholder="APPLYMAP('CountryMap', CountryCode, 'Unknown')"
              data-testid="input-mapping-expression"
            />
            <div className="flex gap-2 mb-4">
              <Button
                onClick={handleConvert}
                disabled={isConverting || !qlikExpression.trim()}
                className="flex-1 bg-violet-500 hover:bg-violet-600"
                data-testid="button-convert"
              >
                {isConverting ? (
                  <>
                    <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                    Converting...
                  </>
                ) : (
                  <>
                    <Play className="h-4 w-4 mr-2" />
                    Convert to Power BI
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
              <div className="text-sm font-medium mb-2 flex items-center gap-1">
                <Lightbulb className="h-4 w-4 text-violet-500" />
                Example Expressions
              </div>
              <div className="grid grid-cols-2 gap-2">
                {exampleExpressions.map((example, idx) => (
                  <Button
                    key={idx}
                    variant="outline"
                    size="sm"
                    className="justify-start text-xs h-auto py-2 border-violet-500/20 hover:bg-violet-500/10"
                    onClick={() => loadExample(example)}
                    title={example.description}
                    data-testid={`button-example-${idx + 1}`}
                  >
                    <span className="truncate">{example.name}</span>
                  </Button>
                ))}
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="border-violet-500/20">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Database className="h-5 w-5 text-violet-500" />
              Power BI Output
            </CardTitle>
            <CardDescription>
              M (Power Query) and DAX conversion results
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Tabs value={outputTab} onValueChange={setOutputTab}>
              <TabsList className="mb-4">
                <TabsTrigger value="output" data-testid="tab-output">Output</TabsTrigger>
                <TabsTrigger value="steps" data-testid="tab-steps">Steps ({conversionResult?.steps.length || 0})</TabsTrigger>
                <TabsTrigger value="warnings" data-testid="tab-warnings">
                  Warnings ({conversionResult?.warnings.length || 0})
                </TabsTrigger>
              </TabsList>

              <TabsContent value="output">
                {conversionResult ? (
                  <Tabs value={activeTab} onValueChange={setActiveTab}>
                    <TabsList className="mb-2">
                      <TabsTrigger value="powerquery" className="text-xs" data-testid="tab-powerquery">
                        M (Power Query)
                      </TabsTrigger>
                      <TabsTrigger value="dax" className="text-xs" data-testid="tab-dax">
                        DAX
                      </TabsTrigger>
                    </TabsList>
                    
                    <TabsContent value="powerquery">
                      <div className="relative">
                        <ScrollArea className="h-52 bg-violet-500/5 rounded p-3 font-mono text-xs border border-violet-500/10">
                          <pre data-testid="output-powerquery">{conversionResult.powerQuery}</pre>
                        </ScrollArea>
                        <div className="absolute top-2 right-2 flex gap-1">
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => copyToClipboard(conversionResult.powerQuery, "M")}
                            className="h-7 px-2"
                            data-testid="button-copy-powerquery"
                          >
                            <Copy className="h-3 w-3" />
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => downloadCode(conversionResult.powerQuery, "mapping_conversion.pq")}
                            className="h-7 px-2"
                            data-testid="button-download-powerquery"
                          >
                            <Download className="h-3 w-3" />
                          </Button>
                        </div>
                      </div>
                    </TabsContent>
                    
                    <TabsContent value="dax">
                      <div className="relative">
                        <ScrollArea className="h-52 bg-violet-500/5 rounded p-3 font-mono text-xs border border-violet-500/10">
                          <pre data-testid="output-dax">{conversionResult.dax}</pre>
                        </ScrollArea>
                        <div className="absolute top-2 right-2 flex gap-1">
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => copyToClipboard(conversionResult.dax, "DAX")}
                            className="h-7 px-2"
                            data-testid="button-copy-dax"
                          >
                            <Copy className="h-3 w-3" />
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => downloadCode(conversionResult.dax, "mapping_conversion.dax")}
                            className="h-7 px-2"
                            data-testid="button-download-dax"
                          >
                            <Download className="h-3 w-3" />
                          </Button>
                        </div>
                      </div>
                    </TabsContent>
                  </Tabs>
                ) : (
                  <div className="h-52 flex items-center justify-center text-muted-foreground bg-violet-500/5 rounded border border-violet-500/10">
                    <div className="text-center">
                      <Replace className="h-12 w-12 mx-auto mb-2 opacity-30" />
                      <p>Enter a Qlik mapping expression and click Convert</p>
                    </div>
                  </div>
                )}
              </TabsContent>

              <TabsContent value="steps">
                <ScrollArea className="h-64">
                  {conversionResult && conversionResult.steps.length > 0 ? (
                    <div className="space-y-3">
                      {conversionResult.steps.map((step, idx) => (
                        <div key={idx} className="border border-violet-500/10 rounded p-3" data-testid={`step-${step.step}`}>
                          <div className="flex items-center gap-2 mb-2">
                            <Badge className="bg-violet-500 text-white">{step.step}</Badge>
                            <span className="font-medium text-sm">{step.description}</span>
                          </div>
                          <div className="grid grid-cols-2 gap-2 text-xs">
                            <div className="bg-muted/50 p-2 rounded">
                              <div className="text-muted-foreground mb-1">Before:</div>
                              <code className="text-violet-600 dark:text-violet-400">{step.before}</code>
                            </div>
                            <div className="bg-green-500/10 p-2 rounded">
                              <div className="text-muted-foreground mb-1">After:</div>
                              <code className="text-green-600 dark:text-green-400">{step.after}</code>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="text-center text-muted-foreground py-8">
                      No conversion steps yet
                    </div>
                  )}
                </ScrollArea>
              </TabsContent>

              <TabsContent value="warnings">
                <ScrollArea className="h-64">
                  {conversionResult && conversionResult.warnings.length > 0 ? (
                    <div className="space-y-2">
                      {conversionResult.warnings.map((warning, idx) => (
                        <div
                          key={idx}
                          className="flex items-start gap-2 p-3 bg-amber-500/10 border border-amber-500/20 rounded"
                          data-testid={`warning-${idx + 1}`}
                        >
                          <AlertTriangle className="h-4 w-4 text-amber-500 mt-0.5 shrink-0" />
                          <span className="text-sm">{warning}</span>
                        </div>
                      ))}
                    </div>
                  ) : conversionResult ? (
                    <div className="flex items-center justify-center gap-2 py-8 text-green-600">
                      <CheckCircle2 className="h-5 w-5" />
                      <span>No warnings - conversion looks good!</span>
                    </div>
                  ) : (
                    <div className="text-center text-muted-foreground py-8">
                      No warnings yet
                    </div>
                  )}
                </ScrollArea>
              </TabsContent>
            </Tabs>
          </CardContent>
        </Card>
      </div>

      {conversionResult && conversionResult.patternsUsed.length > 0 && (
        <Card className="mb-6 border-violet-500/20">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <CheckCircle2 className="h-5 w-5 text-green-500" />
              Patterns Detected
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex flex-wrap gap-2">
              {conversionResult.patternsUsed.map((pattern, idx) => (
                <Badge key={idx} variant="outline" className="border-violet-500/30 bg-violet-500/5" data-testid={`pattern-${idx + 1}`}>
                  {pattern}
                </Badge>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      <Card className="border-violet-500/20">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Info className="h-5 w-5 text-violet-500" />
            Mapping Function Reference
          </CardTitle>
          <CardDescription>
            Key Qlik mapping functions and their Power BI equivalents
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="p-4 border border-violet-500/10 rounded bg-violet-500/5">
              <h3 className="font-semibold flex items-center gap-2 mb-2">
                <Table2 className="h-4 w-4 text-violet-500" />
                MAPPING LOAD
              </h3>
              <p className="text-sm text-muted-foreground mb-2">
                Creates an in-memory lookup table with key-value pairs.
              </p>
              <code className="text-xs bg-muted px-2 py-1 rounded block">
                MapName: MAPPING LOAD Key, Value FROM source;
              </code>
              <div className="mt-2 text-xs">
                <span className="text-violet-600 dark:text-violet-400">Power BI:</span> Create a separate query/table for lookups
              </div>
            </div>
            
            <div className="p-4 border border-violet-500/10 rounded bg-violet-500/5">
              <h3 className="font-semibold flex items-center gap-2 mb-2">
                <Replace className="h-4 w-4 text-violet-500" />
                APPLYMAP()
              </h3>
              <p className="text-sm text-muted-foreground mb-2">
                Returns the mapped value for a key, with optional default.
              </p>
              <code className="text-xs bg-muted px-2 py-1 rounded block">
                APPLYMAP('MapName', Field, DefaultValue)
              </code>
              <div className="mt-2 text-xs">
                <span className="text-violet-600 dark:text-violet-400">Power BI:</span> LOOKUPVALUE() or RELATED()
              </div>
            </div>
            
            <div className="p-4 border border-violet-500/10 rounded bg-violet-500/5">
              <h3 className="font-semibold flex items-center gap-2 mb-2">
                <Code2 className="h-4 w-4 text-violet-500" />
                MAPSUBSTRING()
              </h3>
              <p className="text-sm text-muted-foreground mb-2">
                Replaces all substrings in a field using the mapping table.
              </p>
              <code className="text-xs bg-muted px-2 py-1 rounded block">
                MAPSUBSTRING('MapName', TextField)
              </code>
              <div className="mt-2 text-xs">
                <span className="text-violet-600 dark:text-violet-400">Power BI:</span> SUBSTITUTE chain or M function
              </div>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
