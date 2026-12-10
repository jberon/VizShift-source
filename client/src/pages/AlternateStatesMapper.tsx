import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import type { AlternateStateRecommendationsResult } from "@shared/analytics";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { useToast } from "@/hooks/use-toast";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import {
  Layers,
  ArrowRight,
  Copy,
  Download,
  Plus,
  Trash2,
  AlertTriangle,
  CheckCircle2,
  Info,
  Lightbulb,
  BookOpen,
  Zap,
  GitCompare,
  Calendar,
  DollarSign,
  Globe,
  BarChart3,
  Filter,
  Bookmark,
  Sliders,
  Settings2,
  FileText
} from "lucide-react";

interface AlternateStateDefinition {
  id: string;
  stateName: string;
  associatedObjects: string;
  expressions: string;
  purpose: string;
  useCase: "period_comparison" | "scenario_analysis" | "independent_filtering" | "custom";
}

interface MigrationRecommendation {
  pattern: string;
  complexity: "low" | "medium" | "high";
  description: string;
  daxCode: string;
}

const powerBIPatterns = [
  {
    id: "slicer-disconnection",
    name: "Slicer Disconnection Technique",
    icon: Filter,
    complexity: "low" as const,
    description: "Create a disconnected table for slicer values that doesn't affect the main data model",
    useCases: ["Independent filtering", "What-if analysis", "Parameter selection"],
    daxCode: `// Step 1: Create a disconnected table
ComparisonPeriod = DATATABLE(
    "Period", STRING,
    {
        {"Current Year"},
        {"Prior Year"},
        {"Budget"}
    }
)

// Step 2: Create measure using SWITCH
Sales by Selection = 
SWITCH(
    SELECTEDVALUE('ComparisonPeriod'[Period]),
    "Current Year", [Current Year Sales],
    "Prior Year", [Prior Year Sales],
    "Budget", [Budget Amount],
    [Current Year Sales]
)`,
    qlikEquivalent: `// Qlik with Alternate States
Sum({State1} Sales)  // State1 = Current Year
Sum({State2} Sales)  // State2 = Prior Year`
  },
  {
    id: "what-if-parameters",
    name: "What-If Parameters",
    icon: Sliders,
    complexity: "low" as const,
    description: "Built-in Power BI feature for creating parameter tables with automatic slicer generation",
    useCases: ["Scenario modeling", "Sensitivity analysis", "Growth projections"],
    daxCode: `// What-If parameter creates automatically:
// 1. A parameter table (e.g., GrowthRate Value)
// 2. A measure (GrowthRate Value)
// 3. A slicer

// Use in measures:
Projected Sales = 
[Total Sales] * (1 + 'GrowthRate'[GrowthRate Value])

// For comparison scenarios:
Scenario Sales = 
SWITCH(
    SELECTEDVALUE('Scenario'[Scenario]),
    "Best Case", [Total Sales] * 1.2,
    "Worst Case", [Total Sales] * 0.8,
    "Base Case", [Total Sales]
)`,
    qlikEquivalent: `// Qlik with Variables + Alternate States
=Sum(Sales) * (1 + $(vGrowthRate))
// Each alternate state can have different variable values`
  },
  {
    id: "calculatetable-filters",
    name: "CALCULATETABLE with Separate Filters",
    icon: Settings2,
    complexity: "medium" as const,
    description: "Use CALCULATETABLE to create virtual tables with specific filter contexts",
    useCases: ["Complex comparisons", "Cohort analysis", "Specific filter combinations"],
    daxCode: `// Create measures with specific filter contexts
Current Year Sales = 
CALCULATE(
    SUM(Sales[Amount]),
    YEAR(Sales[Date]) = YEAR(TODAY())
)

Prior Year Sales = 
CALCULATE(
    SUM(Sales[Amount]),
    YEAR(Sales[Date]) = YEAR(TODAY()) - 1
)

// Comparison using CALCULATETABLE
YoY Comparison = 
VAR CurrentYearData = 
    CALCULATETABLE(
        Sales,
        YEAR(Sales[Date]) = YEAR(TODAY())
    )
VAR PriorYearData = 
    CALCULATETABLE(
        Sales,
        YEAR(Sales[Date]) = YEAR(TODAY()) - 1
    )
RETURN
    SUMX(CurrentYearData, Sales[Amount]) - 
    SUMX(PriorYearData, Sales[Amount])`,
    qlikEquivalent: `// Qlik Set Analysis
Sum({$<Year={$(=Year(Today()))}>} Sales)
Sum({$<Year={$(=Year(Today())-1)}>} Sales)`
  },
  {
    id: "bookmarks",
    name: "Bookmarks for State Snapshots",
    icon: Bookmark,
    complexity: "low" as const,
    description: "Use Power BI bookmarks to capture and switch between filter states",
    useCases: ["Presentation scenarios", "Saved views", "Toggle between states"],
    daxCode: `// Bookmarks don't require DAX code
// They capture:
// - Filter states
// - Slicer selections
// - Visual visibility
// - Page navigation

// However, you can create measures to show bookmark info:
Current View = 
"This view shows: " & 
    SELECTEDVALUE('View'[ViewName], "Default View")

// Use with buttons for bookmark navigation
// Configure in Power BI Desktop:
// View > Bookmarks > Add Bookmark`,
    qlikEquivalent: `// Qlik Alternate States with Bookmarks
// Bookmarks can capture alternate state selections
// Each bookmark saves the state of all alternate states`
  },
  {
    id: "field-parameters",
    name: "Field Parameters for Dynamic Switching",
    icon: Zap,
    complexity: "medium" as const,
    description: "Use field parameters (Power BI 2022+) to dynamically switch between measures or dimensions",
    useCases: ["Dynamic measure selection", "Flexible axis switching", "Multi-metric dashboards"],
    daxCode: `// Field Parameter Definition (auto-generated by Power BI)
SalesMetric = {
    ("Total Sales", NAMEOF('Measures'[Total Sales]), 0),
    ("Quantity Sold", NAMEOF('Measures'[Quantity Sold]), 1),
    ("Profit Margin", NAMEOF('Measures'[Profit Margin]), 2)
}

// Use in visuals by adding to Values
// Users can switch via slicer

// For period comparison:
PeriodComparison = {
    ("Current Year", NAMEOF('Measures'[Current Year Sales]), 0),
    ("Prior Year", NAMEOF('Measures'[Prior Year Sales]), 1),
    ("YTD", NAMEOF('Measures'[YTD Sales]), 2),
    ("Budget", NAMEOF('Measures'[Budget Amount]), 3)
}`,
    qlikEquivalent: `// Qlik Alternate States for metric switching
$(=GetFieldSelections(MetricSelector))
// or
Sum({$(vAlternateState)} Sales)`
  },
  {
    id: "all-variations",
    name: "Multiple Measures with ALL() Variations",
    icon: BarChart3,
    complexity: "medium" as const,
    description: "Create multiple measures using ALL(), ALLEXCEPT(), and REMOVEFILTERS() to simulate independent selection",
    useCases: ["Independent filtering", "Benchmarking", "Percentage of total calculations"],
    daxCode: `// Ignore all filters
Total All Sales = 
CALCULATE(
    SUM(Sales[Amount]),
    ALL(Sales)
)

// Ignore specific column filters
Sales Ignoring Region = 
CALCULATE(
    SUM(Sales[Amount]),
    ALL(Sales[Region])
)

// Keep only specific filters
Sales by Product Only = 
CALCULATE(
    SUM(Sales[Amount]),
    ALLEXCEPT(Sales, Sales[Product])
)

// Percentage of total (like alternate state comparison)
% of Total = 
DIVIDE(
    SUM(Sales[Amount]),
    CALCULATE(SUM(Sales[Amount]), ALL(Sales))
)

// Compare to different selection context
Variance to Average = 
SUM(Sales[Amount]) - 
CALCULATE(
    AVERAGE(Sales[Amount]),
    ALL(Sales[Region])
)`,
    qlikEquivalent: `// Qlik Set Analysis ignoring selections
Sum({1} Sales)  // Ignore all
Sum({$<Region=>} Sales)  // Ignore Region
// Percentage
Sum(Sales) / Sum({1} Sales)`
  }
];

