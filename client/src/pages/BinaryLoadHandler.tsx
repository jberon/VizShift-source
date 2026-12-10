import { useState, useMemo } from "react";
import { useMutation } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import type { BinaryLoadParseResult } from "@shared/analytics";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useToast } from "@/hooks/use-toast";
import {
  FileCode2,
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
  Link2,
  FileText,
  FolderTree,
  GitBranch,
  AlertCircle,
  ChevronRight,
  ChevronDown,
  Database,
  Workflow,
  Package,
  ExternalLink,
  Star
} from "lucide-react";

interface ParsedDependency {
  id: string;
  type: "binary" | "include" | "must_include";
  path: string;
  rawStatement: string;
  lineNumber: number;
  resolved: boolean;
  children: ParsedDependency[];
}

interface ParseResult {
  dependencies: ParsedDependency[];
  summary: {
    totalBinary: number;
    totalInclude: number;
    totalMustInclude: number;
    circularRefs: string[];
  };
  warnings: string[];
}

interface MigrationPattern {
  qlikPattern: string;
  qlikExample: string;
  powerBIApproach: string;
  powerBIExample: string;
  notes: string[];
  complexity: "low" | "medium" | "high";
}

const migrationPatterns: MigrationPattern[] = [
  {
    qlikPattern: "BINARY [lib://path/app.qvw]",
    qlikExample: `BINARY [lib://DataSources/SalesApp.qvw];

// This loads all data from SalesApp.qvw
// into the current app's data model`,
    powerBIApproach: "Power BI Dataflow Reference or Shared Dataset",
    powerBIExample: `// Option 1: Reference a Dataflow
let
    Source = PowerPlatform.Dataflows([]),
    Workspace = Source{[workspaceName="Sales Analytics"]}[Data],
    Dataflow = Workspace{[dataflowName="Sales Dataflow"]}[Data],
    SalesTable = Dataflow{[tableName="Sales"]}[Data]
in
    SalesTable

// Option 2: Use DirectQuery to Shared Dataset
// Connect via "Power BI datasets" in Get Data`,
    notes: [
      "Dataflows provide reusable data preparation logic",
      "Shared datasets enable single source of truth",
      "DirectQuery to datasets maintains live connection",
      "Consider composite models for mixed scenarios"
    ],
    complexity: "medium"
  },
  {
    qlikPattern: "$(Include=lib://path/script.qvs)",
    qlikExample: `$(Include=lib://Scripts/Common/DateFunctions.qvs);
$(Include=lib://Scripts/Common/Variables.qvs);

// Includes are executed inline
// Variables and functions become available`,
    powerBIApproach: "Power Query Parameters or Shared Functions",
    powerBIExample: `// Define as Query Parameter
"SalesStartDate" = #date(2024, 1, 1) meta [IsParameterQuery=true]

// Or as Shared Function in Power Query
let
    FormatDate = (inputDate as date) =>
        Date.ToText(inputDate, "yyyy-MM-dd"),
    
    CalculateFiscalYear = (inputDate as date) =>
        if Date.Month(inputDate) >= 7 
        then Date.Year(inputDate) + 1 
        else Date.Year(inputDate)
in
    [FormatDate = FormatDate, CalculateFiscalYear = CalculateFiscalYear]

// Reference in other queries
= SharedFunctions[FormatDate](Today())`,
    notes: [
      "Parameters can be managed centrally",
      "Functions can be stored in separate queries",
      "Use query groups to organize shared logic",
      "Consider Dataflows for enterprise-wide sharing"
    ],
    complexity: "low"
  },
  {
    qlikPattern: "$(Must_Include=lib://path/required.qvs)",
    qlikExample: `$(Must_Include=lib://Config/ConnectionStrings.qvs);
$(Must_Include=lib://Config/SecurityRules.qvs);

// Must_Include fails if file not found
// Critical for required configuration`,
    powerBIApproach: "Required Dependencies Checklist + Error Handling",
    powerBIExample: `// Validate required parameters exist
let
    RequiredParams = {"DatabaseServer", "StartDate", "Environment"},
    
    ValidateParams = List.Transform(RequiredParams, each 
        try Expression.Evaluate(_, #shared) 
        otherwise error "Required parameter '" & _ & "' is missing"
    ),
    
    Source = if List.IsEmpty(List.RemoveNulls(ValidateParams))
        then Sql.Database(DatabaseServer, "SalesDB")
        else error "Missing required configuration"
in
    Source

// Alternative: Use deployment pipelines with parameter rules
// Configure in Power BI service deployment settings`,
    notes: [
      "Implement validation at query start",
      "Use try/otherwise for graceful error handling",
      "Deployment pipelines can enforce required settings",
      "Document dependencies in query descriptions"
    ],
    complexity: "high"
  },
  {
    qlikPattern: "Nested Binary/Include Chain",
    qlikExample: `// App1.qvw
BINARY [lib://Data/MasterData.qvw];

// MasterData.qvw
$(Include=lib://Scripts/ETL/LoadProducts.qvs);
$(Include=lib://Scripts/ETL/LoadCustomers.qvs);

// Complex dependency chains are common`,
    powerBIApproach: "Dataflow Linked Entities + Query Dependencies",
    powerBIExample: `// Level 1: Foundation Dataflow (MasterData equivalent)
// Contains Products, Customers base tables

// Level 2: Intermediate Dataflow
let
    Source = PowerPlatform.Dataflows([]),
    FoundationDF = Source{[workspaceName="Enterprise"]}[Data],
    Products = FoundationDF{[dataflowName="Foundation"]}[Data],
    ProductsTable = Products{[tableName="Products"]}[Data],
    
    // Apply business logic
    EnrichedProducts = Table.AddColumn(ProductsTable, 
        "Category", each Text.Proper([CategoryCode]))
in
    EnrichedProducts

// Level 3: Semantic Model references Intermediate Dataflow`,
    notes: [
      "Design dataflow hierarchy to match dependency chain",
      "Use linked entities for efficient refresh",
      "Document lineage in dataflow descriptions",
      "Monitor refresh schedules for cascading updates"
    ],
    complexity: "high"
  },
  {
    qlikPattern: "Variable Includes",
    qlikExample: `$(Include=lib://Variables/Sales/vSalesVariables.qvs);

// Contents of vSalesVariables.qvs:
SET vCurrentYear = Year(Today());
SET vPriorYear = Year(Today()) - 1;
SET vSalesTarget = 1000000;
LET vActualSales = Sum(Amount);`,
    powerBIApproach: "DAX Variables, Measures, or Power Query Parameters",
    powerBIExample: `// As DAX Measures (for calculated values)
Current Year Sales = 
VAR CurrentYear = YEAR(TODAY())
RETURN
    CALCULATE([Total Sales], 'Date'[Year] = CurrentYear)

// As Power Query Parameters (for static values)
SalesTarget = 1000000 meta [IsParameterQuery=true]

// As Calculation Groups (for reusable logic)
-- In Tabular Editor:
CALCULATIONGROUP 'Time Intelligence'
    CALCULATIONITEM 'Current Year'
        = CALCULATE(SELECTEDMEASURE(), 
            YEAR('Date'[Date]) = YEAR(TODAY()))`,
    notes: [
      "SET variables → Power Query parameters or DAX variables",
      "LET expressions → DAX measures with RETURN",
      "Dynamic calculations → Calculation Groups",
      "Centralize in a dedicated measures table"
    ],
    complexity: "medium"
  }
];

