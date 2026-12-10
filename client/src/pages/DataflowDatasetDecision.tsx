import { useState, useMemo } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Separator } from "@/components/ui/separator";
import {
  Database,
  Layers,
  ArrowRight,
  ArrowLeft,
  ArrowDown,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  RotateCcw,
  Zap,
  Users,
  Clock,
  Shield,
  Server,
  BarChart3,
  GitBranch,
  Workflow,
  Target,
  FileSpreadsheet,
  RefreshCw,
  Lock,
  FileDown,
  Gauge,
  Settings,
  Network,
  Building2,
  Copy,
} from "lucide-react";

interface Question {
  id: string;
  text: string;
  helpText?: string;
  options: { value: string; label: string; description?: string }[];
}

const questions: Question[] = [
  {
    id: "data-volume",
    text: "What is the approximate size of your data?",
    helpText: "Consider the total data volume across all tables after loading",
    options: [
      { value: "small", label: "Less than 1 GB", description: "Small datasets, personal reports" },
      { value: "medium", label: "1 GB to 10 GB", description: "Departmental analytics" },
      { value: "large", label: "More than 10 GB", description: "Enterprise-scale data" },
    ],
  },
  {
    id: "refresh-frequency",
    text: "How often does your data need to be refreshed?",
    helpText: "More frequent refreshes require more compute resources",
    options: [
      { value: "weekly", label: "Weekly or less", description: "Historical reporting, batch updates" },
      { value: "daily", label: "Daily", description: "Standard business reporting" },
      { value: "hourly", label: "Hourly or more frequent", description: "Near real-time analytics" },
    ],
  },
  {
    id: "data-reuse",
    text: "How will this data be used across reports?",
    helpText: "Data reuse significantly impacts architecture decisions",
    options: [
      { value: "single", label: "Single report only", description: "Data specific to one report" },
      { value: "few", label: "2-5 reports", description: "Small team or department" },
      { value: "many", label: "6+ reports or shared across teams", description: "Enterprise data sharing" },
    ],
  },
  {
    id: "transformation-complexity",
    text: "How complex are your data transformations?",
    helpText: "Complex ETL may benefit from centralized data preparation",
    options: [
      { value: "simple", label: "Simple", description: "Basic filtering, column selection" },
      { value: "moderate", label: "Moderate", description: "Joins, aggregations, calculations" },
      { value: "complex", label: "Complex ETL", description: "Multi-step transformations, custom logic" },
    ],
  },
  {
    id: "team-structure",
    text: "How is your BI team structured?",
    helpText: "Centralized teams can manage shared data layers more effectively",
    options: [
      { value: "decentralized", label: "Decentralized", description: "Multiple teams managing own reports" },
      { value: "hybrid", label: "Hybrid", description: "Mix of centralized and self-service" },
      { value: "centralized", label: "Centralized", description: "Dedicated BI/Analytics team" },
    ],
  },
  {
    id: "governance",
    text: "What are your data governance requirements?",
    helpText: "Higher governance needs typically require more structured approaches",
    options: [
      { value: "low", label: "Low", description: "Minimal compliance requirements" },
      { value: "medium", label: "Medium", description: "Standard security and audit needs" },
      { value: "high", label: "High", description: "Strict compliance, certifications required" },
    ],
  },
  {
    id: "performance",
    text: "What are your performance requirements?",
    helpText: "Real-time needs may require DirectQuery or hybrid approaches",
    options: [
      { value: "batch", label: "Batch / Scheduled", description: "Regular scheduled refreshes are fine" },
      { value: "near-realtime", label: "Near real-time", description: "Data should be current within hours" },
      { value: "realtime", label: "Real-time", description: "Live data required for dashboards" },
    ],
  },
];

interface RecommendationType {
  id: string;
  name: string;
  description: string;
  icon: React.ElementType;
  color: string;
  pros: string[];
  cons: string[];
  implementationSteps: string[];
  bestFor: string[];
}