const sampleScenarios: AlternateStateDefinition[] = [
  {
    id: "1",
    stateName: "CurrentYear",
    associatedObjects: "Sales Chart, KPI Card, Trend Line",
    expressions: "Sum({CurrentYear} Sales), Count({CurrentYear} Orders)",
    purpose: "Display current year metrics for comparison",
    useCase: "period_comparison"
  },
  {
    id: "2",
    stateName: "PriorYear",
    associatedObjects: "Sales Chart, KPI Card, Trend Line",
    expressions: "Sum({PriorYear} Sales), Count({PriorYear} Orders)",
    purpose: "Display prior year metrics for YoY comparison",
    useCase: "period_comparison"
  },
  {
    id: "3",
    stateName: "BudgetState",
    associatedObjects: "Budget vs Actual Table, Variance Chart",
    expressions: "Sum({BudgetState} BudgetAmount)",
    purpose: "Independent budget filtering separate from actuals",
    useCase: "scenario_analysis"
  },
  {
    id: "4",
    stateName: "RegionA",
    associatedObjects: "Regional Comparison Panel, Map Visual",
    expressions: "Sum({RegionA<Region={'East'}>} Sales)",
    purpose: "First region slicer for side-by-side comparison",
    useCase: "independent_filtering"
  },
  {
    id: "5",
    stateName: "RegionB",
    associatedObjects: "Regional Comparison Panel, Map Visual",
    expressions: "Sum({RegionB<Region={'West'}>} Sales)",
    purpose: "Second region slicer for side-by-side comparison",
    useCase: "independent_filtering"
  }
];

