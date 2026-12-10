import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ScrollArea } from "@/components/ui/scroll-area";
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
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import { useToast } from "@/hooks/use-toast";
import { downloadTextFile } from "@/lib/exportUtils";
import {
  Database,
  HardDrive,
  Zap,
  Cloud,
  RefreshCw,
  Clock,
  AlertTriangle,
  CheckCircle,
  Info,
  Download,
  Layers,
  TrendingUp,
  AlertCircle,
  Server,
  ArrowRight,
  ArrowDown,
  Lightbulb,
  BookOpen,
  Settings,
  BarChart3,
  Timer,
  Activity,
  Crown,
  Scale,
  GitBranch,
  Target,
  Gauge,
  History,
  Combine,
  Split,
  Box,
  LineChart,
  PieChart,
  Eye,
} from "lucide-react";

interface StorageModeComparison {
  feature: string;
  import: string;
  directQuery: string;
  dual: string;
  composite: string;
}

const storageModeComparison: StorageModeComparison[] = [
  { feature: "Data Storage", import: "In Power BI", directQuery: "At source", dual: "Both (cached + live)", composite: "Mix of modes" },
  { feature: "Refresh Required", import: "Yes", directQuery: "No", dual: "For cached data", composite: "Depends on mode" },
  { feature: "Query Performance", import: "Fastest", directQuery: "Varies", dual: "Good", composite: "Optimized" },
  { feature: "Data Freshness", import: "At refresh time", directQuery: "Real-time", dual: "Mixed", composite: "Configurable" },
  { feature: "Max Dataset Size", import: "10GB (400GB Large)", directQuery: "Unlimited", dual: "10GB (400GB Large)", composite: "Varies" },
  { feature: "DAX Support", import: "Full", directQuery: "Limited", dual: "Full for cached", composite: "Varies" },
  { feature: "Row-Level Security", import: "Full", directQuery: "At source + PBI", dual: "Full", composite: "Full" },
  { feature: "Aggregations", import: "Supported", directQuery: "Required for perf", dual: "Supported", composite: "Essential" },
  { feature: "License Required", import: "Pro/PPU/Premium", directQuery: "Pro/PPU/Premium", dual: "Premium/PPU", composite: "Premium/PPU" },
  { feature: "Best For", import: "Small-Medium data", directQuery: "Large real-time", dual: "Mixed needs", composite: "Enterprise" },
];

const decisionTreeSteps = [
  {
    id: "size",
    question: "Is your dataset larger than 1GB?",
    yesPath: "Consider Large Format or DirectQuery",
    noPath: "Standard Import mode works well",
    yesNext: "freshness",
    noNext: "done-import",
  },
  {
    id: "freshness",
    question: "Do you need real-time data?",
    yesPath: "DirectQuery or Hybrid Tables",
    noPath: "Large Format Import with Incremental Refresh",
    yesNext: "source-perf",
    noNext: "done-large-format",
  },
  {
    id: "source-perf",
    question: "Can your source handle query load?",
    yesPath: "DirectQuery with Aggregations",
    noPath: "Hybrid Tables (real-time + cached)",
    yesNext: "done-dq",
    noNext: "done-hybrid",
  },
];

const incrementalRefreshSteps = [
  { step: 1, title: "Create RangeStart and RangeEnd Parameters", description: "Define DateTime parameters in Power Query for partition filtering" },
  { step: 2, title: "Apply Filter to Date Column", description: "Filter your fact tables using these parameters" },
  { step: 3, title: "Configure Refresh Policy", description: "Set historical and incremental periods in model settings" },
  { step: 4, title: "Publish to Premium Workspace", description: "Large format and incremental refresh require Premium" },
  { step: 5, title: "Monitor Partitions", description: "Use XMLA endpoints to view partition status" },
];

const partitioningStrategies = [
  {
    name: "Date-Based Partitioning",
    description: "Partition by year, quarter, or month based on a date column",
    useCase: "Time-series data, sales history, transaction logs",
    performance: "Excellent for date-filtered queries",
  },
  {
    name: "Rolling Window",
    description: "Keep recent data in Import, older data archived or summarized",
    useCase: "Dashboards focusing on recent trends with historical context",
    performance: "Optimal memory usage with fast recent data access",
  },
  {
    name: "Hybrid Partitioning",
    description: "Hot partition in DirectQuery, cold partitions in Import",
    useCase: "Real-time monitoring with historical analysis",
    performance: "Best of both worlds with proper configuration",
  },
];

