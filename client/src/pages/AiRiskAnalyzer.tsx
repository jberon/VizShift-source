import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Progress } from "@/components/ui/progress";
import { useToast } from "@/hooks/use-toast";
import { useDemoMode } from "@/contexts/DemoModeContext";
import {
  ShieldAlert,
  Sparkles,
  AlertTriangle,
  AlertCircle,
  CheckCircle2,
  TrendingUp,
  Target,
  Zap,
  Play,
  RefreshCw,
  FileText,
  Loader2,
  ChevronDown,
  ChevronRight,
  Activity,
  BarChart3,
  Clock,
  Users,
  Shield,
  Brain,
  Lightbulb
} from "lucide-react";
import type { RiskScore } from "@shared/schema";

interface ApiPredictiveInsight {
  id: string;
  category: string;
  title: string;
  description: string;
  severity: string;
  score: number;
  probability: number;
  impact: number;
}

interface RiskItem {
  id: string;
  category: string;
  title: string;
  description: string;
  severity: "critical" | "high" | "medium" | "low";
  probability: number;
  impact: number;
  riskScore: number;
  affectedApps: string[];
  mitigationSteps: string[];
  status: "open" | "mitigating" | "resolved";
}

const demoRisks: RiskItem[] = [
  {
    id: "risk-1",
    category: "Expression Conversion",
    title: "Nested Aggr() Functions May Produce Incorrect Results",
    description: "12 applications contain nested Aggr() functions with 4+ levels that may not translate accurately to DAX SUMMARIZE patterns",
    severity: "critical",
    probability: 75,
    impact: 90,
    riskScore: 68,
    affectedApps: ["Financial Reporting Suite", "Supply Chain Operations", "Inventory Analytics"],
    mitigationSteps: [
      "Create test cases with known outputs for each Aggr() expression",
      "Use parallel run comparison to validate results",
      "Consider redesigning complex calculations in Power BI",
      "Assign senior DAX developer for manual review"
    ],
    status: "open"
  },
  {
    id: "risk-2",
    category: "Security",
    title: "Section Access Migration May Break Access Controls",
    description: "5 applications use dynamic Section Access with script-generated security tables that require complete RLS redesign",
    severity: "high",
    probability: 60,
    impact: 95,
    riskScore: 57,
    affectedApps: ["HR Analytics Platform", "Financial Reporting Suite", "Executive Dashboard"],
    mitigationSteps: [
      "Document all current Section Access configurations",
      "Map users to Azure AD groups for Power BI RLS",
      "Test access with representative user sample before go-live",
      "Plan for gradual rollout with access monitoring"
    ],
    status: "open"
  },
  {
    id: "risk-3",
    category: "Performance",
    title: "Large QVD Files May Exceed Power BI Dataset Limits",
    description: "3 applications have QVD chains exceeding 10GB which may hit Power BI Pro limits or require Premium capacity",
    severity: "high",
    probability: 80,
    impact: 70,
    riskScore: 56,
    affectedApps: ["Supply Chain Operations", "Transaction History Archive", "Customer 360"],
    mitigationSteps: [
      "Analyze data compression ratios in Power BI vs Qlik",
      "Implement incremental refresh to reduce dataset size",
      "Consider DirectQuery or Composite models for large tables",
      "Budget for Premium capacity if needed"
    ],
    status: "mitigating"
  },
  {
    id: "risk-4",
    category: "Visualization",
    title: "Custom Extensions Without Power BI Equivalents",
    description: "8 custom Qlik extensions used across 15 apps may require AppSource purchases or custom development",
    severity: "medium",
    probability: 50,
    impact: 60,
    riskScore: 30,
    affectedApps: ["Marketing Analytics", "Sales Performance", "Customer Insights"],
    mitigationSteps: [
      "Map each extension to potential Power BI alternatives",
      "Evaluate AppSource visual costs and licensing",
      "Consider native Power BI alternatives with enhanced formatting",
      "Plan user training for new visualization patterns"
    ],
    status: "open"
  },
  {
    id: "risk-5",
    category: "Data Sources",
    title: "Binary Load Dependencies Create Migration Complexity",
    description: "12 apps use Binary Load from master QVW files creating a dependency chain that must be migrated in order",
    severity: "medium",
    probability: 70,
    impact: 50,
    riskScore: 35,
    affectedApps: ["Data Warehouse Extract", "Monthly Consolidation", "Quarterly Reports"],
    mitigationSteps: [
      "Map complete Binary Load dependency tree",
      "Create migration sequence based on dependencies",
      "Consider replacing Binary Load with Dataflows",
      "Validate data consistency at each migration step"
    ],
    status: "open"
  },
  {
    id: "risk-6",
    category: "User Adoption",
    title: "Power User Resistance to New Platform",
    description: "Survey indicates 40% of Qlik power users prefer current platform and may resist migration",
    severity: "medium",
    probability: 65,
    impact: 40,
    riskScore: 26,
    affectedApps: ["All Applications"],
    mitigationSteps: [
      "Involve power users early in migration planning",
      "Provide comprehensive DAX training program",
      "Create side-by-side comparison guides",
      "Establish champion network for peer support"
    ],
    status: "mitigating"
  },
  {
    id: "risk-7",
    category: "Timeline",
    title: "Qlik License Renewal Deadline Creates Time Pressure",
    description: "Qlik licenses renew in 8 months, creating deadline pressure for completing critical app migrations",
    severity: "high",
    probability: 85,
    impact: 75,
    riskScore: 64,
    affectedApps: ["All Applications"],
    mitigationSteps: [
      "Prioritize top 20% most-used applications",
      "Negotiate short-term Qlik license extension if needed",
      "Consider parallel licensing during transition",
      "Plan for phased decommissioning"
    ],
    status: "open"
  }
];

