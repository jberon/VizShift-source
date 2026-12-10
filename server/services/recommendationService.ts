import { db } from "../db";
import { log } from "../index";

export interface RecommendationContext {
  userId?: string;
  projectId?: string;
  currentStage?: string;
  recentActions?: string[];
  jobId?: string;
}

export interface RecommendationResult {
  id: string;
  type: "next_step" | "tool_suggestion" | "optimization" | "risk_mitigation" | "best_practice" | "pattern_match";
  priority: "high" | "medium" | "low";
  title: string;
  description: string;
  actionUrl?: string;
  actionLabel?: string;
  toolName?: string;
  confidenceScore: number;
  context?: Record<string, unknown>;
}

const STAGE_RECOMMENDATIONS: Record<string, RecommendationResult[]> = {
  discovery: [
    {
      id: "disc-1",
      type: "next_step",
      priority: "high",
      title: "Import Qlik Apps from Cloud",
      description: "Connect to your Qlik Cloud tenant to automatically import all apps and their metadata.",
      actionUrl: "/qlik-cloud-import",
      actionLabel: "Start Import",
      toolName: "Qlik Cloud Import",
      confidenceScore: 95
    },
    {
      id: "disc-2",
      type: "tool_suggestion",
      priority: "medium",
      title: "Run Complexity Analysis",
      description: "Analyze your Qlik apps to identify complexity levels and potential migration challenges.",
      actionUrl: "/smart-complexity-predictor",
      actionLabel: "Analyze",
      toolName: "Smart Complexity Predictor",
      confidenceScore: 90
    },
    {
      id: "disc-3",
      type: "best_practice",
      priority: "medium",
      title: "Document Data Sources",
      description: "Map all data sources and connections before starting conversion.",
      actionUrl: "/data-lineage",
      actionLabel: "Map Sources",
      toolName: "Data Lineage Visualizer",
      confidenceScore: 85
    }
  ],
  assessment: [
    {
      id: "assess-1",
      type: "next_step",
      priority: "high",
      title: "Run Migration Readiness Assessment",
      description: "Evaluate your organization's readiness for the Qlik to Power BI migration.",
      actionUrl: "/migration-readiness",
      actionLabel: "Start Assessment",
      toolName: "Migration Readiness",
      confidenceScore: 95
    },
    {
      id: "assess-2",
      type: "risk_mitigation",
      priority: "high",
      title: "Identify High-Risk Applications",
      description: "Use AI Risk Analyzer to identify apps that need special attention.",
      actionUrl: "/ai-risk-analyzer",
      actionLabel: "Analyze Risks",
      toolName: "AI Risk Analyzer",
      confidenceScore: 90
    },
    {
      id: "assess-3",
      type: "tool_suggestion",
      priority: "medium",
      title: "Calculate Migration ROI",
      description: "Estimate cost savings and time to value for your migration project.",
      actionUrl: "/migration-calculator",
      actionLabel: "Calculate",
      toolName: "Migration Calculator",
      confidenceScore: 85
    }
  ],
  planning: [
    {
      id: "plan-1",
      type: "next_step",
      priority: "high",
      title: "Organize Apps into Migration Waves",
      description: "Group applications by priority and complexity for phased migration.",
      actionUrl: "/tier-management",
      actionLabel: "Create Waves",
      toolName: "Tier Management",
      confidenceScore: 95
    },
    {
      id: "plan-2",
      type: "tool_suggestion",
      priority: "high",
      title: "Generate Migration Runbook",
      description: "Create detailed step-by-step runbook for your migration team.",
      actionUrl: "/runbook-generator",
      actionLabel: "Generate",
      toolName: "Runbook Generator",
      confidenceScore: 90
    },
    {
      id: "plan-3",
      type: "best_practice",
      priority: "medium",
      title: "Define Success Criteria",
      description: "Establish validation rules and acceptance criteria for each app.",
      actionUrl: "/data-validation",
      actionLabel: "Set Criteria",
      toolName: "Data Validation Engine",
      confidenceScore: 85
    }
  ],
  conversion: [
    {
      id: "conv-1",
      type: "next_step",
      priority: "high",
      title: "Run Automated Conversion",
      description: "Use the Automated Conversion Engine to batch convert expressions with confidence scoring.",
      actionUrl: "/automated-conversion",
      actionLabel: "Start Conversion",
      toolName: "Automated Conversion Engine",
      confidenceScore: 95
    },
    {
      id: "conv-2",
      type: "tool_suggestion",
      priority: "high",
      title: "Convert Set Analysis Expressions",
      description: "Transform Qlik Set Analysis to DAX CALCULATE with filters.",
      actionUrl: "/set-analysis",
      actionLabel: "Convert",
      toolName: "Set Analysis Converter",
      confidenceScore: 90
    },
    {
      id: "conv-3",
      type: "optimization",
      priority: "medium",
      title: "Optimize DAX Performance",
      description: "Get AI-powered suggestions to improve DAX query performance.",
      actionUrl: "/ai-migration-advisor",
      actionLabel: "Optimize",
      toolName: "AI Migration Advisor",
      confidenceScore: 85
    }
  ],
  validation: [
    {
      id: "val-1",
      type: "next_step",
      priority: "high",
      title: "Run Data Validation Tests",
      description: "Compare Qlik and Power BI outputs to ensure data accuracy.",
      actionUrl: "/data-validation",
      actionLabel: "Validate",
      toolName: "Data Validation Engine",
      confidenceScore: 95
    },
    {
      id: "val-2",
      type: "tool_suggestion",
      priority: "high",
      title: "Run Automated Regression Tests",
      description: "Execute comprehensive test suite across all converted apps.",
      actionUrl: "/automated-testing",
      actionLabel: "Run Tests",
      toolName: "Automated Testing",
      confidenceScore: 90
    },
    {
      id: "val-3",
      type: "risk_mitigation",
      priority: "medium",
      title: "Review Manual Review Items",
      description: "Address expressions flagged for manual review.",
      actionUrl: "/conversion-queue",
      actionLabel: "Review",
      toolName: "Conversion Queue",
      confidenceScore: 85
    }
  ],
  deployment: [
    {
      id: "dep-1",
      type: "next_step",
      priority: "high",
      title: "Deploy to Power BI Service",
      description: "Publish converted reports to Power BI workspaces.",
      actionUrl: "/power-bi-embedded",
      actionLabel: "Deploy",
      toolName: "Power BI Embedded",
      confidenceScore: 95
    },
    {
      id: "dep-2",
      type: "tool_suggestion",
      priority: "high",
      title: "Configure Refresh Schedules",
      description: "Migrate QMC task schedules to Power BI scheduled refresh.",
      actionUrl: "/qmc-scheduler",
      actionLabel: "Configure",
      toolName: "QMC Scheduler Migration",
      confidenceScore: 90
    },
    {
      id: "dep-3",
      type: "best_practice",
      priority: "medium",
      title: "Set Up Parallel Run",
      description: "Run both systems in parallel for validation period.",
      actionUrl: "/parallel-run",
      actionLabel: "Configure",
      toolName: "Parallel Run Orchestrator",
      confidenceScore: 85
    }
  ],
  adoption: [
    {
      id: "adopt-1",
      type: "next_step",
      priority: "high",
      title: "Monitor Adoption Metrics",
      description: "Track user adoption and dashboard usage across the organization.",
      actionUrl: "/adoption-dashboard",
      actionLabel: "View",
      toolName: "Adoption Dashboard",
      confidenceScore: 95
    },
    {
      id: "adopt-2",
      type: "tool_suggestion",
      priority: "medium",
      title: "Schedule Training Sessions",
      description: "Plan end-user training for the new Power BI dashboards.",
      actionUrl: "/training-tracker",
      actionLabel: "Schedule",
      toolName: "Training Tracker",
      confidenceScore: 85
    },
    {
      id: "adopt-3",
      type: "optimization",
      priority: "low",
      title: "Optimize License Costs",
      description: "Review and optimize Power BI license allocation.",
      actionUrl: "/license-optimizer",
      actionLabel: "Optimize",
      toolName: "License Cost Optimizer",
      confidenceScore: 80
    }
  ]
};