const recommendations: RecommendationType[] = [
  {
    id: "dataset-only",
    name: "Dataset Only",
    description: "Import data directly into a Power BI semantic model. Best for simple, single-report scenarios with smaller data volumes.",
    icon: FileSpreadsheet,
    color: "bg-blue-500",
    pros: [
      "Simplest implementation and fastest development",
      "No additional licensing requirements (Pro is sufficient)",
      "Full Power Query and DAX capabilities",
      "Easy to maintain for individual report authors",
    ],
    cons: [
      "No data reuse across multiple reports",
      "Duplicate ETL effort when building new reports",
      "Limited scalability for large data volumes",
      "No centralized governance or data lineage",
    ],
    implementationSteps: [
      "Create new Power BI Desktop file (.pbix)",
      "Connect to data sources using Power Query",
      "Apply transformations in Power Query Editor",
      "Build data model with relationships",
      "Create measures and calculations in DAX",
      "Publish to Power BI Service workspace",
      "Configure scheduled refresh",
    ],
    bestFor: [
      "Single-purpose reports",
      "Proof of concept or pilot projects",
      "Self-service BI scenarios",
      "Small data volumes (< 1 GB)",
    ],
  },
  {
    id: "dataflow-only",
    name: "Dataflow Only",
    description: "Centralized data preparation layer without building semantic models. Best for data engineering teams preparing data for consumption.",
    icon: Workflow,
    color: "bg-orange-500",
    pros: [
      "Centralized data preparation with reusable entities",
      "Separates data prep from report development",
      "Supports incremental refresh for large datasets",
      "Enables computed entities for efficiency",
    ],
    cons: [
      "Requires Premium or Premium Per User licensing",
      "Still needs datasets for actual reporting",
      "Additional layer of complexity",
      "Learning curve for Power Query M language",
    ],
    implementationSteps: [
      "Create Dataflow in Premium workspace",
      "Define entities from source data",
      "Apply transformations using Power Query Online",
      "Configure computed entities for reusable logic",
      "Set up incremental refresh policies",
      "Schedule dataflow refresh",
      "Document entities for report authors",
    ],
    bestFor: [
      "Centralized data teams",
      "Large datasets needing incremental refresh",
      "Reusable dimension tables",
      "Data staging before analytics",
    ],
  },
  {
    id: "dataflow-dataset",
    name: "Dataflow + Dataset (Layered)",
    description: "Enterprise-grade architecture with centralized data preparation feeding optimized semantic models. The recommended approach for most organizations.",
    icon: Layers,
    color: "bg-purple-500",
    pros: [
      "Single source of truth for enterprise data",
      "Centralized governance and data quality",
      "Reusable data entities across multiple reports",
      "Separation of concerns (data prep vs. semantics)",
      "Supports incremental refresh at both layers",
    ],
    cons: [
      "Requires Premium or Premium Per User capacity",
      "More complex architecture to set up initially",
      "Two-tier refresh management needed",
      "Higher learning curve for teams",
    ],
    implementationSteps: [
      "Design dataflow architecture and entity model",
      "Create dataflows for dimension and fact tables",
      "Configure incremental refresh on large entities",
      "Build datasets that connect to dataflow entities",
      "Create semantic layer with relationships and measures",
      "Set up refresh orchestration (dataflow → dataset)",
      "Implement monitoring and alerting",
      "Document architecture for stakeholders",
    ],
    bestFor: [
      "Enterprise BI deployments",
      "Organizations with governance requirements",
      "Teams building multiple reports from same data",
      "Large-scale data with complex transformations",
    ],
  },
  {
    id: "directquery",
    name: "DirectQuery",
    description: "Real-time connection to source data without importing. Best for scenarios requiring live data or when data volumes exceed import limits.",
    icon: Zap,
    color: "bg-green-500",
    pros: [
      "Always shows current data in real-time",
      "No data storage limits in Power BI",
      "Reduced refresh overhead and costs",
      "Leverages source system query optimization",
    ],
    cons: [
      "Query performance depends on source system",
      "Limited DAX functionality available",
      "Requires Premium for some sources",
      "Source system load increases with usage",
      "Not all data sources support DirectQuery",
    ],
    implementationSteps: [
      "Verify source supports DirectQuery mode",
      "Optimize source system for query performance",
      "Create Power BI connection with DirectQuery",
      "Design model with performance in mind",
      "Implement aggregations for common queries",
      "Consider composite models for hybrid approach",
      "Monitor query performance and source load",
      "Set up query timeout policies",
    ],
    bestFor: [
      "Real-time dashboards and monitoring",
      "Data exceeding import size limits",
      "Frequently changing transactional data",
      "Scenarios requiring data to stay at source",
    ],
  },
];

interface ComparisonRow {
  feature: string;
  category: string;
  dataflow: string;
  dataset: string;
  directquery: string;
}

const comparisonData: ComparisonRow[] = [
  { category: "Core Features", feature: "Data Reusability", dataflow: "High - Shared entities", dataset: "None - Per report", directquery: "N/A - Live queries" },
  { category: "Core Features", feature: "Data Transformation", dataflow: "Power Query M", dataset: "Power Query M", directquery: "Limited" },
  { category: "Core Features", feature: "Data Modeling", dataflow: "Entities only", dataset: "Full semantic model", directquery: "Full semantic model" },
  { category: "Performance", feature: "Query Speed", dataflow: "N/A (feeds datasets)", dataset: "Fast (in-memory)", directquery: "Depends on source" },
  { category: "Performance", feature: "Incremental Refresh", dataflow: "Full support", dataset: "Premium only", directquery: "N/A" },
  { category: "Performance", feature: "Aggregations", dataflow: "Computed entities", dataset: "Aggregation tables", directquery: "User-defined aggs" },
  { category: "Licensing", feature: "Minimum License", dataflow: "Premium/PPU", dataset: "Pro", directquery: "Pro (some Premium)" },
  { category: "Licensing", feature: "Premium Benefits", dataflow: "Compute separation", dataset: "Large models, XMLA", directquery: "More connectors" },
  { category: "Governance", feature: "Data Lineage", dataflow: "Full lineage", dataset: "Limited", directquery: "Limited" },
  { category: "Governance", feature: "Certification", dataflow: "Entity endorsement", dataset: "Dataset endorsement", directquery: "Dataset endorsement" },
  { category: "Governance", feature: "Row-Level Security", dataflow: "Not applicable", dataset: "Full support", directquery: "Source + PBI RLS" },
];

