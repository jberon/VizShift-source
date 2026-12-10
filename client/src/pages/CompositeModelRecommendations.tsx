import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import type { CompositeModelAnalysisResult, StorageRecommendationResult } from "@shared/analytics";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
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
  Plus,
  Trash2,
  Download,
  FileText,
  Layers,
  Link2,
  TrendingUp,
  AlertCircle,
  Server,
  Table2,
  ArrowRight,
  Lightbulb,
  BookOpen,
  Settings,
  BarChart3,
  Timer,
  Activity,
} from "lucide-react";

interface DataSourceInput {
  id: string;
  tableName: string;
  sourceType: string;
  dataVolume: string;
  updateFrequency: string;
  queryComplexity: string;
  latencyRequirement: string;
  freshnessRequirement: string;
}

interface StorageRecommendation {
  tableName: string;
  recommendedMode: "Import" | "DirectQuery" | "Dual";
  reasoning: string;
  pros: string[];
  cons: string[];
  performanceImpact: "High" | "Medium" | "Low";
  refreshStrategy: string;
  warnings: string[];
}

const sourceTypes = [
  { value: "sql_server", label: "SQL Server" },
  { value: "oracle", label: "Oracle" },
  { value: "postgresql", label: "PostgreSQL" },
  { value: "mysql", label: "MySQL" },
  { value: "azure_sql", label: "Azure SQL Database" },
  { value: "azure_synapse", label: "Azure Synapse Analytics" },
  { value: "snowflake", label: "Snowflake" },
  { value: "databricks", label: "Databricks" },
  { value: "sap_hana", label: "SAP HANA" },
  { value: "teradata", label: "Teradata" },
];

const dataVolumes = [
  { value: "small", label: "Small (< 100K rows)" },
  { value: "medium", label: "Medium (100K - 1M rows)" },
  { value: "large", label: "Large (1M - 10M rows)" },
  { value: "very_large", label: "Very Large (10M - 100M rows)" },
  { value: "massive", label: "Massive (> 100M rows)" },
];

const updateFrequencies = [
  { value: "real_time", label: "Real-time (< 1 minute)" },
  { value: "near_real_time", label: "Near Real-time (1-15 minutes)" },
  { value: "hourly", label: "Hourly" },
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
  { value: "static", label: "Static / Rarely Updated" },
];

const queryComplexities = [
  { value: "simple", label: "Simple Lookups" },
  { value: "moderate", label: "Moderate (Basic Aggregations)" },
  { value: "complex", label: "Complex (Multiple Joins)" },
  { value: "very_complex", label: "Very Complex (Advanced Aggregations)" },
];

const latencyRequirements = [
  { value: "instant", label: "Instant (< 1 second)" },
  { value: "fast", label: "Fast (1-3 seconds)" },
  { value: "moderate", label: "Moderate (3-10 seconds)" },
  { value: "relaxed", label: "Relaxed (> 10 seconds OK)" },
];

const freshnessRequirements = [
  { value: "real_time", label: "Real-time Data Required" },
  { value: "near_real_time", label: "Near Real-time (< 15 min delay OK)" },
  { value: "hourly", label: "Hourly Refresh Acceptable" },
  { value: "daily", label: "Daily Refresh Acceptable" },
  { value: "weekly", label: "Weekly Refresh Acceptable" },
];

const sampleTablePatterns: DataSourceInput[] = [
  { id: "1", tableName: "FactSales", sourceType: "sql_server", dataVolume: "very_large", updateFrequency: "daily", queryComplexity: "complex", latencyRequirement: "fast", freshnessRequirement: "daily" },
  { id: "2", tableName: "DimCustomer", sourceType: "sql_server", dataVolume: "medium", updateFrequency: "daily", queryComplexity: "simple", latencyRequirement: "fast", freshnessRequirement: "daily" },
  { id: "3", tableName: "DimProduct", sourceType: "sql_server", dataVolume: "small", updateFrequency: "weekly", queryComplexity: "simple", latencyRequirement: "instant", freshnessRequirement: "weekly" },
  { id: "4", tableName: "DimDate", sourceType: "sql_server", dataVolume: "small", updateFrequency: "static", queryComplexity: "simple", latencyRequirement: "instant", freshnessRequirement: "weekly" },
  { id: "5", tableName: "FactInventory", sourceType: "azure_synapse", dataVolume: "massive", updateFrequency: "real_time", queryComplexity: "very_complex", latencyRequirement: "moderate", freshnessRequirement: "real_time" },
  { id: "6", tableName: "DimGeography", sourceType: "sql_server", dataVolume: "small", updateFrequency: "static", queryComplexity: "simple", latencyRequirement: "instant", freshnessRequirement: "weekly" },
  { id: "7", tableName: "FactWebAnalytics", sourceType: "databricks", dataVolume: "massive", updateFrequency: "near_real_time", queryComplexity: "complex", latencyRequirement: "moderate", freshnessRequirement: "near_real_time" },
  { id: "8", tableName: "DimEmployee", sourceType: "oracle", dataVolume: "small", updateFrequency: "daily", queryComplexity: "simple", latencyRequirement: "fast", freshnessRequirement: "daily" },
  { id: "9", tableName: "FactFinancials", sourceType: "sap_hana", dataVolume: "large", updateFrequency: "hourly", queryComplexity: "very_complex", latencyRequirement: "fast", freshnessRequirement: "hourly" },
  { id: "10", tableName: "AggSalesSummary", sourceType: "sql_server", dataVolume: "medium", updateFrequency: "hourly", queryComplexity: "moderate", latencyRequirement: "instant", freshnessRequirement: "hourly" },
];

const modeColors: Record<string, string> = {
  Import: "bg-green-500",
  DirectQuery: "bg-blue-500",
  Dual: "bg-purple-500",
};