const exampleScripts = [
  {
    name: "Enterprise Sales Application",
    script: `// Enterprise Sales Dashboard
BINARY [lib://DataWarehouse/CoreFactTables.qvw];

$(Include=lib://Scripts/Common/DateFunctions.qvs);
$(Include=lib://Scripts/Common/CurrencyConversion.qvs);
$(Must_Include=lib://Config/ConnectionStrings.qvs);

// Sales specific includes
$(Include=lib://Scripts/Sales/SalesCalculations.qvs);
$(Include=lib://Scripts/Sales/TerritoryMapping.qvs);

// Load additional data
LOAD * FROM [lib://DataSources/SalesTargets.qvd] (qvd);`,
    description: "Complex enterprise app with multiple dependencies"
  },
  {
    name: "Data Warehouse ETL",
    script: `// Master Data Warehouse ETL
$(Must_Include=lib://ETL/Config/DatabaseConnections.qvs);
$(Must_Include=lib://ETL/Config/RefreshParameters.qvs);

// Staging layer includes
$(Include=lib://ETL/Staging/ExtractCustomers.qvs);
$(Include=lib://ETL/Staging/ExtractProducts.qvs);
$(Include=lib://ETL/Staging/ExtractTransactions.qvs);

// Transform layer
$(Include=lib://ETL/Transform/CleanseData.qvs);
$(Include=lib://ETL/Transform/ApplyBusinessRules.qvs);

BINARY [lib://ETL/Output/DimensionTables.qvw];`,
    description: "ETL pipeline with staged includes"
  },
  {
    name: "Financial Reporting Suite",
    script: `// Financial Consolidation App
BINARY [lib://Finance/GLMasterData.qvw];
BINARY [lib://Finance/BudgetData.qvw];

$(Must_Include=lib://Finance/Config/ChartOfAccounts.qvs);
$(Must_Include=lib://Finance/Config/EntityHierarchy.qvs);

$(Include=lib://Finance/Calcs/Consolidation.qvs);
$(Include=lib://Finance/Calcs/Eliminations.qvs);
$(Include=lib://Finance/Calcs/CurrencyTranslation.qvs);

// Period close includes
$(Include=lib://Finance/Close/$(vCurrentPeriod)_Adjustments.qvs);`,
    description: "Finance app with dynamic includes"
  }
];

