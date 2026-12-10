import { useState } from "react";
import { useToolStateAutosave } from "@/hooks/use-tool-state";
import { ToolStateSaveIndicator } from "@/components/ToolStateSaveIndicator";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { 
  ChevronRight, 
  ChevronLeft, 
  CheckCircle2, 
  Circle, 
  Target, 
  Shield, 
  ListChecks, 
  Zap, 
  FileCheck, 
  Rocket, 
  Users,
  ArrowRight,
  Sparkles,
  Clock,
  AlertTriangle
} from "lucide-react";
import { Link } from "wouter";
import {
  CANONICAL_MIGRATION_STAGES,
  type MigrationStageId,
} from "@/lib/migrationStages";

interface WorkflowStep {
  id: string;
  title: string;
  description: string;
  status: "completed" | "current" | "pending" | "skipped";
  estimatedTime: string;
  tools: { name: string; url: string; required: boolean }[];
  tips: string[];
}

interface WorkflowStage {
  id: MigrationStageId;
  name: string;
  description: string;
  icon: React.ReactNode;
  color: string;
  steps: WorkflowStep[];
}

/**
 * Presentation-only detail per canonical stage (guided description, icon,
 * color, step checklist). Stage identity, order, count, and display names
 * come from CANONICAL_MIGRATION_STAGES — the single source of truth — via
 * the WORKFLOW_STAGES derivation below. The Record<MigrationStageId, ...>
 * type makes adding/removing a canonical stage a compile error here until
 * this map is updated in lock-step.
 */