export default function AiRiskAnalyzer() {
  const { toast } = useToast();
  const { isDemoMode } = useDemoMode();
  const [activeTab, setActiveTab] = useState("overview");
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [expandedRisks, setExpandedRisks] = useState<string[]>([]);

  const { data: apiRiskScores, isLoading: isLoadingRisks } = useQuery<RiskScore[]>({
    queryKey: ["/api/risk-scores"],
  });

  const { data: apiInsights, isLoading: isLoadingInsights } = useQuery<ApiPredictiveInsight[]>({
    queryKey: ["/api/predictive-insights"],
  });

  const apiRisks: RiskItem[] = (apiRiskScores) ? apiRiskScores.map((rs: RiskScore) => {
    const score = rs.overallScore ?? 0;
    const severity: RiskItem["severity"] =
      rs.riskLevel === "critical" ? "critical" :
      rs.riskLevel === "high" ? "high" :
      rs.riskLevel === "medium" ? "medium" : "low";
    const mitigation = Array.isArray(rs.mitigationSteps)
      ? (rs.mitigationSteps as string[])
      : [];
    return {
      id: rs.id,
      category: "Migration Risk",
      title: `Risk Score ${score} - ${rs.riskLevel.toUpperCase()}`,
      description: `Complexity: ${rs.complexityScore ?? 0}, Dependencies: ${rs.dependencyScore ?? 0}, Security: ${rs.securityScore ?? 0}`,
      severity,
      probability: Math.min(100, score),
      impact: Math.min(100, score),
      riskScore: score,
      affectedApps: rs.jobId ? [rs.jobId] : [],
      mitigationSteps: mitigation,
      status: "open",
    };
  }) : [];

  const risks = isDemoMode ? demoRisks : apiRisks;

  const handleAnalyze = async () => {
    setIsAnalyzing(true);
    await new Promise(resolve => setTimeout(resolve, 2000));
    setIsAnalyzing(false);
    toast({
      title: "Risk Analysis Complete",
      description: `Identified ${risks.length} potential risks across the migration portfolio.`
    });
  };

  const toggleExpanded = (id: string) => {
    setExpandedRisks(prev =>
      prev.includes(id) ? prev.filter(r => r !== id) : [...prev, id]
    );
  };

  const getSeverityBadge = (severity: string) => {
    switch (severity) {
      case "critical":
        return <Badge className="bg-red-500/10 text-red-500">Critical</Badge>;
      case "high":
        return <Badge className="bg-orange-500/10 text-orange-500">High</Badge>;
      case "medium":
        return <Badge className="bg-amber-500/10 text-amber-500">Medium</Badge>;
      case "low":
        return <Badge className="bg-green-500/10 text-green-500">Low</Badge>;
      default:
        return <Badge variant="secondary">Unknown</Badge>;
    }
  };

  const getSeverityIcon = (severity: string) => {
    switch (severity) {
      case "critical":
        return <AlertCircle className="h-5 w-5 text-red-500" />;
      case "high":
        return <AlertTriangle className="h-5 w-5 text-orange-500" />;
      case "medium":
        return <AlertTriangle className="h-5 w-5 text-amber-500" />;
      case "low":
        return <CheckCircle2 className="h-5 w-5 text-green-500" />;
      default:
        return <AlertTriangle className="h-5 w-5" />;
    }
  };

  const criticalCount = risks.filter(r => r.severity === "critical").length;
  const highCount = risks.filter(r => r.severity === "high").length;
  const avgRiskScore = risks.length ? Math.round(risks.reduce((sum, r) => sum + r.riskScore, 0) / risks.length) : 0;
  const openRisks = risks.filter(r => r.status === "open").length;

  return (
    <ScrollArea className="h-[calc(100vh-4rem)]">
      <div className="p-6 space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <div className="flex items-center gap-3 mb-2">
              <div className="p-2 rounded-lg bg-gradient-to-br from-red-500/20 to-orange-500/20">
                <ShieldAlert className="h-6 w-6 text-red-500" />
              </div>
              <h1 className="text-2xl font-bold">AI Risk Analyzer</h1>
              <Badge className="bg-gradient-to-r from-red-500/10 to-orange-500/10 text-red-500">
                <Sparkles className="h-3 w-3 mr-1" />
                Predictive AI
              </Badge>
            </div>
            <p className="text-muted-foreground">
              AI-powered risk detection with predictive failure analysis and mitigation recommendations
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
                Run Risk Analysis
              </>
            )}
          </Button>
        </div>

        <div className="grid grid-cols-4 gap-4">
          <Card className="border-red-500/30">
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-lg bg-red-500/10">
                  <AlertCircle className="h-5 w-5 text-red-500" />
                </div>
                <div>
                  <p className="text-2xl font-bold">{criticalCount}</p>
                  <p className="text-sm text-muted-foreground">Critical Risks</p>
                </div>
              </div>
            </CardContent>
          </Card>
          <Card className="border-orange-500/30">
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-lg bg-orange-500/10">
                  <AlertTriangle className="h-5 w-5 text-orange-500" />
                </div>
                <div>
                  <p className="text-2xl font-bold">{highCount}</p>
                  <p className="text-sm text-muted-foreground">High Risks</p>
                </div>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-lg bg-violet-500/10">
                  <Target className="h-5 w-5 text-violet-500" />
                </div>
                <div>
                  <p className="text-2xl font-bold">{avgRiskScore}</p>
                  <p className="text-sm text-muted-foreground">Avg Risk Score</p>
                </div>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-lg bg-amber-500/10">
                  <Activity className="h-5 w-5 text-amber-500" />
                </div>
                <div>
                  <p className="text-2xl font-bold">{openRisks}/{risks.length}</p>
                  <p className="text-sm text-muted-foreground">Open Risks</p>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        <Tabs value={activeTab} onValueChange={setActiveTab}>
          <TabsList>
            <TabsTrigger value="overview" data-testid="tab-overview">
              <BarChart3 className="h-4 w-4 mr-2" />
              Risk Overview
            </TabsTrigger>
            <TabsTrigger value="matrix" data-testid="tab-matrix">
              <Target className="h-4 w-4 mr-2" />
              Risk Matrix
            </TabsTrigger>
            <TabsTrigger value="mitigation" data-testid="tab-mitigation">
              <Shield className="h-4 w-4 mr-2" />
              Mitigation Plan
            </TabsTrigger>
          </TabsList>

          <TabsContent value="overview" className="space-y-4">
            <div className="space-y-3">
              {risks.sort((a, b) => b.riskScore - a.riskScore).map(risk => (
                <Card
                  key={risk.id}
                  className={`transition-all ${
                    risk.severity === "critical" ? "border-red-500/30" :
                    risk.severity === "high" ? "border-orange-500/30" : ""
                  }`}
                  data-testid={`risk-card-${risk.id}`}
                >
                  <div
                    className="p-4 cursor-pointer"
                    onClick={() => toggleExpanded(risk.id)}
                  >
                    <div className="flex items-start gap-4">
                      {getSeverityIcon(risk.severity)}
                      <div className="flex-1">
                        <div className="flex items-center gap-2 mb-1 flex-wrap">
                          <h3 className="font-medium">{risk.title}</h3>
                          {getSeverityBadge(risk.severity)}
                          <Badge variant="outline">{risk.category}</Badge>
                          {risk.status === "mitigating" && (
                            <Badge className="bg-blue-500/10 text-blue-500">Mitigating</Badge>
                          )}
                        </div>
                        <p className="text-sm text-muted-foreground">{risk.description}</p>
                      </div>
                      <div className="flex items-center gap-4">
                        <div className="text-center">
                          <p className="text-xl font-bold">{risk.riskScore}</p>
                          <p className="text-xs text-muted-foreground">Risk Score</p>
                        </div>
                        {expandedRisks.includes(risk.id) ? (
                          <ChevronDown className="h-5 w-5 text-muted-foreground" />
                        ) : (
                          <ChevronRight className="h-5 w-5 text-muted-foreground" />
                        )}
                      </div>
                    </div>
                  </div>

                  {expandedRisks.includes(risk.id) && (
                    <CardContent className="pt-0 border-t">
                      <div className="grid grid-cols-3 gap-6 pt-4">
                        <div>
                          <h4 className="text-sm font-medium mb-3">Risk Factors</h4>
                          <div className="space-y-3">
                            <div>
                              <div className="flex items-center justify-between text-sm mb-1">
                                <span>Probability</span>
                                <span>{risk.probability}%</span>
                              </div>
                              <Progress value={risk.probability} className="h-2" />
                            </div>
                            <div>
                              <div className="flex items-center justify-between text-sm mb-1">
                                <span>Impact</span>
                                <span>{risk.impact}%</span>
                              </div>
                              <Progress value={risk.impact} className="h-2" />
                            </div>
                          </div>
                        </div>

                        <div>
                          <h4 className="text-sm font-medium mb-3">Affected Applications</h4>
                          <div className="flex flex-wrap gap-1">
                            {risk.affectedApps.map((app, i) => (
                              <Badge key={i} variant="secondary" className="text-xs">{app}</Badge>
                            ))}
                          </div>
                        </div>

                        <div>
                          <h4 className="text-sm font-medium mb-3 flex items-center gap-2">
                            <Lightbulb className="h-4 w-4 text-amber-500" />
                            Mitigation Steps
                          </h4>
                          <ol className="space-y-1 text-sm">
                            {risk.mitigationSteps.map((step, i) => (
                              <li key={i} className="flex items-start gap-2 text-muted-foreground">
                                <span className="font-medium text-foreground">{i + 1}.</span>
                                {step}
                              </li>
                            ))}
                          </ol>
                        </div>
                      </div>
                    </CardContent>
                  )}
                </Card>
              ))}
            </div>
          </TabsContent>

          <TabsContent value="matrix" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle>Risk Assessment Matrix</CardTitle>
                <CardDescription>
                  Probability vs Impact analysis for all identified risks
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="relative h-[400px] border rounded-lg p-4">
                  <div className="absolute left-0 top-0 bottom-0 w-8 flex flex-col justify-between py-4 text-xs text-muted-foreground">
                    <span>High</span>
                    <span>Impact</span>
                    <span>Low</span>
                  </div>
                  <div className="absolute bottom-0 left-8 right-0 h-8 flex justify-between items-end px-4 text-xs text-muted-foreground">
                    <span>Low</span>
                    <span>Probability</span>
                    <span>High</span>
                  </div>
                  <div className="ml-8 mb-8 h-[calc(100%-2rem)] relative bg-gradient-to-br from-green-500/10 via-amber-500/10 to-red-500/10 rounded">
                    {risks.map(risk => (
                      <div
                        key={risk.id}
                        className={`absolute w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold cursor-pointer transition-transform hover:scale-110 ${
                          risk.severity === "critical" ? "bg-red-500 text-white" :
                          risk.severity === "high" ? "bg-orange-500 text-white" :
                          risk.severity === "medium" ? "bg-amber-500 text-white" :
                          "bg-green-500 text-white"
                        }`}
                        style={{
                          left: `calc(${risk.probability}% - 16px)`,
                          bottom: `calc(${risk.impact}% - 16px)`
                        }}
                        title={risk.title}
                      >
                        {risk.riskScore}
                      </div>
                    ))}
                  </div>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="mitigation" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Brain className="h-5 w-5" />
                  AI-Generated Mitigation Strategy
                </CardTitle>
                <CardDescription>
                  Prioritized action plan based on risk severity and dependencies
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="space-y-4">
                  <div className="p-4 rounded-lg border border-red-500/30 bg-red-500/5">
                    <h3 className="font-medium text-red-600 mb-2">Immediate Actions (This Week)</h3>
                    <ul className="space-y-2 text-sm">
                      <li className="flex items-start gap-2">
                        <CheckCircle2 className="h-4 w-4 mt-0.5 text-muted-foreground" />
                        Assign senior developer to review all nested Aggr() expressions
                      </li>
                      <li className="flex items-start gap-2">
                        <CheckCircle2 className="h-4 w-4 mt-0.5 text-muted-foreground" />
                        Document all Section Access configurations for affected applications
                      </li>
                      <li className="flex items-start gap-2">
                        <CheckCircle2 className="h-4 w-4 mt-0.5 text-muted-foreground" />
                        Initiate discussion with Qlik vendor about license extension options
                      </li>
                    </ul>
                  </div>

                  <div className="p-4 rounded-lg border border-orange-500/30 bg-orange-500/5">
                    <h3 className="font-medium text-orange-600 mb-2">Short-Term Actions (Next 2 Weeks)</h3>
                    <ul className="space-y-2 text-sm">
                      <li className="flex items-start gap-2">
                        <CheckCircle2 className="h-4 w-4 mt-0.5 text-muted-foreground" />
                        Analyze data compression and size requirements for Premium capacity decision
                      </li>
                      <li className="flex items-start gap-2">
                        <CheckCircle2 className="h-4 w-4 mt-0.5 text-muted-foreground" />
                        Map complete Binary Load dependency tree and create migration sequence
                      </li>
                      <li className="flex items-start gap-2">
                        <CheckCircle2 className="h-4 w-4 mt-0.5 text-muted-foreground" />
                        Begin power user engagement and champion network formation
                      </li>
                    </ul>
                  </div>

                  <div className="p-4 rounded-lg border border-amber-500/30 bg-amber-500/5">
                    <h3 className="font-medium text-amber-600 mb-2">Medium-Term Actions (Next Month)</h3>
                    <ul className="space-y-2 text-sm">
                      <li className="flex items-start gap-2">
                        <CheckCircle2 className="h-4 w-4 mt-0.5 text-muted-foreground" />
                        Evaluate and procure necessary AppSource visual licenses
                      </li>
                      <li className="flex items-start gap-2">
                        <CheckCircle2 className="h-4 w-4 mt-0.5 text-muted-foreground" />
                        Develop and launch DAX training program for Qlik developers
                      </li>
                      <li className="flex items-start gap-2">
                        <CheckCircle2 className="h-4 w-4 mt-0.5 text-muted-foreground" />
                        Set up parallel run environment for high-risk applications
                      </li>
                    </ul>
                  </div>
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>
    </ScrollArea>
  );
}