type Answers = Record<string, string>;

function calculateRecommendation(answers: Answers): { recommendation: string; confidence: number; scores: Record<string, number>; alternatives: string[] } {
  const scores: Record<string, number> = {
    "dataset-only": 0,
    "dataflow-only": 0,
    "dataflow-dataset": 0,
    "directquery": 0,
  };

  // Data Volume scoring
  const volume = answers["data-volume"];
  if (volume === "small") {
    scores["dataset-only"] += 30;
    scores["directquery"] += 10;
  } else if (volume === "medium") {
    scores["dataset-only"] += 15;
    scores["dataflow-dataset"] += 20;
    scores["directquery"] += 15;
  } else if (volume === "large") {
    scores["dataflow-dataset"] += 30;
    scores["dataflow-only"] += 20;
    scores["directquery"] += 25;
  }

  // Refresh Frequency scoring
  const refresh = answers["refresh-frequency"];
  if (refresh === "weekly") {
    scores["dataset-only"] += 25;
    scores["dataflow-dataset"] += 15;
  } else if (refresh === "daily") {
    scores["dataset-only"] += 15;
    scores["dataflow-dataset"] += 25;
    scores["dataflow-only"] += 15;
  } else if (refresh === "hourly") {
    scores["directquery"] += 35;
    scores["dataflow-dataset"] += 15;
  }

  // Data Reuse scoring
  const reuse = answers["data-reuse"];
  if (reuse === "single") {
    scores["dataset-only"] += 35;
    scores["directquery"] += 15;
  } else if (reuse === "few") {
    scores["dataflow-dataset"] += 20;
    scores["dataset-only"] += 10;
    scores["dataflow-only"] += 15;
  } else if (reuse === "many") {
    scores["dataflow-dataset"] += 35;
    scores["dataflow-only"] += 25;
  }

  // Transformation Complexity scoring
  const complexity = answers["transformation-complexity"];
  if (complexity === "simple") {
    scores["dataset-only"] += 25;
    scores["directquery"] += 20;
  } else if (complexity === "moderate") {
    scores["dataset-only"] += 10;
    scores["dataflow-dataset"] += 20;
    scores["dataflow-only"] += 15;
  } else if (complexity === "complex") {
    scores["dataflow-dataset"] += 30;
    scores["dataflow-only"] += 25;
  }

  // Team Structure scoring
  const team = answers["team-structure"];
  if (team === "decentralized") {
    scores["dataset-only"] += 25;
    scores["directquery"] += 10;
  } else if (team === "hybrid") {
    scores["dataflow-dataset"] += 25;
    scores["dataset-only"] += 10;
  } else if (team === "centralized") {
    scores["dataflow-dataset"] += 30;
    scores["dataflow-only"] += 20;
  }

  // Governance scoring
  const governance = answers["governance"];
  if (governance === "low") {
    scores["dataset-only"] += 25;
    scores["directquery"] += 15;
  } else if (governance === "medium") {
    scores["dataflow-dataset"] += 20;
    scores["dataset-only"] += 10;
  } else if (governance === "high") {
    scores["dataflow-dataset"] += 35;
    scores["dataflow-only"] += 20;
  }

  // Performance scoring
  const performance = answers["performance"];
  if (performance === "batch") {
    scores["dataset-only"] += 20;
    scores["dataflow-dataset"] += 25;
    scores["dataflow-only"] += 15;
  } else if (performance === "near-realtime") {
    scores["dataflow-dataset"] += 15;
    scores["directquery"] += 20;
  } else if (performance === "realtime") {
    scores["directquery"] += 40;
  }

  // Find winner and alternatives
  const sortedScores = Object.entries(scores).sort(([, a], [, b]) => b - a);
  const winner = sortedScores[0][0];
  const maxScore = sortedScores[0][1];
  const confidence = Math.min(95, Math.round((maxScore / 200) * 100));

  // Get alternatives (scores within 30% of winner)
  const alternatives = sortedScores
    .slice(1)
    .filter(([, score]) => score >= maxScore * 0.7)
    .map(([id]) => id);

  return { recommendation: winner, confidence, scores, alternatives };
}