function parseQlikScript(script: string): ParseResult {
  const dependencies: ParsedDependency[] = [];
  const warnings: string[] = [];
  const lines = script.split('\n');
  const foundPaths = new Set<string>();
  let idCounter = 1;

  let totalBinary = 0;
  let totalInclude = 0;
  let totalMustInclude = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    const lineNumber = i + 1;

    const binaryMatch = line.match(/BINARY\s*\[([^\]]+)\]/i);
    if (binaryMatch) {
      const path = binaryMatch[1];
      totalBinary++;
      
      if (foundPaths.has(path.toLowerCase())) {
        warnings.push(`Duplicate BINARY reference: ${path} (line ${lineNumber})`);
      }
      foundPaths.add(path.toLowerCase());

      dependencies.push({
        id: `dep-${idCounter++}`,
        type: "binary",
        path,
        rawStatement: line,
        lineNumber,
        resolved: true,
        children: []
      });
    }

    const mustIncludeMatch = line.match(/\$\(Must_Include\s*=\s*([^)]+)\)/i);
    if (mustIncludeMatch) {
      const path = mustIncludeMatch[1];
      totalMustInclude++;

      if (foundPaths.has(path.toLowerCase())) {
        warnings.push(`Duplicate Must_Include reference: ${path} (line ${lineNumber})`);
      }
      foundPaths.add(path.toLowerCase());

      const hasDynamicVar = path.includes("$(");
      if (hasDynamicVar) {
        warnings.push(`Dynamic variable in Must_Include path: ${path} (line ${lineNumber}) - may cause runtime issues`);
      }

      dependencies.push({
        id: `dep-${idCounter++}`,
        type: "must_include",
        path,
        rawStatement: line,
        lineNumber,
        resolved: !hasDynamicVar,
        children: []
      });
    }

    const includeMatch = line.match(/\$\(Include\s*=\s*([^)]+)\)/i);
    if (includeMatch && !mustIncludeMatch) {
      const path = includeMatch[1];
      totalInclude++;

      if (foundPaths.has(path.toLowerCase())) {
        warnings.push(`Duplicate Include reference: ${path} (line ${lineNumber})`);
      }
      foundPaths.add(path.toLowerCase());

      const hasDynamicVar = path.includes("$(");
      if (hasDynamicVar) {
        warnings.push(`Dynamic variable in Include path: ${path} (line ${lineNumber}) - requires manual migration`);
      }

      dependencies.push({
        id: `dep-${idCounter++}`,
        type: "include",
        path,
        rawStatement: line,
        lineNumber,
        resolved: !hasDynamicVar,
        children: []
      });
    }
  }

  const circularRefs: string[] = [];
  const pathGroups = new Map<string, string[]>();
  dependencies.forEach(dep => {
    const dir = dep.path.split('/').slice(0, -1).join('/');
    if (!pathGroups.has(dir)) {
      pathGroups.set(dir, []);
    }
    pathGroups.get(dir)!.push(dep.path);
  });

  if (totalBinary > 1) {
    warnings.push("Multiple BINARY statements detected - only one is typically supported per app");
  }

  return {
    dependencies,
    summary: {
      totalBinary,
      totalInclude,
      totalMustInclude,
      circularRefs
    },
    warnings
  };
}