const STAGE_DETAIL: Record<MigrationStageId, Omit<WorkflowStage, "id" | "name">> = {
  discovery: {
    description: "Import your Qlik apps and understand what you're migrating",
    icon: <Target className="h-5 w-5" />,
    color: "text-emerald-500",
    steps: [
      {
        id: "d1",
        title: "Connect to Qlik Cloud",
        description: "Authenticate and connect to your Qlik Cloud tenant",
        status: "completed",
        estimatedTime: "5 min",
        tools: [{ name: "Qlik Cloud Import", url: "/qlik-cloud", required: true }],
        tips: ["Have your API key ready", "Ensure you have read access to all spaces"]
      },
      {
        id: "d2",
        title: "Import Apps Metadata",
        description: "Sync all apps, sheets, and objects from Qlik",
        status: "completed",
        estimatedTime: "10-30 min",
        tools: [{ name: "Metadata Harvester", url: "/metadata-harvester", required: true }],
        tips: ["Large tenants may take longer", "You can run this incrementally"]
      },
      {
        id: "d3",
        title: "Analyze Complexity",
        description: "Use AI to assess complexity and estimate effort",
        status: "current",
        estimatedTime: "15 min",
        tools: [
          { name: "Smart Complexity Predictor", url: "/smart-complexity-predictor", required: true },
          { name: "AI Risk Analyzer", url: "/ai-risk-analyzer", required: false }
        ],
        tips: ["Focus on high-complexity apps first", "Review AI recommendations carefully"]
      },
      {
        id: "d4",
        title: "Map Data Lineage",
        description: "Understand data sources and dependencies",
        status: "pending",
        estimatedTime: "20 min",
        tools: [
          { name: "Data Lineage", url: "/data-lineage", required: true },
          { name: "Source Systems", url: "/source-systems", required: false }
        ],
        tips: ["Identify critical data sources", "Note any legacy connections"]
      },
      {
        id: "d5",
        title: "Document Findings",
        description: "Generate discovery summary report",
        status: "pending",
        estimatedTime: "10 min",
        tools: [{ name: "Executive Readout", url: "/executive-readout", required: false }],
        tips: ["Share with stakeholders", "Identify quick wins"]
      }
    ]
  },
  assessment: {
    description: "Evaluate readiness and identify risks",
    icon: <Shield className="h-5 w-5" />,
    color: "text-blue-500",
    steps: [
      {
        id: "a1",
        title: "Migration Readiness Check",
        description: "Assess organizational and technical readiness",
        status: "pending",
        estimatedTime: "15 min",
        tools: [{ name: "Readiness Assessment", url: "/readiness-assessment", required: true }],
        tips: ["Involve key stakeholders", "Be honest about gaps"]
      },
      {
        id: "a2",
        title: "Risk Assessment",
        description: "Identify and score migration risks",
        status: "pending",
        estimatedTime: "20 min",
        tools: [{ name: "Risk Scoring", url: "/risk-scoring", required: true }],
        tips: ["Review all high-risk items", "Create mitigation plans"]
      },
      {
        id: "a3",
        title: "Security Audit",
        description: "Review Section Access and security rules",
        status: "pending",
        estimatedTime: "30 min",
        tools: [
          { name: "Security Converter", url: "/security-converter", required: true },
          { name: "Security Dashboard", url: "/security-dashboard", required: false }
        ],
        tips: ["Map to Power BI RLS", "Document all access patterns"]
      },
      {
        id: "a4",
        title: "Calculate ROI",
        description: "Estimate costs, savings, and timeline",
        status: "pending",
        estimatedTime: "15 min",
        tools: [{ name: "Migration Calculator", url: "/calculator", required: true }],
        tips: ["Include license costs", "Factor in training time"]
      },
      {
        id: "a5",
        title: "Stakeholder Sign-off",
        description: "Get approval to proceed with planning",
        status: "pending",
        estimatedTime: "Varies",
        tools: [{ name: "Executive Readout", url: "/executive-readout", required: false }],
        tips: ["Present findings clearly", "Address concerns proactively"]
      }
    ]
  },
  planning: {
    description: "Organize apps into waves and create runbooks",
    icon: <ListChecks className="h-5 w-5" />,
    color: "text-violet-500",
    steps: [
      {
        id: "p1",
        title: "Prioritize Applications",
        description: "Rank apps by business value and complexity",
        status: "pending",
        estimatedTime: "30 min",
        tools: [{ name: "App Rationalization", url: "/rationalization", required: true }],
        tips: ["Start with quick wins", "Group related apps"]
      },
      {
        id: "p2",
        title: "Create Migration Waves",
        description: "Organize apps into phased deployment waves",
        status: "pending",
        estimatedTime: "20 min",
        tools: [{ name: "Tier Management", url: "/tiers", required: true }],
        tips: ["Balance risk and value", "Consider dependencies"]
      },
      {
        id: "p3",
        title: "Generate Runbook",
        description: "Create detailed step-by-step migration guide",
        status: "pending",
        estimatedTime: "15 min",
        tools: [{ name: "Runbook Generator", url: "/runbooks", required: true }],
        tips: ["Customize for your team", "Include rollback steps"]
      },
      {
        id: "p4",
        title: "Define Success Criteria",
        description: "Set validation rules and acceptance criteria",
        status: "pending",
        estimatedTime: "20 min",
        tools: [{ name: "Data Validation", url: "/validation", required: true }],
        tips: ["Be specific and measurable", "Include KPI comparisons"]
      }
    ]
  },
  conversion: {
    description: "Convert expressions and transform data models",
    icon: <Zap className="h-5 w-5" />,
    color: "text-cyan-500",
    steps: [
      {
        id: "c1",
        title: "Convert Set Analysis",
        description: "Transform Set Analysis to DAX CALCULATE",
        status: "pending",
        estimatedTime: "Varies",
        tools: [{ name: "Set Analysis Converter", url: "/set-analysis-converter", required: true }],
        tips: ["Review complex expressions", "Test each conversion"]
      },
      {
        id: "c2",
        title: "Convert Variables",
        description: "Transform Qlik variables to DAX measures",
        status: "pending",
        estimatedTime: "Varies",
        tools: [{ name: "Variable Converter", url: "/variable-converter", required: true }],
        tips: ["Check dollar sign expansion", "Handle dynamic variables"]
      },
      {
        id: "c3",
        title: "Run Automated Conversion",
        description: "Batch convert all expressions with AI",
        status: "pending",
        estimatedTime: "1-4 hours",
        tools: [{ name: "Expressions", url: "/expressions", required: true }],
        tips: ["Review low-confidence items", "Run in batches"]
      },
      {
        id: "c4",
        title: "Map Visuals",
        description: "Map Qlik visuals to Power BI equivalents",
        status: "pending",
        estimatedTime: "30 min per app",
        tools: [{ name: "Visual Mapper", url: "/visual-mapper", required: true }],
        tips: ["Use custom visuals when needed", "Check extension compatibility"]
      },
      {
        id: "c5",
        title: "Get AI Guidance",
        description: "Use AI advisor for complex patterns",
        status: "pending",
        estimatedTime: "As needed",
        tools: [{ name: "AI Assistant", url: "/ai-assistant", required: false }],
        tips: ["Ask specific questions", "Provide context"]
      },
      {
        id: "c6",
        title: "Manual Review",
        description: "Review and fix low-confidence conversions",
        status: "pending",
        estimatedTime: "Varies",
        tools: [{ name: "Conversion Queue", url: "/queue", required: true }],
        tips: ["Prioritize critical apps", "Document decisions"]
      }
    ]
  },
  validation: {
    description: "Test and validate converted reports",
    icon: <FileCheck className="h-5 w-5" />,
    color: "text-amber-500",
    steps: [
      {
        id: "v1",
        title: "Run Data Validation",
        description: "Compare Qlik and Power BI outputs",
        status: "pending",
        estimatedTime: "1-2 hours",
        tools: [{ name: "Data Validation", url: "/validation", required: true }],
        tips: ["Check all KPIs", "Verify row counts"]
      },
      {
        id: "v2",
        title: "Execute Test Suite",
        description: "Run automated regression tests",
        status: "pending",
        estimatedTime: "30 min - 2 hours",
        tools: [{ name: "Regression Testing", url: "/regression-testing", required: true }],
        tips: ["Address failures immediately", "Document edge cases"]
      },
      {
        id: "v3",
        title: "Performance Testing",
        description: "Benchmark query performance",
        status: "pending",
        estimatedTime: "1 hour",
        tools: [{ name: "Performance Benchmarking", url: "/performance-benchmarking", required: false }],
        tips: ["Compare to Qlik baseline", "Optimize slow queries"]
      },
      {
        id: "v4",
        title: "User Acceptance Testing",
        description: "Get business user sign-off",
        status: "pending",
        estimatedTime: "1-2 weeks",
        tools: [{ name: "UAT Workflow", url: "/uat-workflow", required: true }],
        tips: ["Involve key users", "Document feedback"]
      }
    ]
  },
  deployment: {
    description: "Deploy to Power BI and configure governance",
    icon: <Rocket className="h-5 w-5" />,
    color: "text-orange-500",
    steps: [
      {
        id: "dep1",
        title: "Deploy to Power BI Service",
        description: "Publish reports to workspaces",
        status: "pending",
        estimatedTime: "30 min",
        tools: [{ name: "Power BI Deployment", url: "/pbi-deployment", required: true }],
        tips: ["Use deployment pipelines", "Test in staging first"]
      },
      {
        id: "dep2",
        title: "Configure Refresh",
        description: "Set up scheduled data refresh",
        status: "pending",
        estimatedTime: "20 min",
        tools: [{ name: "Production Readiness", url: "/production-readiness", required: true }],
        tips: ["Match Qlik schedule", "Set up failure alerts"]
      },
      {
        id: "dep3",
        title: "Set Up Parallel Run",
        description: "Run both systems during transition",
        status: "pending",
        estimatedTime: "Varies",
        tools: [{ name: "Data Validation", url: "/validation", required: false }],
        tips: ["Monitor discrepancies", "Set cutover criteria"]
      }
    ]
  },
  adoption: {
    description: "Ensure successful user transition",
    icon: <Users className="h-5 w-5" />,
    color: "text-pink-500",
    steps: [
      {
        id: "adopt1",
        title: "Train Users",
        description: "Conduct Power BI training sessions",
        status: "pending",
        estimatedTime: "2-4 weeks",
        tools: [{ name: "Training Modules", url: "/training", required: true }],
        tips: ["Create role-based training", "Provide resources"]
      },
      {
        id: "adopt2",
        title: "Monitor Adoption",
        description: "Track usage and identify gaps",
        status: "pending",
        estimatedTime: "Ongoing",
        tools: [{ name: "Adoption Dashboard", url: "/adoption-dashboard", required: true }],
        tips: ["Identify power users", "Address low adoption"]
      },
      {
        id: "adopt3",
        title: "Optimize and Iterate",
        description: "Continuously improve based on feedback",
        status: "pending",
        estimatedTime: "Ongoing",
        tools: [{ name: "License Optimizer", url: "/license-optimizer", required: false }],
        tips: ["Review license usage", "Gather feedback regularly"]
      }
    ]
  },
};