function generatePDFSummary(answers: Answers, result: ReturnType<typeof calculateRecommendation>): string {
  const rec = recommendations.find(r => r.id === result.recommendation);
  if (!rec) return "";

  const answerLabels = questions.map(q => {
    const answer = answers[q.id];
    const option = q.options.find(o => o.value === answer);
    return `${q.text}\n  Answer: ${option?.label || "Not answered"}`;
  }).join("\n\n");

  const alternativesText = result.alternatives.length > 0
    ? result.alternatives.map(id => recommendations.find(r => r.id === id)?.name).join(", ")
    : "None";

  return `
DATAFLOW VS DATASET DECISION REPORT
Generated: ${new Date().toLocaleDateString()}
${"=".repeat(50)}

RECOMMENDATION: ${rec.name}
Confidence Score: ${result.confidence}%

${rec.description}

${"=".repeat(50)}
YOUR ANSWERS
${"=".repeat(50)}

${answerLabels}

${"=".repeat(50)}
ADVANTAGES
${"=".repeat(50)}

${rec.pros.map(p => `• ${p}`).join("\n")}

${"=".repeat(50)}
CONSIDERATIONS
${"=".repeat(50)}

${rec.cons.map(c => `• ${c}`).join("\n")}

${"=".repeat(50)}
IMPLEMENTATION STEPS
${"=".repeat(50)}

${rec.implementationSteps.map((s, i) => `${i + 1}. ${s}`).join("\n")}

${"=".repeat(50)}
ALTERNATIVE OPTIONS
${"=".repeat(50)}

${alternativesText}

${"=".repeat(50)}
SCORE BREAKDOWN
${"=".repeat(50)}

${Object.entries(result.scores)
  .sort(([, a], [, b]) => b - a)
  .map(([id, score]) => `${recommendations.find(r => r.id === id)?.name}: ${score} points`)
  .join("\n")}
`.trim();
}

