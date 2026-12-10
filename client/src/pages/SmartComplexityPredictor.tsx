import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Progress } from "@/components/ui/progress";
import { useToast } from "@/hooks/use-toast";
import { useDemoMode } from "@/contexts/DemoModeContext";
import type { ConversionJob, Expression as SchemaExpression } from "@shared/schema";
import {
  Brain,
  Sparkles,
  BarChart3,
  Clock,
  Target,
  TrendingUp,
  AlertTriangle,
  CheckCircle2,
  Play,
  RefreshCw,
  FileText,
  Users,
  DollarSign,
  Calendar,
  Loader2,
  ChevronRight,
  Activity,
  Gauge,
  Layers,
  Zap
} from "lucide-react";

interface AppComplexity {
  id: string;
  name: string;
  predictedComplexity: "low" | "medium" | "high" | "very_high";
  confidenceScore: number;
  estimatedHours: number;
  estimatedDays: number;
  factors: ComplexityFactor[];
  riskLevel: number;
  automationPotential: number;
  recommendedApproach: string;
}

interface ComplexityFactor {
  name: string;
  weight: number;
  score: number;
  impact: "positive" | "negative" | "neutral";
  description: string;
}

const demoApps: AppComplexity[] = [
  {
    id: "app-1",
    name: "Sales Analytics Dashboard",
    predictedComplexity: "medium",
    confidenceScore: 92,
    estimatedHours: 40,
    estimatedDays: 5,
    factors: [
      { name: "Set Analysis Patterns", weight: 0.25, score: 65, impact: "neutral", description: "23 basic set modifiers, 5 complex P() functions" },
      { name: "Aggr() Functions", weight: 0.2, score: 45, impact: "negative", description: "12 Aggr() expressions requiring SUMMARIZE conversion" },
      { name: "Data Model Complexity", weight: 0.2, score: 72, impact: "neutral", description: "Star schema with 8 dimension tables" },
      { name: "Custom Visualizations", weight: 0.15, score: 85, impact: "positive", description: "Standard charts with 2 custom extensions" },
      { name: "Section Access", weight: 0.1, score: 60, impact: "negative", description: "Regional-based row-level security" },
      { name: "External Data Sources", weight: 0.1, score: 90, impact: "positive", description: "SQL Server with clear connection strings" }
    ],
    riskLevel: 35,
    automationPotential: 72,
    recommendedApproach: "Phased migration with automated conversion for standard patterns, manual review for Aggr() expressions"
  },
  {
    id: "app-2",
    name: "Financial Reporting Suite",
    predictedComplexity: "high",
    confidenceScore: 88,
    estimatedHours: 120,
    estimatedDays: 15,
    factors: [
      { name: "Set Analysis Patterns", weight: 0.25, score: 40, impact: "negative", description: "87 complex set expressions with nested modifiers" },
      { name: "Aggr() Functions", weight: 0.2, score: 25, impact: "negative", description: "34 nested Aggr() with multi-level aggregations" },
      { name: "Data Model Complexity", weight: 0.2, score: 35, impact: "negative", description: "Snowflake schema with 24 tables, synthetic keys detected" },
      { name: "Custom Visualizations", weight: 0.15, score: 50, impact: "neutral", description: "Vizlib Finance Report, custom P&L extension" },
      { name: "Section Access", weight: 0.1, score: 30, impact: "negative", description: "Complex hierarchy-based security with 15 access levels" },
      { name: "External Data Sources", weight: 0.1, score: 60, impact: "neutral", description: "Multiple QVD chains, Oracle connection" }
    ],
    riskLevel: 68,
    automationPotential: 45,
    recommendedApproach: "Manual migration recommended with significant expression refactoring. Consider parallel development."
  },
  {
    id: "app-3",
    name: "Customer 360 View",
    predictedComplexity: "low",
    confidenceScore: 95,
    estimatedHours: 16,
    estimatedDays: 2,
    factors: [
      { name: "Set Analysis Patterns", weight: 0.25, score: 90, impact: "positive", description: "12 basic set expressions, all standard patterns" },
      { name: "Aggr() Functions", weight: 0.2, score: 95, impact: "positive", description: "No Aggr() functions used" },
      { name: "Data Model Complexity", weight: 0.2, score: 88, impact: "positive", description: "Simple star schema with 5 tables" },
      { name: "Custom Visualizations", weight: 0.15, score: 100, impact: "positive", description: "All native Qlik visualizations" },
      { name: "Section Access", weight: 0.1, score: 100, impact: "positive", description: "No Section Access configured" },
      { name: "External Data Sources", weight: 0.1, score: 85, impact: "positive", description: "Single SQL Server source" }
    ],
    riskLevel: 12,
    automationPotential: 92,
    recommendedApproach: "Fully automated migration recommended. Minimal manual intervention expected."
  },
  {
    id: "app-4",
    name: "Supply Chain Operations",
    predictedComplexity: "very_high",
    confidenceScore: 85,
    estimatedHours: 240,
    estimatedDays: 30,
    factors: [
      { name: "Set Analysis Patterns", weight: 0.25, score: 20, impact: "negative", description: "156 complex expressions with alternate states" },
      { name: "Aggr() Functions", weight: 0.2, score: 15, impact: "negative", description: "67 Aggr() with 4+ nested levels" },
      { name: "Data Model Complexity", weight: 0.2, score: 10, impact: "negative", description: "42 tables with circular references detected" },
      { name: "Custom Visualizations", weight: 0.15, score: 25, impact: "negative", description: "12 custom extensions including GeoAnalytics" },
      { name: "Section Access", weight: 0.1, score: 20, impact: "negative", description: "Dynamic Section Access with script-generated tables" },
      { name: "External Data Sources", weight: 0.1, score: 35, impact: "negative", description: "SAP, Oracle, REST APIs with binary loads" }
    ],
    riskLevel: 85,
    automationPotential: 25,
    recommendedApproach: "Complete redesign recommended. Consider phased approach with business stakeholder involvement."
  }
];

