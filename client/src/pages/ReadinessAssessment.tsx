import { useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Label } from "@/components/ui/label";
import {
  ClipboardCheck,
  ArrowRight,
  ArrowLeft,
  CheckCircle,
  AlertTriangle,
  XCircle,
  Download,
  RotateCcw,
  Database,
  Users,
  Server,
  Shield,
  Handshake,
  Cpu,
  TrendingUp,
  Target,
} from "lucide-react";
import { exportToHTML } from "@/lib/exportUtils";
import { useMutation } from "@tanstack/react-query";
import { useEffect } from "react";
import { apiRequest } from "@/lib/queryClient";
import type { ReadinessAssessmentResult } from "@shared/analytics";

interface Question {
  id: string;
  text: string;
  options: { value: number; label: string }[];
}

interface Category {
  id: string;
  name: string;
  icon: React.ElementType;
  description: string;
  weight: number;
  questions: Question[];
}

const categories: Category[] = [
  {
    id: "data-quality",
    name: "Data Quality",
    icon: Database,
    description: "Assess the quality and consistency of your existing Qlik data",
    weight: 0.20,
    questions: [
      {
        id: "dq1",
        text: "How well documented are your current data sources?",
        options: [
          { value: 0, label: "Not documented at all" },
          { value: 25, label: "Minimal documentation exists" },
          { value: 50, label: "Partially documented" },
          { value: 75, label: "Well documented with some gaps" },
          { value: 100, label: "Fully documented and maintained" },
        ],
      },
      {
        id: "dq2",
        text: "What is the current state of data validation rules?",
        options: [
          { value: 0, label: "No validation rules exist" },
          { value: 25, label: "Basic validation on critical fields" },
          { value: 50, label: "Moderate validation coverage" },
          { value: 75, label: "Comprehensive validation with exceptions" },
          { value: 100, label: "Full validation with automated monitoring" },
        ],
      },
      {
        id: "dq3",
        text: "How consistent is data across your Qlik applications?",
        options: [
          { value: 0, label: "Significant inconsistencies exist" },
          { value: 25, label: "Many inconsistencies requiring manual fixes" },
          { value: 50, label: "Some inconsistencies, manageable" },
          { value: 75, label: "Mostly consistent with minor issues" },
          { value: 100, label: "Fully consistent across all apps" },
        ],
      },
    ],
  },
  {
    id: "team-readiness",
    name: "Team Readiness",
    icon: Users,
    description: "Evaluate your team's skills and capacity for migration",
    weight: 0.18,
    questions: [
      {
        id: "tr1",
        text: "What is your team's current Power BI expertise level?",
        options: [
          { value: 0, label: "No Power BI experience" },
          { value: 25, label: "Basic familiarity" },
          { value: 50, label: "Intermediate skills" },
          { value: 75, label: "Advanced skills on some members" },
          { value: 100, label: "Expert-level team with certifications" },
        ],
      },
      {
        id: "tr2",
        text: "How much bandwidth does your team have for migration?",
        options: [
          { value: 0, label: "No dedicated time available" },
          { value: 25, label: "Limited capacity (10-20%)" },
          { value: 50, label: "Moderate capacity (30-50%)" },
          { value: 75, label: "Significant capacity (50-75%)" },
          { value: 100, label: "Dedicated migration team available" },
        ],
      },
      {
        id: "tr3",
        text: "Is training planned or available for the migration?",
        options: [
          { value: 0, label: "No training planned" },
          { value: 25, label: "Self-service training only" },
          { value: 50, label: "Some formal training planned" },
          { value: 75, label: "Comprehensive training program" },
          { value: 100, label: "Training + certification path defined" },
        ],
      },
    ],
  },
  {
    id: "infrastructure",
    name: "Infrastructure",
    icon: Server,
    description: "Assess your technical infrastructure readiness",
    weight: 0.15,
    questions: [
      {
        id: "inf1",
        text: "What is your current Power BI/Fabric licensing status?",
        options: [
          { value: 0, label: "No licenses procured" },
          { value: 25, label: "Planning to procure" },
          { value: 50, label: "Free/Pro licenses available" },
          { value: 75, label: "Premium capacity planned" },
          { value: 100, label: "Premium/Fabric capacity deployed" },
        ],
      },
      {
        id: "inf2",
        text: "How ready is your data platform for Power BI integration?",
        options: [
          { value: 0, label: "Major changes required" },
          { value: 25, label: "Significant modifications needed" },
          { value: 50, label: "Moderate adjustments required" },
          { value: 75, label: "Minor configuration needed" },
          { value: 100, label: "Ready for integration" },
        ],
      },
      {
        id: "inf3",
        text: "Is your network/security configured for Power BI Service?",
        options: [
          { value: 0, label: "Not assessed" },
          { value: 25, label: "Major security concerns" },
          { value: 50, label: "Some configuration needed" },
          { value: 75, label: "Mostly configured" },
          { value: 100, label: "Fully configured and tested" },
        ],
      },
    ],
  },
  {
    id: "governance",
    name: "Data Governance",
    icon: Shield,
    description: "Review your data governance and compliance posture",
    weight: 0.17,
    questions: [
      {
        id: "gov1",
        text: "How mature is your data governance framework?",
        options: [
          { value: 0, label: "No formal governance" },
          { value: 25, label: "Basic policies exist" },
          { value: 50, label: "Governance program in development" },
          { value: 75, label: "Mature governance with some gaps" },
          { value: 100, label: "Comprehensive governance program" },
        ],
      },
      {
        id: "gov2",
        text: "Are data access controls and RLS documented?",
        options: [
          { value: 0, label: "Not documented" },
          { value: 25, label: "Partially documented" },
          { value: 50, label: "Documented but outdated" },
          { value: 75, label: "Well documented" },
          { value: 100, label: "Documented with automated enforcement" },
        ],
      },
      {
        id: "gov3",
        text: "What is your compliance requirement level?",
        options: [
          { value: 0, label: "Unknown/not assessed" },
          { value: 25, label: "Basic compliance needs" },
          { value: 50, label: "Moderate regulatory requirements" },
          { value: 75, label: "High compliance readiness" },
          { value: 100, label: "Critical compliance - fully mapped" },
        ],
      },
    ],
  },
  {
    id: "stakeholder",
    name: "Stakeholder Buy-in",
    icon: Handshake,
    description: "Measure executive and stakeholder support",
    weight: 0.15,
    questions: [
      {
        id: "st1",
        text: "What level of executive sponsorship exists?",
        options: [
          { value: 0, label: "No executive sponsor" },
          { value: 25, label: "Passive support only" },
          { value: 50, label: "Active sponsor identified" },
          { value: 75, label: "Strong executive backing" },
          { value: 100, label: "C-level champion with budget" },
        ],
      },
      {
        id: "st2",
        text: "How engaged are end users in the migration planning?",
        options: [
          { value: 0, label: "Not engaged at all" },
          { value: 25, label: "Minimal communication" },
          { value: 50, label: "Periodic updates provided" },
          { value: 75, label: "Regular engagement sessions" },
          { value: 100, label: "Active user advisory group" },
        ],
      },
      {
        id: "st3",
        text: "Is there a clear business case for the migration?",
        options: [
          { value: 0, label: "No business case" },
          { value: 25, label: "Informal justification" },
          { value: 50, label: "Draft business case exists" },
          { value: 75, label: "Approved business case" },
          { value: 100, label: "Approved with ROI metrics defined" },
        ],
      },
    ],
  },
  {
    id: "technical-complexity",
    name: "Technical Complexity",
    icon: Cpu,
    description: "Evaluate the complexity of your Qlik environment",
    weight: 0.15,
    questions: [
      {
        id: "tc1",
        text: "How many Qlik applications require migration?",
        options: [
          { value: 100, label: "1-25 applications" },
          { value: 75, label: "26-100 applications" },
          { value: 50, label: "101-500 applications" },
          { value: 25, label: "501-1000 applications" },
          { value: 0, label: "1000+ applications" },
        ],
      },
      {
        id: "tc2",
        text: "How complex are your Qlik load scripts?",
        options: [
          { value: 100, label: "Simple - basic loads only" },
          { value: 75, label: "Moderate - some transformations" },
          { value: 50, label: "Complex - extensive ETL logic" },
          { value: 25, label: "Very complex - custom functions" },
          { value: 0, label: "Extremely complex - specialized logic" },
        ],
      },
      {
        id: "tc3",
        text: "How many external data source integrations exist?",
        options: [
          { value: 100, label: "1-5 sources" },
          { value: 75, label: "6-15 sources" },
          { value: 50, label: "16-30 sources" },
          { value: 25, label: "31-50 sources" },
          { value: 0, label: "50+ sources" },
        ],
      },
    ],
  },
];

