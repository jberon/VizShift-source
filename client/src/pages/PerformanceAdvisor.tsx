import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import {
  Gauge,
  Star,
  Zap,
  AlertTriangle,
  Check,
  Layers,
  Database,
  Play,
  Loader2,
  ChevronDown,
  ChevronUp,
  Table2,
  GitBranch,
  Columns3,
  Calculator,
  HardDrive,
  RefreshCw,
  Minimize2,
  Hash,
  ArrowUpDown,
  Filter,
  Link2,
  CircleAlert,
} from "lucide-react";
import type { ConversionJob } from "@shared/schema";

interface ModelAnalysis {
  id: string;
  jobId: string;
  totalTables: number;
  totalRelationships: number;
  totalColumns: number;
  totalMeasures: number;
  calculatedColumnsCount: number;
  complexMeasuresCount: number;
  estimatedSizeMb: number;
  isStarSchema: boolean;
  hasCircularRelationships: boolean;
  overallScore: number;
  analyzedAt: string;
}

interface OptimizationRecommendation {
  id: string;
  analysisId: string;
  priority: "critical" | "high" | "medium" | "low";
  type: string;
  title: string;
  description: string;
  impactDescription: string;
  estimatedImprovementPercent: number;
  tableName?: string;
  columnName?: string;
  suggestedAction: string;
  suggestedCode?: string;
  isImplemented: boolean;
  implementedAt?: string;
}

const priorityConfig: Record<string, { color: string; variant: "destructive" | "default" | "secondary" | "outline" }> = {
  critical: { color: "bg-red-500", variant: "destructive" },
  high: { color: "bg-orange-500", variant: "default" },
  medium: { color: "bg-yellow-500", variant: "secondary" },
  low: { color: "bg-green-500", variant: "outline" },
};

const typeIcons: Record<string, typeof Star> = {
  star_schema: Star,
  aggregation_table: Layers,
  column_removal: Minimize2,
  measure_optimization: Calculator,
  relationship_fix: Link2,
  calculated_to_measure: Hash,
  data_type_change: ArrowUpDown,
  index_suggestion: Database,
  partition_suggestion: Filter,
  incremental_refresh: RefreshCw,
  query_folding: Zap,
};

const typeLabels: Record<string, string> = {
  star_schema: "Star Schema",
  aggregation_table: "Aggregation Table",
  column_removal: "Column Removal",
  measure_optimization: "Measure Optimization",
  relationship_fix: "Relationship Fix",
  calculated_to_measure: "Calculated to Measure",
  data_type_change: "Data Type Change",
  index_suggestion: "Index Suggestion",
  partition_suggestion: "Partition Suggestion",
  incremental_refresh: "Incremental Refresh",
  query_folding: "Query Folding",
};

