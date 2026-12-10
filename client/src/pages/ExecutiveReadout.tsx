import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Presentation, Download, FileText, TrendingUp, AlertTriangle, CheckCircle, Target, DollarSign, Clock, Users, BarChart3, PieChart, ArrowRight, Sparkles, Calendar } from "lucide-react";
import { useDemoMode } from "@/contexts/DemoModeContext";
import type { ConversionJob } from "@shared/schema";

function seededRandom(seed: number) {
  const x = Math.sin(seed++) * 10000;
  return x - Math.floor(x);
}

export default function ExecutiveReadout() {
  const { isDemoMode } = useDemoMode();
  const [selectedTemplate, setSelectedTemplate] = useState("executive-summary");
  const [generatingPresentation, setGeneratingPresentation] = useState(false);

  const { data: jobs = [] } = useQuery<ConversionJob[]>({
    queryKey: ["/api/jobs"],
  });

  if (jobs.length === 0) {
    return (
      <div className="p-6">
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center justify-center py-12">
            <Presentation className="h-12 w-12 text-muted-foreground mb-4" />
            <h3 className="text-lg font-semibold mb-2">Enable Demo Mode</h3>
            <p className="text-muted-foreground text-center max-w-md">
              Enable demo mode to see the Executive Readout Presentation Generator with sample healthcare migration data.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const seed = 54321;
  
  const presentationData = {
    projectName: "Healthcare Analytics Migration",
    generatedDate: "January 28, 2026",
    totalApps: 247,
    migratedApps: 173,
    automationRate: 72,
    manualEffort: 28,
    estimatedSavings: 1250000,
    timeReduction: 68,
    riskScore: "Low",
    completionDate: "March 15, 2026",
  };

  const slides = [
    { id: 1, title: "Executive Summary", type: "overview", included: true },
    { id: 2, title: "Migration Progress", type: "metrics", included: true },
    { id: 3, title: "ROI Analysis", type: "financial", included: true },
    { id: 4, title: "Risk Assessment", type: "risk", included: true },
    { id: 5, title: "Timeline & Milestones", type: "timeline", included: true },
    { id: 6, title: "Technical Findings", type: "technical", included: true },
    { id: 7, title: "Recommendations", type: "recommendations", included: true },
    { id: 8, title: "Next Steps", type: "action", included: true },
  ];

  const keyMetrics = [
    { label: "Applications Analyzed", value: presentationData.totalApps, icon: BarChart3, color: "text-blue-500" },
    { label: "Successfully Migrated", value: presentationData.migratedApps, icon: CheckCircle, color: "text-green-500" },
    { label: "Automation Rate", value: `${presentationData.automationRate}%`, icon: Sparkles, color: "text-purple-500" },
    { label: "Cost Savings", value: `$${(presentationData.estimatedSavings / 1000000).toFixed(2)}M`, icon: DollarSign, color: "text-emerald-500" },
  ];

  const riskFindings = [
    { category: "Data Complexity", level: "Medium", count: 12, description: "Complex data models requiring manual review" },
    { category: "Custom Expressions", level: "Low", count: 8, description: "Proprietary functions needing DAX translation" },
    { category: "Security Model", level: "Low", count: 3, description: "Section Access to RLS conversion needed" },
    { category: "Performance", level: "Medium", count: 5, description: "Large datasets requiring optimization" },
  ];

  const recommendations = [
    { priority: "High", title: "Prioritize High-Value Apps", description: "Focus on 47 critical dashboards used by executive team", impact: "Immediate visibility" },
    { priority: "High", title: "Consolidate Redundant Reports", description: "Merge 23 duplicate reports into 8 unified dashboards", impact: "30% reduction in maintenance" },
    { priority: "Medium", title: "Optimize Data Models", description: "Implement star schema for 15 complex models", impact: "40% faster query performance" },
    { priority: "Medium", title: "Enable Incremental Refresh", description: "Configure for 12 large datasets", impact: "Reduced refresh times" },
    { priority: "Low", title: "Retire Legacy Reports", description: "Deprecate 34 unused reports", impact: "Simplified governance" },
  ];

  const templates = [
    { id: "executive-summary", name: "Executive Summary", slides: 8, audience: "C-Suite" },
    { id: "technical-deep-dive", name: "Technical Deep Dive", slides: 15, audience: "IT Team" },
    { id: "roi-focused", name: "ROI Analysis", slides: 6, audience: "Finance" },
    { id: "progress-update", name: "Progress Update", slides: 5, audience: "Stakeholders" },
  ];

  const handleGeneratePresentation = () => {
    setGeneratingPresentation(true);
    setTimeout(() => {
      setGeneratingPresentation(false);
      const htmlContent = generatePresentationHTML();
      const blob = new Blob([htmlContent], { type: "text/html" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `VizShift_Executive_Readout_${new Date().toISOString().split("T")[0]}.html`;
      a.click();
      URL.revokeObjectURL(url);
    }, 2000);
  };

  const generatePresentationHTML = () => {
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>VizShift Executive Readout - ${presentationData.projectName}</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { font-family: 'Segoe UI', system-ui, sans-serif; background: #1a1a2e; color: #fff; }
    .slide { min-height: 100vh; padding: 60px; display: flex; flex-direction: column; justify-content: center; border-bottom: 2px solid #16213e; }
    .slide-title { font-size: 48px; font-weight: 700; margin-bottom: 40px; color: #4ade80; }
    .slide-subtitle { font-size: 24px; color: #94a3b8; margin-bottom: 30px; }
    .metric-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 30px; margin: 40px 0; }
    .metric-card { background: #16213e; border-radius: 16px; padding: 30px; text-align: center; }
    .metric-value { font-size: 48px; font-weight: 700; color: #4ade80; }
    .metric-label { font-size: 16px; color: #94a3b8; margin-top: 10px; }
    .progress-bar { background: #16213e; border-radius: 999px; height: 24px; overflow: hidden; margin: 20px 0; }
    .progress-fill { background: linear-gradient(90deg, #4ade80, #22c55e); height: 100%; border-radius: 999px; }
    .recommendation { background: #16213e; border-radius: 12px; padding: 24px; margin: 16px 0; border-left: 4px solid #4ade80; }
    .recommendation.high { border-left-color: #ef4444; }
    .recommendation.medium { border-left-color: #f59e0b; }
    .logo { font-size: 28px; font-weight: 700; color: #4ade80; margin-bottom: 20px; }
    .footer { font-size: 14px; color: #64748b; margin-top: auto; padding-top: 40px; }
  </style>
</head>
<body>
  <div class="slide">
    <div class="logo">VizShift</div>
    <h1 class="slide-title">${presentationData.projectName}</h1>
    <p class="slide-subtitle">Executive Readout Presentation</p>
    <p class="slide-subtitle">Generated: ${presentationData.generatedDate}</p>
    <div class="footer">Confidential - For Internal Use Only</div>
  </div>

  <div class="slide">
    <h1 class="slide-title">Migration Progress</h1>
    <div class="metric-grid">
      <div class="metric-card">
        <div class="metric-value">${presentationData.totalApps}</div>
        <div class="metric-label">Total Applications</div>
      </div>
      <div class="metric-card">
        <div class="metric-value">${presentationData.migratedApps}</div>
        <div class="metric-label">Migrated</div>
      </div>
      <div class="metric-card">
        <div class="metric-value">${presentationData.automationRate}%</div>
        <div class="metric-label">Automation Rate</div>
      </div>
      <div class="metric-card">
        <div class="metric-value">${presentationData.timeReduction}%</div>
        <div class="metric-label">Time Reduction</div>
      </div>
    </div>
    <div class="progress-bar"><div class="progress-fill" style="width: ${Math.round((presentationData.migratedApps / presentationData.totalApps) * 100)}%"></div></div>
    <p class="slide-subtitle">${Math.round((presentationData.migratedApps / presentationData.totalApps) * 100)}% Complete - On Track for ${presentationData.completionDate}</p>
  </div>

  <div class="slide">
    <h1 class="slide-title">ROI Analysis</h1>
    <div class="metric-grid">
      <div class="metric-card">
        <div class="metric-value">$${(presentationData.estimatedSavings / 1000000).toFixed(2)}M</div>
        <div class="metric-label">Estimated Savings</div>
      </div>
      <div class="metric-card">
        <div class="metric-value">${presentationData.timeReduction}%</div>
        <div class="metric-label">Time Reduction</div>
      </div>
      <div class="metric-card">
        <div class="metric-value">${presentationData.automationRate}%</div>
        <div class="metric-label">Automated</div>
      </div>
      <div class="metric-card">
        <div class="metric-value">${presentationData.manualEffort}%</div>
        <div class="metric-label">Manual Effort</div>
      </div>
    </div>
    <p class="slide-subtitle">Vortex automation delivers ${presentationData.automationRate}% automated conversion, reducing manual effort by ${presentationData.timeReduction}%</p>
  </div>

  <div class="slide">
    <h1 class="slide-title">Risk Assessment</h1>
    <p class="slide-subtitle">Overall Risk Score: <strong style="color: #4ade80">${presentationData.riskScore}</strong></p>
    ${riskFindings.map(r => `
    <div class="recommendation ${r.level.toLowerCase()}">
      <strong>${r.category}</strong> - ${r.level} Risk (${r.count} items)
      <p style="color: #94a3b8; margin-top: 8px;">${r.description}</p>
    </div>
    `).join('')}
  </div>

  <div class="slide">
    <h1 class="slide-title">Recommendations</h1>
    ${recommendations.map(r => `
    <div class="recommendation ${r.priority.toLowerCase()}">
      <strong>${r.title}</strong> (${r.priority} Priority)
      <p style="color: #94a3b8; margin-top: 8px;">${r.description}</p>
      <p style="color: #4ade80; margin-top: 8px;">Impact: ${r.impact}</p>
    </div>
    `).join('')}
  </div>

  <div class="slide">
    <h1 class="slide-title">Next Steps</h1>
    <div class="recommendation">
      <strong>1. Complete Phase 2 Migration</strong>
      <p style="color: #94a3b8; margin-top: 8px;">Migrate remaining 74 applications by February 28, 2026</p>
    </div>
    <div class="recommendation">
      <strong>2. UAT Validation</strong>
      <p style="color: #94a3b8; margin-top: 8px;">Complete user acceptance testing with key stakeholders</p>
    </div>
    <div class="recommendation">
      <strong>3. Production Deployment</strong>
      <p style="color: #94a3b8; margin-top: 8px;">Deploy to Power BI Service and configure governance</p>
    </div>
    <div class="recommendation">
      <strong>4. Training & Enablement</strong>
      <p style="color: #94a3b8; margin-top: 8px;">Train 150+ end users on new Power BI dashboards</p>
    </div>
    <div class="footer">Generated by VizShift - Enterprise BI Migration Platform</div>
  </div>
</body>
</html>`;
  };

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Presentation className="h-6 w-6 text-primary" />
            Executive Readout Generator
          </h1>
          <p className="text-muted-foreground">
            Auto-generate stakeholder presentations with migration insights and recommendations
          </p>
        </div>
        <Button 
          onClick={handleGeneratePresentation} 
          disabled={generatingPresentation}
          data-testid="button-generate-presentation"
        >
          {generatingPresentation ? (
            <>Generating...</>
          ) : (
            <>
              <Download className="h-4 w-4 mr-2" />
              Generate Presentation
            </>
          )}
        </Button>
      </div>

      <div className="grid grid-cols-4 gap-4">
        {keyMetrics.map((metric, i) => (
          <Card key={i} data-testid={`metric-${metric.label.toLowerCase().replace(/\s+/g, '-')}`}>
            <CardContent className="pt-6">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm text-muted-foreground">{metric.label}</p>
                  <p className="text-2xl font-bold">{metric.value}</p>
                </div>
                <metric.icon className={`h-8 w-8 ${metric.color}`} />
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Tabs defaultValue="overview" className="space-y-4">
        <TabsList>
          <TabsTrigger value="overview" data-testid="tab-overview">Overview</TabsTrigger>
          <TabsTrigger value="slides" data-testid="tab-slides">Slide Builder</TabsTrigger>
          <TabsTrigger value="templates" data-testid="tab-templates">Templates</TabsTrigger>
          <TabsTrigger value="preview" data-testid="tab-preview">Preview</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="space-y-4">
          <div className="grid grid-cols-2 gap-6">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Target className="h-5 w-5" />
                  Migration Summary
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <div className="flex justify-between text-sm">
                    <span>Overall Progress</span>
                    <span className="font-medium">{Math.round((presentationData.migratedApps / presentationData.totalApps) * 100)}%</span>
                  </div>
                  <Progress value={(presentationData.migratedApps / presentationData.totalApps) * 100} />
                </div>
                <div className="grid grid-cols-2 gap-4 pt-4">
                  <div className="text-center p-3 bg-muted rounded-lg">
                    <p className="text-2xl font-bold text-green-500">{presentationData.migratedApps}</p>
                    <p className="text-xs text-muted-foreground">Migrated</p>
                  </div>
                  <div className="text-center p-3 bg-muted rounded-lg">
                    <p className="text-2xl font-bold text-orange-500">{presentationData.totalApps - presentationData.migratedApps}</p>
                    <p className="text-xs text-muted-foreground">Remaining</p>
                  </div>
                </div>
                <div className="flex items-center gap-2 pt-2">
                  <Calendar className="h-4 w-4 text-muted-foreground" />
                  <span className="text-sm text-muted-foreground">Target: {presentationData.completionDate}</span>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <DollarSign className="h-5 w-5" />
                  ROI Highlights
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex items-center justify-between p-3 bg-green-500/10 rounded-lg">
                  <span className="text-sm">Estimated Savings</span>
                  <span className="text-xl font-bold text-green-500">${(presentationData.estimatedSavings / 1000000).toFixed(2)}M</span>
                </div>
                <div className="flex items-center justify-between p-3 bg-blue-500/10 rounded-lg">
                  <span className="text-sm">Time Reduction</span>
                  <span className="text-xl font-bold text-blue-500">{presentationData.timeReduction}%</span>
                </div>
                <div className="flex items-center justify-between p-3 bg-purple-500/10 rounded-lg">
                  <span className="text-sm">Automation Rate</span>
                  <span className="text-xl font-bold text-purple-500">{presentationData.automationRate}%</span>
                </div>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <AlertTriangle className="h-5 w-5" />
                Risk Assessment Summary
              </CardTitle>
              <CardDescription>
                Overall Risk Score: <Badge variant="outline" className="ml-2 bg-green-500/10 text-green-500">{presentationData.riskScore}</Badge>
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-3">
                {riskFindings.map((risk, i) => (
                  <div key={i} className="flex items-center justify-between p-3 border rounded-lg">
                    <div className="flex items-center gap-3">
                      <Badge variant={risk.level === "High" ? "destructive" : risk.level === "Medium" ? "default" : "secondary"}>
                        {risk.level}
                      </Badge>
                      <div>
                        <p className="font-medium">{risk.category}</p>
                        <p className="text-sm text-muted-foreground">{risk.description}</p>
                      </div>
                    </div>
                    <span className="text-lg font-bold">{risk.count}</span>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="slides" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Presentation Slides</CardTitle>
              <CardDescription>Customize which slides to include in your executive readout</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-2">
                {slides.map((slide, i) => (
                  <div key={slide.id} className="flex items-center justify-between p-3 border rounded-lg hover-elevate">
                    <div className="flex items-center gap-3">
                      <div className="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center text-sm font-bold">
                        {slide.id}
                      </div>
                      <div>
                        <p className="font-medium">{slide.title}</p>
                        <p className="text-xs text-muted-foreground capitalize">{slide.type}</p>
                      </div>
                    </div>
                    <Badge variant={slide.included ? "default" : "secondary"}>
                      {slide.included ? "Included" : "Excluded"}
                    </Badge>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="templates" className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            {templates.map((template) => (
              <Card 
                key={template.id} 
                className={`cursor-pointer hover-elevate ${selectedTemplate === template.id ? "ring-2 ring-primary" : ""}`}
                onClick={() => setSelectedTemplate(template.id)}
                data-testid={`template-${template.id}`}
              >
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <FileText className="h-5 w-5" />
                    {template.name}
                  </CardTitle>
                  <CardDescription>{template.slides} slides</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="flex items-center gap-2">
                    <Users className="h-4 w-4 text-muted-foreground" />
                    <span className="text-sm text-muted-foreground">Audience: {template.audience}</span>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </TabsContent>

        <TabsContent value="preview" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Presentation className="h-5 w-5" />
                Presentation Preview
              </CardTitle>
              <CardDescription>Preview how your executive readout will look</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="aspect-video bg-gradient-to-br from-slate-900 to-slate-800 rounded-lg p-8 text-white">
                <div className="h-full flex flex-col">
                  <div className="text-green-400 font-bold text-lg mb-4">VizShift</div>
                  <h2 className="text-3xl font-bold mb-2">{presentationData.projectName}</h2>
                  <p className="text-slate-400 mb-8">Executive Readout Presentation</p>
                  <div className="grid grid-cols-4 gap-4 mt-auto">
                    <div className="bg-slate-800/50 rounded-lg p-4 text-center">
                      <p className="text-2xl font-bold text-green-400">{presentationData.totalApps}</p>
                      <p className="text-xs text-slate-400">Applications</p>
                    </div>
                    <div className="bg-slate-800/50 rounded-lg p-4 text-center">
                      <p className="text-2xl font-bold text-green-400">{presentationData.automationRate}%</p>
                      <p className="text-xs text-slate-400">Automated</p>
                    </div>
                    <div className="bg-slate-800/50 rounded-lg p-4 text-center">
                      <p className="text-2xl font-bold text-green-400">${(presentationData.estimatedSavings / 1000000).toFixed(1)}M</p>
                      <p className="text-xs text-slate-400">Savings</p>
                    </div>
                    <div className="bg-slate-800/50 rounded-lg p-4 text-center">
                      <p className="text-2xl font-bold text-green-400">{presentationData.riskScore}</p>
                      <p className="text-xs text-slate-400">Risk</p>
                    </div>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Key Recommendations</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-3">
                {recommendations.slice(0, 3).map((rec, i) => (
                  <div key={i} className="flex items-start gap-3 p-3 border rounded-lg">
                    <Badge variant={rec.priority === "High" ? "destructive" : rec.priority === "Medium" ? "default" : "secondary"}>
                      {rec.priority}
                    </Badge>
                    <div className="flex-1">
                      <p className="font-medium">{rec.title}</p>
                      <p className="text-sm text-muted-foreground">{rec.description}</p>
                      <div className="flex items-center gap-1 mt-2 text-sm text-green-500">
                        <ArrowRight className="h-3 w-3" />
                        {rec.impact}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