interface Answers {
  [questionId: string]: number;
}

function getScoreColor(score: number): string {
  if (score >= 80) return "text-green-600";
  if (score >= 60) return "text-yellow-600";
  if (score >= 40) return "text-orange-500";
  return "text-red-500";
}

function getScoreIcon(score: number) {
  if (score >= 80) return CheckCircle;
  if (score >= 60) return AlertTriangle;
  return XCircle;
}

function getScoreBadge(score: number) {
  if (score >= 80) return { variant: "default" as const, label: "Excellent" };
  if (score >= 60) return { variant: "secondary" as const, label: "Good" };
  if (score >= 40) return { variant: "outline" as const, label: "Fair" };
  return { variant: "destructive" as const, label: "Needs Work" };
}

function getRecommendations(categoryId: string, score: number): string[] {
  const recommendations: Record<string, Record<string, string[]>> = {
    "data-quality": {
      low: [
        "Conduct comprehensive data audit before migration",
        "Document all data sources and their refresh schedules",
        "Implement data validation rules for critical fields",
        "Consider data cleansing sprint before migration",
      ],
      medium: [
        "Fill documentation gaps for undocumented sources",
        "Strengthen validation on secondary data sources",
        "Create data dictionary for migration team",
      ],
      high: [
        "Maintain current documentation standards",
        "Set up automated data quality monitoring post-migration",
      ],
    },
    "team-readiness": {
      low: [
        "Invest in Power BI training program immediately",
        "Consider hiring Power BI specialists or consultants",
        "Allocate dedicated migration resources",
        "Leverage VizShift's training modules",
      ],
      medium: [
        "Schedule advanced Power BI training",
        "Create knowledge transfer plan from Qlik experts",
        "Consider Microsoft certifications for key team members",
      ],
      high: [
        "Leverage expert team members as migration leads",
        "Document best practices for knowledge sharing",
      ],
    },
    infrastructure: {
      low: [
        "Procure Power BI Premium or Fabric licenses",
        "Assess network and firewall requirements",
        "Set up development/test Power BI workspaces",
        "Plan gateway infrastructure for on-premise data",
      ],
      medium: [
        "Complete security and network configuration",
        "Test Power BI connectivity to data sources",
        "Set up Power BI governance and workspaces",
      ],
      high: [
        "Optimize existing Power BI capacity",
        "Plan for scale during migration peak",
      ],
    },
    governance: {
      low: [
        "Establish data governance framework before migration",
        "Document all Row Level Security requirements",
        "Map compliance requirements to Power BI features",
        "Consider VizShift's Security Dashboard for compliance tracking",
      ],
      medium: [
        "Update governance documentation for Power BI",
        "Plan RLS migration strategy",
        "Test compliance controls in Power BI",
      ],
      high: [
        "Maintain governance standards through migration",
        "Set up automated compliance monitoring",
      ],
    },
    stakeholder: {
      low: [
        "Secure executive sponsorship before starting",
        "Build and present business case with ROI",
        "Create stakeholder communication plan",
        "Use VizShift's Executive Dashboard for visibility",
      ],
      medium: [
        "Increase user engagement and communication",
        "Create user advisory group for feedback",
        "Define success metrics with stakeholders",
      ],
      high: [
        "Leverage strong support for quick decisions",
        "Plan celebration milestones to maintain momentum",
      ],
    },
    "technical-complexity": {
      low: [
        "Plan for extended migration timeline",
        "Consider phased migration by complexity tier",
        "Leverage VizShift's automated conversion tools",
        "Use App Rationalization to prioritize migration order",
      ],
      medium: [
        "Use Tier Management for phased approach",
        "Generate runbooks for complex applications",
        "Plan for manual DAX development on complex items",
      ],
      high: [
        "Fast-track migration with VizShift automation",
        "Consider batch processing for efficiency",
      ],
    },
  };

  const level = score < 40 ? "low" : score < 70 ? "medium" : "high";
  return recommendations[categoryId]?.[level] || [];
}