const hybridTableSteps = [
  { step: 1, title: "Enable Premium Capacity", description: "Hybrid tables require Premium or PPU capacity" },
  { step: 2, title: "Configure Incremental Refresh", description: "Set up partitions for historical data in Import mode" },
  { step: 3, title: "Enable Real-Time Data", description: "Check 'Get the latest data in real time with DirectQuery' option" },
  { step: 4, title: "Optimize DirectQuery Partition", description: "Ensure only recent data uses DirectQuery for performance" },
  { step: 5, title: "Test Query Performance", description: "Validate both historical and real-time queries perform well" },
];

const aggregationPatterns = [
  {
    name: "Summary Tables Pattern",
    description: "Pre-aggregated dimension combinations for common query patterns",
    example: "Sales by Product Category by Month",
    benefit: "10-100x faster for aggregate queries",
  },
  {
    name: "Tiered Aggregation",
    description: "Multiple aggregation levels for different granularities",
    example: "Daily → Weekly → Monthly → Yearly summaries",
    benefit: "Optimal performance for various drill-down levels",
  },
  {
    name: "Dimension Rollup",
    description: "Aggregations at different dimension levels",
    example: "Product → Category → Division totals",
    benefit: "Fast hierarchical navigation",
  },
  {
    name: "Fact Consolidation",
    description: "Combine related facts into single aggregation",
    example: "Sales + Budget + Forecast by Period",
    benefit: "Efficient cross-fact analysis",
  },
];

const aggregationFunctions = [
  { function: "SUM", supported: true, notes: "Fully supported, most common" },
  { function: "COUNT", supported: true, notes: "Use COUNTROWS or COUNT(column)" },
  { function: "MIN", supported: true, notes: "Fully supported" },
  { function: "MAX", supported: true, notes: "Fully supported" },
  { function: "AVERAGE", supported: false, notes: "Use SUM and COUNT combination" },
  { function: "DISTINCTCOUNT", supported: true, notes: "Premium feature, memory intensive" },
  { function: "GROUPBY", supported: true, notes: "Define grouping columns" },
];

export default function LargeDatasetsGuide() {
  const { toast } = useToast();
  const [currentDecisionStep, setCurrentDecisionStep] = useState(0);
  const [decisionPath, setDecisionPath] = useState<string[]>([]);
  const [aggregationHitRate, setAggregationHitRate] = useState(78);

  const handleDecision = (answer: "yes" | "no") => {
    const step = decisionTreeSteps[currentDecisionStep];
    const path = answer === "yes" ? step.yesPath : step.noPath;
    setDecisionPath([...decisionPath, path]);
    
    const nextStep = answer === "yes" ? step.yesNext : step.noNext;
    if (nextStep?.startsWith("done-")) {
      toast({ 
        title: "Recommendation Ready", 
        description: `Recommended approach: ${path}` 
      });
    } else {
      const nextIndex = decisionTreeSteps.findIndex(s => s.id === nextStep);
      if (nextIndex >= 0) setCurrentDecisionStep(nextIndex);
    }
  };

  const resetDecisionTree = () => {
    setCurrentDecisionStep(0);
    setDecisionPath([]);
  };

  const exportGuide = () => {
    const content = `# Large Dataset & Hybrid Tables Guide
Generated: ${new Date().toLocaleDateString()}

## Storage Mode Comparison

| Feature | Import | DirectQuery | Dual | Composite |
|---------|--------|-------------|------|-----------|
${storageModeComparison.map(row => 
  `| ${row.feature} | ${row.import} | ${row.directQuery} | ${row.dual} | ${row.composite} |`
).join('\n')}

## Incremental Refresh Configuration

${incrementalRefreshSteps.map(step => 
  `### Step ${step.step}: ${step.title}\n${step.description}`
).join('\n\n')}

## Partitioning Strategies

${partitioningStrategies.map(s => 
  `### ${s.name}\n${s.description}\n- Use Case: ${s.useCase}\n- Performance: ${s.performance}`
).join('\n\n')}

## Hybrid Table Setup

${hybridTableSteps.map(step => 
  `### Step ${step.step}: ${step.title}\n${step.description}`
).join('\n\n')}

## Aggregation Patterns

${aggregationPatterns.map(p => 
  `### ${p.name}\n${p.description}\n- Example: ${p.example}\n- Benefit: ${p.benefit}`
).join('\n\n')}