export default function PerformanceAdvisor() {
  const { toast } = useToast();
  const [selectedJobId, setSelectedJobId] = useState<string>("");
  const [expandedCodes, setExpandedCodes] = useState<Set<string>>(new Set());

  const { data: jobs, isLoading: jobsLoading } = useQuery<ConversionJob[]>({
    queryKey: ["/api/jobs"],
  });

  const completedJobs = jobs?.filter((j) => j.status === "completed") || [];

  const { data: analysis, isLoading: analysisLoading } = useQuery<ModelAnalysis>({
    queryKey: ["/api/model-analysis", selectedJobId],
    enabled: !!selectedJobId,
  });

  const { data: recommendations, isLoading: recommendationsLoading } = useQuery<OptimizationRecommendation[]>({
    queryKey: ["/api/optimization-recommendations", analysis?.id],
    enabled: !!analysis?.id,
  });

  const runAnalysisMutation = useMutation({
    mutationFn: async (jobId: string) => {
      const res = await apiRequest("POST", "/api/model-analysis", { jobId });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/model-analysis", selectedJobId] });
      toast({ title: "Analysis completed successfully" });
    },
    onError: () => {
      toast({ title: "Failed to run analysis", variant: "destructive" });
    },
  });

  const markImplementedMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest("PATCH", `/api/optimization-recommendations/${id}`, {
        isImplemented: true,
        implementedAt: new Date().toISOString(),
      });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/optimization-recommendations", analysis?.id] });
      toast({ title: "Recommendation marked as implemented" });
    },
    onError: () => {
      toast({ title: "Failed to update recommendation", variant: "destructive" });
    },
  });

  const toggleCodeExpand = (id: string) => {
    const newExpanded = new Set(expandedCodes);
    if (newExpanded.has(id)) {
      newExpanded.delete(id);
    } else {
      newExpanded.add(id);
    }
    setExpandedCodes(newExpanded);
  };

  const getTypeIcon = (type: string) => {
    const Icon = typeIcons[type] || Zap;
    return <Icon className="h-4 w-4" />;
  };

  const getScoreColor = (score: number) => {
    if (score >= 80) return "text-green-500";
    if (score >= 60) return "text-yellow-500";
    if (score >= 40) return "text-orange-500";
    return "text-red-500";
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight" data-testid="text-page-title">
          Performance Advisor
        </h1>
        <p className="text-muted-foreground" data-testid="text-page-description">
          Analyze your data models and get actionable optimization recommendations to improve Power BI performance.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle data-testid="text-job-selector-title">Select Conversion Job</CardTitle>
          <CardDescription>
            Choose a completed conversion job to analyze its data model
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex gap-4 flex-wrap items-center">
            <div className="flex-1 min-w-[250px]">
              <Select value={selectedJobId} onValueChange={setSelectedJobId}>
                <SelectTrigger data-testid="select-job">
                  <SelectValue placeholder="Select a completed job to analyze" />
                </SelectTrigger>
                <SelectContent>
                  {jobsLoading ? (
                    <SelectItem value="loading" disabled>Loading jobs...</SelectItem>
                  ) : completedJobs.length === 0 ? (
                    <SelectItem value="none" disabled>No completed jobs available</SelectItem>
                  ) : (
                    completedJobs.map((job) => (
                      <SelectItem key={job.id} value={job.id}>
                        {job.name}
                      </SelectItem>
                    ))
                  )}
                </SelectContent>
              </Select>
            </div>
            <Button
              onClick={() => selectedJobId && runAnalysisMutation.mutate(selectedJobId)}
              disabled={!selectedJobId || runAnalysisMutation.isPending}
              data-testid="button-run-analysis"
            >
              {runAnalysisMutation.isPending ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Play className="mr-2 h-4 w-4" />
              )}
              Run Analysis
            </Button>
          </div>
        </CardContent>
      </Card>

      {selectedJobId && (
        <>
          {analysisLoading ? (
            <Card>
              <CardHeader>
                <Skeleton className="h-6 w-48" />
              </CardHeader>
              <CardContent>
                <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
                  {[...Array(8)].map((_, i) => (
                    <Skeleton key={i} className="h-20 w-full" />
                  ))}
                </div>
              </CardContent>
            </Card>
          ) : analysis ? (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2" data-testid="text-analysis-title">
                  <Gauge className="h-5 w-5 text-primary" />
                  Model Analysis Summary
                </CardTitle>
                <CardDescription>
                  Analyzed on {new Date(analysis.analyzedAt).toLocaleString()}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-5">
                  <div className="flex items-center gap-3 p-3 rounded-md border" data-testid="stat-total-tables">
                    <div className="flex h-10 w-10 items-center justify-center rounded-md bg-primary/10">
                      <Table2 className="h-5 w-5 text-primary" />
                    </div>
                    <div>
                      <p className="text-2xl font-bold">{analysis.totalTables}</p>
                      <p className="text-xs text-muted-foreground">Total Tables</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 p-3 rounded-md border" data-testid="stat-total-relationships">
                    <div className="flex h-10 w-10 items-center justify-center rounded-md bg-accent/10">
                      <GitBranch className="h-5 w-5 text-accent" />
                    </div>
                    <div>
                      <p className="text-2xl font-bold">{analysis.totalRelationships}</p>
                      <p className="text-xs text-muted-foreground">Relationships</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 p-3 rounded-md border" data-testid="stat-total-columns">
                    <div className="flex h-10 w-10 items-center justify-center rounded-md bg-chart-3/10">
                      <Columns3 className="h-5 w-5 text-chart-3" />
                    </div>
                    <div>
                      <p className="text-2xl font-bold">{analysis.totalColumns}</p>
                      <p className="text-xs text-muted-foreground">Total Columns</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 p-3 rounded-md border" data-testid="stat-total-measures">
                    <div className="flex h-10 w-10 items-center justify-center rounded-md bg-chart-4/10">
                      <Calculator className="h-5 w-5 text-chart-4" />
                    </div>
                    <div>
                      <p className="text-2xl font-bold">{analysis.totalMeasures}</p>
                      <p className="text-xs text-muted-foreground">Total Measures</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 p-3 rounded-md border" data-testid="stat-calculated-columns">
                    <div className="flex h-10 w-10 items-center justify-center rounded-md bg-chart-5/10">
                      <Hash className="h-5 w-5 text-chart-5" />
                    </div>
                    <div>
                      <p className="text-2xl font-bold">{analysis.calculatedColumnsCount}</p>
                      <p className="text-xs text-muted-foreground">Calculated Columns</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 p-3 rounded-md border" data-testid="stat-complex-measures">
                    <div className="flex h-10 w-10 items-center justify-center rounded-md bg-orange-500/10">
                      <Zap className="h-5 w-5 text-orange-500" />
                    </div>
                    <div>
                      <p className="text-2xl font-bold">{analysis.complexMeasuresCount}</p>
                      <p className="text-xs text-muted-foreground">Complex Measures</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 p-3 rounded-md border" data-testid="stat-estimated-size">
                    <div className="flex h-10 w-10 items-center justify-center rounded-md bg-blue-500/10">
                      <HardDrive className="h-5 w-5 text-blue-500" />
                    </div>
                    <div>
                      <p className="text-2xl font-bold">{analysis.estimatedSizeMb}</p>
                      <p className="text-xs text-muted-foreground">Est. Size (MB)</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 p-3 rounded-md border" data-testid="stat-star-schema">
                    <div className="flex h-10 w-10 items-center justify-center rounded-md bg-yellow-500/10">
                      <Star className="h-5 w-5 text-yellow-500" />
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge variant={analysis.isStarSchema ? "default" : "secondary"}>
                        {analysis.isStarSchema ? "Yes" : "No"}
                      </Badge>
                      <p className="text-xs text-muted-foreground">Star Schema</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 p-3 rounded-md border" data-testid="stat-circular-relationships">
                    <div className="flex h-10 w-10 items-center justify-center rounded-md bg-red-500/10">
                      <CircleAlert className="h-5 w-5 text-red-500" />
                    </div>
                    <div className="flex items-center gap-2">
                      {analysis.hasCircularRelationships ? (
                        <Badge variant="destructive">
                          <AlertTriangle className="mr-1 h-3 w-3" />
                          Yes
                        </Badge>
                      ) : (
                        <Badge variant="outline">No</Badge>
                      )}
                      <p className="text-xs text-muted-foreground">Circular Rel.</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 p-3 rounded-md border col-span-full lg:col-span-1" data-testid="stat-overall-score">
                    <div className="flex-1">
                      <div className="flex items-center justify-between mb-2">
                        <p className="text-xs text-muted-foreground">Overall Score</p>
                        <p className={`text-2xl font-bold ${getScoreColor(analysis.overallScore)}`}>
                          {analysis.overallScore}%
                        </p>
                      </div>
                      <Progress value={analysis.overallScore} className="h-2" />
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          ) : (
            <Card>
              <CardContent className="py-8 text-center text-muted-foreground">
                <Gauge className="mx-auto h-12 w-12 mb-4 opacity-50" />
                <p>No analysis available for this job yet.</p>
                <p className="text-sm">Click "Run Analysis" to analyze the data model.</p>
              </CardContent>
            </Card>
          )}

          {analysis && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2" data-testid="text-recommendations-title">
                  <Zap className="h-5 w-5 text-primary" />
                  Optimization Recommendations
                </CardTitle>
                <CardDescription>
                  Actionable recommendations to improve your model's performance
                </CardDescription>
              </CardHeader>
              <CardContent>
                {recommendationsLoading ? (
                  <div className="space-y-4">
                    {[...Array(3)].map((_, i) => (
                      <Skeleton key={i} className="h-32 w-full" />
                    ))}
                  </div>
                ) : recommendations && recommendations.length > 0 ? (
                  <div className="space-y-4">
                    {recommendations.map((rec) => (
                      <Card key={rec.id} className={rec.isImplemented ? "opacity-60" : ""} data-testid={`card-recommendation-${rec.id}`}>
                        <CardContent className="pt-4">
                          <div className="flex flex-wrap items-start gap-3 justify-between">
                            <div className="flex items-start gap-3 flex-1 min-w-0">
                              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-muted">
                                {getTypeIcon(rec.type)}
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-2 mb-1">
                                  <Badge variant={priorityConfig[rec.priority]?.variant || "secondary"} data-testid={`badge-priority-${rec.id}`}>
                                    {rec.priority.charAt(0).toUpperCase() + rec.priority.slice(1)}
                                  </Badge>
                                  <Badge variant="outline" data-testid={`badge-type-${rec.id}`}>
                                    {typeLabels[rec.type] || rec.type}
                                  </Badge>
                                  {rec.isImplemented && (
                                    <Badge variant="default" className="bg-green-500">
                                      <Check className="mr-1 h-3 w-3" />
                                      Implemented
                                    </Badge>
                                  )}
                                </div>
                                <h4 className="font-semibold" data-testid={`text-title-${rec.id}`}>{rec.title}</h4>
                                <p className="text-sm text-muted-foreground mt-1" data-testid={`text-description-${rec.id}`}>
                                  {rec.description}
                                </p>
                              </div>
                            </div>
                            <div className="text-right shrink-0">
                              <p className="text-lg font-bold text-green-500" data-testid={`text-improvement-${rec.id}`}>
                                +{rec.estimatedImprovementPercent}%
                              </p>
                              <p className="text-xs text-muted-foreground">Est. Improvement</p>
                            </div>
                          </div>

                          <div className="mt-4 grid gap-3 md:grid-cols-2">
                            <div>
                              <p className="text-xs font-medium text-muted-foreground mb-1">Impact</p>
                              <p className="text-sm" data-testid={`text-impact-${rec.id}`}>{rec.impactDescription}</p>
                            </div>
                            <div>
                              <p className="text-xs font-medium text-muted-foreground mb-1">Suggested Action</p>
                              <p className="text-sm" data-testid={`text-action-${rec.id}`}>{rec.suggestedAction}</p>
                            </div>
                          </div>

                          {(rec.tableName || rec.columnName) && (
                            <div className="mt-3 flex flex-wrap gap-2">
                              {rec.tableName && (
                                <Badge variant="outline" data-testid={`badge-table-${rec.id}`}>
                                  <Table2 className="mr-1 h-3 w-3" />
                                  {rec.tableName}
                                </Badge>
                              )}
                              {rec.columnName && (
                                <Badge variant="outline" data-testid={`badge-column-${rec.id}`}>
                                  <Columns3 className="mr-1 h-3 w-3" />
                                  {rec.columnName}
                                </Badge>
                              )}
                            </div>
                          )}

                          {rec.suggestedCode && (
                            <Collapsible
                              open={expandedCodes.has(rec.id)}
                              onOpenChange={() => toggleCodeExpand(rec.id)}
                              className="mt-4"
                            >
                              <CollapsibleTrigger asChild>
                                <Button variant="outline" size="sm" data-testid={`button-toggle-code-${rec.id}`}>
                                  {expandedCodes.has(rec.id) ? (
                                    <ChevronUp className="mr-2 h-4 w-4" />
                                  ) : (
                                    <ChevronDown className="mr-2 h-4 w-4" />
                                  )}
                                  {expandedCodes.has(rec.id) ? "Hide Code" : "Show Suggested Code"}
                                </Button>
                              </CollapsibleTrigger>
                              <CollapsibleContent className="mt-2">
                                <pre className="p-4 rounded-md bg-muted overflow-x-auto text-sm font-mono" data-testid={`code-block-${rec.id}`}>
                                  {rec.suggestedCode}
                                </pre>
                              </CollapsibleContent>
                            </Collapsible>
                          )}

                          {!rec.isImplemented && (
                            <div className="mt-4">
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => markImplementedMutation.mutate(rec.id)}
                                disabled={markImplementedMutation.isPending}
                                data-testid={`button-mark-implemented-${rec.id}`}
                              >
                                {markImplementedMutation.isPending ? (
                                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                ) : (
                                  <Check className="mr-2 h-4 w-4" />
                                )}
                                Mark Implemented
                              </Button>
                            </div>
                          )}
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                ) : (
                  <div className="py-8 text-center text-muted-foreground">
                    <Check className="mx-auto h-12 w-12 mb-4 text-green-500" />
                    <p>No optimization recommendations at this time.</p>
                    <p className="text-sm">Your model appears to be well-optimized.</p>
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle data-testid="text-legend-title">Recommendation Types Legend</CardTitle>
              <CardDescription>
                Understanding the different types of optimization recommendations
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                {Object.entries(typeLabels).map(([type, label]) => {
                  const Icon = typeIcons[type] || Zap;
                  return (
                    <div key={type} className="flex items-center gap-2 p-2 rounded-md border" data-testid={`legend-${type}`}>
                      <div className="flex h-8 w-8 items-center justify-center rounded-md bg-muted">
                        <Icon className="h-4 w-4" />
                      </div>
                      <span className="text-sm">{label}</span>
                    </div>
                  );
                })}
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