const modeIcons: Record<string, typeof HardDrive> = {
  Import: HardDrive,
  DirectQuery: Cloud,
  Dual: Layers,
};

function generateRecommendation(input: DataSourceInput): StorageRecommendation {
  const warnings: string[] = [];
  let mode: "Import" | "DirectQuery" | "Dual" = "Import";
  let reasoning = "";
  let pros: string[] = [];
  let cons: string[] = [];
  let performanceImpact: "High" | "Medium" | "Low" = "Low";
  let refreshStrategy = "";

  const needsRealTime = input.freshnessRequirement === "real_time" || input.updateFrequency === "real_time";
  const isLargeDataset = input.dataVolume === "very_large" || input.dataVolume === "massive";
  const isComplexQuery = input.queryComplexity === "complex" || input.queryComplexity === "very_complex";
  const needsFastResponse = input.latencyRequirement === "instant" || input.latencyRequirement === "fast";
  const isDimensionTable = input.tableName.toLowerCase().startsWith("dim");
  const isAggregationTable = input.tableName.toLowerCase().startsWith("agg");

  if (needsRealTime && isLargeDataset) {
    mode = "DirectQuery";
    reasoning = "Real-time data requirements with very large dataset necessitates DirectQuery to avoid memory constraints and refresh delays.";
    pros = [
      "Real-time data access",
      "No memory constraints",
      "No refresh scheduling needed",
      "Always current data",
    ];
    cons = [
      "Slower query performance",
      "Limited DAX function support",
      "Requires stable network connection",
      "Query pushdown limitations",
    ];
    performanceImpact = "High";
    refreshStrategy = "N/A - Data is queried live from source";
    
    if (isComplexQuery) {
      warnings.push("Complex queries with DirectQuery may result in slow performance. Consider creating aggregation tables.");
    }
    warnings.push("Some DAX functions like DISTINCTCOUNT may have limited performance with DirectQuery.");
  } else if (isLargeDataset && !needsRealTime && !needsFastResponse) {
    mode = "DirectQuery";
    reasoning = "Very large dataset where real-time requirements are relaxed. DirectQuery avoids memory constraints while providing acceptable query times.";
    pros = [
      "No memory limitations",
      "Recent data available",
      "No lengthy refresh times",
    ];
    cons = [
      "Query performance depends on source system",
      "Network latency affects user experience",
      "Limited DAX functions available",
    ];
    performanceImpact = "Medium";
    refreshStrategy = "N/A - Recommend creating aggregation tables for common queries";
    warnings.push("Consider creating aggregation tables in Import mode for frequently accessed summaries.");
  } else if (isDimensionTable || isAggregationTable || input.dataVolume === "small") {
    mode = "Import";
    reasoning = isDimensionTable 
      ? "Dimension tables are typically small and benefit from Import mode for optimal query performance and full DAX capability."
      : isAggregationTable
      ? "Aggregation tables should use Import mode to provide fast access to pre-computed summaries."
      : "Small datasets are ideal for Import mode - fast queries with minimal memory footprint.";
    pros = [
      "Fastest query performance",
      "Full DAX function support",
      "Offline access available",
      "Optimal for VertiPaq compression",
    ];
    cons = [
      "Data staleness between refreshes",
      "Refresh time required",
      "Memory consumption",
    ];
    performanceImpact = "Low";
    refreshStrategy = input.updateFrequency === "static" 
      ? "Manual refresh as needed" 
      : input.updateFrequency === "daily"
      ? "Schedule daily refresh during off-peak hours"
      : `Schedule ${input.updateFrequency} incremental refresh`;
  } else if (needsRealTime && !isLargeDataset) {
    mode = "Dual";
    reasoning = "Real-time requirements with manageable dataset size. Dual mode allows cached access for aggregations while maintaining live access for detail queries.";
    pros = [
      "Best of both worlds",
      "Cached aggregations for performance",
      "Live data for detail queries",
      "Flexibility in query optimization",
    ];
    cons = [
      "More complex to manage",
      "Memory usage for cached portion",
      "Requires careful relationship design",
    ];
    performanceImpact = "Medium";
    refreshStrategy = "Configure incremental refresh with real-time DirectQuery fallback";
    warnings.push("Ensure relationships with DirectQuery tables are properly configured to avoid cross-source query issues.");
  } else if (input.dataVolume === "medium" || input.dataVolume === "large") {
    if (needsFastResponse) {
      mode = "Import";
      reasoning = "Medium to large dataset where fast query response is critical. Import mode with incremental refresh provides optimal user experience.";
      pros = [
        "Excellent query performance",
        "Full DAX capabilities",
        "Consistent response times",
      ];
      cons = [
        "Requires refresh scheduling",
        "Data latency between refreshes",
        "Capacity memory usage",
      ];
      performanceImpact = "Low";
      refreshStrategy = "Configure incremental refresh to minimize refresh time and data staleness";
    } else {
      mode = "Dual";
      reasoning = "Medium to large dataset with relaxed latency requirements. Dual mode provides flexibility for both aggregated and detail-level queries.";
      pros = [
        "Optimized for mixed workloads",
        "Aggregations use cached data",
        "Detail queries access live data",
      ];
      cons = [
        "Complex refresh configuration",
        "Mixed query behavior can be confusing",
      ];
      performanceImpact = "Medium";
      refreshStrategy = "Incremental refresh for cached portion, live queries for recent data";
    }
  } else {
    mode = "Import";
    reasoning = "Standard scenario - Import mode provides the best balance of performance and functionality for typical business intelligence workloads.";
    pros = [
      "Best query performance",
      "Full DAX support",
      "Predictable behavior",
    ];
    cons = [
      "Data refresh required",
      "Memory consumption",
    ];
    performanceImpact = "Low";
    refreshStrategy = "Schedule regular refreshes based on data update frequency";
  }

  if (mode === "DirectQuery" || mode === "Dual") {
    const limitedSources = ["oracle", "mysql", "teradata"];
    if (limitedSources.includes(input.sourceType)) {
      warnings.push(`${sourceTypes.find(s => s.value === input.sourceType)?.label} has limited DirectQuery optimization. Verify query folding behavior.`);
    }
  }

  return {
    tableName: input.tableName,
    recommendedMode: mode,
    reasoning,
    pros,
    cons,
    performanceImpact,
    refreshStrategy,
    warnings,
  };
}