---
*Generated by VizShift Enterprise*
`;

    downloadTextFile(content, `large-datasets-guide-${new Date().toISOString().split('T')[0]}.md`, "text/markdown");
    toast({ title: "Guide Exported", description: "Markdown file downloaded" });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight" data-testid="text-page-title">
            Large Dataset & Hybrid Tables Guide
          </h1>
          <p className="text-muted-foreground" data-testid="text-page-description">
            Master Power BI's large dataset capabilities, hybrid tables, and aggregation strategies
          </p>
        </div>
        <Button onClick={exportGuide} data-testid="button-export-guide">
          <Download className="h-4 w-4 mr-2" />
          Export Guide
        </Button>
      </div>

      <div className="grid gap-4 md:grid-cols-4">
        <Card className="bg-orange-500/10 border-orange-500/20">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium flex items-center gap-2">
              <Database className="h-4 w-4 text-orange-500" />
              Large Format Limit
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-orange-500" data-testid="stat-large-format-limit">400 GB</div>
            <p className="text-xs text-muted-foreground">Premium capacity max size</p>
          </CardContent>
        </Card>

        <Card className="bg-orange-500/10 border-orange-500/20">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium flex items-center gap-2">
              <Layers className="h-4 w-4 text-orange-500" />
              Hybrid Tables
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-orange-500" data-testid="stat-hybrid-tables">Real-time</div>
            <p className="text-xs text-muted-foreground">Import + DirectQuery combined</p>
          </CardContent>
        </Card>

        <Card className="bg-orange-500/10 border-orange-500/20">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium flex items-center gap-2">
              <Crown className="h-4 w-4 text-orange-500" />
              Premium Required
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-orange-500" data-testid="stat-premium">Premium/PPU</div>
            <p className="text-xs text-muted-foreground">For large format features</p>
          </CardContent>
        </Card>

        <Card className="bg-orange-500/10 border-orange-500/20">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium flex items-center gap-2">
              <BarChart3 className="h-4 w-4 text-orange-500" />
              Aggregation Speedup
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-orange-500" data-testid="stat-aggregation">100x</div>
            <p className="text-xs text-muted-foreground">Potential query improvement</p>
          </CardContent>
        </Card>
      </div>

      <Tabs defaultValue="modes" className="space-y-6">
        <TabsList className="flex-wrap" data-testid="tabs-main">
          <TabsTrigger value="modes" data-testid="tab-modes">
            <Database className="h-4 w-4 mr-2" />
            Dataset Modes
          </TabsTrigger>
          <TabsTrigger value="large-format" data-testid="tab-large-format">
            <Scale className="h-4 w-4 mr-2" />
            Large Format Datasets
          </TabsTrigger>
          <TabsTrigger value="hybrid" data-testid="tab-hybrid">
            <Combine className="h-4 w-4 mr-2" />
            Hybrid Tables
          </TabsTrigger>
          <TabsTrigger value="aggregations" data-testid="tab-aggregations">
            <Layers className="h-4 w-4 mr-2" />
            Aggregations
          </TabsTrigger>
        </TabsList>

        <TabsContent value="modes" className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle data-testid="text-modes-title">Storage Mode Comparison</CardTitle>
              <CardDescription>
                Compare Import, DirectQuery, Dual, and Composite model approaches
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ScrollArea className="w-full">
                <Table data-testid="table-mode-comparison">
                  <TableHeader>
                    <TableRow>
                      <TableHead className="min-w-[150px]">Feature</TableHead>
                      <TableHead className="min-w-[120px]">
                        <div className="flex items-center gap-2">
                          <HardDrive className="h-4 w-4 text-green-500" />
                          Import
                        </div>
                      </TableHead>
                      <TableHead className="min-w-[120px]">
                        <div className="flex items-center gap-2">
                          <Cloud className="h-4 w-4 text-blue-500" />
                          DirectQuery
                        </div>
                      </TableHead>
                      <TableHead className="min-w-[120px]">
                        <div className="flex items-center gap-2">
                          <Combine className="h-4 w-4 text-purple-500" />
                          Dual
                        </div>
                      </TableHead>
                      <TableHead className="min-w-[120px]">
                        <div className="flex items-center gap-2">
                          <Layers className="h-4 w-4 text-orange-500" />
                          Composite
                        </div>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {storageModeComparison.map((row, idx) => (
                      <TableRow key={idx} data-testid={`row-comparison-${idx}`}>
                        <TableCell className="font-medium">{row.feature}</TableCell>
                        <TableCell>{row.import}</TableCell>
                        <TableCell>{row.directQuery}</TableCell>
                        <TableCell>{row.dual}</TableCell>
                        <TableCell>{row.composite}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </ScrollArea>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle data-testid="text-decision-tree-title">Storage Mode Decision Tree</CardTitle>
              <CardDescription>
                Answer questions to find the right storage mode for your scenario
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              {decisionPath.length > 0 && (
                <div className="space-y-2">
                  <div className="text-sm font-medium">Your Path:</div>
                  <div className="flex flex-wrap gap-2">
                    {decisionPath.map((path, idx) => (
                      <Badge key={idx} className="bg-orange-500/10 text-orange-500" data-testid={`badge-path-${idx}`}>
                        {path}
                      </Badge>
                    ))}
                  </div>
                </div>
              )}

              <div className="rounded-lg border p-6 bg-muted/50">
                <div className="flex items-start gap-4">
                  <div className="rounded-full bg-orange-500/10 p-3">
                    <GitBranch className="h-6 w-6 text-orange-500" />
                  </div>
                  <div className="flex-1 space-y-4">
                    <h3 className="text-lg font-semibold" data-testid="text-decision-question">
                      {decisionTreeSteps[currentDecisionStep]?.question || "Decision Complete!"}
                    </h3>
                    {!decisionPath.some(p => p.startsWith("done")) && (
                      <div className="flex flex-wrap gap-3">
                        <Button
                          onClick={() => handleDecision("yes")}
                          className="bg-orange-500 hover:bg-orange-600"
                          data-testid="button-decision-yes"
                        >
                          Yes
                        </Button>
                        <Button
                          variant="outline"
                          onClick={() => handleDecision("no")}
                          data-testid="button-decision-no"
                        >
                          No
                        </Button>
                      </div>
                    )}
                    <Button variant="ghost" size="sm" onClick={resetDecisionTree} data-testid="button-reset-decision">
                      <RefreshCw className="h-4 w-4 mr-2" />
                      Start Over
                    </Button>
                  </div>
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
                <Card className="border-green-500/30">
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm flex items-center gap-2">
                      <HardDrive className="h-4 w-4 text-green-500" />
                      Import Mode
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <ul className="text-sm text-muted-foreground space-y-1">
                      <li>• Best query performance</li>
                      <li>• Full DAX support</li>
                      <li>• Data at refresh time</li>
                      <li>• 1GB standard / 10GB Pro</li>
                    </ul>
                  </CardContent>
                </Card>

                <Card className="border-blue-500/30">
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm flex items-center gap-2">
                      <Cloud className="h-4 w-4 text-blue-500" />
                      DirectQuery
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <ul className="text-sm text-muted-foreground space-y-1">
                      <li>• Real-time data</li>
                      <li>• No size limits</li>
                      <li>• Source handles load</li>
                      <li>• Limited DAX functions</li>
                    </ul>
                  </CardContent>
                </Card>

                <Card className="border-purple-500/30">
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm flex items-center gap-2">
                      <Combine className="h-4 w-4 text-purple-500" />
                      Dual Mode
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <ul className="text-sm text-muted-foreground space-y-1">
                      <li>• Import + DirectQuery</li>
                      <li>• Engine chooses mode</li>
                      <li>• Optimized queries</li>
                      <li>• Premium required</li>
                    </ul>
                  </CardContent>
                </Card>

                <Card className="border-orange-500/30">
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm flex items-center gap-2">
                      <Layers className="h-4 w-4 text-orange-500" />
                      Composite
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <ul className="text-sm text-muted-foreground space-y-1">
                      <li>• Mix storage modes</li>
                      <li>• Per-table control</li>
                      <li>• Aggregation support</li>
                      <li>• Enterprise scale</li>
                    </ul>
                  </CardContent>
                </Card>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle data-testid="text-size-limits-title">Size Limits & Considerations</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-4">
                  <h4 className="font-medium flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4 text-yellow-500" />
                    Standard Limits
                  </h4>
                  <ul className="space-y-2 text-sm">
                    <li className="flex justify-between">
                      <span>Power BI Pro</span>
                      <Badge variant="outline">1 GB per dataset</Badge>
                    </li>
                    <li className="flex justify-between">
                      <span>Premium Per User (PPU)</span>
                      <Badge variant="outline">10 GB per dataset</Badge>
                    </li>
                    <li className="flex justify-between">
                      <span>Premium Capacity</span>
                      <Badge variant="outline">10 GB default</Badge>
                    </li>
                  </ul>
                </div>
                <div className="space-y-4">
                  <h4 className="font-medium flex items-center gap-2">
                    <Crown className="h-4 w-4 text-orange-500" />
                    Large Format Storage
                  </h4>
                  <ul className="space-y-2 text-sm">
                    <li className="flex justify-between">
                      <span>Premium Large Format</span>
                      <Badge className="bg-orange-500/10 text-orange-500">Up to 400 GB</Badge>
                    </li>
                    <li className="flex justify-between">
                      <span>Requires</span>
                      <Badge variant="outline">Premium P1+ or A4+</Badge>
                    </li>
                    <li className="flex justify-between">
                      <span>XMLA Endpoints</span>
                      <Badge variant="outline">Read/Write enabled</Badge>
                    </li>
                  </ul>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="large-format" className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2" data-testid="text-large-format-title">
                <Scale className="h-5 w-5 text-orange-500" />
                Enable Large Dataset Storage Format
              </CardTitle>
              <CardDescription>
                Configure datasets larger than 10GB with Premium capacity
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="rounded-lg border p-4 bg-orange-500/5 border-orange-500/20">
                <div className="flex items-start gap-3">
                  <Info className="h-5 w-5 text-orange-500 mt-0.5" />
                  <div>
                    <h4 className="font-medium">Prerequisites</h4>
                    <ul className="text-sm text-muted-foreground mt-2 space-y-1">
                      <li>• Premium P1+ or Embedded A4+ capacity</li>
                      <li>• XMLA endpoints enabled for read/write</li>
                      <li>• Workspace assigned to Premium capacity</li>
                    </ul>
                  </div>
                </div>
              </div>

              <Accordion type="single" collapsible className="w-full">
                <AccordionItem value="enable" data-testid="accordion-enable-large-format">
                  <AccordionTrigger>
                    <div className="flex items-center gap-2">
                      <Settings className="h-4 w-4" />
                      Step 1: Enable Large Dataset Storage Format
                    </div>
                  </AccordionTrigger>
                  <AccordionContent className="space-y-4">
                    <ol className="list-decimal list-inside space-y-2 text-sm">
                      <li>Go to Admin Portal → Capacity settings</li>
                      <li>Select your Premium capacity</li>
                      <li>Navigate to Workloads section</li>
                      <li>Find "Datasets" and expand settings</li>
                      <li>Toggle "Large dataset storage format" to On</li>
                      <li>Apply changes and wait for capacity restart</li>
                    </ol>
                    <div className="rounded border p-3 bg-muted/50">
                      <code className="text-sm">
                        Note: Existing datasets need republish to use large format
                      </code>
                    </div>
                  </AccordionContent>
                </AccordionItem>

                <AccordionItem value="requirements" data-testid="accordion-requirements">
                  <AccordionTrigger>
                    <div className="flex items-center gap-2">
                      <Crown className="h-4 w-4" />
                      Step 2: Size Requirements & Limits
                    </div>
                  </AccordionTrigger>
                  <AccordionContent>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Capacity</TableHead>
                          <TableHead>Max Dataset Size</TableHead>
                          <TableHead>Memory Limit</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        <TableRow>
                          <TableCell>P1 / A4</TableCell>
                          <TableCell>25 GB</TableCell>
                          <TableCell>25 GB</TableCell>
                        </TableRow>
                        <TableRow>
                          <TableCell>P2 / A5</TableCell>
                          <TableCell>50 GB</TableCell>
                          <TableCell>50 GB</TableCell>
                        </TableRow>
                        <TableRow>
                          <TableCell>P3 / A6</TableCell>
                          <TableCell>100 GB</TableCell>
                          <TableCell>100 GB</TableCell>
                        </TableRow>
                        <TableRow>
                          <TableCell>P4+ / A7+</TableCell>
                          <TableCell>400 GB</TableCell>
                          <TableCell>400 GB</TableCell>
                        </TableRow>
                      </TableBody>
                    </Table>
                  </AccordionContent>
                </AccordionItem>

                <AccordionItem value="incremental" data-testid="accordion-incremental">
                  <AccordionTrigger>
                    <div className="flex items-center gap-2">
                      <RefreshCw className="h-4 w-4" />
                      Step 3: Configure Incremental Refresh
                    </div>
                  </AccordionTrigger>
                  <AccordionContent className="space-y-4">
                    {incrementalRefreshSteps.map((step) => (
                      <div key={step.step} className="flex items-start gap-4">
                        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-orange-500 text-white text-sm font-medium">
                          {step.step}
                        </div>
                        <div>
                          <h5 className="font-medium">{step.title}</h5>
                          <p className="text-sm text-muted-foreground">{step.description}</p>
                        </div>
                      </div>
                    ))}
                  </AccordionContent>
                </AccordionItem>

                <AccordionItem value="partitioning" data-testid="accordion-partitioning">
                  <AccordionTrigger>
                    <div className="flex items-center gap-2">
                      <Split className="h-4 w-4" />
                      Step 4: Partitioning Strategies
                    </div>
                  </AccordionTrigger>
                  <AccordionContent>
                    <div className="grid gap-4">
                      {partitioningStrategies.map((strategy, idx) => (
                        <Card key={idx} className="bg-muted/30">
                          <CardHeader className="pb-2">
                            <CardTitle className="text-sm">{strategy.name}</CardTitle>
                          </CardHeader>
                          <CardContent className="space-y-2 text-sm">
                            <p>{strategy.description}</p>
                            <div className="flex flex-wrap gap-2">
                              <Badge variant="outline">
                                <Target className="h-3 w-3 mr-1" />
                                {strategy.useCase}
                              </Badge>
                              <Badge className="bg-green-500/10 text-green-500">
                                <Zap className="h-3 w-3 mr-1" />
                                {strategy.performance}
                              </Badge>
                            </div>
                          </CardContent>
                        </Card>
                      ))}
                    </div>
                  </AccordionContent>
                </AccordionItem>
              </Accordion>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle data-testid="text-refresh-policy-title">Sample Incremental Refresh Policy</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="rounded-lg border p-4 bg-muted/50">
                <pre className="text-sm overflow-x-auto">
{`// Power Query M - RangeStart and RangeEnd Parameters
RangeStart = #datetime(2020, 1, 1, 0, 0, 0) meta [IsParameterQuery=true],
RangeEnd = #datetime(2025, 12, 31, 23, 59, 59) meta [IsParameterQuery=true]