export default function ReadinessAssessment() {
  const [currentStep, setCurrentStep] = useState(0);
  const [answers, setAnswers] = useState<Answers>({});
  const [showResults, setShowResults] = useState(false);
  const [serverResult, setServerResult] = useState<ReadinessAssessmentResult | null>(null);

  const scoreMutation = useMutation<ReadinessAssessmentResult, Error, Answers>({
    mutationFn: async (a) => {
      const res = await apiRequest("POST", "/api/analytics/readiness-score", { answers: a });
      return (await res.json()) as ReadinessAssessmentResult;
    },
    onSuccess: (data) => setServerResult(data),
  });

  useEffect(() => {
    if (showResults) {
      scoreMutation.mutate(answers);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showResults]);

  const totalQuestions = categories.reduce((acc, cat) => acc + cat.questions.length, 0);
  const answeredQuestions = Object.keys(answers).length;
  const progressPercent = (answeredQuestions / totalQuestions) * 100;

  const currentCategory = categories[currentStep];

  const handleAnswer = (questionId: string, value: number) => {
    setAnswers((prev) => ({ ...prev, [questionId]: value }));
  };

  const calculateCategoryScore = (categoryId: string): number => {
    const category = categories.find((c) => c.id === categoryId);
    if (!category) return 0;

    const questionScores = category.questions.map((q) => answers[q.id] ?? 0);
    return questionScores.reduce((a, b) => a + b, 0) / category.questions.length;
  };

  const calculateOverallScore = (): number => {
    return categories.reduce((acc, cat) => {
      return acc + calculateCategoryScore(cat.id) * cat.weight;
    }, 0);
  };

  const canProceed = () => {
    return currentCategory.questions.every((q) => answers[q.id] !== undefined);
  };

  const handleNext = () => {
    if (currentStep < categories.length - 1) {
      setCurrentStep(currentStep + 1);
    } else {
      setShowResults(true);
    }
  };

  const handleBack = () => {
    if (currentStep > 0) {
      setCurrentStep(currentStep - 1);
    }
  };

  const handleReset = () => {
    setAnswers({});
    setCurrentStep(0);
    setShowResults(false);
  };

  const handleExport = () => {
    const overallScore = calculateOverallScore();
    const categoryResults = categories.map((cat) => ({
      name: cat.name,
      score: calculateCategoryScore(cat.id),
      recommendations: getRecommendations(cat.id, calculateCategoryScore(cat.id)),
    }));

    const content = `
      <div style="font-family: Arial, sans-serif; max-width: 800px; margin: 0 auto; padding: 40px;">
        <h1 style="color: #1a365d; border-bottom: 3px solid #3182ce; padding-bottom: 10px;">Migration Readiness Assessment Report</h1>
        <p style="color: #666;">Generated by VizShift on ${new Date().toLocaleDateString()}</p>
        
        <div style="background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); color: white; padding: 30px; border-radius: 12px; margin: 30px 0; text-align: center;">
          <h2 style="margin: 0 0 10px 0;">Overall Readiness Score</h2>
          <div style="font-size: 64px; font-weight: bold;">${Math.round(overallScore)}</div>
          <div style="font-size: 18px; opacity: 0.9;">out of 100</div>
          <div style="margin-top: 15px; font-size: 20px;">${overallScore >= 80 ? "Excellent - Ready for Migration" : overallScore >= 60 ? "Good - Minor Preparation Needed" : overallScore >= 40 ? "Fair - Moderate Preparation Required" : "Needs Work - Significant Preparation Required"}</div>
        </div>

        <h2 style="color: #1a365d;">Category Breakdown</h2>
        ${categoryResults
          .map(
            (cat) => `
          <div style="background: #f7fafc; padding: 20px; border-radius: 8px; margin: 15px 0; border-left: 4px solid ${cat.score >= 70 ? "#48bb78" : cat.score >= 40 ? "#ecc94b" : "#f56565"};">
            <h3 style="margin: 0 0 10px 0; color: #2d3748;">${cat.name}: ${Math.round(cat.score)}/100</h3>
            <div style="background: #e2e8f0; border-radius: 4px; height: 8px; margin: 10px 0;">
              <div style="background: ${cat.score >= 70 ? "#48bb78" : cat.score >= 40 ? "#ecc94b" : "#f56565"}; width: ${cat.score}%; height: 100%; border-radius: 4px;"></div>
            </div>
            <h4 style="margin: 15px 0 10px 0; color: #4a5568;">Recommendations:</h4>
            <ul style="margin: 0; padding-left: 20px; color: #4a5568;">
              ${cat.recommendations.map((r) => `<li style="margin: 5px 0;">${r}</li>`).join("")}
            </ul>
          </div>
        `
          )
          .join("")}

        <div style="margin-top: 40px; padding: 20px; background: #ebf8ff; border-radius: 8px;">
          <h3 style="color: #2b6cb0; margin: 0 0 10px 0;">Next Steps</h3>
          <p style="color: #4a5568; margin: 0;">Use the Migration Calculator to estimate effort and timelines, or explore the Planning Tools suite to create your migration roadmap.</p>
        </div>

        <div style="margin-top: 30px; text-align: center; color: #a0aec0; font-size: 12px;">
          <p>Generated by VizShift Enterprise Migration Platform</p>
        </div>
      </div>
    `;

    exportToHTML(content, "migration-readiness-assessment.html");
  };

  const serverCategoryScore = (catId: string): number | null => {
    const c = serverResult?.categoryResults.find((x) => x.id === catId);
    return c ? c.score : null;
  };
  const serverCategoryRecs = (catId: string): string[] | null => {
    const c = serverResult?.categoryResults.find((x) => x.id === catId);
    return c ? c.recommendations : null;
  };

  if (showResults) {
    const overallScore = serverResult?.overallScore ?? calculateOverallScore();
    const ScoreIcon = getScoreIcon(overallScore);
    const scoreBadge = getScoreBadge(overallScore);

    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-3xl font-bold">Assessment Results</h1>
            <p className="text-muted-foreground">Your migration readiness score and recommendations</p>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={handleReset} data-testid="button-reset-assessment">
              <RotateCcw className="mr-2 h-4 w-4" />
              Start Over
            </Button>
            <Button onClick={handleExport} data-testid="button-export-assessment">
              <Download className="mr-2 h-4 w-4" />
              Export Report
            </Button>
          </div>
        </div>

        <Card className="border-2">
          <CardContent className="pt-6">
            <div className="text-center">
              <div className={`inline-flex items-center justify-center w-24 h-24 rounded-full ${overallScore >= 70 ? "bg-green-100" : overallScore >= 40 ? "bg-yellow-100" : "bg-red-100"} mb-4`}>
                <ScoreIcon className={`h-12 w-12 ${getScoreColor(overallScore)}`} />
              </div>
              <div className={`text-6xl font-bold ${getScoreColor(overallScore)} mb-2`}>
                {Math.round(overallScore)}
              </div>
              <div className="text-xl text-muted-foreground mb-4">Overall Readiness Score</div>
              <Badge variant={scoreBadge.variant} className="text-lg px-4 py-1">
                {scoreBadge.label}
              </Badge>
              <p className="mt-4 text-muted-foreground max-w-xl mx-auto">
                {overallScore >= 80
                  ? "Your organization is well-prepared for migration. You can proceed with confidence using VizShift's automated tools."
                  : overallScore >= 60
                  ? "Your organization is mostly ready. Address the recommendations below to improve your migration success."
                  : overallScore >= 40
                  ? "Some preparation is needed before migration. Focus on the areas with lower scores first."
                  : "Significant preparation is required. We recommend addressing critical gaps before starting migration."}
              </p>
            </div>
          </CardContent>
        </Card>

        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {categories.map((category) => {
            const score = serverCategoryScore(category.id) ?? calculateCategoryScore(category.id);
            const Icon = category.icon;
            const badge = getScoreBadge(score);

            return (
              <Card key={category.id} data-testid={`result-card-${category.id}`}>
                <CardHeader className="pb-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Icon className="h-5 w-5 text-primary" />
                      <CardTitle className="text-lg">{category.name}</CardTitle>
                    </div>
                    <Badge variant={badge.variant}>{badge.label}</Badge>
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="flex items-center gap-4 mb-4">
                    <div className={`text-3xl font-bold ${getScoreColor(score)}`}>
                      {Math.round(score)}
                    </div>
                    <Progress value={score} className="flex-1" />
                  </div>
                  <div className="space-y-2">
                    {(serverCategoryRecs(category.id) ?? getRecommendations(category.id, score)).slice(0, 2).map((rec, i) => (
                      <div key={i} className="flex items-start gap-2 text-sm">
                        <Target className="h-4 w-4 text-primary mt-0.5 flex-shrink-0" />
                        <span className="text-muted-foreground">{rec}</span>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>

        <Card className="bg-primary/5 border-primary/20">
          <CardContent className="pt-6">
            <div className="flex items-center gap-4">
              <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-primary/10">
                <TrendingUp className="h-6 w-6 text-primary" />
              </div>
              <div className="flex-1">
                <h3 className="font-semibold">Ready to continue?</h3>
                <p className="text-sm text-muted-foreground">
                  Use the Migration Calculator to estimate effort and timelines based on your readiness score.
                </p>
              </div>
              <Button asChild data-testid="button-go-to-calculator">
                <a href="/calculator">
                  Go to Calculator
                  <ArrowRight className="ml-2 h-4 w-4" />
                </a>
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold flex items-center gap-3">
          <ClipboardCheck className="h-8 w-8 text-primary" />
          Migration Readiness Assessment
        </h1>
        <p className="text-muted-foreground mt-1">
          Answer questions across 6 categories to assess your organization's readiness for Qlik to Power BI migration
        </p>
      </div>

      <Card>
        <CardContent className="pt-6">
          <div className="flex items-center justify-between mb-2">
            <span className="text-sm font-medium">Overall Progress</span>
            <span className="text-sm text-muted-foreground">
              {answeredQuestions} of {totalQuestions} questions answered
            </span>
          </div>
          <Progress value={progressPercent} className="h-2" />
          <div className="flex justify-between mt-4">
            {categories.map((cat, idx) => {
              const Icon = cat.icon;
              const isComplete = cat.questions.every((q) => answers[q.id] !== undefined);
              const isCurrent = idx === currentStep;
              return (
                <button
                  key={cat.id}
                  onClick={() => setCurrentStep(idx)}
                  className={`flex flex-col items-center gap-1 p-2 rounded-lg transition-colors ${
                    isCurrent
                      ? "bg-primary/10 text-primary"
                      : isComplete
                      ? "text-green-600"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                  data-testid={`step-nav-${cat.id}`}
                >
                  <div className={`flex h-8 w-8 items-center justify-center rounded-full ${
                    isCurrent ? "bg-primary text-primary-foreground" : isComplete ? "bg-green-100" : "bg-muted"
                  }`}>
                    {isComplete ? (
                      <CheckCircle className="h-4 w-4" />
                    ) : (
                      <Icon className="h-4 w-4" />
                    )}
                  </div>
                  <span className="text-xs hidden md:block">{cat.name}</span>
                </button>
              );
            })}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10">
              <currentCategory.icon className="h-5 w-5 text-primary" />
            </div>
            <div>
              <CardTitle>{currentCategory.name}</CardTitle>
              <CardDescription>{currentCategory.description}</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-8">
          {currentCategory.questions.map((question, qIdx) => (
            <div key={question.id} className="space-y-4" data-testid={`question-${question.id}`}>
              <Label className="text-base font-medium">
                {qIdx + 1}. {question.text}
              </Label>
              <RadioGroup
                value={answers[question.id]?.toString()}
                onValueChange={(value) => handleAnswer(question.id, parseInt(value))}
              >
                {question.options.map((option) => (
                  <div
                    key={option.value}
                    className="flex items-center space-x-3 p-3 rounded-lg border hover-elevate cursor-pointer"
                  >
                    <RadioGroupItem
                      value={option.value.toString()}
                      id={`${question.id}-${option.value}`}
                      data-testid={`option-${question.id}-${option.value}`}
                    />
                    <Label
                      htmlFor={`${question.id}-${option.value}`}
                      className="flex-1 cursor-pointer"
                    >
                      {option.label}
                    </Label>
                  </div>
                ))}
              </RadioGroup>
            </div>
          ))}
        </CardContent>
      </Card>

      <div className="flex justify-between">
        <Button
          variant="outline"
          onClick={handleBack}
          disabled={currentStep === 0}
          data-testid="button-back"
        >
          <ArrowLeft className="mr-2 h-4 w-4" />
          Back
        </Button>
        <Button
          onClick={handleNext}
          disabled={!canProceed()}
          data-testid="button-next"
        >
          {currentStep === categories.length - 1 ? "View Results" : "Next"}
          <ArrowRight className="ml-2 h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}