const codeComparisons = [
  {
    scenario: "Current Year vs Prior Year",
    qlikCode: `// Qlik Alternate States
// State: CurrentYear
Sum({CurrentYear<Year={$(=Year(Today()))}>} Sales)

// State: PriorYear  
Sum({PriorYear<Year={$(=Year(Today())-1)}>} Sales)

// YoY Variance
Sum({CurrentYear} Sales) - Sum({PriorYear} Sales)`,
    daxCode: `// Power BI DAX Measures
Current Year Sales = 
CALCULATE(
    SUM(Sales[Amount]),
    YEAR(Sales[Date]) = YEAR(TODAY())
)

Prior Year Sales = 
CALCULATE(
    SUM(Sales[Amount]),
    YEAR(Sales[Date]) = YEAR(TODAY()) - 1
)

YoY Variance = 
[Current Year Sales] - [Prior Year Sales]`
  },
  {
    scenario: "Budget vs Actual Analysis",
    qlikCode: `// Qlik Alternate States
// State: Actual (default state $)
Sum({$} Sales)

// State: Budget
Sum({Budget} BudgetAmount)

// Variance
Sum({$} Sales) - Sum({Budget} BudgetAmount)

// With independent month selection
Sum({Budget<Month=P({$}Month)>} BudgetAmount)`,
    daxCode: `// Power BI DAX Measures
Actual Sales = 
SUM(Sales[Amount])

Budget Amount = 
SUM(Budget[Amount])

Variance = 
[Actual Sales] - [Budget Amount]

// With synchronized filtering
Budget Synced = 
CALCULATE(
    SUM(Budget[Amount]),
    TREATAS(VALUES(Sales[Month]), Budget[Month])
)`
  },
  {
    scenario: "Regional Comparison Slicers",
    qlikCode: `// Qlik Alternate States
// State: Region1
Sum({Region1<Region={'East'}>} Sales)

// State: Region2
Sum({Region2<Region={'West'}>} Sales)

// Dynamic label
=GetAlternateStateTitle('Region1')`,
    daxCode: `// Power BI with Disconnected Tables
// Create RegionSelector1 and RegionSelector2 tables

Region1 Sales = 
CALCULATE(
    SUM(Sales[Amount]),
    Sales[Region] = SELECTEDVALUE('RegionSelector1'[Region])
)

Region2 Sales = 
CALCULATE(
    SUM(Sales[Amount]),
    Sales[Region] = SELECTEDVALUE('RegionSelector2'[Region])
)

// For dynamic label
Selected Region 1 = 
SELECTEDVALUE('RegionSelector1'[Region], "No Selection")`
  },
  {
    scenario: "What-If Scenario Modeling",
    qlikCode: `// Qlik with Variables + Alternate States
// State: Scenario1
Sum({Scenario1} Sales) * $(vGrowthRate1)

// State: Scenario2
Sum({Scenario2} Sales) * $(vGrowthRate2)

// Switch between scenarios
=Pick($(vScenario), Sum({$} Sales)*1.1, Sum({$} Sales)*0.9)`,
    daxCode: `// Power BI What-If Parameters
// Create Growth Rate parameter (0% to 50%)

Projected Sales = 
[Total Sales] * (1 + 'Growth Rate'[Growth Rate Value])

// Multiple scenarios with SWITCH
Scenario Result = 
SWITCH(
    SELECTEDVALUE('Scenario'[Name]),
    "Optimistic", [Total Sales] * 1.2,
    "Pessimistic", [Total Sales] * 0.8,
    "Baseline", [Total Sales]
)`
  }
];