/**
 * The rendered stage list: canonical identity + local presentation.
 * Derived, never hand-maintained — see STAGE_DETAIL comment above.
 */
const WORKFLOW_STAGES: WorkflowStage[] = CANONICAL_MIGRATION_STAGES.map((stage) => ({
  id: stage.id,
  name: stage.name,
  ...STAGE_DETAIL[stage.id],
}));

export default function GuidedMigration() {
  const [currentStageIndex, setCurrentStageIndex] = useState(0);
  const [expandedStep, setExpandedStep] = useState<string | null>("d3");

  const { status: saveStatus, retry: retrySave, keepMine, useServerVersion } = useToolStateAutosave<{
    currentStageIndex: number;
    expandedStep: string | null;
  }>({
    toolKey: "guided-migration",
    state: { currentStageIndex, expandedStep },
    restore: (saved) => {
      if (typeof saved.currentStageIndex === "number") {
        setCurrentStageIndex(
          Math.min(Math.max(0, saved.currentStageIndex), WORKFLOW_STAGES.length - 1),
        );
      }
      setExpandedStep(saved.expandedStep ?? null);
    },
  });

  const currentStage = WORKFLOW_STAGES[currentStageIndex];
  
  const getStepIcon = (status: WorkflowStep["status"]) => {
    switch (status) {
      case "completed":
        return <CheckCircle2 className="h-5 w-5 text-emerald-500" />;
      case "current":
        return <Circle className="h-5 w-5 text-primary fill-primary" />;
      case "skipped":
        return <Circle className="h-5 w-5 text-muted-foreground" />;
      default:
        return <Circle className="h-5 w-5 text-muted-foreground" />;
    }
  };

  const completedSteps = currentStage.steps.filter(s => s.status === "completed").length;
  const stageProgress = Math.round((completedSteps / currentStage.steps.length) * 100);

  return (
    <div className="flex-1 overflow-auto p-6 space-y-6" data-testid="guided-migration">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight" data-testid="page-title">Guided Migration Workflow</h1>
          <p className="text-muted-foreground mt-1">
            Step-by-step guide through your Qlik to Power BI migration
          </p>
        </div>
        <div className="flex items-center gap-3">
          <ToolStateSaveIndicator status={saveStatus} onRetry={retrySave} onKeepMine={keepMine} onUseServerVersion={useServerVersion} />
          <Link href="/command-center">
            <Button variant="outline" data-testid="button-back">
              Back to Command Center
            </Button>
          </Link>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 overflow-x-auto pb-2">
        {WORKFLOW_STAGES.map((stage, index) => (
          <Button
            key={stage.id}
            variant={index === currentStageIndex ? "default" : "outline"}
            size="sm"
            onClick={() => setCurrentStageIndex(index)}
            className={index === currentStageIndex ? stage.color.replace("text-", "bg-").replace("500", "500/20") : ""}
            data-testid={`stage-button-${stage.id}`}
          >
            <span className={stage.color}>{stage.icon}</span>
            <span className="ml-2">{stage.name}</span>
          </Button>
        ))}
      </div>

      <Card data-testid="current-stage-card">
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className={`p-2 rounded-lg ${currentStage.color.replace("text-", "bg-")}/10`}>
                <span className={currentStage.color}>{currentStage.icon}</span>
              </div>
              <div>
                <CardTitle>{currentStage.name}</CardTitle>
                <CardDescription>{currentStage.description}</CardDescription>
              </div>
            </div>
            <div className="text-right">
              <div className="text-2xl font-bold">{stageProgress}%</div>
              <p className="text-xs text-muted-foreground">{completedSteps}/{currentStage.steps.length} steps</p>
            </div>
          </div>
          <Progress value={stageProgress} className="mt-4" />
        </CardHeader>
        <CardContent>
          <div className="space-y-3">
            {currentStage.steps.map((step, index) => (
              <div
                key={step.id}
                className={`border rounded-lg transition-all ${
                  expandedStep === step.id ? "border-primary bg-muted/30" : "border-border"
                } ${step.status === "current" ? "ring-2 ring-primary/20" : ""}`}
                data-testid={`step-${step.id}`}
              >
                <div
                  className="flex flex-wrap items-center gap-3 p-4 cursor-pointer"
                  onClick={() => setExpandedStep(expandedStep === step.id ? null : step.id)}
                >
                  {getStepIcon(step.status)}
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{step.title}</span>
                      {step.status === "current" && (
                        <Badge variant="default" className="bg-primary/20 text-primary border-primary/30">Current</Badge>
                      )}
                      {step.status === "completed" && (
                        <Badge variant="default" className="bg-emerald-500/20 text-emerald-500 border-emerald-500/30">Done</Badge>
                      )}
                    </div>
                    <p className="text-sm text-muted-foreground mt-0.5">{step.description}</p>
                  </div>
                  <div className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Clock className="h-4 w-4" />
                    {step.estimatedTime}
                  </div>
                  <ChevronRight className={`h-5 w-5 transition-transform ${expandedStep === step.id ? "rotate-90" : ""}`} />
                </div>

                {expandedStep === step.id && (
                  <div className="px-4 pb-4 pt-0 border-t space-y-4">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-4">
                      <div>
                        <h4 className="text-sm font-medium mb-2">Tools</h4>
                        <div className="space-y-2">
                          {step.tools.map((tool) => (
                            <Link key={tool.name} href={tool.url}>
                              <Button
                                variant={tool.required ? "default" : "outline"}
                                size="sm"
                                className="w-full justify-start"
                                data-testid={`tool-button-${tool.name.toLowerCase().replace(/\s+/g, '-')}`}
                              >
                                {tool.name}
                                {tool.required && <Badge variant="secondary" className="ml-auto text-xs">Required</Badge>}
                                <ArrowRight className="h-4 w-4 ml-2" />
                              </Button>
                            </Link>
                          ))}
                        </div>
                      </div>
                      <div>
                        <h4 className="text-sm font-medium mb-2">Tips</h4>
                        <ul className="space-y-1">
                          {step.tips.map((tip, i) => (
                            <li key={i} className="flex items-start gap-2 text-sm text-muted-foreground">
                              <Sparkles className="h-4 w-4 mt-0.5 flex-shrink-0 text-amber-500" />
                              {tip}
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>

                    <div className="flex justify-between pt-2">
                      <Button variant="outline" size="sm" disabled={step.status === "completed"} data-testid="button-skip-step">
                        Skip Step
                      </Button>
                      <Button size="sm" disabled={step.status === "completed"} data-testid="button-mark-complete">
                        <CheckCircle2 className="h-4 w-4 mr-2" />
                        Mark Complete
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <div className="flex justify-between">
        <Button
          variant="outline"
          onClick={() => setCurrentStageIndex(Math.max(0, currentStageIndex - 1))}
          disabled={currentStageIndex === 0}
          data-testid="button-prev-stage"
        >
          <ChevronLeft className="h-4 w-4 mr-2" />
          Previous Stage
        </Button>
        <Button
          onClick={() => setCurrentStageIndex(Math.min(WORKFLOW_STAGES.length - 1, currentStageIndex + 1))}
          disabled={currentStageIndex === WORKFLOW_STAGES.length - 1}
          data-testid="button-next-stage"
        >
          Next Stage
          <ChevronRight className="h-4 w-4 ml-2" />
        </Button>
      </div>
    </div>
  );
}