export class RecommendationService {
  async getRecommendations(context: RecommendationContext): Promise<RecommendationResult[]> {
    const recommendations: RecommendationResult[] = [];

    const stage = context.currentStage || "discovery";
    const stageRecs = STAGE_RECOMMENDATIONS[stage] || STAGE_RECOMMENDATIONS.discovery;
    recommendations.push(...stageRecs);

    if (context.recentActions?.includes("conversion")) {
      recommendations.push({
        id: "context-val",
        type: "next_step",
        priority: "high",
        title: "Validate Recent Conversions",
        description: "Run validation tests on your recently converted expressions.",
        actionUrl: "/data-validation",
        actionLabel: "Validate Now",
        toolName: "Data Validation Engine",
        confidenceScore: 92
      });
    }

    return recommendations.sort((a, b) => {
      const priorityOrder = { high: 0, medium: 1, low: 2 };
      return priorityOrder[a.priority] - priorityOrder[b.priority];
    });
  }

  async saveRecommendation(recommendation: RecommendationResult, context: RecommendationContext): Promise<void> {
    try {
      await db
        .insertInto("ai_recommendations")
        .values({
          project_id: context.projectId ?? null,
          job_id: context.jobId ?? null,
          user_id: context.userId ?? null,
          type: recommendation.type,
          priority: recommendation.priority,
          title: recommendation.title,
          description: recommendation.description,
          action_url: recommendation.actionUrl ?? null,
          action_label: recommendation.actionLabel ?? null,
          tool_name: recommendation.toolName ?? null,
          confidence_score: recommendation.confidenceScore,
          context: recommendation.context ? JSON.stringify(recommendation.context) : null,
        })
        .execute();
    } catch (error) {
      log("Failed to save recommendation: " + (error instanceof Error ? error.message : String(error)), "error");
    }
  }

  async dismissRecommendation(recommendationId: string): Promise<void> {
    await db
      .updateTable("ai_recommendations")
      .set({ is_dismissed: 1, dismissed_at: new Date() })
      .where("id", "=", recommendationId)
      .execute();
  }

  async acceptRecommendation(recommendationId: string): Promise<void> {
    await db
      .updateTable("ai_recommendations")
      .set({ is_accepted: 1, accepted_at: new Date() })
      .where("id", "=", recommendationId)
      .execute();
  }
}

export const recommendationService = new RecommendationService();