// Apply filter to date column
FilteredRows = Table.SelectRows(Source, each 
  [OrderDate] >= RangeStart and [OrderDate] < RangeEnd
)

// Incremental Refresh Policy Settings:
// - Store rows in the last: 3 Years
// - Refresh rows in the last: 30 Days  
// - Detect data changes: Check for changes column
// - Only refresh complete periods: Enabled`}
                </pre>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="hybrid" className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2" data-testid="text-hybrid-title">
                <Combine className="h-5 w-5 text-orange-500" />
                Hybrid Table Architecture
              </CardTitle>
              <CardDescription>
                Combine real-time DirectQuery with cached Import data in a single table
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="rounded-lg border p-6 bg-gradient-to-r from-blue-500/10 via-purple-500/10 to-orange-500/10">
                <div className="flex flex-wrap items-center justify-center gap-4">
                  <div className="text-center p-4 rounded-lg bg-background/80">
                    <History className="h-8 w-8 text-blue-500 mx-auto mb-2" />
                    <div className="font-medium">Historical Data</div>
                    <Badge className="bg-blue-500/10 text-blue-500 mt-1">Import Mode</Badge>
                    <p className="text-xs text-muted-foreground mt-1">Cached, fast queries</p>
                  </div>
                  <ArrowRight className="h-6 w-6 text-muted-foreground hidden md:block" />
                  <ArrowDown className="h-6 w-6 text-muted-foreground md:hidden" />
                  <div className="text-center p-4 rounded-lg bg-background/80">
                    <Combine className="h-8 w-8 text-purple-500 mx-auto mb-2" />
                    <div className="font-medium">Hybrid Table</div>
                    <Badge className="bg-purple-500/10 text-purple-500 mt-1">Combined</Badge>
                    <p className="text-xs text-muted-foreground mt-1">Seamless experience</p>
                  </div>
                  <ArrowRight className="h-6 w-6 text-muted-foreground hidden md:block" />
                  <ArrowDown className="h-6 w-6 text-muted-foreground md:hidden" />
                  <div className="text-center p-4 rounded-lg bg-background/80">
                    <Zap className="h-8 w-8 text-orange-500 mx-auto mb-2" />
                    <div className="font-medium">Real-Time Data</div>
                    <Badge className="bg-orange-500/10 text-orange-500 mt-1">DirectQuery</Badge>
                    <p className="text-xs text-muted-foreground mt-1">Live from source</p>
                  </div>
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <Card className="bg-green-500/5 border-green-500/20">
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm flex items-center gap-2">
                      <CheckCircle className="h-4 w-4 text-green-500" />
                      Benefits
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <ul className="text-sm space-y-1">
                      <li>• Real-time data without full DirectQuery</li>
                      <li>• Historical data cached for performance</li>
                      <li>• Automatic partition management</li>
                      <li>• Seamless user experience</li>
                      <li>• Reduced source system load</li>
                    </ul>
                  </CardContent>
                </Card>

                <Card className="bg-yellow-500/5 border-yellow-500/20">
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm flex items-center gap-2">
                      <AlertTriangle className="h-4 w-4 text-yellow-500" />
                      Considerations
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <ul className="text-sm space-y-1">
                      <li>• Requires Premium or PPU</li>
                      <li>• Additional configuration complexity</li>
                      <li>• DirectQuery partition has latency</li>
                      <li>• Source must support DirectQuery</li>
                      <li>• Mixed query behavior</li>
                    </ul>
                  </CardContent>
                </Card>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle data-testid="text-hybrid-steps-title">Configuration Steps</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-4">
                {hybridTableSteps.map((step) => (
                  <div 
                    key={step.step} 
                    className="flex items-start gap-4 p-4 rounded-lg border hover-elevate"
                    data-testid={`step-hybrid-${step.step}`}
                  >
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-orange-500 text-white font-bold">
                      {step.step}
                    </div>
                    <div className="flex-1">
                      <h4 className="font-medium">{step.title}</h4>
                      <p className="text-sm text-muted-foreground">{step.description}</p>
                    </div>
                    {step.step <= 2 && <CheckCircle className="h-5 w-5 text-green-500" />}
                    {step.step > 2 && <Clock className="h-5 w-5 text-muted-foreground" />}
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle data-testid="text-dq-partition-title">DirectQuery Partition Setup</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="rounded-lg border p-4 bg-muted/50">
                <pre className="text-sm overflow-x-auto">
{`// XMLA Script for Hybrid Table Configuration
{
  "name": "FactSales",
  "partitions": [
    {
      "name": "Historical_2020",
      "mode": "import",
      "source": {...}
    },
    {
      "name": "Historical_2021", 
      "mode": "import",
      "source": {...}
    },
    {
      "name": "Current_DirectQuery",
      "mode": "directQuery",
      "source": {
        "type": "m",
        "expression": "let Source = Sql.Database(...) in Source"
      }
    }
  ]
}`}
                </pre>
              </div>

              <div className="rounded-lg border p-4 bg-orange-500/5 border-orange-500/20">
                <div className="flex items-start gap-3">
                  <Lightbulb className="h-5 w-5 text-orange-500 mt-0.5" />
                  <div>
                    <h4 className="font-medium">Performance Optimization Tips</h4>
                    <ul className="text-sm text-muted-foreground mt-2 space-y-1">
                      <li>• Keep DirectQuery partition small (days, not months)</li>
                      <li>• Use proper indexing on source tables</li>
                      <li>• Create aggregations for common query patterns</li>
                      <li>• Monitor query performance regularly</li>
                      <li>• Consider query caching for frequently accessed data</li>
                    </ul>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="aggregations" className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2" data-testid="text-aggregations-title">
                <Layers className="h-5 w-5 text-orange-500" />
                User-Defined Aggregations Guide
              </CardTitle>
              <CardDescription>
                Create aggregation tables to dramatically improve DirectQuery performance
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="grid gap-4 md:grid-cols-2">
                {aggregationPatterns.map((pattern, idx) => (
                  <Card key={idx} className="bg-muted/30" data-testid={`card-pattern-${idx}`}>
                    <CardHeader className="pb-2">
                      <CardTitle className="text-sm flex items-center gap-2">
                        <Box className="h-4 w-4 text-orange-500" />
                        {pattern.name}
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-3 text-sm">
                      <p className="text-muted-foreground">{pattern.description}</p>
                      <div className="rounded border p-2 bg-background">
                        <span className="text-xs text-muted-foreground">Example:</span>
                        <p className="font-mono text-xs">{pattern.example}</p>
                      </div>
                      <Badge className="bg-green-500/10 text-green-500">
                        <TrendingUp className="h-3 w-3 mr-1" />
                        {pattern.benefit}
                      </Badge>
                    </CardContent>
                  </Card>
                ))}
              </div>
            </CardContent>
          </Card>

          <div className="grid gap-6 md:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2" data-testid="text-auto-agg-title">
                  <Crown className="h-5 w-5 text-orange-500" />
                  Automatic Aggregations (Premium)
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <p className="text-sm text-muted-foreground">
                  Premium capacity can automatically create and manage aggregations based on query patterns.
                </p>
                <Accordion type="single" collapsible>
                  <AccordionItem value="enable-auto" data-testid="accordion-auto-agg">
                    <AccordionTrigger>Enable Automatic Aggregations</AccordionTrigger>
                    <AccordionContent>
                      <ol className="list-decimal list-inside space-y-2 text-sm">
                        <li>Open dataset settings in Power BI Service</li>
                        <li>Navigate to "Q&A and Cortana" section</li>
                        <li>Enable "Automatic aggregations"</li>
                        <li>Configure training period and refresh schedule</li>
                        <li>Monitor aggregation recommendations</li>
                      </ol>
                    </AccordionContent>
                  </AccordionItem>
                  <AccordionItem value="benefits-auto" data-testid="accordion-auto-benefits">
                    <AccordionTrigger>Benefits of Auto-Aggregations</AccordionTrigger>
                    <AccordionContent>
                      <ul className="space-y-1 text-sm">
                        <li className="flex items-center gap-2">
                          <CheckCircle className="h-4 w-4 text-green-500" />
                          No manual aggregation design required
                        </li>
                        <li className="flex items-center gap-2">
                          <CheckCircle className="h-4 w-4 text-green-500" />
                          Adapts to changing query patterns
                        </li>
                        <li className="flex items-center gap-2">
                          <CheckCircle className="h-4 w-4 text-green-500" />
                          Automatic maintenance and optimization
                        </li>
                        <li className="flex items-center gap-2">
                          <CheckCircle className="h-4 w-4 text-green-500" />
                          Query performance insights included
                        </li>
                      </ul>
                    </AccordionContent>
                  </AccordionItem>
                </Accordion>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2" data-testid="text-supported-functions-title">
                  <Settings className="h-5 w-5 text-orange-500" />
                  Supported Aggregation Functions
                </CardTitle>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Function</TableHead>
                      <TableHead>Supported</TableHead>
                      <TableHead>Notes</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {aggregationFunctions.map((func, idx) => (
                      <TableRow key={idx} data-testid={`row-function-${idx}`}>
                        <TableCell className="font-mono text-sm">{func.function}</TableCell>
                        <TableCell>
                          {func.supported ? (
                            <CheckCircle className="h-4 w-4 text-green-500" />
                          ) : (
                            <AlertCircle className="h-4 w-4 text-yellow-500" />
                          )}
                        </TableCell>
                        <TableCell className="text-sm text-muted-foreground">{func.notes}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2" data-testid="text-manage-agg-title">
                <Activity className="h-5 w-5 text-orange-500" />
                Managing & Monitoring Aggregations
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="rounded-lg border p-4">
                <h4 className="font-medium mb-3 flex items-center gap-2">
                  <Eye className="h-4 w-4" />
                  Aggregation Hit Rate Monitor
                </h4>
                <div className="space-y-2">
                  <div className="flex justify-between text-sm">
                    <span>Current Hit Rate</span>
                    <span className="font-medium text-orange-500">{aggregationHitRate}%</span>
                  </div>
                  <Progress value={aggregationHitRate} className="h-2" />
                  <p className="text-xs text-muted-foreground">
                    Target: 80%+ for optimal performance
                  </p>
                </div>
                <div className="grid gap-4 mt-4 md:grid-cols-3">
                  <div className="text-center p-3 rounded bg-muted/50">
                    <div className="text-2xl font-bold text-green-500">1,234</div>
                    <div className="text-xs text-muted-foreground">Aggregation Hits</div>
                  </div>
                  <div className="text-center p-3 rounded bg-muted/50">
                    <div className="text-2xl font-bold text-blue-500">345</div>
                    <div className="text-xs text-muted-foreground">Source Queries</div>
                  </div>
                  <div className="text-center p-3 rounded bg-muted/50">
                    <div className="text-2xl font-bold text-orange-500">3.2x</div>
                    <div className="text-xs text-muted-foreground">Avg Speedup</div>
                  </div>
                </div>
              </div>

              <div className="rounded-lg border p-4 bg-muted/50">
                <h4 className="font-medium mb-3">DMV Query for Aggregation Analysis</h4>
                <pre className="text-sm overflow-x-auto bg-background p-3 rounded">
{`-- Query aggregation statistics
SELECT 
  [TableName],
  [AggregationTableName],
  [AggregationsHit],
  [AggregationsMissed],
  CAST([AggregationsHit] AS FLOAT) / 
    NULLIF([AggregationsHit] + [AggregationsMissed], 0) * 100 
    AS HitRatePercent
FROM $SYSTEM.DISCOVER_STORAGE_TABLE_COLUMN_SEGMENTS
WHERE [TableName] NOT LIKE '$%'
ORDER BY [AggregationsMissed] DESC`}
                </pre>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div className="rounded-lg border p-4">
                  <h4 className="font-medium mb-3 flex items-center gap-2">
                    <Lightbulb className="h-4 w-4 text-orange-500" />
                    Best Practices
                  </h4>
                  <ul className="text-sm space-y-2">
                    <li className="flex items-start gap-2">
                      <CheckCircle className="h-4 w-4 text-green-500 mt-0.5" />
                      <span>Design aggregations based on actual query patterns</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle className="h-4 w-4 text-green-500 mt-0.5" />
                      <span>Use multiple aggregation granularities</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle className="h-4 w-4 text-green-500 mt-0.5" />
                      <span>Monitor hit rates and adjust as needed</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle className="h-4 w-4 text-green-500 mt-0.5" />
                      <span>Balance memory usage vs. performance gains</span>
                    </li>
                  </ul>
                </div>

                <div className="rounded-lg border p-4">
                  <h4 className="font-medium mb-3 flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4 text-yellow-500" />
                    Common Pitfalls
                  </h4>
                  <ul className="text-sm space-y-2">
                    <li className="flex items-start gap-2">
                      <AlertCircle className="h-4 w-4 text-red-500 mt-0.5" />
                      <span>Creating too many aggregation tables</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <AlertCircle className="h-4 w-4 text-red-500 mt-0.5" />
                      <span>Ignoring refresh dependencies</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <AlertCircle className="h-4 w-4 text-red-500 mt-0.5" />
                      <span>Not testing with actual user queries</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <AlertCircle className="h-4 w-4 text-red-500 mt-0.5" />
                      <span>Forgetting to hide aggregation tables</span>
                    </li>
                  </ul>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