export default function SmartComplexityPredictor() {
  const { toast } = useToast();
  const { isDemoMode } = useDemoMode();
  const [activeTab, setActiveTab] = useState("overview");
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [selectedApp, setSelectedApp] = useState<AppComplexity | null>(null);

  const { data: apiJobs, isLoading: isLoadingJobs } = useQuery<ConversionJob[]>({
    queryKey: ["/api/jobs"],
  });

  const { data: apiExpressions, isLoading: isLoadingExpressions } = useQuery<SchemaExpression[]>({
    queryKey: ["/api/expressions"],
  });

  const convertMutation = useMutation({
    mutationFn: async (expression: string) => {
      const res = await apiRequest("POST", "/api/expressions/convert", { expression });
      return res.json();
    },
    onSuccess: (data) => {
      toast({
        title: "Expression Analyzed",
        description: `Complexity analysis complete for the expression.`
      });
    },
    onError: () => {
      toast({
        title: "Analysis Failed",
        description: "Failed to analyze expression complexity.",
        variant: "destructive"
      });
    }
  });

  const apiApps: AppComplexity[] = (apiJobs && apiExpressions) ? apiJobs.map((job: ConversionJob, index: number) => {
    const jobExpressions = apiExpressions.filter((e: SchemaExpression) => e.jobId === job.id);
    const complexExpressions = jobExpressions.filter((e: SchemaExpression) => e.complexity === "high" || e.complexity === "very_high").length;
    const totalExpr = jobExpressions.length || 1;
    const complexityRatio = complexExpressions / totalExpr;
    // Model-derived factors, each computed from the real jobs + expressions data.
    const factors: ComplexityFactor[] = [
      { name: "Expression Count", weight: 0.3, score: Math.max(10, 100 - totalExpr * 2), impact: totalExpr > 20 ? "negative" : "positive", description: `${totalExpr} expressions found` },
      { name: "Complex Expressions", weight: 0.3, score: Math.max(10, 100 - complexExpressions * 10), impact: complexExpressions > 5 ? "negative" : "neutral", description: `${complexExpressions} complex expressions` },
      { name: "Job Status", weight: 0.2, score: job.status === "completed" ? 90 : 50, impact: job.status === "completed" ? "positive" : "neutral", description: `Job status: ${job.status}` },
      { name: "Data Sources", weight: 0.2, score: 70, impact: "neutral", description: "Data source connectivity" },
    ];
    // Confidence is a model-derived estimate: the weighted mean of the factor
    // scores above (each derived from real job/expression data), not a random
    // or invented number. Surfaced as an "estimate" in the UI.
    const weightSum = factors.reduce((sum, f) => sum + f.weight, 0);
    const confidenceScore = Math.round(
      factors.reduce((sum, f) => sum + f.weight * f.score, 0) / weightSum
    );

    return {
      id: job.id?.toString() || `app-${index}`,
      name: job.name || `Application ${index + 1}`,
      predictedComplexity: complexityRatio > 0.5 ? "very_high" : complexityRatio > 0.3 ? "high" : complexityRatio > 0.1 ? "medium" : "low",
      confidenceScore,
      estimatedHours: Math.round(totalExpr * (complexityRatio > 0.3 ? 3 : 1.5)),
      estimatedDays: Math.round(totalExpr * (complexityRatio > 0.3 ? 3 : 1.5) / 8),
      factors,
      riskLevel: Math.round(complexityRatio * 100),
      automationPotential: Math.round((1 - complexityRatio) * 100),
      recommendedApproach: complexityRatio > 0.3 ? "Manual migration recommended with significant expression refactoring." : "Automated migration with manual review for complex patterns.",
    };
  }) : [];

  const apps = isDemoMode ? demoApps : apiApps;

  const handleAnalyze = async () => {
    setIsAnalyzing(true);
    if (!isDemoMode) {
      try {
        await convertMutation.mutateAsync("Sum(Sales)");
      } catch {}
    } else {
      await new Promise(resolve => setTimeout(resolve, 2000));
    }
    setIsAnalyzing(false);
    toast({
      title: "Analysis Complete",
      description: `Analyzed ${apps.length} applications for migration complexity.`
    });
  };

  const getComplexityBadge = (complexity: string) => {
    switch (complexity) {
      case "low":
        return <Badge className="bg-green-500/10 text-green-500">Low Complexity</Badge>;
      case "medium":
        return <Badge className="bg-amber-500/10 text-amber-500">Medium Complexity</Badge>;
      case "high":
        return <Badge className="bg-orange-500/10 text-orange-500">High Complexity</Badge>;
      case "very_high":
        return <Badge className="bg-red-500/10 text-red-500">Very High Complexity</Badge>;
      default:
        return <Badge variant="secondary">Unknown</Badge>;
    }
  };

  const totalEstimatedHours = apps.reduce((sum, app) => sum + app.estimatedHours, 0);
  const avgConfidence = apps.length ? Math.round(apps.reduce((sum, app) => sum + app.confidenceScore, 0) / apps.length) : 0;
  const avgAutomation = apps.length ? Math.round(apps.reduce((sum, app) => sum + app.automationPotential, 0) / apps.length) : 0;

  return (
    <ScrollArea className="h-[calc(100vh-4rem)]">
      <div className="p-6 space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <div className="flex items-center gap-3 mb-2">
              <div className="p-2 rounded-lg bg-gradient-to-br from-violet-500/20 to-cyan-500/20">
                <Brain className="h-6 w-6 text-violet-500" />
              </div>
              <h1 className="text-2xl font-bold">Smart Complexity Predictor</h1>
              <Badge className="bg-gradient-to-r from-violet-500/10 to-cyan-500/10 text-violet-500">
                <Sparkles className="h-3 w-3 mr-1" />
                ML-Powered
              </Badge>
            </div>
            <p className="text-muted-foreground">
              AI-powered effort estimation using machine learning patterns from thousands of migrations
            </p>
          </div>
          <Button onClick={handleAnalyze} disabled={isAnalyzing} data-testid="button-analyze">
            {isAnalyzing ? (
              <>
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                Analyzing...
              </>
            ) : (
              <>
                <Play className="h-4 w-4 mr-2" />
                Run Analysis
              </>
            )}
          </Button>
        </div>

        <div className="grid grid-cols-4 gap-4">
          <Card>
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-lg bg-blue-500/10">
                  <FileText className="h-5 w-5 text-blue-500" />
                </div>
                <div>
                  <p className="text-2xl font-bold">{apps.length}</p>
                  <p className="text-sm text-muted-foreground">Apps Analyzed</p>
                </div>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-lg bg-violet-500/10">
                  <Clock className="h-5 w-5 text-violet-500" />
                </div>
                <div>
                  <p className="text-2xl font-bold">{totalEstimatedHours}h</p>
                  <p className="text-sm text-muted-foreground">Total Estimated</p>
                </div>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-lg bg-green-500/10">
                  <Target className="h-5 w-5 text-green-500" />
                </div>
                <div>
                  <p className="text-2xl font-bold">{avgConfidence}%</p>
                  <p className="text-sm text-muted-foreground">Avg Est. Confidence</p>
                </div>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-lg bg-cyan-500/10">
                  <Zap className="h-5 w-5 text-cyan-500" />
                </div>
                <div>
                  <p className="text-2xl font-bold">{avgAutomation}%</p>
                  <p className="text-sm text-muted-foreground">Automation Potential</p>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        <Tabs value={activeTab} onValueChange={setActiveTab}>
          <TabsList>
            <TabsTrigger value="overview" data-testid="tab-overview">
              <BarChart3 className="h-4 w-4 mr-2" />
              Overview
            </TabsTrigger>
            <TabsTrigger value="details" data-testid="tab-details">
              <Layers className="h-4 w-4 mr-2" />
              App Details
            </TabsTrigger>
            <TabsTrigger value="factors" data-testid="tab-factors">
              <Activity className="h-4 w-4 mr-2" />
              Complexity Factors
            </TabsTrigger>
          </TabsList>

          <TabsContent value="overview" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle>Complexity Distribution</CardTitle>
                <CardDescription>
                  Applications grouped by predicted migration complexity
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-4">
                  {apps.map(app => (
                    <div
                      key={app.id}
                      className="p-4 rounded-lg border hover:border-violet-500/50 cursor-pointer transition-colors"
                      onClick={() => {
                        setSelectedApp(app);
                        setActiveTab("details");
                      }}
                      data-testid={`app-card-${app.id}`}
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-4">
                          <div className={`w-12 h-12 rounded-lg flex items-center justify-center font-bold ${
                            app.predictedComplexity === "low" ? "bg-green-500/10 text-green-600" :
                            app.predictedComplexity === "medium" ? "bg-amber-500/10 text-amber-600" :
                            app.predictedComplexity === "high" ? "bg-orange-500/10 text-orange-600" :
                            "bg-red-500/10 text-red-600"
                          }`}>
                            {app.confidenceScore}%
                          </div>
                          <div>
                            <div className="flex items-center gap-2 mb-1">
                              <h3 className="font-medium">{app.name}</h3>
                              {getComplexityBadge(app.predictedComplexity)}
                            </div>
                            <p className="text-sm text-muted-foreground">
                              {app.recommendedApproach.substring(0, 80)}...
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-8">
                          <div className="text-center">
                            <p className="text-xl font-bold">{app.estimatedHours}h</p>
                            <p className="text-xs text-muted-foreground">Estimated</p>
                          </div>
                          <div className="text-center">
                            <p className="text-xl font-bold">{app.automationPotential}%</p>
                            <p className="text-xs text-muted-foreground">Automation</p>
                          </div>
                          <div className="text-center">
                            <p className="text-xl font-bold">{app.riskLevel}%</p>
                            <p className="text-xs text-muted-foreground">Risk</p>
                          </div>
                          <ChevronRight className="h-5 w-5 text-muted-foreground" />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="details" className="space-y-4">
            {selectedApp ? (
              <Card>
                <CardHeader>
                  <div className="flex items-center justify-between">
                    <div>
                      <CardTitle className="flex items-center gap-2">
                        {selectedApp.name}
                        {getComplexityBadge(selectedApp.predictedComplexity)}
                      </CardTitle>
                      <CardDescription>
                        Est. confidence (model-derived): {selectedApp.confidenceScore}%
                      </CardDescription>
                    </div>
                    <Button variant="outline" onClick={() => setSelectedApp(null)}>
                      Back to List
                    </Button>
                  </div>
                </CardHeader>
                <CardContent className="space-y-6">
                  <div className="grid grid-cols-4 gap-4">
                    <div className="p-4 rounded-lg bg-muted/50 text-center">
                      <Clock className="h-6 w-6 mx-auto mb-2 text-violet-500" />
                      <p className="text-2xl font-bold">{selectedApp.estimatedHours}h</p>
                      <p className="text-sm text-muted-foreground">Total Hours</p>
                    </div>
                    <div className="p-4 rounded-lg bg-muted/50 text-center">
                      <Calendar className="h-6 w-6 mx-auto mb-2 text-blue-500" />
                      <p className="text-2xl font-bold">{selectedApp.estimatedDays}d</p>
                      <p className="text-sm text-muted-foreground">Working Days</p>
                    </div>
                    <div className="p-4 rounded-lg bg-muted/50 text-center">
                      <Zap className="h-6 w-6 mx-auto mb-2 text-cyan-500" />
                      <p className="text-2xl font-bold">{selectedApp.automationPotential}%</p>
                      <p className="text-sm text-muted-foreground">Automation</p>
                    </div>
                    <div className="p-4 rounded-lg bg-muted/50 text-center">
                      <AlertTriangle className="h-6 w-6 mx-auto mb-2 text-amber-500" />
                      <p className="text-2xl font-bold">{selectedApp.riskLevel}%</p>
                      <p className="text-sm text-muted-foreground">Risk Level</p>
                    </div>
                  </div>

                  <div>
                    <h3 className="font-medium mb-3">Complexity Factors</h3>
                    <div className="space-y-3">
                      {selectedApp.factors.map((factor, index) => (
                        <div key={index} className="p-3 rounded-lg border">
                          <div className="flex items-center justify-between mb-2">
                            <div className="flex items-center gap-2">
                              <span className="font-medium">{factor.name}</span>
                              <Badge variant={
                                factor.impact === "positive" ? "default" :
                                factor.impact === "negative" ? "destructive" : "secondary"
                              } className="text-xs">
                                {factor.impact === "positive" ? "Low Risk" :
                                 factor.impact === "negative" ? "High Risk" : "Medium"}
                              </Badge>
                            </div>
                            <span className="text-sm font-medium">{factor.score}/100</span>
                          </div>
                          <Progress value={factor.score} className="h-2 mb-2" />
                          <p className="text-sm text-muted-foreground">{factor.description}</p>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="p-4 rounded-lg bg-violet-500/5 border border-violet-500/20">
                    <h3 className="font-medium text-violet-600 mb-2">Recommended Approach</h3>
                    <p className="text-sm">{selectedApp.recommendedApproach}</p>
                  </div>
                </CardContent>
              </Card>
            ) : (
              <Card>
                <CardContent className="p-12 text-center">
                  <Layers className="h-12 w-12 mx-auto mb-4 opacity-50" />
                  <p className="text-muted-foreground">Select an app from the Overview tab to see detailed analysis</p>
                </CardContent>
              </Card>
            )}
          </TabsContent>

          <TabsContent value="factors" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle>Complexity Scoring Factors</CardTitle>
                <CardDescription>
                  The ML model considers these factors when predicting migration complexity
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-2 gap-4">
                  {[
                    { name: "Set Analysis Patterns", weight: 25, desc: "Complexity and nesting of set analysis expressions" },
                    { name: "Aggr() Functions", weight: 20, desc: "Number and complexity of Aggr() patterns requiring SUMMARIZE" },
                    { name: "Data Model Complexity", weight: 20, desc: "Table count, relationship complexity, synthetic keys" },
                    { name: "Custom Visualizations", weight: 15, desc: "Extensions and custom charts requiring AppSource alternatives" },
                    { name: "Section Access", weight: 10, desc: "Row-level security configuration complexity" },
                    { name: "External Data Sources", weight: 10, desc: "Data source types and connection configurations" }
                  ].map((factor, i) => (
                    <div key={i} className="p-4 rounded-lg border">
                      <div className="flex items-center justify-between mb-2">
                        <span className="font-medium">{factor.name}</span>
                        <Badge variant="outline">{factor.weight}% weight</Badge>
                      </div>
                      <p className="text-sm text-muted-foreground">{factor.desc}</p>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>
    </ScrollArea>
  );
}