export default function DataflowDatasetDecision() {
  const [currentQuestion, setCurrentQuestion] = useState(0);
  const [answers, setAnswers] = useState<Answers>({});
  const [showResults, setShowResults] = useState(false);

  const totalQuestions = questions.length;
  const answeredCount = Object.keys(answers).length;
  const progress = (answeredCount / totalQuestions) * 100;
  const allAnswered = answeredCount === totalQuestions;

  const currentQ = questions[currentQuestion];

  const result = useMemo(() => {
    if (!allAnswered) return null;
    return calculateRecommendation(answers);
  }, [answers, allAnswered]);

  const recommendedOption = result ? recommendations.find(r => r.id === result.recommendation) : null;

  const handleAnswer = (value: string) => {
    setAnswers(prev => ({ ...prev, [currentQ.id]: value }));
  };

  const handleNext = () => {
    if (currentQuestion < totalQuestions - 1) {
      setCurrentQuestion(prev => prev + 1);
    } else if (allAnswered) {
      setShowResults(true);
    }
  };

  const handlePrevious = () => {
    if (currentQuestion > 0) {
      setCurrentQuestion(prev => prev - 1);
    }
  };

  const handleReset = () => {
    setAnswers({});
    setCurrentQuestion(0);
    setShowResults(false);
  };

  const handleExportPDF = () => {
    if (!result) return;
    const summary = generatePDFSummary(answers, result);
    const blob = new Blob([summary], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "dataflow-dataset-decision-report.txt";
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopyToClipboard = () => {
    if (!result) return;
    const summary = generatePDFSummary(answers, result);
    navigator.clipboard.writeText(summary);
  };

  return (
    <div className="container mx-auto max-w-7xl space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-4">
        <div>
          <div className="flex items-center gap-3 mb-2">
            <GitBranch className="h-8 w-8 text-primary" />
            <h1 className="text-3xl font-bold" data-testid="text-page-title">
              Dataflow vs Dataset Decision Tool
            </h1>
            <Badge variant="secondary">Interactive Guide</Badge>
          </div>
          <p className="text-muted-foreground text-lg">
            Answer a few questions to get personalized recommendations for your Power BI data architecture
          </p>
        </div>
        <Button variant="outline" onClick={handleReset} data-testid="button-reset-all">
          <RotateCcw className="h-4 w-4 mr-2" />
          Start Over
        </Button>
      </div>

      {/* Progress Section */}
      <Card>
        <CardContent className="pt-6">
          <div className="flex items-center justify-between mb-2">
            <span className="text-sm font-medium">Assessment Progress</span>
            <span className="text-sm text-muted-foreground">
              {answeredCount} of {totalQuestions} questions answered
            </span>
          </div>
          <Progress value={progress} className="h-2" data-testid="progress-assessment" />
          <div className="flex justify-between mt-4 gap-2 flex-wrap">
            {questions.map((q, idx) => {
              const isAnswered = answers[q.id] !== undefined;
              const isCurrent = idx === currentQuestion && !showResults;
              return (
                <Button
                  key={q.id}
                  variant={isCurrent ? "default" : isAnswered ? "secondary" : "outline"}
                  size="sm"
                  onClick={() => { setShowResults(false); setCurrentQuestion(idx); }}
                  className="flex items-center gap-1"
                  data-testid={`button-question-${idx + 1}`}
                >
                  {idx + 1}
                  {isAnswered && <CheckCircle2 className="h-3 w-3 text-green-500" />}
                </Button>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {!showResults ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Question Card */}
          <div className="lg:col-span-2">
            <Card>
              <CardHeader>
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/10 text-primary font-semibold">
                    {currentQuestion + 1}
                  </div>
                  <div>
                    <CardTitle data-testid="text-question">{currentQ.text}</CardTitle>
                    {currentQ.helpText && (
                      <CardDescription>{currentQ.helpText}</CardDescription>
                    )}
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-6">
                <RadioGroup
                  value={answers[currentQ.id] || ""}
                  onValueChange={handleAnswer}
                  className="space-y-3"
                  data-testid={`radio-group-${currentQ.id}`}
                >
                  {currentQ.options.map((option) => (
                    <div key={option.value} className="relative">
                      <RadioGroupItem
                        value={option.value}
                        id={`${currentQ.id}-${option.value}`}
                        className="peer sr-only"
                        data-testid={`radio-${currentQ.id}-${option.value}`}
                      />
                      <Label
                        htmlFor={`${currentQ.id}-${option.value}`}
                        className="flex flex-col p-4 border rounded-lg cursor-pointer hover-elevate peer-data-[state=checked]:border-primary peer-data-[state=checked]:bg-primary/5"
                      >
                        <span className="font-medium">{option.label}</span>
                        {option.description && (
                          <span className="text-sm text-muted-foreground mt-1">
                            {option.description}
                          </span>
                        )}
                      </Label>
                    </div>
                  ))}
                </RadioGroup>

                <Separator />

                <div className="flex justify-between">
                  <Button
                    variant="outline"
                    onClick={handlePrevious}
                    disabled={currentQuestion === 0}
                    data-testid="button-previous"
                  >
                    <ArrowLeft className="h-4 w-4 mr-2" />
                    Previous
                  </Button>
                  {currentQuestion < totalQuestions - 1 ? (
                    <Button
                      onClick={handleNext}
                      disabled={!answers[currentQ.id]}
                      data-testid="button-next"
                    >
                      Next
                      <ArrowRight className="h-4 w-4 ml-2" />
                    </Button>
                  ) : (
                    <Button
                      onClick={() => setShowResults(true)}
                      disabled={!allAnswered}
                      data-testid="button-view-recommendation"
                    >
                      View Recommendation
                      <Target className="h-4 w-4 ml-2" />
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Side Panel */}
          <div className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Architecture Options</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                {recommendations.map((rec) => (
                  <div key={rec.id} className="flex items-start gap-3">
                    <div className={`p-2 rounded-lg ${rec.color} text-white`}>
                      <rec.icon className="h-4 w-4" />
                    </div>
                    <div>
                      <p className="font-medium text-sm">{rec.name}</p>
                      <p className="text-xs text-muted-foreground line-clamp-2">
                        {rec.bestFor[0]}
                      </p>
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Key Considerations</CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="space-y-2 text-sm">
                  <li className="flex items-center gap-2">
                    <Database className="h-4 w-4 text-muted-foreground" />
                    Data volume and complexity
                  </li>
                  <li className="flex items-center gap-2">
                    <RefreshCw className="h-4 w-4 text-muted-foreground" />
                    Refresh frequency needs
                  </li>
                  <li className="flex items-center gap-2">
                    <Users className="h-4 w-4 text-muted-foreground" />
                    Team structure and skills
                  </li>
                  <li className="flex items-center gap-2">
                    <Lock className="h-4 w-4 text-muted-foreground" />
                    Governance requirements
                  </li>
                  <li className="flex items-center gap-2">
                    <Server className="h-4 w-4 text-muted-foreground" />
                    Premium capacity availability
                  </li>
                </ul>
              </CardContent>
            </Card>
          </div>
        </div>
      ) : (
        /* Results Section */
        <Tabs defaultValue="recommendation" className="space-y-6">
          <TabsList className="grid grid-cols-4 w-full" data-testid="tabs-results">
            <TabsTrigger value="recommendation" data-testid="tab-recommendation">
              Recommendation
            </TabsTrigger>
            <TabsTrigger value="comparison" data-testid="tab-comparison">
              Comparison
            </TabsTrigger>
            <TabsTrigger value="architecture" data-testid="tab-architecture">
              Architecture
            </TabsTrigger>
            <TabsTrigger value="implementation" data-testid="tab-implementation">
              Implementation
            </TabsTrigger>
          </TabsList>

          <TabsContent value="recommendation">
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* Main Recommendation */}
              <div className="lg:col-span-2 space-y-6">
                <Card className="border-2 border-primary">
                  <CardHeader>
                    <div className="flex items-center justify-between flex-wrap gap-4">
                      <div className="flex items-center gap-3">
                        {recommendedOption && (
                          <div className={`p-3 rounded-lg ${recommendedOption.color} text-white`}>
                            <recommendedOption.icon className="h-6 w-6" />
                          </div>
                        )}
                        <div>
                          <Badge variant="default" className="mb-1">
                            Recommended
                          </Badge>
                          <CardTitle className="text-2xl" data-testid="text-recommendation">
                            {recommendedOption?.name}
                          </CardTitle>
                        </div>
                      </div>
                      <div className="text-right">
                        <p className="text-sm text-muted-foreground">Confidence</p>
                        <p className="text-3xl font-bold text-primary" data-testid="text-confidence-score">
                          {result?.confidence}%
                        </p>
                      </div>
                    </div>
                    <CardDescription className="text-base mt-2">
                      {recommendedOption?.description}
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                      <div>
                        <h4 className="font-semibold mb-3 flex items-center gap-2">
                          <CheckCircle2 className="h-4 w-4 text-green-500" />
                          Advantages
                        </h4>
                        <ul className="space-y-2">
                          {recommendedOption?.pros.map((pro, idx) => (
                            <li key={idx} className="flex items-start gap-2 text-sm">
                              <CheckCircle2 className="h-4 w-4 text-green-500 mt-0.5 flex-shrink-0" />
                              {pro}
                            </li>
                          ))}
                        </ul>
                      </div>
                      <div>
                        <h4 className="font-semibold mb-3 flex items-center gap-2">
                          <AlertTriangle className="h-4 w-4 text-yellow-500" />
                          Considerations
                        </h4>
                        <ul className="space-y-2">
                          {recommendedOption?.cons.map((con, idx) => (
                            <li key={idx} className="flex items-start gap-2 text-sm">
                              <AlertTriangle className="h-4 w-4 text-yellow-500 mt-0.5 flex-shrink-0" />
                              {con}
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>

                    <Separator className="my-6" />

                    <div>
                      <h4 className="font-semibold mb-3">Best For</h4>
                      <div className="flex flex-wrap gap-2">
                        {recommendedOption?.bestFor.map((item, idx) => (
                          <Badge key={idx} variant="secondary">
                            {item}
                          </Badge>
                        ))}
                      </div>
                    </div>
                  </CardContent>
                </Card>

                {/* Alternative Options */}
                {result && result.alternatives.length > 0 && (
                  <Card>
                    <CardHeader>
                      <CardTitle className="text-lg">Alternative Options</CardTitle>
                      <CardDescription>
                        These options also scored well based on your requirements
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-4">
                      {result.alternatives.map(altId => {
                        const alt = recommendations.find(r => r.id === altId);
                        if (!alt) return null;
                        return (
                          <div key={altId} className="flex items-start gap-3 p-4 border rounded-lg">
                            <div className={`p-2 rounded-lg ${alt.color} text-white`}>
                              <alt.icon className="h-5 w-5" />
                            </div>
                            <div className="flex-1">
                              <h4 className="font-medium">{alt.name}</h4>
                              <p className="text-sm text-muted-foreground">{alt.description}</p>
                            </div>
                            <Badge variant="outline" data-testid={`badge-alt-score-${altId}`}>
                              {result.scores[altId]} pts
                            </Badge>
                          </div>
                        );
                      })}
                    </CardContent>
                  </Card>
                )}
              </div>

              {/* Score Breakdown */}
              <div className="space-y-6">
                <Card>
                  <CardHeader>
                    <CardTitle className="text-lg">Score Breakdown</CardTitle>
                    <CardDescription>All options evaluated</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    {recommendations.map((rec) => {
                      const score = result?.scores[rec.id] || 0;
                      const isWinner = rec.id === result?.recommendation;
                      return (
                        <div key={rec.id} className="space-y-2">
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2">
                              <div className={`p-1.5 rounded ${rec.color} text-white`}>
                                <rec.icon className="h-4 w-4" />
                              </div>
                              <span className="font-medium text-sm">{rec.name}</span>
                              {isWinner && (
                                <Badge variant="default" className="text-xs">
                                  Top Pick
                                </Badge>
                              )}
                            </div>
                            <span className="text-sm font-semibold" data-testid={`score-${rec.id}`}>
                              {score}
                            </span>
                          </div>
                          <Progress value={(score / 200) * 100} className="h-2" />
                        </div>
                      );
                    })}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="text-lg">Export Summary</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <Button 
                      className="w-full" 
                      onClick={handleExportPDF}
                      data-testid="button-export-pdf"
                    >
                      <FileDown className="h-4 w-4 mr-2" />
                      Download Report
                    </Button>
                    <Button 
                      variant="outline" 
                      className="w-full"
                      onClick={handleCopyToClipboard}
                      data-testid="button-copy-summary"
                    >
                      <Copy className="h-4 w-4 mr-2" />
                      Copy to Clipboard
                    </Button>
                  </CardContent>
                </Card>

                <div className="flex flex-col gap-2">
                  <Button onClick={handleReset} variant="outline" data-testid="button-start-over">
                    <RotateCcw className="h-4 w-4 mr-2" />
                    Start Over
                  </Button>
                  <Button variant="outline" onClick={() => setShowResults(false)} data-testid="button-edit-answers">
                    <ArrowLeft className="h-4 w-4 mr-2" />
                    Edit Answers
                  </Button>
                </div>
              </div>
            </div>
          </TabsContent>

          <TabsContent value="comparison">
            <Card>
              <CardHeader>
                <CardTitle>Feature Comparison Matrix</CardTitle>
                <CardDescription>
                  Compare Dataflows, Datasets, and DirectQuery capabilities across key dimensions
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="overflow-x-auto">
                  <table className="w-full" data-testid="table-comparison">
                    <thead>
                      <tr className="border-b">
                        <th className="text-left py-3 px-4 font-semibold">Category</th>
                        <th className="text-left py-3 px-4 font-semibold">Feature</th>
                        <th className="text-center py-3 px-4">
                          <div className="flex items-center justify-center gap-2">
                            <Workflow className="h-4 w-4 text-orange-500" />
                            <span>Dataflow</span>
                          </div>
                        </th>
                        <th className="text-center py-3 px-4">
                          <div className="flex items-center justify-center gap-2">
                            <FileSpreadsheet className="h-4 w-4 text-blue-500" />
                            <span>Dataset</span>
                          </div>
                        </th>
                        <th className="text-center py-3 px-4">
                          <div className="flex items-center justify-center gap-2">
                            <Zap className="h-4 w-4 text-green-500" />
                            <span>DirectQuery</span>
                          </div>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {comparisonData.map((row, idx) => (
                        <tr key={idx} className="border-b hover:bg-muted/50">
                          <td className="py-3 px-4 text-sm text-muted-foreground">{row.category}</td>
                          <td className="py-3 px-4 font-medium">{row.feature}</td>
                          <td className="py-3 px-4 text-center text-sm">{row.dataflow}</td>
                          <td className="py-3 px-4 text-center text-sm">{row.dataset}</td>
                          <td className="py-3 px-4 text-center text-sm">{row.directquery}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="architecture">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {recommendations.map((rec) => (
                <Card key={rec.id} data-testid={`card-architecture-${rec.id}`}>
                  <CardHeader>
                    <div className="flex items-center gap-3">
                      <div className={`p-2 rounded-lg ${rec.color} text-white`}>
                        <rec.icon className="h-5 w-5" />
                      </div>
                      <CardTitle className="text-lg">{rec.name}</CardTitle>
                    </div>
                  </CardHeader>
                  <CardContent>
                    <div className="space-y-4">
                      {/* Architecture Diagram */}
                      <div className="p-4 bg-muted/50 rounded-lg" data-testid={`diagram-${rec.id}`}>
                        {rec.id === "dataset-only" && (
                          <div className="flex flex-col items-center space-y-2">
                            <div className="flex items-center gap-2 px-4 py-2 bg-background border rounded-lg">
                              <Database className="h-4 w-4" />
                              <span className="text-sm font-medium">Data Sources</span>
                            </div>
                            <ArrowDown className="h-5 w-5 text-muted-foreground" />
                            <div className="flex items-center gap-2 px-4 py-2 bg-blue-500/10 border border-blue-500 rounded-lg">
                              <FileSpreadsheet className="h-4 w-4 text-blue-500" />
                              <span className="text-sm font-medium">Power BI Dataset</span>
                            </div>
                            <ArrowDown className="h-5 w-5 text-muted-foreground" />
                            <div className="flex items-center gap-2 px-4 py-2 bg-background border rounded-lg">
                              <BarChart3 className="h-4 w-4" />
                              <span className="text-sm font-medium">Reports</span>
                            </div>
                          </div>
                        )}
                        {rec.id === "dataflow-only" && (
                          <div className="flex flex-col items-center space-y-2">
                            <div className="flex items-center gap-2 px-4 py-2 bg-background border rounded-lg">
                              <Database className="h-4 w-4" />
                              <span className="text-sm font-medium">Data Sources</span>
                            </div>
                            <ArrowDown className="h-5 w-5 text-muted-foreground" />
                            <div className="flex items-center gap-2 px-4 py-2 bg-orange-500/10 border border-orange-500 rounded-lg">
                              <Workflow className="h-4 w-4 text-orange-500" />
                              <span className="text-sm font-medium">Dataflow (ETL)</span>
                            </div>
                            <ArrowDown className="h-5 w-5 text-muted-foreground" />
                            <div className="flex items-center gap-2 px-4 py-2 bg-background border rounded-lg">
                              <Layers className="h-4 w-4" />
                              <span className="text-sm font-medium">Prepared Entities</span>
                            </div>
                          </div>
                        )}
                        {rec.id === "dataflow-dataset" && (
                          <div className="flex flex-col items-center space-y-2">
                            <div className="flex items-center gap-2 px-4 py-2 bg-background border rounded-lg">
                              <Database className="h-4 w-4" />
                              <span className="text-sm font-medium">Data Sources</span>
                            </div>
                            <ArrowDown className="h-5 w-5 text-muted-foreground" />
                            <div className="flex items-center gap-2 px-4 py-2 bg-orange-500/10 border border-orange-500 rounded-lg">
                              <Workflow className="h-4 w-4 text-orange-500" />
                              <span className="text-sm font-medium">Dataflow Layer</span>
                            </div>
                            <ArrowDown className="h-5 w-5 text-muted-foreground" />
                            <div className="flex items-center gap-2 px-4 py-2 bg-purple-500/10 border border-purple-500 rounded-lg">
                              <Layers className="h-4 w-4 text-purple-500" />
                              <span className="text-sm font-medium">Semantic Model</span>
                            </div>
                            <ArrowDown className="h-5 w-5 text-muted-foreground" />
                            <div className="flex items-center gap-2 px-4 py-2 bg-background border rounded-lg">
                              <BarChart3 className="h-4 w-4" />
                              <span className="text-sm font-medium">Multiple Reports</span>
                            </div>
                          </div>
                        )}
                        {rec.id === "directquery" && (
                          <div className="flex flex-col items-center space-y-2">
                            <div className="flex items-center gap-2 px-4 py-2 bg-background border rounded-lg">
                              <Database className="h-4 w-4" />
                              <span className="text-sm font-medium">Live Data Source</span>
                            </div>
                            <div className="flex items-center gap-2">
                              <ArrowDown className="h-5 w-5 text-muted-foreground" />
                              <Zap className="h-4 w-4 text-green-500" />
                              <span className="text-xs text-muted-foreground">Real-time</span>
                            </div>
                            <div className="flex items-center gap-2 px-4 py-2 bg-green-500/10 border border-green-500 rounded-lg">
                              <Network className="h-4 w-4 text-green-500" />
                              <span className="text-sm font-medium">DirectQuery Model</span>
                            </div>
                            <ArrowDown className="h-5 w-5 text-muted-foreground" />
                            <div className="flex items-center gap-2 px-4 py-2 bg-background border rounded-lg">
                              <BarChart3 className="h-4 w-4" />
                              <span className="text-sm font-medium">Live Dashboard</span>
                            </div>
                          </div>
                        )}
                      </div>

                      <p className="text-sm text-muted-foreground">{rec.description}</p>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          </TabsContent>

          <TabsContent value="implementation">
            <Card>
              <CardHeader>
                <div className="flex items-center gap-3">
                  {recommendedOption && (
                    <div className={`p-2 rounded-lg ${recommendedOption.color} text-white`}>
                      <recommendedOption.icon className="h-5 w-5" />
                    </div>
                  )}
                  <div>
                    <CardTitle>Implementation Steps: {recommendedOption?.name}</CardTitle>
                    <CardDescription>
                      Follow these steps to implement your recommended architecture
                    </CardDescription>
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                <div className="space-y-4" data-testid="list-implementation-steps">
                  {recommendedOption?.implementationSteps.map((step, idx) => (
                    <div key={idx} className="flex items-start gap-4 p-4 border rounded-lg">
                      <div className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/10 text-primary font-semibold flex-shrink-0">
                        {idx + 1}
                      </div>
                      <div className="flex-1">
                        <p className="font-medium">{step}</p>
                      </div>
                    </div>
                  ))}
                </div>

                <Separator className="my-6" />

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <Card>
                    <CardContent className="pt-6">
                      <div className="flex items-center gap-2 mb-2">
                        <Gauge className="h-5 w-5 text-blue-500" />
                        <h4 className="font-semibold">Performance</h4>
                      </div>
                      <p className="text-sm text-muted-foreground">
                        {recommendedOption?.id === "directquery" 
                          ? "Depends on source system - monitor query performance"
                          : "In-memory queries provide fast performance"}
                      </p>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardContent className="pt-6">
                      <div className="flex items-center gap-2 mb-2">
                        <Shield className="h-5 w-5 text-green-500" />
                        <h4 className="font-semibold">Governance</h4>
                      </div>
                      <p className="text-sm text-muted-foreground">
                        {recommendedOption?.id.includes("dataflow")
                          ? "Centralized governance with data lineage tracking"
                          : "Standard dataset-level governance controls"}
                      </p>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardContent className="pt-6">
                      <div className="flex items-center gap-2 mb-2">
                        <Settings className="h-5 w-5 text-purple-500" />
                        <h4 className="font-semibold">Maintenance</h4>
                      </div>
                      <p className="text-sm text-muted-foreground">
                        {recommendedOption?.id === "dataset-only"
                          ? "Simple per-report maintenance model"
                          : "Requires coordinated refresh and monitoring"}
                      </p>
                    </CardContent>
                  </Card>
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}