function getRecommendation(useCase: string): MigrationRecommendation {
  switch (useCase) {
    case "period_comparison":
      return {
        pattern: "Field Parameters + Measures",
        complexity: "medium",
        description: "Use field parameters to switch between time periods with pre-built measures for each period",
        daxCode: "See Field Parameters pattern for implementation"
      };
    case "scenario_analysis":
      return {
        pattern: "What-If Parameters",
        complexity: "low",
        description: "Leverage Power BI's built-in What-If parameters for scenario modeling",
        daxCode: "See What-If Parameters pattern for implementation"
      };
    case "independent_filtering":
      return {
        pattern: "Bookmarks + Slicer Groups",
        complexity: "low",
        description: "Use disconnected slicers with bookmarks to capture independent filter states",
        daxCode: "See Slicer Disconnection and Bookmarks patterns"
      };
    default:
      return {
        pattern: "Custom Approach",
        complexity: "high",
        description: "Requires custom implementation combining multiple patterns",
        daxCode: "Analyze specific requirements and combine appropriate patterns"
      };
  }
}

export default function AlternateStatesMapper() {
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState("overview");
  const [stateDefinitions, setStateDefinitions] = useState<AlternateStateDefinition[]>([]);
  const [newState, setNewState] = useState<Partial<AlternateStateDefinition>>({
    useCase: "period_comparison"
  });

  const addStateDefinition = () => {
    if (!newState.stateName?.trim()) {
      toast({
        title: "State name required",
        description: "Please enter a name for the alternate state",
        variant: "destructive"
      });
      return;
    }

    const state: AlternateStateDefinition = {
      id: Date.now().toString(),
      stateName: newState.stateName || "",
      associatedObjects: newState.associatedObjects || "",
      expressions: newState.expressions || "",
      purpose: newState.purpose || "",
      useCase: newState.useCase as AlternateStateDefinition["useCase"] || "custom"
    };

    setStateDefinitions([...stateDefinitions, state]);
    setNewState({ useCase: "period_comparison" });
    toast({ title: "Alternate state added" });
  };

  const removeStateDefinition = (id: string) => {
    setStateDefinitions(stateDefinitions.filter(s => s.id !== id));
    toast({ title: "State removed" });
  };

  const loadSampleScenarios = () => {
    setStateDefinitions(sampleScenarios);
    toast({ title: "Sample scenarios loaded", description: "5 example alternate states added" });
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    toast({ title: "Copied to clipboard" });
  };

  const getComplexityBadge = (complexity: string) => {
    switch (complexity) {
      case "low":
        return <Badge variant="default" className="bg-green-600">Low</Badge>;
      case "medium":
        return <Badge variant="default" className="bg-yellow-600">Medium</Badge>;
      case "high":
        return <Badge variant="default" className="bg-red-600">High</Badge>;
      default:
        return <Badge variant="secondary">Unknown</Badge>;
    }
  };

  const exportMutation = useMutation<AlternateStateRecommendationsResult, Error, void>({
    mutationFn: async () => {
      const payload = stateDefinitions.map((s) => ({
        id: s.id,
        stateName: s.stateName,
        associatedObjects: s.associatedObjects,
        expressions: s.expressions,
        purpose: s.purpose,
        useCase: s.useCase,
      }));
      const res = await apiRequest("POST", "/api/analytics/alternate-states-recommend", { stateDefinitions: payload });
      return (await res.json()) as AlternateStateRecommendationsResult;
    },
    onSuccess: (result) => {
      const blob = new Blob([result.migrationGuide], { type: "text/markdown" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "alternate-states-migration-guide.md";
      a.click();
      URL.revokeObjectURL(url);
      toast({ title: "Migration guide exported", description: `${result.summary.total} state(s): ${result.summary.low} low / ${result.summary.medium} medium / ${result.summary.high} high complexity` });
    },
    onError: (e: Error) => toast({ title: "Export failed", description: e.message, variant: "destructive" }),
  });

  const _legacyGuideTemplate = () => {
    const guideContent = `# Alternate States Migration Guide
Generated: ${new Date().toLocaleDateString()}

## Identified Alternate States
${stateDefinitions.map(s => `
### ${s.stateName}
- **Use Case**: ${s.useCase}
- **Purpose**: ${s.purpose}
- **Associated Objects**: ${s.associatedObjects}
- **Expressions**: ${s.expressions}
- **Recommended Pattern**: ${getRecommendation(s.useCase).pattern}
- **Complexity**: ${getRecommendation(s.useCase).complexity}
`).join("\n")}

## Recommended Power BI Patterns

${powerBIPatterns.map(p => `
### ${p.name}
**Complexity**: ${p.complexity}
**Description**: ${p.description}
**Use Cases**: ${p.useCases.join(", ")}

\`\`\`dax
${p.daxCode}
\`\`\`
`).join("\n")}

## Code Comparisons (Qlik vs DAX)

${codeComparisons.map(c => `
### ${c.scenario}

**Qlik Expression:**
\`\`\`
${c.qlikCode}
\`\`\`

**Power BI DAX:**
\`\`\`dax
${c.daxCode}
\`\`\`
`).join("\n")}
`;

    return guideContent;
  };
  void _legacyGuideTemplate;
  const exportMigrationGuide = () => exportMutation.mutate();

  const overallComplexity = stateDefinitions.length === 0 ? null :
    stateDefinitions.some(s => getRecommendation(s.useCase).complexity === "high") ? "high" :
    stateDefinitions.some(s => getRecommendation(s.useCase).complexity === "medium") ? "medium" : "low";

  return (
    <div className="container mx-auto p-6 max-w-7xl">
      <div className="mb-8">
        <div className="flex items-center gap-3 mb-2">
          <Layers className="h-8 w-8 text-primary" />
          <h1 className="text-3xl font-bold" data-testid="text-page-title">Alternate States Mapping Tool</h1>
          <Badge variant="default" className="bg-purple-600">Qlik to Power BI</Badge>
        </div>
        <p className="text-muted-foreground text-lg">
          Migrate Qlik Sense alternate states to Power BI workaround patterns
        </p>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
        <TabsList className="grid w-full grid-cols-5">
          <TabsTrigger value="overview" data-testid="tab-overview">
            <Info className="h-4 w-4 mr-2" />
            Overview
          </TabsTrigger>
          <TabsTrigger value="input" data-testid="tab-input">
            <Plus className="h-4 w-4 mr-2" />
            Define States
          </TabsTrigger>
          <TabsTrigger value="patterns" data-testid="tab-patterns">
            <Lightbulb className="h-4 w-4 mr-2" />
            Patterns
          </TabsTrigger>
          <TabsTrigger value="comparison" data-testid="tab-comparison">
            <GitCompare className="h-4 w-4 mr-2" />
            Code Comparison
          </TabsTrigger>
          <TabsTrigger value="recommendations" data-testid="tab-recommendations">
            <CheckCircle2 className="h-4 w-4 mr-2" />
            Recommendations
          </TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <BookOpen className="h-5 w-5" />
                What are Qlik Alternate States?
              </CardTitle>
              <CardDescription>
                Understanding alternate states and why they require special handling in Power BI
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-4 md:grid-cols-3">
                <Card className="bg-muted/50">
                  <CardContent className="pt-6">
                    <div className="flex items-center gap-2 mb-3">
                      <Filter className="h-5 w-5 text-blue-500" />
                      <h4 className="font-semibold">Independent Selection States</h4>
                    </div>
                    <p className="text-sm text-muted-foreground">
                      Alternate states in Qlik allow multiple independent selection states within the same app.
                      Each state maintains its own selection context, enabling users to compare different
                      filter combinations simultaneously without affecting each other.
                    </p>
                  </CardContent>
                </Card>

                <Card className="bg-muted/50">
                  <CardContent className="pt-6">
                    <div className="flex items-center gap-2 mb-3">
                      <GitCompare className="h-5 w-5 text-green-500" />
                      <h4 className="font-semibold">Comparison Analysis Use Cases</h4>
                    </div>
                    <p className="text-sm text-muted-foreground">
                      Common uses include comparing current vs prior periods, budget vs actual,
                      or different product lines. Users can select "2024" in one state and "2023"
                      in another to see side-by-side metrics without complex expressions.
                    </p>
                  </CardContent>
                </Card>

                <Card className="bg-muted/50">
                  <CardContent className="pt-6">
                    <div className="flex items-center gap-2 mb-3">
                      <BarChart3 className="h-5 w-5 text-purple-500" />
                      <h4 className="font-semibold">Before/After Scenarios</h4>
                    </div>
                    <p className="text-sm text-muted-foreground">
                      Alternate states enable "what-if" analysis by allowing users to set different
                      parameters in each state. Perfect for sensitivity analysis, scenario planning,
                      and showing the impact of changes before implementing them.
                    </p>
                  </CardContent>
                </Card>
              </div>

              <Separator />

              <div className="bg-yellow-500/10 border border-yellow-500/30 rounded-md p-4">
                <div className="flex items-start gap-3">
                  <AlertTriangle className="h-5 w-5 text-yellow-500 mt-0.5" />
                  <div>
                    <h4 className="font-semibold text-yellow-600 dark:text-yellow-400">Migration Challenge</h4>
                    <p className="text-sm mt-1">
                      Power BI does not have a direct equivalent to Qlik alternate states. Each alternate
                      state pattern requires a different workaround approach depending on the specific use case.
                      This tool helps identify the best pattern for your migration.
                    </p>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          <div className="grid gap-4 md:grid-cols-4">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">States Defined</CardTitle>
                <Layers className="h-4 w-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold" data-testid="text-states-count">{stateDefinitions.length}</div>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">Period Comparisons</CardTitle>
                <Calendar className="h-4 w-4 text-blue-500" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold" data-testid="text-period-count">
                  {stateDefinitions.filter(s => s.useCase === "period_comparison").length}
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">Scenario Analysis</CardTitle>
                <DollarSign className="h-4 w-4 text-green-500" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold" data-testid="text-scenario-count">
                  {stateDefinitions.filter(s => s.useCase === "scenario_analysis").length}
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">Overall Complexity</CardTitle>
                <AlertTriangle className="h-4 w-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div data-testid="text-overall-complexity">
                  {overallComplexity ? getComplexityBadge(overallComplexity) : 
                    <span className="text-muted-foreground text-sm">Add states to assess</span>}
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="input" className="space-y-6">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <Plus className="h-5 w-5" />
                    Define Alternate State
                  </CardTitle>
                  <CardDescription>
                    Enter details about your Qlik alternate states for migration analysis
                  </CardDescription>
                </div>
                <Button variant="outline" onClick={loadSampleScenarios} data-testid="btn-load-samples">
                  <FileText className="h-4 w-4 mr-2" />
                  Load Sample Scenarios
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="stateName">State Name</Label>
                  <Input
                    id="stateName"
                    placeholder="e.g., CurrentYear, BudgetState"
                    value={newState.stateName || ""}
                    onChange={(e) => setNewState({ ...newState, stateName: e.target.value })}
                    data-testid="input-state-name"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="useCase">Use Case</Label>
                  <Select
                    value={newState.useCase}
                    onValueChange={(val) => setNewState({ ...newState, useCase: val as AlternateStateDefinition["useCase"] })}
                  >
                    <SelectTrigger data-testid="select-use-case">
                      <SelectValue placeholder="Select use case" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="period_comparison">Period Comparison</SelectItem>
                      <SelectItem value="scenario_analysis">Scenario Analysis</SelectItem>
                      <SelectItem value="independent_filtering">Independent Filtering</SelectItem>
                      <SelectItem value="custom">Custom/Other</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="associatedObjects">Associated Objects</Label>
                <Input
                  id="associatedObjects"
                  placeholder="e.g., Sales Chart, KPI Card, Trend Line"
                  value={newState.associatedObjects || ""}
                  onChange={(e) => setNewState({ ...newState, associatedObjects: e.target.value })}
                  data-testid="input-associated-objects"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="expressions">Expressions Using This State</Label>
                <Textarea
                  id="expressions"
                  placeholder="e.g., Sum({CurrentYear} Sales), Count({CurrentYear} Orders)"
                  value={newState.expressions || ""}
                  onChange={(e) => setNewState({ ...newState, expressions: e.target.value })}
                  className="font-mono text-sm"
                  data-testid="input-expressions"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="purpose">Purpose/Use Case Description</Label>
                <Textarea
                  id="purpose"
                  placeholder="Describe what this alternate state is used for..."
                  value={newState.purpose || ""}
                  onChange={(e) => setNewState({ ...newState, purpose: e.target.value })}
                  data-testid="input-purpose"
                />
              </div>

              <Button onClick={addStateDefinition} className="w-full" data-testid="btn-add-state">
                <Plus className="h-4 w-4 mr-2" />
                Add Alternate State
              </Button>
            </CardContent>
          </Card>

          {stateDefinitions.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>Defined Alternate States</CardTitle>
                <CardDescription>{stateDefinitions.length} state(s) defined for migration</CardDescription>
              </CardHeader>
              <CardContent>
                <ScrollArea className="h-[400px]">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>State Name</TableHead>
                        <TableHead>Use Case</TableHead>
                        <TableHead>Objects</TableHead>
                        <TableHead>Recommended Pattern</TableHead>
                        <TableHead>Complexity</TableHead>
                        <TableHead className="w-12"></TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {stateDefinitions.map((state) => {
                        const recommendation = getRecommendation(state.useCase);
                        return (
                          <TableRow key={state.id} data-testid={`row-state-${state.id}`}>
                            <TableCell className="font-mono font-medium">{state.stateName}</TableCell>
                            <TableCell>
                              <Badge variant="outline">{state.useCase.replace("_", " ")}</Badge>
                            </TableCell>
                            <TableCell className="max-w-[200px] truncate">{state.associatedObjects}</TableCell>
                            <TableCell>{recommendation.pattern}</TableCell>
                            <TableCell>{getComplexityBadge(recommendation.complexity)}</TableCell>
                            <TableCell>
                              <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => removeStateDefinition(state.id)}
                                data-testid={`btn-remove-state-${state.id}`}
                              >
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </ScrollArea>
              </CardContent>
            </Card>
          )}
        </TabsContent>

        <TabsContent value="patterns" className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Lightbulb className="h-5 w-5" />
                Power BI Workaround Patterns
              </CardTitle>
              <CardDescription>
                {powerBIPatterns.length} patterns to replicate Qlik alternate state functionality
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Accordion type="single" collapsible className="w-full">
                {powerBIPatterns.map((pattern) => (
                  <AccordionItem key={pattern.id} value={pattern.id}>
                    <AccordionTrigger data-testid={`accordion-${pattern.id}`}>
                      <div className="flex items-center gap-3">
                        <pattern.icon className="h-5 w-5 text-primary" />
                        <span>{pattern.name}</span>
                        {getComplexityBadge(pattern.complexity)}
                      </div>
                    </AccordionTrigger>
                    <AccordionContent className="space-y-4">
                      <p className="text-muted-foreground">{pattern.description}</p>
                      
                      <div className="flex flex-wrap gap-2">
                        {pattern.useCases.map((useCase, idx) => (
                          <Badge key={idx} variant="secondary">{useCase}</Badge>
                        ))}
                      </div>

                      <div className="grid gap-4 md:grid-cols-2">
                        <div>
                          <div className="flex items-center justify-between mb-2">
                            <Label className="text-green-600 dark:text-green-400">Power BI DAX</Label>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => copyToClipboard(pattern.daxCode)}
                              data-testid={`btn-copy-dax-${pattern.id}`}
                            >
                              <Copy className="h-3 w-3" />
                            </Button>
                          </div>
                          <pre className="bg-muted p-3 rounded-md text-xs overflow-auto max-h-64">
                            <code>{pattern.daxCode}</code>
                          </pre>
                        </div>
                        <div>
                          <div className="flex items-center justify-between mb-2">
                            <Label className="text-blue-600 dark:text-blue-400">Qlik Equivalent</Label>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => copyToClipboard(pattern.qlikEquivalent)}
                              data-testid={`btn-copy-qlik-${pattern.id}`}
                            >
                              <Copy className="h-3 w-3" />
                            </Button>
                          </div>
                          <pre className="bg-muted p-3 rounded-md text-xs overflow-auto max-h-64">
                            <code>{pattern.qlikEquivalent}</code>
                          </pre>
                        </div>
                      </div>
                    </AccordionContent>
                  </AccordionItem>
                ))}
              </Accordion>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="comparison" className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <GitCompare className="h-5 w-5" />
                Side-by-Side Code Comparison
              </CardTitle>
              <CardDescription>
                Qlik expressions vs Power BI DAX equivalents for common alternate state scenarios
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              {codeComparisons.map((comparison, idx) => (
                <div key={idx} className="border rounded-lg p-4">
                  <div className="flex items-center gap-2 mb-4">
                    <Badge>{comparison.scenario}</Badge>
                  </div>
                  <div className="grid gap-4 md:grid-cols-2">
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <Label className="flex items-center gap-2 text-blue-600 dark:text-blue-400">
                          <ArrowRight className="h-4 w-4" />
                          Qlik Expression
                        </Label>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => copyToClipboard(comparison.qlikCode)}
                          data-testid={`btn-copy-qlik-comparison-${idx}`}
                        >
                          <Copy className="h-3 w-3" />
                        </Button>
                      </div>
                      <pre className="bg-blue-500/10 p-3 rounded-md text-xs overflow-auto max-h-48">
                        <code>{comparison.qlikCode}</code>
                      </pre>
                    </div>
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <Label className="flex items-center gap-2 text-green-600 dark:text-green-400">
                          <ArrowRight className="h-4 w-4" />
                          Power BI DAX
                        </Label>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => copyToClipboard(comparison.daxCode)}
                          data-testid={`btn-copy-dax-comparison-${idx}`}
                        >
                          <Copy className="h-3 w-3" />
                        </Button>
                      </div>
                      <pre className="bg-green-500/10 p-3 rounded-md text-xs overflow-auto max-h-48">
                        <code>{comparison.daxCode}</code>
                      </pre>
                    </div>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="recommendations" className="space-y-6">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <CheckCircle2 className="h-5 w-5" />
                    Migration Recommendations
                  </CardTitle>
                  <CardDescription>
                    Personalized recommendations based on your defined alternate states
                  </CardDescription>
                </div>
                <Button onClick={exportMigrationGuide} disabled={stateDefinitions.length === 0} data-testid="btn-export-guide">
                  <Download className="h-4 w-4 mr-2" />
                  Export Migration Guide
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              {stateDefinitions.length === 0 ? (
                <div className="text-center py-12 text-muted-foreground">
                  <Layers className="h-12 w-12 mx-auto mb-4 opacity-50" />
                  <p>No alternate states defined yet.</p>
                  <p className="text-sm">Go to "Define States" tab to add your Qlik alternate states.</p>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="bg-muted/50 rounded-lg p-4 mb-6">
                    <div className="flex items-center gap-2 mb-2">
                      <AlertTriangle className="h-5 w-5 text-yellow-500" />
                      <h4 className="font-semibold">Migration Complexity Assessment</h4>
                    </div>
                    <div className="flex items-center gap-4">
                      <div>
                        <span className="text-sm text-muted-foreground">Overall complexity:</span>
                        <span className="ml-2">{overallComplexity && getComplexityBadge(overallComplexity)}</span>
                      </div>
                      <div>
                        <span className="text-sm text-muted-foreground">Estimated effort:</span>
                        <span className="ml-2 font-medium">
                          {overallComplexity === "low" ? "1-2 days" : 
                           overallComplexity === "medium" ? "3-5 days" : "1-2 weeks"}
                        </span>
                      </div>
                    </div>
                  </div>

                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Alternate State</TableHead>
                        <TableHead>Recommended Pattern</TableHead>
                        <TableHead>Complexity</TableHead>
                        <TableHead>Implementation Notes</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {stateDefinitions.map((state) => {
                        const recommendation = getRecommendation(state.useCase);
                        return (
                          <TableRow key={state.id}>
                            <TableCell>
                              <div className="font-mono font-medium">{state.stateName}</div>
                              <div className="text-xs text-muted-foreground">{state.purpose}</div>
                            </TableCell>
                            <TableCell>
                              <div className="font-medium">{recommendation.pattern}</div>
                            </TableCell>
                            <TableCell>{getComplexityBadge(recommendation.complexity)}</TableCell>
                            <TableCell className="max-w-[300px]">
                              <p className="text-sm text-muted-foreground">{recommendation.description}</p>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>

                  <Separator />

                  <div>
                    <h4 className="font-semibold mb-3">Pattern Recommendation Summary</h4>
                    <div className="grid gap-3 md:grid-cols-3">
                      <Card className="bg-blue-500/10 border-blue-500/30">
                        <CardContent className="pt-4">
                          <div className="flex items-center gap-2 mb-2">
                            <Calendar className="h-4 w-4 text-blue-500" />
                            <span className="font-medium">Period Comparison</span>
                          </div>
                          <p className="text-sm text-muted-foreground">
                            Use Field Parameters + Measures for switching between time periods
                          </p>
                        </CardContent>
                      </Card>
                      <Card className="bg-green-500/10 border-green-500/30">
                        <CardContent className="pt-4">
                          <div className="flex items-center gap-2 mb-2">
                            <Sliders className="h-4 w-4 text-green-500" />
                            <span className="font-medium">Scenario Analysis</span>
                          </div>
                          <p className="text-sm text-muted-foreground">
                            Use What-If Parameters for scenario modeling and sensitivity analysis
                          </p>
                        </CardContent>
                      </Card>
                      <Card className="bg-purple-500/10 border-purple-500/30">
                        <CardContent className="pt-4">
                          <div className="flex items-center gap-2 mb-2">
                            <Bookmark className="h-4 w-4 text-purple-500" />
                            <span className="font-medium">Independent Filtering</span>
                          </div>
                          <p className="text-sm text-muted-foreground">
                            Use Bookmarks + Slicer Groups for independent filter states
                          </p>
                        </CardContent>
                      </Card>
                    </div>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