export default function CompositeModelRecommendations() {
  const { toast } = useToast();
  const [dataSources, setDataSources] = useState<DataSourceInput[]>(sampleTablePatterns);
  const [recommendations, setRecommendations] = useState<StorageRecommendation[]>([]);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [serverSummary, setServerSummary] = useState<CompositeModelAnalysisResult["summary"] | null>(null);

  const analysisMutation = useMutation<CompositeModelAnalysisResult, Error, DataSourceInput[]>({
    mutationFn: async (sources) => {
      const res = await apiRequest("POST", "/api/analytics/composite-model", { dataSources: sources });
      return (await res.json()) as CompositeModelAnalysisResult;
    },
    onSuccess: (data) => {
      setRecommendations(
        data.recommendations.map((r: StorageRecommendationResult) => ({
          tableName: r.tableName,
          recommendedMode: r.recommendedMode,
          reasoning: r.reasoning,
          pros: r.pros,
          cons: r.cons,
          performanceImpact: r.performanceImpact,
          refreshStrategy: r.refreshStrategy,
          warnings: r.warnings,
        })),
      );
      setServerSummary(data.summary);
      setIsAnalyzing(false);
    },
    onError: () => {
      const results = dataSources.map((s) => generateRecommendation(s));
      setRecommendations(results);
      setIsAnalyzing(false);
    },
  });
  const [showAddDialog, setShowAddDialog] = useState(false);
  const [newSource, setNewSource] = useState<Partial<DataSourceInput>>({
    sourceType: "sql_server",
    dataVolume: "medium",
    updateFrequency: "daily",
    queryComplexity: "moderate",
    latencyRequirement: "fast",
    freshnessRequirement: "daily",
  });

  const runAnalysis = () => {
    setIsAnalyzing(true);
    analysisMutation.mutate(dataSources, {
      onSuccess: (data) => {
        toast({ title: "Analysis Complete", description: `Generated recommendations for ${data.recommendations.length} tables` });
      },
    });
  };

  const addDataSource = () => {
    if (!newSource.tableName) {
      toast({ title: "Table name required", variant: "destructive" });
      return;
    }
    const source: DataSourceInput = {
      id: Date.now().toString(),
      tableName: newSource.tableName || "",
      sourceType: newSource.sourceType || "sql_server",
      dataVolume: newSource.dataVolume || "medium",
      updateFrequency: newSource.updateFrequency || "daily",
      queryComplexity: newSource.queryComplexity || "moderate",
      latencyRequirement: newSource.latencyRequirement || "fast",
      freshnessRequirement: newSource.freshnessRequirement || "daily",
    };
    setDataSources([...dataSources, source]);
    setNewSource({
      sourceType: "sql_server",
      dataVolume: "medium",
      updateFrequency: "daily",
      queryComplexity: "moderate",
      latencyRequirement: "fast",
      freshnessRequirement: "daily",
    });
    setShowAddDialog(false);
    toast({ title: "Data source added" });
  };

  const removeDataSource = (id: string) => {
    setDataSources(dataSources.filter(s => s.id !== id));
    toast({ title: "Data source removed" });
  };

  const exportRecommendations = () => {
    if (recommendations.length === 0) {
      toast({ title: "No recommendations to export", description: "Run analysis first", variant: "destructive" });
      return;
    }

    const content = `# Composite Model Storage Mode Recommendations
Generated: ${new Date().toLocaleDateString()}

## Executive Summary

Total Tables Analyzed: ${recommendations.length}
- Import Mode: ${recommendations.filter(r => r.recommendedMode === "Import").length}
- DirectQuery Mode: ${recommendations.filter(r => r.recommendedMode === "DirectQuery").length}
- Dual Mode: ${recommendations.filter(r => r.recommendedMode === "Dual").length}

## Detailed Recommendations

${recommendations.map((rec, idx) => `
### ${idx + 1}. ${rec.tableName}

**Recommended Mode:** ${rec.recommendedMode}
**Performance Impact:** ${rec.performanceImpact}

**Reasoning:**
${rec.reasoning}

**Pros:**
${rec.pros.map(p => `- ${p}`).join('\n')}

**Cons:**
${rec.cons.map(c => `- ${c}`).join('\n')}

**Refresh Strategy:**
${rec.refreshStrategy}

${rec.warnings.length > 0 ? `**Warnings:**
${rec.warnings.map(w => `⚠️ ${w}`).join('\n')}` : ''}
`).join('\n---\n')}

## Implementation Guide

### Step 1: Configure Data Sources
1. Open Power BI Desktop
2. Configure each data source connection
3. Set storage mode in model view for each table

### Step 2: Import Mode Tables
${recommendations.filter(r => r.recommendedMode === "Import").map(r => `- ${r.tableName}`).join('\n') || 'None'}

For Import tables:
- Configure incremental refresh where applicable
- Set appropriate refresh schedule in Power BI Service
- Monitor memory usage in capacity metrics

### Step 3: DirectQuery Tables
${recommendations.filter(r => r.recommendedMode === "DirectQuery").map(r => `- ${r.tableName}`).join('\n') || 'None'}

For DirectQuery tables:
- Verify query folding is occurring
- Create aggregation tables for common queries
- Monitor query duration in capacity metrics

### Step 4: Dual Mode Tables
${recommendations.filter(r => r.recommendedMode === "Dual").map(r => `- ${r.tableName}`).join('\n') || 'None'}

For Dual mode tables:
- Configure caching behavior
- Test both aggregated and detail queries
- Validate relationship behavior with mixed storage modes

## Best Practices

1. **Start with Import** - Default to Import mode unless you have specific requirements for DirectQuery
2. **Use Aggregations** - Create aggregation tables for large DirectQuery tables
3. **Test Performance** - Always benchmark before and after storage mode changes
4. **Monitor Capacity** - Track memory usage and query duration metrics
5. **Plan Refresh** - Configure appropriate refresh schedules for Import tables

---
*Generated by VizShift Enterprise Composite Model Analyzer*
`;

    downloadTextFile(content, `composite-model-recommendations-${new Date().toISOString().split('T')[0]}.md`, "text/markdown");
    toast({ title: "Recommendations exported", description: "Markdown file downloaded" });
  };

  const importStats = recommendations.filter(r => r.recommendedMode === "Import").length;
  const directQueryStats = recommendations.filter(r => r.recommendedMode === "DirectQuery").length;
  const dualStats = recommendations.filter(r => r.recommendedMode === "Dual").length;
  const warningsCount = recommendations.reduce((acc, r) => acc + r.warnings.length, 0);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight" data-testid="text-page-title">
          Composite Model Recommendations
        </h1>
        <p className="text-muted-foreground" data-testid="text-page-description">
          Analyze your data sources and get optimal storage mode recommendations for Power BI composite models.
        </p>
      </div>

      <Tabs defaultValue="input" className="space-y-6">
        <TabsList data-testid="tabs-main">
          <TabsTrigger value="input" data-testid="tab-input">
            <Settings className="h-4 w-4 mr-2" />
            Data Sources
          </TabsTrigger>
          <TabsTrigger value="analysis" data-testid="tab-analysis">
            <BarChart3 className="h-4 w-4 mr-2" />
            Analysis
          </TabsTrigger>
          <TabsTrigger value="visualization" data-testid="tab-visualization">
            <Layers className="h-4 w-4 mr-2" />
            Model View
          </TabsTrigger>
          <TabsTrigger value="best-practices" data-testid="tab-best-practices">
            <BookOpen className="h-4 w-4 mr-2" />
            Best Practices
          </TabsTrigger>
        </TabsList>

        <TabsContent value="input" className="space-y-6">
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <CardTitle data-testid="text-input-title">Data Source Characteristics</CardTitle>
                  <CardDescription>
                    Define your tables and their characteristics for storage mode analysis
                  </CardDescription>
                </div>
                <div className="flex gap-2 flex-wrap">
                  <Dialog open={showAddDialog} onOpenChange={setShowAddDialog}>
                    <DialogTrigger asChild>
                      <Button variant="outline" data-testid="button-add-source">
                        <Plus className="h-4 w-4 mr-2" />
                        Add Table
                      </Button>
                    </DialogTrigger>
                    <DialogContent className="max-w-md">
                      <DialogHeader>
                        <DialogTitle>Add Data Source</DialogTitle>
                      </DialogHeader>
                      <div className="space-y-4 pt-4">
                        <div>
                          <Label htmlFor="tableName">Table Name</Label>
                          <Input
                            id="tableName"
                            value={newSource.tableName || ""}
                            onChange={(e) => setNewSource({ ...newSource, tableName: e.target.value })}
                            placeholder="e.g., FactSales, DimCustomer"
                            data-testid="input-table-name"
                          />
                        </div>
                        <div>
                          <Label>Data Source Type</Label>
                          <Select
                            value={newSource.sourceType}
                            onValueChange={(v) => setNewSource({ ...newSource, sourceType: v })}
                          >
                            <SelectTrigger data-testid="select-source-type">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {sourceTypes.map(t => (
                                <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        <div>
                          <Label>Data Volume</Label>
                          <Select
                            value={newSource.dataVolume}
                            onValueChange={(v) => setNewSource({ ...newSource, dataVolume: v })}
                          >
                            <SelectTrigger data-testid="select-data-volume">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {dataVolumes.map(v => (
                                <SelectItem key={v.value} value={v.value}>{v.label}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        <div>
                          <Label>Update Frequency</Label>
                          <Select
                            value={newSource.updateFrequency}
                            onValueChange={(v) => setNewSource({ ...newSource, updateFrequency: v })}
                          >
                            <SelectTrigger data-testid="select-update-frequency">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {updateFrequencies.map(f => (
                                <SelectItem key={f.value} value={f.value}>{f.label}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        <div>
                          <Label>Query Complexity</Label>
                          <Select
                            value={newSource.queryComplexity}
                            onValueChange={(v) => setNewSource({ ...newSource, queryComplexity: v })}
                          >
                            <SelectTrigger data-testid="select-query-complexity">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {queryComplexities.map(c => (
                                <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        <div>
                          <Label>Latency Requirement</Label>
                          <Select
                            value={newSource.latencyRequirement}
                            onValueChange={(v) => setNewSource({ ...newSource, latencyRequirement: v })}
                          >
                            <SelectTrigger data-testid="select-latency">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {latencyRequirements.map(l => (
                                <SelectItem key={l.value} value={l.value}>{l.label}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        <div>
                          <Label>Data Freshness Requirement</Label>
                          <Select
                            value={newSource.freshnessRequirement}
                            onValueChange={(v) => setNewSource({ ...newSource, freshnessRequirement: v })}
                          >
                            <SelectTrigger data-testid="select-freshness">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {freshnessRequirements.map(f => (
                                <SelectItem key={f.value} value={f.value}>{f.label}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        <Button onClick={addDataSource} className="w-full" data-testid="button-confirm-add">
                          Add Data Source
                        </Button>
                      </div>
                    </DialogContent>
                  </Dialog>
                  <Button onClick={runAnalysis} disabled={dataSources.length === 0 || isAnalyzing} data-testid="button-run-analysis">
                    {isAnalyzing ? (
                      <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                    ) : (
                      <Zap className="h-4 w-4 mr-2" />
                    )}
                    {isAnalyzing ? "Analyzing..." : "Run Analysis"}
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              {dataSources.length === 0 ? (
                <div className="text-center py-12 text-muted-foreground">
                  <Database className="h-12 w-12 mx-auto mb-4 opacity-50" />
                  <p>No data sources configured</p>
                  <p className="text-sm">Add tables to analyze their optimal storage mode</p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Table Name</TableHead>
                        <TableHead>Source Type</TableHead>
                        <TableHead>Data Volume</TableHead>
                        <TableHead>Update Frequency</TableHead>
                        <TableHead>Query Complexity</TableHead>
                        <TableHead>Latency Req.</TableHead>
                        <TableHead>Freshness Req.</TableHead>
                        <TableHead className="w-12"></TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {dataSources.map((source) => (
                        <TableRow key={source.id} data-testid={`row-source-${source.id}`}>
                          <TableCell className="font-medium">{source.tableName}</TableCell>
                          <TableCell>
                            <Badge variant="outline">
                              {sourceTypes.find(t => t.value === source.sourceType)?.label}
                            </Badge>
                          </TableCell>
                          <TableCell>{dataVolumes.find(v => v.value === source.dataVolume)?.label}</TableCell>
                          <TableCell>{updateFrequencies.find(f => f.value === source.updateFrequency)?.label}</TableCell>
                          <TableCell>{queryComplexities.find(c => c.value === source.queryComplexity)?.label}</TableCell>
                          <TableCell>{latencyRequirements.find(l => l.value === source.latencyRequirement)?.label}</TableCell>
                          <TableCell>{freshnessRequirements.find(f => f.value === source.freshnessRequirement)?.label}</TableCell>
                          <TableCell>
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => removeDataSource(source.id)}
                              data-testid={`button-remove-source-${source.id}`}
                            >
                              <Trash2 className="h-4 w-4 text-muted-foreground" />
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="analysis" className="space-y-6">
          {recommendations.length === 0 ? (
            <Card>
              <CardContent className="py-12 text-center text-muted-foreground">
                <BarChart3 className="h-12 w-12 mx-auto mb-4 opacity-50" />
                <p>No analysis results yet</p>
                <p className="text-sm">Configure data sources and run analysis to see recommendations</p>
              </CardContent>
            </Card>
          ) : (
            <>
              <div className="grid gap-4 md:grid-cols-4">
                <Card>
                  <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
                    <CardTitle className="text-sm font-medium">Import Mode</CardTitle>
                    <HardDrive className="h-4 w-4 text-green-500" />
                  </CardHeader>
                  <CardContent>
                    <div className="text-2xl font-bold" data-testid="stat-import-count">{importStats}</div>
                    <p className="text-xs text-muted-foreground">tables recommended</p>
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
                    <CardTitle className="text-sm font-medium">DirectQuery Mode</CardTitle>
                    <Cloud className="h-4 w-4 text-blue-500" />
                  </CardHeader>
                  <CardContent>
                    <div className="text-2xl font-bold" data-testid="stat-directquery-count">{directQueryStats}</div>
                    <p className="text-xs text-muted-foreground">tables recommended</p>
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
                    <CardTitle className="text-sm font-medium">Dual Mode</CardTitle>
                    <Layers className="h-4 w-4 text-purple-500" />
                  </CardHeader>
                  <CardContent>
                    <div className="text-2xl font-bold" data-testid="stat-dual-count">{dualStats}</div>
                    <p className="text-xs text-muted-foreground">tables recommended</p>
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 gap-2">
                    <CardTitle className="text-sm font-medium">Warnings</CardTitle>
                    <AlertTriangle className="h-4 w-4 text-yellow-500" />
                  </CardHeader>
                  <CardContent>
                    <div className="text-2xl font-bold" data-testid="stat-warnings-count">{warningsCount}</div>
                    <p className="text-xs text-muted-foreground">issues to review</p>
                  </CardContent>
                </Card>
              </div>

              <Card>
                <CardHeader>
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <CardTitle data-testid="text-recommendations-title">Storage Mode Recommendations</CardTitle>
                      <CardDescription>Detailed analysis for each table</CardDescription>
                    </div>
                    <Button variant="outline" onClick={exportRecommendations} data-testid="button-export">
                      <Download className="h-4 w-4 mr-2" />
                      Export Guide
                    </Button>
                  </div>
                </CardHeader>
                <CardContent>
                  <Accordion type="multiple" className="space-y-2">
                    {recommendations.map((rec, idx) => {
                      const ModeIcon = modeIcons[rec.recommendedMode];
                      return (
                        <AccordionItem key={idx} value={`item-${idx}`} className="border rounded-md px-4">
                          <AccordionTrigger className="hover:no-underline" data-testid={`accordion-trigger-${idx}`}>
                            <div className="flex flex-wrap items-center gap-3 text-left">
                              <div className={`p-2 rounded-md ${modeColors[rec.recommendedMode]}/10`}>
                                <ModeIcon className={`h-5 w-5 ${rec.recommendedMode === "Import" ? "text-green-500" : rec.recommendedMode === "DirectQuery" ? "text-blue-500" : "text-purple-500"}`} />
                              </div>
                              <div>
                                <span className="font-semibold">{rec.tableName}</span>
                                <div className="flex items-center gap-2 mt-1">
                                  <Badge className={modeColors[rec.recommendedMode]} data-testid={`badge-mode-${idx}`}>
                                    {rec.recommendedMode}
                                  </Badge>
                                  <Badge variant={rec.performanceImpact === "Low" ? "outline" : rec.performanceImpact === "Medium" ? "secondary" : "destructive"}>
                                    {rec.performanceImpact} Impact
                                  </Badge>
                                  {rec.warnings.length > 0 && (
                                    <Badge variant="outline" className="text-yellow-600">
                                      <AlertTriangle className="h-3 w-3 mr-1" />
                                      {rec.warnings.length} warning{rec.warnings.length > 1 ? "s" : ""}
                                    </Badge>
                                  )}
                                </div>
                              </div>
                            </div>
                          </AccordionTrigger>
                          <AccordionContent>
                            <div className="space-y-4 pt-2">
                              <div>
                                <h4 className="text-sm font-medium mb-2 flex items-center gap-2">
                                  <Lightbulb className="h-4 w-4 text-yellow-500" />
                                  Reasoning
                                </h4>
                                <p className="text-sm text-muted-foreground" data-testid={`text-reasoning-${idx}`}>
                                  {rec.reasoning}
                                </p>
                              </div>

                              <div className="grid gap-4 md:grid-cols-2">
                                <div>
                                  <h4 className="text-sm font-medium mb-2 flex items-center gap-2">
                                    <CheckCircle className="h-4 w-4 text-green-500" />
                                    Pros
                                  </h4>
                                  <ul className="text-sm space-y-1">
                                    {rec.pros.map((pro, i) => (
                                      <li key={i} className="flex items-start gap-2">
                                        <TrendingUp className="h-4 w-4 text-green-500 shrink-0 mt-0.5" />
                                        <span>{pro}</span>
                                      </li>
                                    ))}
                                  </ul>
                                </div>
                                <div>
                                  <h4 className="text-sm font-medium mb-2 flex items-center gap-2">
                                    <AlertCircle className="h-4 w-4 text-orange-500" />
                                    Cons
                                  </h4>
                                  <ul className="text-sm space-y-1">
                                    {rec.cons.map((con, i) => (
                                      <li key={i} className="flex items-start gap-2">
                                        <AlertCircle className="h-4 w-4 text-orange-500 shrink-0 mt-0.5" />
                                        <span>{con}</span>
                                      </li>
                                    ))}
                                  </ul>
                                </div>
                              </div>

                              <div>
                                <h4 className="text-sm font-medium mb-2 flex items-center gap-2">
                                  <RefreshCw className="h-4 w-4 text-blue-500" />
                                  Refresh Strategy
                                </h4>
                                <p className="text-sm text-muted-foreground" data-testid={`text-refresh-${idx}`}>
                                  {rec.refreshStrategy}
                                </p>
                              </div>

                              {rec.warnings.length > 0 && (
                                <div className="bg-yellow-500/10 border border-yellow-500/20 rounded-md p-3">
                                  <h4 className="text-sm font-medium mb-2 flex items-center gap-2 text-yellow-600">
                                    <AlertTriangle className="h-4 w-4" />
                                    Warnings
                                  </h4>
                                  <ul className="text-sm space-y-1">
                                    {rec.warnings.map((warning, i) => (
                                      <li key={i} className="text-yellow-700 dark:text-yellow-400" data-testid={`warning-${idx}-${i}`}>
                                        {warning}
                                      </li>
                                    ))}
                                  </ul>
                                </div>
                              )}
                            </div>
                          </AccordionContent>
                        </AccordionItem>
                      );
                    })}
                  </Accordion>
                </CardContent>
              </Card>
            </>
          )}
        </TabsContent>

        <TabsContent value="visualization" className="space-y-6">
          {recommendations.length === 0 ? (
            <Card>
              <CardContent className="py-12 text-center text-muted-foreground">
                <Layers className="h-12 w-12 mx-auto mb-4 opacity-50" />
                <p>No model to visualize</p>
                <p className="text-sm">Run analysis to see the composite model structure</p>
              </CardContent>
            </Card>
          ) : (
            <>
              <Card>
                <CardHeader>
                  <CardTitle data-testid="text-model-view-title">Composite Model Structure</CardTitle>
                  <CardDescription>Visual representation of storage modes across your model</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="grid gap-4 md:grid-cols-3 mb-6">
                    <div className="p-4 rounded-md border bg-green-500/5 border-green-500/20">
                      <div className="flex items-center gap-2 mb-3">
                        <HardDrive className="h-5 w-5 text-green-500" />
                        <h3 className="font-semibold text-green-700 dark:text-green-400">Import Mode Tables</h3>
                      </div>
                      <div className="space-y-2">
                        {recommendations.filter(r => r.recommendedMode === "Import").map((rec, i) => (
                          <div key={i} className="flex items-center gap-2 text-sm">
                            <Table2 className="h-4 w-4 text-muted-foreground" />
                            <span>{rec.tableName}</span>
                          </div>
                        ))}
                        {recommendations.filter(r => r.recommendedMode === "Import").length === 0 && (
                          <p className="text-sm text-muted-foreground">No Import mode tables</p>
                        )}
                      </div>
                    </div>

                    <div className="p-4 rounded-md border bg-blue-500/5 border-blue-500/20">
                      <div className="flex items-center gap-2 mb-3">
                        <Cloud className="h-5 w-5 text-blue-500" />
                        <h3 className="font-semibold text-blue-700 dark:text-blue-400">DirectQuery Tables</h3>
                      </div>
                      <div className="space-y-2">
                        {recommendations.filter(r => r.recommendedMode === "DirectQuery").map((rec, i) => (
                          <div key={i} className="flex items-center gap-2 text-sm">
                            <Table2 className="h-4 w-4 text-muted-foreground" />
                            <span>{rec.tableName}</span>
                          </div>
                        ))}
                        {recommendations.filter(r => r.recommendedMode === "DirectQuery").length === 0 && (
                          <p className="text-sm text-muted-foreground">No DirectQuery tables</p>
                        )}
                      </div>
                    </div>

                    <div className="p-4 rounded-md border bg-purple-500/5 border-purple-500/20">
                      <div className="flex items-center gap-2 mb-3">
                        <Layers className="h-5 w-5 text-purple-500" />
                        <h3 className="font-semibold text-purple-700 dark:text-purple-400">Dual Mode Tables</h3>
                      </div>
                      <div className="space-y-2">
                        {recommendations.filter(r => r.recommendedMode === "Dual").map((rec, i) => (
                          <div key={i} className="flex items-center gap-2 text-sm">
                            <Table2 className="h-4 w-4 text-muted-foreground" />
                            <span>{rec.tableName}</span>
                          </div>
                        ))}
                        {recommendations.filter(r => r.recommendedMode === "Dual").length === 0 && (
                          <p className="text-sm text-muted-foreground">No Dual mode tables</p>
                        )}
                      </div>
                    </div>
                  </div>

                  <Separator className="my-6" />

                  <div className="space-y-4">
                    <h3 className="font-semibold flex items-center gap-2">
                      <AlertTriangle className="h-5 w-5 text-yellow-500" />
                      Relationship Compatibility Warnings
                    </h3>
                    {(directQueryStats > 0 && importStats > 0) ? (
                      <div className="space-y-2">
                        <div className="flex items-start gap-3 p-3 rounded-md bg-yellow-500/10 border border-yellow-500/20">
                          <AlertTriangle className="h-5 w-5 text-yellow-500 shrink-0 mt-0.5" />
                          <div>
                            <p className="font-medium text-yellow-700 dark:text-yellow-400">Mixed Storage Mode Relationships</p>
                            <p className="text-sm text-muted-foreground">
                              Your model contains both Import and DirectQuery tables. Relationships between these tables may result in:
                            </p>
                            <ul className="text-sm text-muted-foreground mt-2 space-y-1 list-disc list-inside">
                              <li>Cross-source queries that cannot be pushed to the data source</li>
                              <li>Potential performance degradation for complex queries</li>
                              <li>Limited relationship cardinality options</li>
                            </ul>
                          </div>
                        </div>
                        <div className="flex items-start gap-3 p-3 rounded-md bg-blue-500/10 border border-blue-500/20">
                          <Info className="h-5 w-5 text-blue-500 shrink-0 mt-0.5" />
                          <div>
                            <p className="font-medium text-blue-700 dark:text-blue-400">Recommendation: Use Aggregation Tables</p>
                            <p className="text-sm text-muted-foreground">
                              Consider creating aggregation tables in Import mode for DirectQuery fact tables. This allows:
                            </p>
                            <ul className="text-sm text-muted-foreground mt-2 space-y-1 list-disc list-inside">
                              <li>Fast aggregated queries from cached data</li>
                              <li>Drill-through to DirectQuery for detail data</li>
                              <li>Optimal balance of performance and data freshness</li>
                            </ul>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center gap-3 p-3 rounded-md bg-green-500/10 border border-green-500/20">
                        <CheckCircle className="h-5 w-5 text-green-500" />
                        <p className="text-green-700 dark:text-green-400">
                          No cross-storage mode relationship issues detected
                        </p>
                      </div>
                    )}
                  </div>

                  <Separator className="my-6" />

                  <div className="space-y-4">
                    <h3 className="font-semibold flex items-center gap-2">
                      <Layers className="h-5 w-5 text-primary" />
                      Aggregation Table Suggestions
                    </h3>
                    {recommendations.filter(r => r.recommendedMode === "DirectQuery").length > 0 ? (
                      <div className="space-y-3">
                        {recommendations.filter(r => r.recommendedMode === "DirectQuery").map((rec, i) => (
                          <div key={i} className="flex items-center gap-3 p-3 rounded-md border">
                            <div className="p-2 rounded-md bg-blue-500/10">
                              <Cloud className="h-4 w-4 text-blue-500" />
                            </div>
                            <div className="flex-1">
                              <p className="font-medium">{rec.tableName}</p>
                              <p className="text-sm text-muted-foreground">
                                Consider creating <code className="bg-muted px-1 rounded">Agg_{rec.tableName}</code> with common aggregations
                              </p>
                            </div>
                            <ArrowRight className="h-4 w-4 text-muted-foreground" />
                            <div className="p-2 rounded-md bg-green-500/10">
                              <HardDrive className="h-4 w-4 text-green-500" />
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-sm text-muted-foreground">
                        No aggregation tables suggested. All tables use Import mode with optimal caching.
                      </p>
                    )}
                  </div>
                </CardContent>
              </Card>
            </>
          )}
        </TabsContent>

        <TabsContent value="best-practices" className="space-y-6">
          <div className="grid gap-6 md:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <HardDrive className="h-5 w-5 text-green-500" />
                  When to Use Import Mode
                </CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="space-y-3">
                  <li className="flex items-start gap-2">
                    <CheckCircle className="h-4 w-4 text-green-500 shrink-0 mt-1" />
                    <span className="text-sm">Small to medium datasets that fit in memory</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle className="h-4 w-4 text-green-500 shrink-0 mt-1" />
                    <span className="text-sm">When fastest query performance is required</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle className="h-4 w-4 text-green-500 shrink-0 mt-1" />
                    <span className="text-sm">Dimension tables and lookup tables</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle className="h-4 w-4 text-green-500 shrink-0 mt-1" />
                    <span className="text-sm">When full DAX functionality is needed</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle className="h-4 w-4 text-green-500 shrink-0 mt-1" />
                    <span className="text-sm">Historical data that rarely changes</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle className="h-4 w-4 text-green-500 shrink-0 mt-1" />
                    <span className="text-sm">Aggregation tables for large DirectQuery sources</span>
                  </li>
                </ul>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Cloud className="h-5 w-5 text-blue-500" />
                  When to Use DirectQuery Mode
                </CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="space-y-3">
                  <li className="flex items-start gap-2">
                    <CheckCircle className="h-4 w-4 text-blue-500 shrink-0 mt-1" />
                    <span className="text-sm">Very large datasets that exceed memory limits</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle className="h-4 w-4 text-blue-500 shrink-0 mt-1" />
                    <span className="text-sm">Real-time or near real-time data requirements</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle className="h-4 w-4 text-blue-500 shrink-0 mt-1" />
                    <span className="text-sm">When data source has efficient query optimization</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle className="h-4 w-4 text-blue-500 shrink-0 mt-1" />
                    <span className="text-sm">Security requirements mandate data stays at source</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle className="h-4 w-4 text-blue-500 shrink-0 mt-1" />
                    <span className="text-sm">Transactional systems with frequent updates</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <AlertTriangle className="h-4 w-4 text-yellow-500 shrink-0 mt-1" />
                    <span className="text-sm">Be aware of limited DAX function support</span>
                  </li>
                </ul>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Layers className="h-5 w-5 text-purple-500" />
                  When to Use Dual Mode
                </CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="space-y-3">
                  <li className="flex items-start gap-2">
                    <CheckCircle className="h-4 w-4 text-purple-500 shrink-0 mt-1" />
                    <span className="text-sm">Tables that need both cached and live access</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle className="h-4 w-4 text-purple-500 shrink-0 mt-1" />
                    <span className="text-sm">Bridge tables between Import and DirectQuery</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle className="h-4 w-4 text-purple-500 shrink-0 mt-1" />
                    <span className="text-sm">Aggregation scenarios with drill-through</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle className="h-4 w-4 text-purple-500 shrink-0 mt-1" />
                    <span className="text-sm">Dimension tables used with DirectQuery facts</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <CheckCircle className="h-4 w-4 text-purple-500 shrink-0 mt-1" />
                    <span className="text-sm">Hybrid scenarios needing flexibility</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Info className="h-4 w-4 text-muted-foreground shrink-0 mt-1" />
                    <span className="text-sm">Query engine chooses mode based on context</span>
                  </li>
                </ul>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <BarChart3 className="h-5 w-5 text-primary" />
                  Aggregation Patterns
                </CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="space-y-3">
                  <li className="flex items-start gap-2">
                    <Lightbulb className="h-4 w-4 text-yellow-500 shrink-0 mt-1" />
                    <span className="text-sm">Create aggregation tables for common report queries</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Lightbulb className="h-4 w-4 text-yellow-500 shrink-0 mt-1" />
                    <span className="text-sm">Include frequently filtered dimensions in aggregations</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Lightbulb className="h-4 w-4 text-yellow-500 shrink-0 mt-1" />
                    <span className="text-sm">Use appropriate granularity (daily, monthly, etc.)</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Lightbulb className="h-4 w-4 text-yellow-500 shrink-0 mt-1" />
                    <span className="text-sm">Configure automatic aggregation management</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Lightbulb className="h-4 w-4 text-yellow-500 shrink-0 mt-1" />
                    <span className="text-sm">Monitor aggregation hit rates in capacity metrics</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Lightbulb className="h-4 w-4 text-yellow-500 shrink-0 mt-1" />
                    <span className="text-sm">Balance storage cost vs. performance gain</span>
                  </li>
                </ul>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <AlertTriangle className="h-5 w-5 text-yellow-500" />
                Common Pitfalls and Warnings
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid gap-4 md:grid-cols-3">
                <div className="p-4 rounded-md border bg-red-500/5 border-red-500/20">
                  <h4 className="font-semibold mb-2 flex items-center gap-2 text-red-700 dark:text-red-400">
                    <AlertCircle className="h-4 w-4" />
                    Limited DAX with DirectQuery
                  </h4>
                  <ul className="text-sm space-y-1 text-muted-foreground">
                    <li>• DISTINCTCOUNT may be slow</li>
                    <li>• RANKX has limitations</li>
                    <li>• Some time intelligence functions unsupported</li>
                    <li>• PATH functions not available</li>
                    <li>• Complex iterators may fail</li>
                  </ul>
                </div>

                <div className="p-4 rounded-md border bg-orange-500/5 border-orange-500/20">
                  <h4 className="font-semibold mb-2 flex items-center gap-2 text-orange-700 dark:text-orange-400">
                    <Activity className="h-4 w-4" />
                    Performance Anti-Patterns
                  </h4>
                  <ul className="text-sm space-y-1 text-muted-foreground">
                    <li>• Many-to-many with DirectQuery</li>
                    <li>• Complex measures on DirectQuery</li>
                    <li>• Missing aggregation tables</li>
                    <li>• Bi-directional filtering with DQ</li>
                    <li>• Too many columns in Import</li>
                  </ul>
                </div>

                <div className="p-4 rounded-md border bg-yellow-500/5 border-yellow-500/20">
                  <h4 className="font-semibold mb-2 flex items-center gap-2 text-yellow-700 dark:text-yellow-400">
                    <Link2 className="h-4 w-4" />
                    Cross-Source Limitations
                  </h4>
                  <ul className="text-sm space-y-1 text-muted-foreground">
                    <li>• Limited join pushdown</li>
                    <li>• Memory overhead for bridging</li>
                    <li>• Relationship cardinality constraints</li>
                    <li>• Filter propagation issues</li>
                    <li>• Security row filtering caveats</li>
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