function DependencyTree({ dependencies }: { dependencies: ParsedDependency[] }) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const toggleExpand = (id: string) => {
    const newExpanded = new Set(expanded);
    if (newExpanded.has(id)) {
      newExpanded.delete(id);
    } else {
      newExpanded.add(id);
    }
    setExpanded(newExpanded);
  };

  const getTypeIcon = (type: ParsedDependency["type"]) => {
    switch (type) {
      case "binary":
        return <Database className="h-4 w-4 text-violet-500" />;
      case "include":
        return <FileText className="h-4 w-4 text-blue-500" />;
      case "must_include":
        return <AlertCircle className="h-4 w-4 text-amber-500" />;
    }
  };

  const getTypeBadge = (type: ParsedDependency["type"]) => {
    switch (type) {
      case "binary":
        return <Badge className="bg-violet-500/10 text-violet-600 dark:text-violet-400 border-violet-500/30">BINARY</Badge>;
      case "include":
        return <Badge className="bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/30">INCLUDE</Badge>;
      case "must_include":
        return <Badge className="bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30">MUST_INCLUDE</Badge>;
    }
  };

  if (dependencies.length === 0) {
    return (
      <div className="text-center py-8 text-muted-foreground">
        <FolderTree className="h-12 w-12 mx-auto mb-3 opacity-50" />
        <p>No dependencies detected</p>
        <p className="text-sm">Parse a script to see the dependency tree</p>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {dependencies.map((dep) => (
        <div 
          key={dep.id} 
          className="border rounded-md p-3 hover-elevate"
          data-testid={`dependency-item-${dep.id}`}
        >
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="icon"
              className="h-6 w-6"
              onClick={() => toggleExpand(dep.id)}
              data-testid={`button-expand-${dep.id}`}
            >
              {expanded.has(dep.id) ? (
                <ChevronDown className="h-4 w-4" />
              ) : (
                <ChevronRight className="h-4 w-4" />
              )}
            </Button>
            {getTypeIcon(dep.type)}
            <span className="font-mono text-sm flex-1 truncate">{dep.path}</span>
            {getTypeBadge(dep.type)}
            <Badge variant="outline" className="text-xs">Line {dep.lineNumber}</Badge>
          </div>
          
          {expanded.has(dep.id) && (
            <div className="mt-3 pl-8 space-y-2">
              <div className="text-sm">
                <span className="text-muted-foreground">Raw statement:</span>
                <code className="ml-2 px-2 py-1 bg-muted rounded text-xs">{dep.rawStatement}</code>
              </div>
              <div className="text-sm flex items-center gap-2">
                <span className="text-muted-foreground">Status:</span>
                {dep.resolved ? (
                  <span className="flex items-center gap-1 text-green-600 dark:text-green-400">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Resolved
                  </span>
                ) : (
                  <span className="flex items-center gap-1 text-amber-600 dark:text-amber-400">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    Dynamic path - requires review
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function DependencyGraph({ dependencies }: { dependencies: ParsedDependency[] }) {
  const groupedDeps = useMemo(() => {
    const groups = new Map<string, ParsedDependency[]>();
    
    dependencies.forEach(dep => {
      const parts = dep.path.split('/');
      const category = parts.length > 2 ? parts.slice(0, 3).join('/') : parts[0];
      
      if (!groups.has(category)) {
        groups.set(category, []);
      }
      groups.get(category)!.push(dep);
    });

    return Array.from(groups.entries());
  }, [dependencies]);

  if (dependencies.length === 0) {
    return (
      <div className="text-center py-12 text-muted-foreground">
        <GitBranch className="h-12 w-12 mx-auto mb-3 opacity-50" />
        <p>No dependencies to visualize</p>
        <p className="text-sm">Parse a script to see the dependency graph</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-center gap-8 pb-4 border-b">
        <div className="text-center">
          <div className="w-16 h-16 rounded-full bg-violet-500/20 flex items-center justify-center mx-auto mb-2">
            <FileCode2 className="h-8 w-8 text-violet-500" />
          </div>
          <span className="text-sm font-medium">Current App</span>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {groupedDeps.map(([category, deps]) => (
          <Card key={category} className="border-violet-500/20" data-testid={`graph-group-${category}`}>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm flex items-center gap-2">
                <FolderTree className="h-4 w-4 text-violet-500" />
                {category}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-2">
                {deps.map(dep => (
                  <div 
                    key={dep.id} 
                    className="flex items-center gap-2 text-xs p-2 rounded bg-muted/50"
                  >
                    {dep.type === "binary" && <Database className="h-3.5 w-3.5 text-violet-500 shrink-0" />}
                    {dep.type === "include" && <FileText className="h-3.5 w-3.5 text-blue-500 shrink-0" />}
                    {dep.type === "must_include" && <AlertCircle className="h-3.5 w-3.5 text-amber-500 shrink-0" />}
                    <span className="truncate font-mono">{dep.path.split('/').pop()}</span>
                    <ArrowRight className="h-3 w-3 text-muted-foreground shrink-0" />
                    <span className="text-muted-foreground shrink-0">App</span>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="flex items-center justify-center gap-4 pt-4 border-t">
        <div className="flex items-center gap-2 text-sm">
          <Database className="h-4 w-4 text-violet-500" />
          <span>Binary Load</span>
        </div>
        <div className="flex items-center gap-2 text-sm">
          <FileText className="h-4 w-4 text-blue-500" />
          <span>Include</span>
        </div>
        <div className="flex items-center gap-2 text-sm">
          <AlertCircle className="h-4 w-4 text-amber-500" />
          <span>Must Include</span>
        </div>
      </div>
    </div>
  );
}

function getComplexityColor(complexity: "low" | "medium" | "high") {
  switch (complexity) {
    case "low":
      return "bg-green-500/10 text-green-600 dark:text-green-400 border-green-500/30";
    case "medium":
      return "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30";
    case "high":
      return "bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/30";
  }
}

export default function BinaryLoadHandler() {
  const { toast } = useToast();
  const [qlikScript, setQlikScript] = useState("");
  const [parseResult, setParseResult] = useState<ParseResult | null>(null);
  const [activeTab, setActiveTab] = useState("parser");
  const [expandedPattern, setExpandedPattern] = useState<number | null>(null);

  const parseMutation = useMutation<BinaryLoadParseResult, Error, string>({
    mutationFn: async (script: string) => {
      const res = await apiRequest("POST", "/api/analytics/binary-load-parse", { script });
      return (await res.json()) as BinaryLoadParseResult;
    },
    onSuccess: (result) => {
      setParseResult(result as unknown as ParseResult);
      const total = result.summary.totalBinary + result.summary.totalInclude + result.summary.totalMustInclude;
      if (total > 0) {
        toast({
          title: `${total} Dependencies Detected`,
          description: `Found ${result.summary.totalBinary} Binary, ${result.summary.totalInclude} Include, ${result.summary.totalMustInclude} Must_Include`,
        });
      } else {
        toast({ title: "No dependencies found", description: "The script doesn't contain Binary Load or Include statements" });
      }
    },
    onError: (e: Error) => toast({ title: "Parse failed", description: e.message, variant: "destructive" }),
  });

  const handleParse = () => {
    if (!qlikScript.trim()) {
      toast({ title: "No script entered", description: "Please enter a Qlik script to parse", variant: "destructive" });
      return;
    }
    parseMutation.mutate(qlikScript);
  };

  const loadExample = (example: typeof exampleScripts[0]) => {
    setQlikScript(example.script);
    setParseResult(null);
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

  const exportAsJson = () => {
    if (!parseResult) return;
    const blob = new Blob([JSON.stringify(parseResult, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "binary_include_analysis.json";
    a.click();
    URL.revokeObjectURL(url);
    toast({
      title: "Exported",
      description: "Analysis exported as JSON"
    });
  };

  return (
    <div className="container mx-auto p-6 max-w-7xl">
      <div className="mb-8">
        <div className="flex items-center gap-3 mb-2">
          <FileCode2 className="h-8 w-8 text-violet-500" />
          <h1 className="text-3xl font-bold" data-testid="text-page-title">Binary Load / INCLUDE Handler</h1>
          <Badge className="bg-violet-500/10 text-violet-600 dark:text-violet-400 border-violet-500/30">Qlik Migration</Badge>
        </div>
        <p className="text-muted-foreground text-lg">
          Migrate Qlik Binary Load and INCLUDE script patterns to Power BI/Fabric equivalents
        </p>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
        <TabsList className="grid w-full grid-cols-3 max-w-lg" data-testid="tabs-main">
          <TabsTrigger value="parser" data-testid="tab-parser">
            <FileCode2 className="h-4 w-4 mr-2" />
            Script Parser
          </TabsTrigger>
          <TabsTrigger value="patterns" data-testid="tab-patterns">
            <Workflow className="h-4 w-4 mr-2" />
            Migration Patterns
          </TabsTrigger>
          <TabsTrigger value="graph" data-testid="tab-graph">
            <GitBranch className="h-4 w-4 mr-2" />
            Dependency Graph
          </TabsTrigger>
        </TabsList>

        <TabsContent value="parser" className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card className="border-violet-500/20">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <FileCode2 className="h-5 w-5 text-violet-500" />
                  Qlik Script Input
                </CardTitle>
                <CardDescription>
                  Paste your Qlik script containing Binary Load or Include statements
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Textarea
                  className="font-mono text-sm h-64 resize-none mb-4"
                  value={qlikScript}
                  onChange={(e) => setQlikScript(e.target.value)}
                  placeholder={`// Paste your Qlik script here
BINARY [lib://DataWarehouse/MasterData.qvw];

$(Include=lib://Scripts/Common/Variables.qvs);
$(Must_Include=lib://Config/ConnectionStrings.qvs);`}
                  data-testid="input-qlik-script"
                />
                <div className="flex gap-2 mb-4">
                  <Button
                    onClick={handleParse}
                    disabled={parseMutation.isPending || !qlikScript.trim()}
                    className="flex-1 bg-violet-600 hover:bg-violet-700"
                    data-testid="button-parse"
                  >
                    {parseMutation.isPending ? (
                      <>
                        <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                        Parsing...
                      </>
                    ) : (
                      <>
                        <Play className="h-4 w-4 mr-2" />
                        Parse Script
                      </>
                    )}
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => {
                      setQlikScript("");
                      setParseResult(null);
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
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div>
                    <CardTitle className="flex items-center gap-2">
                      <FolderTree className="h-5 w-5 text-violet-500" />
                      Detected Dependencies
                    </CardTitle>
                    <CardDescription>
                      Parsed Binary Load and Include statements
                    </CardDescription>
                  </div>
                  {parseResult && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={exportAsJson}
                      data-testid="button-export"
                    >
                      <Download className="h-4 w-4 mr-2" />
                      Export
                    </Button>
                  )}
                </div>
              </CardHeader>
              <CardContent>
                {parseResult && (
                  <div className="mb-4 grid grid-cols-3 gap-3">
                    <div className="p-3 rounded-md bg-violet-500/10 border border-violet-500/20">
                      <div className="text-2xl font-bold text-violet-600 dark:text-violet-400">
                        {parseResult.summary.totalBinary}
                      </div>
                      <div className="text-xs text-muted-foreground">Binary Load</div>
                    </div>
                    <div className="p-3 rounded-md bg-blue-500/10 border border-blue-500/20">
                      <div className="text-2xl font-bold text-blue-600 dark:text-blue-400">
                        {parseResult.summary.totalInclude}
                      </div>
                      <div className="text-xs text-muted-foreground">Include</div>
                    </div>
                    <div className="p-3 rounded-md bg-amber-500/10 border border-amber-500/20">
                      <div className="text-2xl font-bold text-amber-600 dark:text-amber-400">
                        {parseResult.summary.totalMustInclude}
                      </div>
                      <div className="text-xs text-muted-foreground">Must Include</div>
                    </div>
                  </div>
                )}

                {parseResult?.warnings && parseResult.warnings.length > 0 && (
                  <div className="mb-4 p-3 rounded-md bg-amber-500/10 border border-amber-500/20">
                    <div className="flex items-center gap-2 mb-2">
                      <AlertTriangle className="h-4 w-4 text-amber-500" />
                      <span className="font-medium text-sm">Warnings</span>
                    </div>
                    <ul className="text-sm space-y-1">
                      {parseResult.warnings.map((warning, idx) => (
                        <li key={idx} className="text-muted-foreground">
                          {warning}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <ScrollArea className="h-80">
                  <DependencyTree dependencies={parseResult?.dependencies || []} />
                </ScrollArea>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="patterns" className="space-y-6">
          <Card className="border-violet-500/20">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <BookOpen className="h-5 w-5 text-violet-500" />
                Migration Patterns Reference
              </CardTitle>
              <CardDescription>
                Common Qlik patterns and their Power BI/Fabric equivalents
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ScrollArea className="h-[600px]">
                <div className="space-y-4">
                  {migrationPatterns.map((pattern, idx) => (
                    <Card 
                      key={idx} 
                      className="border-violet-500/20"
                      data-testid={`pattern-card-${idx + 1}`}
                    >
                      <CardHeader className="pb-2">
                        <div className="flex items-center justify-between flex-wrap gap-2">
                          <CardTitle className="text-base flex items-center gap-2">
                            <Package className="h-4 w-4 text-violet-500" />
                            {pattern.qlikPattern}
                          </CardTitle>
                          <Badge className={getComplexityColor(pattern.complexity)}>
                            {pattern.complexity.charAt(0).toUpperCase() + pattern.complexity.slice(1)} Complexity
                          </Badge>
                        </div>
                      </CardHeader>
                      <CardContent className="space-y-4">
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          <div>
                            <div className="flex items-center justify-between mb-2">
                              <h4 className="text-sm font-medium flex items-center gap-2">
                                <span className="text-violet-500">Qlik</span> Source
                              </h4>
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => copyToClipboard(pattern.qlikExample)}
                                data-testid={`button-copy-qlik-${idx + 1}`}
                              >
                                <Copy className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                            <pre className="p-3 bg-muted rounded-md text-xs overflow-x-auto">
                              <code>{pattern.qlikExample}</code>
                            </pre>
                          </div>
                          <div>
                            <div className="flex items-center justify-between mb-2">
                              <h4 className="text-sm font-medium flex items-center gap-2">
                                <span className="text-amber-500">Power BI</span> {pattern.powerBIApproach}
                              </h4>
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => copyToClipboard(pattern.powerBIExample)}
                                data-testid={`button-copy-pbi-${idx + 1}`}
                              >
                                <Copy className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                            <pre className="p-3 bg-muted rounded-md text-xs overflow-x-auto">
                              <code>{pattern.powerBIExample}</code>
                            </pre>
                          </div>
                        </div>

                        <div className="pt-3 border-t">
                          <div className="flex items-start gap-2">
                            <Lightbulb className="h-4 w-4 text-amber-500 mt-0.5 shrink-0" />
                            <div>
                              <h4 className="text-sm font-medium mb-2">Migration Notes</h4>
                              <ul className="text-sm text-muted-foreground space-y-1">
                                {pattern.notes.map((note, noteIdx) => (
                                  <li key={noteIdx} className="flex items-start gap-2">
                                    <ChevronRight className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                                    {note}
                                  </li>
                                ))}
                              </ul>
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

          <Card className="border-violet-500/20">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Info className="h-5 w-5 text-violet-500" />
                Migration Decision Guide
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="p-4 rounded-md bg-violet-500/10 border border-violet-500/20">
                  <Database className="h-6 w-6 text-violet-500 mb-2" />
                  <h4 className="font-medium mb-2">Binary Load</h4>
                  <p className="text-sm text-muted-foreground mb-3">
                    Loads entire data model from another app
                  </p>
                  <div className="text-sm space-y-1">
                    <div className="flex items-center gap-2">
                      <ArrowRight className="h-3.5 w-3.5 text-violet-500" />
                      <span>Dataflows for shared data</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <ArrowRight className="h-3.5 w-3.5 text-violet-500" />
                      <span>Shared datasets for reuse</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <ArrowRight className="h-3.5 w-3.5 text-violet-500" />
                      <span>DirectQuery for live data</span>
                    </div>
                  </div>
                </div>
                <div className="p-4 rounded-md bg-blue-500/10 border border-blue-500/20">
                  <FileText className="h-6 w-6 text-blue-500 mb-2" />
                  <h4 className="font-medium mb-2">Include Files</h4>
                  <p className="text-sm text-muted-foreground mb-3">
                    Reusable script snippets and variables
                  </p>
                  <div className="text-sm space-y-1">
                    <div className="flex items-center gap-2">
                      <ArrowRight className="h-3.5 w-3.5 text-blue-500" />
                      <span>Parameters for values</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <ArrowRight className="h-3.5 w-3.5 text-blue-500" />
                      <span>Shared functions in queries</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <ArrowRight className="h-3.5 w-3.5 text-blue-500" />
                      <span>Calculation groups for logic</span>
                    </div>
                  </div>
                </div>
                <div className="p-4 rounded-md bg-amber-500/10 border border-amber-500/20">
                  <AlertCircle className="h-6 w-6 text-amber-500 mb-2" />
                  <h4 className="font-medium mb-2">Must_Include</h4>
                  <p className="text-sm text-muted-foreground mb-3">
                    Required configuration files
                  </p>
                  <div className="text-sm space-y-1">
                    <div className="flex items-center gap-2">
                      <ArrowRight className="h-3.5 w-3.5 text-amber-500" />
                      <span>Deployment pipelines</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <ArrowRight className="h-3.5 w-3.5 text-amber-500" />
                      <span>Parameter validation</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <ArrowRight className="h-3.5 w-3.5 text-amber-500" />
                      <span>Error handling patterns</span>
                    </div>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="graph" className="space-y-6">
          <Card className="border-violet-500/20">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <GitBranch className="h-5 w-5 text-violet-500" />
                Dependency Visualization
              </CardTitle>
              <CardDescription>
                Visual representation of script dependencies and relationships
              </CardDescription>
            </CardHeader>
            <CardContent>
              <DependencyGraph dependencies={parseResult?.dependencies || []} />
            </CardContent>
          </Card>

          {parseResult && parseResult.dependencies.length > 0 && (
            <Card className="border-violet-500/20">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Link2 className="h-5 w-5 text-violet-500" />
                  Dependency Summary
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <h4 className="text-sm font-medium mb-3">By Type</h4>
                    <div className="space-y-2">
                      <div className="flex items-center justify-between p-2 rounded bg-muted/50">
                        <div className="flex items-center gap-2">
                          <Database className="h-4 w-4 text-violet-500" />
                          <span className="text-sm">Binary Load</span>
                        </div>
                        <Badge variant="outline">{parseResult.summary.totalBinary}</Badge>
                      </div>
                      <div className="flex items-center justify-between p-2 rounded bg-muted/50">
                        <div className="flex items-center gap-2">
                          <FileText className="h-4 w-4 text-blue-500" />
                          <span className="text-sm">Include</span>
                        </div>
                        <Badge variant="outline">{parseResult.summary.totalInclude}</Badge>
                      </div>
                      <div className="flex items-center justify-between p-2 rounded bg-muted/50">
                        <div className="flex items-center gap-2">
                          <AlertCircle className="h-4 w-4 text-amber-500" />
                          <span className="text-sm">Must Include</span>
                        </div>
                        <Badge variant="outline">{parseResult.summary.totalMustInclude}</Badge>
                      </div>
                    </div>
                  </div>
                  <div>
                    <h4 className="text-sm font-medium mb-3">Migration Effort</h4>
                    <div className="space-y-3">
                      <div>
                        <div className="flex items-center justify-between text-sm mb-1">
                          <span>Overall Complexity</span>
                          <span className="font-medium">
                            {parseResult.dependencies.length > 8 ? "High" : 
                             parseResult.dependencies.length > 4 ? "Medium" : "Low"}
                          </span>
                        </div>
                        <div className="h-2 bg-muted rounded-full overflow-hidden">
                          <div 
                            className="h-full bg-violet-500 transition-all"
                            style={{ 
                              width: `${Math.min(100, parseResult.dependencies.length * 10)}%` 
                            }}
                          />
                        </div>
                      </div>
                      <div className="text-sm text-muted-foreground">
                        <p className="flex items-center gap-2">
                          <CheckCircle2 className="h-3.5 w-3.5 text-green-500" />
                          {parseResult.dependencies.filter(d => d.resolved).length} resolved paths
                        </p>
                        <p className="flex items-center gap-2">
                          <AlertTriangle className="h-3.5 w-3.5 text-amber-500" />
                          {parseResult.dependencies.filter(d => !d.resolved).length} dynamic paths to review
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
