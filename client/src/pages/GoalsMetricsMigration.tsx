import { useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ScrollArea } from "@/components/ui/scroll-area";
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
  Target,
  TrendingUp,
  TrendingDown,
  Minus,
  CheckCircle,
  AlertCircle,
  XCircle,
  Clock,
  Users,
  Calendar,
  ArrowRight,
  BarChart3,
  Layers,
  Settings,
  Zap,
  Share2,
  MessageSquare,
  Code,
  Plus,
  Trash2,
  Edit,
  Copy,
  Download,
  RefreshCw,
  GitBranch,
  Flag,
  Award,
  Activity,
} from "lucide-react";
import { useDemoMode } from "@/contexts/DemoModeContext";

interface QlikKpi {
  id: string;
  name: string;
  expression: string;
  targetExpression: string;
  statusCondition: string;
  trendType: string;
}

interface PowerBiGoal {
  id: string;
  name: string;
  owner: string;
  currentValue: number;
  targetValue: number;
  status: "on-track" | "at-risk" | "behind" | "exceeded";
  trend: "up" | "down" | "flat";
  checkInFrequency: string;
  dueDate: string;
  subgoals: number;
}

interface MappingRule {
  qlikElement: string;
  powerBiElement: string;
  notes: string;
  complexity: "low" | "medium" | "high";
}

interface ScorecardConfig {
  id: string;
  name: string;
  description: string;
  goals: GoalConfig[];
}

interface GoalConfig {
  id: string;
  name: string;
  owner: string;
  targetValue: string;
  currentValueExpression: string;
  statusRules: StatusRule[];
  checkInSchedule: string;
  startDate: string;
  dueDate: string;
}

interface StatusRule {
  condition: string;
  status: string;
  color: string;
}

const generateDemoData = () => {
  const qlikKpis: QlikKpi[] = [
    {
      id: "kpi-1",
      name: "Sales Revenue",
      expression: "Sum(Revenue)",
      targetExpression: "Sum(TargetRevenue)",
      statusCondition: "if(Sum(Revenue)/Sum(TargetRevenue) >= 1, 'Green', if(Sum(Revenue)/Sum(TargetRevenue) >= 0.8, 'Yellow', 'Red'))",
      trendType: "Arrow",
    },
    {
      id: "kpi-2",
      name: "Customer Satisfaction",
      expression: "Avg(CSAT_Score)",
      targetExpression: "4.5",
      statusCondition: "if(Avg(CSAT_Score) >= 4.5, 'Green', if(Avg(CSAT_Score) >= 3.5, 'Yellow', 'Red'))",
      trendType: "Gauge",
    },
    {
      id: "kpi-3",
      name: "Order Fulfillment Rate",
      expression: "Count(FulfilledOrders)/Count(TotalOrders)",
      targetExpression: "0.95",
      statusCondition: "if(Count(FulfilledOrders)/Count(TotalOrders) >= 0.95, 'Green', 'Red')",
      trendType: "Arrow",
    },
    {
      id: "kpi-4",
      name: "Employee Retention",
      expression: "1 - (Count(Terminated)/Count(Employees))",
      targetExpression: "0.90",
      statusCondition: "if((1 - Count(Terminated)/Count(Employees)) >= 0.90, 'Green', 'Yellow')",
      trendType: "Percentage",
    },
    {
      id: "kpi-5",
      name: "Cost per Acquisition",
      expression: "Sum(MarketingCost)/Count(NewCustomers)",
      targetExpression: "50",
      statusCondition: "if(Sum(MarketingCost)/Count(NewCustomers) <= 50, 'Green', 'Red')",
      trendType: "Currency",
    },
  ];

  const powerBiGoals: PowerBiGoal[] = [
    {
      id: "goal-1",
      name: "Q4 Revenue Target",
      owner: "Sarah Johnson",
      currentValue: 2450000,
      targetValue: 2500000,
      status: "on-track",
      trend: "up",
      checkInFrequency: "Weekly",
      dueDate: "2026-03-31",
      subgoals: 4,
    },
    {
      id: "goal-2",
      name: "Customer Satisfaction Score",
      owner: "Mike Chen",
      currentValue: 4.2,
      targetValue: 4.5,
      status: "at-risk",
      trend: "flat",
      checkInFrequency: "Monthly",
      dueDate: "2026-06-30",
      subgoals: 2,
    },
    {
      id: "goal-3",
      name: "Operational Efficiency",
      owner: "Lisa Park",
      currentValue: 96,
      targetValue: 95,
      status: "exceeded",
      trend: "up",
      checkInFrequency: "Weekly",
      dueDate: "2026-02-28",
      subgoals: 3,
    },
    {
      id: "goal-4",
      name: "Employee Engagement",
      owner: "David Wilson",
      currentValue: 72,
      targetValue: 85,
      status: "behind",
      trend: "down",
      checkInFrequency: "Quarterly",
      dueDate: "2026-12-31",
      subgoals: 5,
    },
  ];

  const mappingRules: MappingRule[] = [
    { qlikElement: "KPI Object", powerBiElement: "Goal", notes: "Direct mapping, configure in Scorecard", complexity: "low" },
    { qlikElement: "Sum() Expression", powerBiElement: "Current Value (DAX)", notes: "Convert Qlik aggregation to DAX measure", complexity: "low" },
    { qlikElement: "Target Expression", powerBiElement: "Target Value", notes: "Static or connected to dataset", complexity: "low" },
    { qlikElement: "Color Condition", powerBiElement: "Status Rules", notes: "Map to On track/At risk/Behind statuses", complexity: "medium" },
    { qlikElement: "Trend Arrow", powerBiElement: "Trend Indicator", notes: "Automatic based on check-in history", complexity: "low" },
    { qlikElement: "Master Dimension", powerBiElement: "Goal Hierarchy", notes: "Use Scorecards and Subgoals", complexity: "medium" },
    { qlikElement: "Set Analysis Filter", powerBiElement: "Goal Connection Filter", notes: "Connect goal to specific data subset", complexity: "high" },
    { qlikElement: "Variable Reference", powerBiElement: "What-if Parameter", notes: "Use parameters for dynamic targets", complexity: "medium" },
  ];

  const expressionExamples = [
    {
      qlikExpression: "Sum(Revenue)",
      daxExpression: "SUM(Sales[Revenue])",
      goalConnection: "Current Value - Manual or Connected",
    },
    {
      qlikExpression: "if(Sum(Revenue) >= Target, 'Green', 'Red')",
      daxExpression: "N/A - Use Status Rules",
      goalConnection: "Configure: >= 100% = On track, < 80% = Behind",
    },
    {
      qlikExpression: "Avg(Score) / Count(Responses)",
      daxExpression: "AVERAGE(Survey[Score])",
      goalConnection: "Current Value - Connected to Measure",
    },
    {
      qlikExpression: "Sum({<Year={$(vCurrentYear)}>} Sales)",
      daxExpression: "CALCULATE(SUM(Sales[Amount]), 'Date'[Year] = YEAR(TODAY()))",
      goalConnection: "Use Goal Filters or Time Intelligence",
    },
  ];

  return {
    qlikKpis,
    powerBiGoals,
    mappingRules,
    expressionExamples,
  };
};

function getStatusIcon(status: string) {
  switch (status) {
    case "on-track":
      return <CheckCircle className="h-4 w-4 text-green-500" />;
    case "exceeded":
      return <Award className="h-4 w-4 text-blue-500" />;
    case "at-risk":
      return <AlertCircle className="h-4 w-4 text-yellow-500" />;
    case "behind":
      return <XCircle className="h-4 w-4 text-red-500" />;
    default:
      return <Clock className="h-4 w-4 text-muted-foreground" />;
  }
}

function getStatusBadge(status: string) {
  switch (status) {
    case "on-track":
      return <Badge className="bg-green-500/10 text-green-600 border-green-200">On Track</Badge>;
    case "exceeded":
      return <Badge className="bg-blue-500/10 text-blue-600 border-blue-200">Exceeded</Badge>;
    case "at-risk":
      return <Badge className="bg-yellow-500/10 text-yellow-600 border-yellow-200">At Risk</Badge>;
    case "behind":
      return <Badge className="bg-red-500/10 text-red-600 border-red-200">Behind</Badge>;
    default:
      return <Badge variant="secondary">Unknown</Badge>;
  }
}

function getTrendIcon(trend: string) {
  switch (trend) {
    case "up":
      return <TrendingUp className="h-4 w-4 text-green-500" />;
    case "down":
      return <TrendingDown className="h-4 w-4 text-red-500" />;
    default:
      return <Minus className="h-4 w-4 text-muted-foreground" />;
  }
}

function getComplexityBadge(complexity: string) {
  switch (complexity) {
    case "low":
      return <Badge className="bg-green-500/10 text-green-600 border-green-200">Low</Badge>;
    case "medium":
      return <Badge className="bg-yellow-500/10 text-yellow-600 border-yellow-200">Medium</Badge>;
    case "high":
      return <Badge className="bg-red-500/10 text-red-600 border-red-200">High</Badge>;
    default:
      return <Badge variant="secondary">Unknown</Badge>;
  }
}

export default function GoalsMetricsMigration() {
  const { isDemoMode } = useDemoMode();
  const [selectedTab, setSelectedTab] = useState("overview");
  const [scorecardName, setScorecardName] = useState("");
  const [goalName, setGoalName] = useState("");
  const [goalOwner, setGoalOwner] = useState("");
  const [targetValue, setTargetValue] = useState("");
  const [checkInFrequency, setCheckInFrequency] = useState("weekly");
  const [goals, setGoals] = useState<{ id: string; name: string; owner: string; target: string }[]>([]);

  const demoData = generateDemoData();

  const handleAddGoal = () => {
    if (goalName && goalOwner && targetValue) {
      setGoals([...goals, {
        id: `goal-${Date.now()}`,
        name: goalName,
        owner: goalOwner,
        target: targetValue,
      }]);
      setGoalName("");
      setGoalOwner("");
      setTargetValue("");
    }
  };

  const handleRemoveGoal = (id: string) => {
    setGoals(goals.filter(g => g.id !== id));
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <Target className="h-6 w-6 text-orange-500" />
          <h1 className="text-2xl font-bold" data-testid="text-page-title">Goals & Metrics Migration</h1>
        </div>
        <p className="text-muted-foreground">
          Migrate Qlik KPIs and metrics to Power BI Goals and Scorecards
        </p>
      </div>

      {!isDemoMode || !demoData ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12">
            <Target className="h-12 w-12 text-muted-foreground mb-4" />
            <h3 className="text-lg font-medium mb-2">Enable Demo Mode</h3>
            <p className="text-muted-foreground text-center max-w-md">
              Enable demo mode to see Goals & Metrics migration tools and examples.
            </p>
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
            <Card className="bg-gradient-to-br from-orange-500/10 to-orange-500/5">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <Target className="h-4 w-4 text-orange-500" />
                  Qlik KPIs
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="flex items-baseline gap-1">
                  <span className="text-3xl font-bold text-orange-500">{demoData.qlikKpis.length}</span>
                </div>
                <p className="text-xs text-muted-foreground mt-1">identified for migration</p>
              </CardContent>
            </Card>

            <Card className="bg-gradient-to-br from-orange-500/10 to-orange-500/5">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <Layers className="h-4 w-4 text-orange-500" />
                  Power BI Goals
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="flex items-baseline gap-1">
                  <span className="text-3xl font-bold text-orange-500">{demoData.powerBiGoals.length}</span>
                </div>
                <p className="text-xs text-muted-foreground mt-1">created in scorecards</p>
              </CardContent>
            </Card>

            <Card className="bg-gradient-to-br from-orange-500/10 to-orange-500/5">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <CheckCircle className="h-4 w-4 text-orange-500" />
                  Mapped
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="flex items-baseline gap-1">
                  <span className="text-3xl font-bold text-orange-500">80%</span>
                </div>
                <p className="text-xs text-muted-foreground mt-1">conversion complete</p>
              </CardContent>
            </Card>

            <Card className="bg-gradient-to-br from-orange-500/10 to-orange-500/5">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <Activity className="h-4 w-4 text-orange-500" />
                  Check-ins
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="flex items-baseline gap-1">
                  <span className="text-3xl font-bold text-orange-500">24</span>
                </div>
                <p className="text-xs text-muted-foreground mt-1">scheduled this month</p>
              </CardContent>
            </Card>
          </div>

          <Tabs value={selectedTab} onValueChange={setSelectedTab}>
            <TabsList className="flex-wrap">
              <TabsTrigger value="overview" data-testid="tab-overview">Goals Overview</TabsTrigger>
              <TabsTrigger value="mapping" data-testid="tab-mapping">Migration Mapping</TabsTrigger>
              <TabsTrigger value="builder" data-testid="tab-builder">Scorecard Builder</TabsTrigger>
              <TabsTrigger value="integration" data-testid="tab-integration">Integration</TabsTrigger>
            </TabsList>

            <TabsContent value="overview" className="space-y-4">
              <div className="grid gap-4 md:grid-cols-2">
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <Target className="h-5 w-5 text-orange-500" />
                      Power BI Goals Feature
                    </CardTitle>
                    <CardDescription>Understanding Goals and Scorecards</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="space-y-3">
                      <div className="flex items-start gap-3 p-3 rounded-lg bg-orange-500/10">
                        <Layers className="h-5 w-5 text-orange-500 mt-0.5" />
                        <div>
                          <p className="font-medium">Scorecards</p>
                          <p className="text-sm text-muted-foreground">
                            Container for organizing related goals. Similar to Qlik's master measure groups.
                          </p>
                        </div>
                      </div>
                      <div className="flex items-start gap-3 p-3 rounded-lg bg-orange-500/10">
                        <Flag className="h-5 w-5 text-orange-500 mt-0.5" />
                        <div>
                          <p className="font-medium">Goals</p>
                          <p className="text-sm text-muted-foreground">
                            Track progress toward targets. Maps directly to Qlik KPI objects.
                          </p>
                        </div>
                      </div>
                      <div className="flex items-start gap-3 p-3 rounded-lg bg-orange-500/10">
                        <GitBranch className="h-5 w-5 text-orange-500 mt-0.5" />
                        <div>
                          <p className="font-medium">Subgoals</p>
                          <p className="text-sm text-muted-foreground">
                            Break down goals into smaller, trackable components with hierarchy.
                          </p>
                        </div>
                      </div>
                      <div className="flex items-start gap-3 p-3 rounded-lg bg-orange-500/10">
                        <RefreshCw className="h-5 w-5 text-orange-500 mt-0.5" />
                        <div>
                          <p className="font-medium">Check-ins</p>
                          <p className="text-sm text-muted-foreground">
                            Regular updates on goal progress. Manual or automated via Power Automate.
                          </p>
                        </div>
                      </div>
                    </div>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <BarChart3 className="h-5 w-5 text-orange-500" />
                      Goal Hierarchy
                    </CardTitle>
                    <CardDescription>Scorecards → Goals → Subgoals</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="space-y-4">
                      <div className="border rounded-lg p-4">
                        <div className="flex items-center gap-2 mb-3">
                          <Layers className="h-5 w-5 text-orange-500" />
                          <span className="font-medium">Sales Performance Scorecard</span>
                        </div>
                        <div className="ml-6 space-y-2">
                          <div className="flex items-center gap-2 p-2 bg-muted/50 rounded">
                            <Target className="h-4 w-4 text-orange-500" />
                            <span className="text-sm">Q4 Revenue Target</span>
                            {getStatusBadge("on-track")}
                          </div>
                          <div className="ml-6 space-y-1">
                            <div className="flex items-center gap-2 p-2 text-sm text-muted-foreground">
                              <GitBranch className="h-3 w-3" />
                              North Region Sales
                              {getTrendIcon("up")}
                            </div>
                            <div className="flex items-center gap-2 p-2 text-sm text-muted-foreground">
                              <GitBranch className="h-3 w-3" />
                              South Region Sales
                              {getTrendIcon("flat")}
                            </div>
                          </div>
                          <div className="flex items-center gap-2 p-2 bg-muted/50 rounded">
                            <Target className="h-4 w-4 text-orange-500" />
                            <span className="text-sm">New Customer Acquisition</span>
                            {getStatusBadge("at-risk")}
                          </div>
                        </div>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </div>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <ArrowRight className="h-5 w-5 text-orange-500" />
                    Qlik KPI vs Power BI Goals Comparison
                  </CardTitle>
                  <CardDescription>Understanding the differences</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="rounded-md border">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Feature</TableHead>
                          <TableHead>Qlik KPI Object</TableHead>
                          <TableHead>Power BI Goals</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        <TableRow>
                          <TableCell className="font-medium">Value Source</TableCell>
                          <TableCell>Expression (direct calculation)</TableCell>
                          <TableCell>Connected to dataset measure or manual</TableCell>
                        </TableRow>
                        <TableRow>
                          <TableCell className="font-medium">Target</TableCell>
                          <TableCell>Expression or static value</TableCell>
                          <TableCell>Static, connected, or calculated</TableCell>
                        </TableRow>
                        <TableRow>
                          <TableCell className="font-medium">Status</TableCell>
                          <TableCell>Color conditional expression</TableCell>
                          <TableCell>Rules-based (On track/At risk/Behind)</TableCell>
                        </TableRow>
                        <TableRow>
                          <TableCell className="font-medium">Trend</TableCell>
                          <TableCell>Custom trend indicator</TableCell>
                          <TableCell>Automatic based on check-in history</TableCell>
                        </TableRow>
                        <TableRow>
                          <TableCell className="font-medium">Hierarchy</TableCell>
                          <TableCell>Master dimensions/measures</TableCell>
                          <TableCell>Scorecards → Goals → Subgoals</TableCell>
                        </TableRow>
                        <TableRow>
                          <TableCell className="font-medium">Updates</TableCell>
                          <TableCell>Real-time with data refresh</TableCell>
                          <TableCell>Check-ins (manual or automated)</TableCell>
                        </TableRow>
                        <TableRow>
                          <TableCell className="font-medium">Collaboration</TableCell>
                          <TableCell>Comments in app</TableCell>
                          <TableCell>Teams integration, owner assignment</TableCell>
                        </TableRow>
                      </TableBody>
                    </Table>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Activity className="h-5 w-5 text-orange-500" />
                    Current Goals Status
                  </CardTitle>
                  <CardDescription>Power BI Goals created from migration</CardDescription>
                </CardHeader>
                <CardContent>
                  <ScrollArea className="h-[300px]">
                    <div className="rounded-md border">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Goal</TableHead>
                            <TableHead>Owner</TableHead>
                            <TableHead className="text-right">Current</TableHead>
                            <TableHead className="text-right">Target</TableHead>
                            <TableHead>Status</TableHead>
                            <TableHead>Trend</TableHead>
                            <TableHead>Check-in</TableHead>
                            <TableHead>Due Date</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {demoData.powerBiGoals.map((goal) => (
                            <TableRow key={goal.id} data-testid={`row-goal-${goal.id}`}>
                              <TableCell className="font-medium">
                                <div className="flex items-center gap-2">
                                  <Target className="h-4 w-4 text-orange-500" />
                                  {goal.name}
                                  {goal.subgoals > 0 && (
                                    <Badge variant="secondary" className="text-xs">
                                      {goal.subgoals} subgoals
                                    </Badge>
                                  )}
                                </div>
                              </TableCell>
                              <TableCell>
                                <div className="flex items-center gap-2">
                                  <Users className="h-4 w-4 text-muted-foreground" />
                                  {goal.owner}
                                </div>
                              </TableCell>
                              <TableCell className="text-right font-mono">
                                {typeof goal.currentValue === "number" && goal.currentValue > 1000
                                  ? `$${(goal.currentValue / 1000000).toFixed(2)}M`
                                  : goal.currentValue}
                              </TableCell>
                              <TableCell className="text-right font-mono">
                                {typeof goal.targetValue === "number" && goal.targetValue > 1000
                                  ? `$${(goal.targetValue / 1000000).toFixed(2)}M`
                                  : goal.targetValue}
                              </TableCell>
                              <TableCell>{getStatusBadge(goal.status)}</TableCell>
                              <TableCell>{getTrendIcon(goal.trend)}</TableCell>
                              <TableCell>{goal.checkInFrequency}</TableCell>
                              <TableCell>{goal.dueDate}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  </ScrollArea>
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="mapping" className="space-y-4">
              <div className="grid gap-4 md:grid-cols-2">
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <ArrowRight className="h-5 w-5 text-orange-500" />
                      Element Mapping Rules
                    </CardTitle>
                    <CardDescription>Qlik KPI → Power BI Goal conversion</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <ScrollArea className="h-[400px]">
                      <div className="rounded-md border">
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>Qlik Element</TableHead>
                              <TableHead>Power BI Element</TableHead>
                              <TableHead>Complexity</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {demoData.mappingRules.map((rule, index) => (
                              <TableRow key={index} data-testid={`row-mapping-${index}`}>
                                <TableCell className="font-medium">{rule.qlikElement}</TableCell>
                                <TableCell>{rule.powerBiElement}</TableCell>
                                <TableCell>{getComplexityBadge(rule.complexity)}</TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </div>
                    </ScrollArea>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <Code className="h-5 w-5 text-orange-500" />
                      Expression Conversion
                    </CardTitle>
                    <CardDescription>Qlik expressions to DAX/Goal configuration</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <ScrollArea className="h-[400px]">
                      <div className="space-y-4">
                        {demoData.expressionExamples.map((example, index) => (
                          <div key={index} className="border rounded-lg p-4 space-y-3">
                            <div>
                              <p className="text-xs text-muted-foreground mb-1">Qlik Expression</p>
                              <code className="text-sm bg-muted px-2 py-1 rounded block">
                                {example.qlikExpression}
                              </code>
                            </div>
                            <div className="flex justify-center">
                              <ArrowRight className="h-4 w-4 text-orange-500" />
                            </div>
                            <div>
                              <p className="text-xs text-muted-foreground mb-1">DAX/Power BI</p>
                              <code className="text-sm bg-orange-500/10 px-2 py-1 rounded block text-orange-700 dark:text-orange-300">
                                {example.daxExpression}
                              </code>
                            </div>
                            <div>
                              <p className="text-xs text-muted-foreground mb-1">Goal Connection</p>
                              <p className="text-sm">{example.goalConnection}</p>
                            </div>
                          </div>
                        ))}
                      </div>
                    </ScrollArea>
                  </CardContent>
                </Card>
              </div>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <AlertCircle className="h-5 w-5 text-orange-500" />
                    Status Conditions Mapping
                  </CardTitle>
                  <CardDescription>Convert Qlik color conditions to Power BI status rules</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="rounded-md border">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Qlik KPI</TableHead>
                          <TableHead>Qlik Condition</TableHead>
                          <TableHead>Power BI Status Rules</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {demoData.qlikKpis.slice(0, 3).map((kpi) => (
                          <TableRow key={kpi.id} data-testid={`row-status-${kpi.id}`}>
                            <TableCell className="font-medium">{kpi.name}</TableCell>
                            <TableCell>
                              <code className="text-xs bg-muted px-2 py-1 rounded">
                                {kpi.statusCondition.substring(0, 50)}...
                              </code>
                            </TableCell>
                            <TableCell>
                              <div className="flex flex-wrap gap-1">
                                <Badge className="bg-green-500/10 text-green-600">≥100% = On Track</Badge>
                                <Badge className="bg-yellow-500/10 text-yellow-600">80-99% = At Risk</Badge>
                                <Badge className="bg-red-500/10 text-red-600">&lt;80% = Behind</Badge>
                              </div>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <TrendingUp className="h-5 w-5 text-orange-500" />
                    Trend Indicator Migration
                  </CardTitle>
                  <CardDescription>Understanding trend behavior differences</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="grid gap-4 md:grid-cols-2">
                    <div className="border rounded-lg p-4">
                      <h4 className="font-medium mb-3">Qlik Trend Indicators</h4>
                      <ul className="space-y-2 text-sm">
                        <li className="flex items-center gap-2">
                          <ArrowRight className="h-4 w-4 text-muted-foreground" />
                          Calculated via expressions
                        </li>
                        <li className="flex items-center gap-2">
                          <ArrowRight className="h-4 w-4 text-muted-foreground" />
                          Manual configuration required
                        </li>
                        <li className="flex items-center gap-2">
                          <ArrowRight className="h-4 w-4 text-muted-foreground" />
                          Compare current vs previous period
                        </li>
                        <li className="flex items-center gap-2">
                          <ArrowRight className="h-4 w-4 text-muted-foreground" />
                          Custom icons/colors
                        </li>
                      </ul>
                    </div>
                    <div className="border rounded-lg p-4 bg-orange-500/5">
                      <h4 className="font-medium mb-3 text-orange-700 dark:text-orange-300">Power BI Trend Indicators</h4>
                      <ul className="space-y-2 text-sm">
                        <li className="flex items-center gap-2">
                          <CheckCircle className="h-4 w-4 text-orange-500" />
                          Automatic based on check-in history
                        </li>
                        <li className="flex items-center gap-2">
                          <CheckCircle className="h-4 w-4 text-orange-500" />
                          No configuration needed
                        </li>
                        <li className="flex items-center gap-2">
                          <CheckCircle className="h-4 w-4 text-orange-500" />
                          Rolling comparison window
                        </li>
                        <li className="flex items-center gap-2">
                          <CheckCircle className="h-4 w-4 text-orange-500" />
                          Standardized up/down/flat icons
                        </li>
                      </ul>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="builder" className="space-y-4">
              <div className="grid gap-4 md:grid-cols-2">
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <Layers className="h-5 w-5 text-orange-500" />
                      Create Scorecard
                    </CardTitle>
                    <CardDescription>Configure your Power BI Scorecard</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="space-y-2">
                      <label className="text-sm font-medium">Scorecard Name</label>
                      <Input
                        placeholder="e.g., Sales Performance Q4"
                        value={scorecardName}
                        onChange={(e) => setScorecardName(e.target.value)}
                        data-testid="input-scorecard-name"
                      />
                    </div>

                    <div className="border-t pt-4">
                      <h4 className="font-medium mb-3 flex items-center gap-2">
                        <Plus className="h-4 w-4" />
                        Add Goal
                      </h4>
                      <div className="space-y-3">
                        <div className="space-y-2">
                          <label className="text-sm font-medium">Goal Name</label>
                          <Input
                            placeholder="e.g., Revenue Target"
                            value={goalName}
                            onChange={(e) => setGoalName(e.target.value)}
                            data-testid="input-goal-name"
                          />
                        </div>
                        <div className="space-y-2">
                          <label className="text-sm font-medium">Owner</label>
                          <Input
                            placeholder="e.g., John Smith"
                            value={goalOwner}
                            onChange={(e) => setGoalOwner(e.target.value)}
                            data-testid="input-goal-owner"
                          />
                        </div>
                        <div className="space-y-2">
                          <label className="text-sm font-medium">Target Value</label>
                          <Input
                            placeholder="e.g., 1000000"
                            value={targetValue}
                            onChange={(e) => setTargetValue(e.target.value)}
                            data-testid="input-target-value"
                          />
                        </div>
                        <div className="space-y-2">
                          <label className="text-sm font-medium">Check-in Frequency</label>
                          <Select value={checkInFrequency} onValueChange={setCheckInFrequency}>
                            <SelectTrigger data-testid="select-checkin-frequency">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="daily">Daily</SelectItem>
                              <SelectItem value="weekly">Weekly</SelectItem>
                              <SelectItem value="monthly">Monthly</SelectItem>
                              <SelectItem value="quarterly">Quarterly</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                        <Button onClick={handleAddGoal} className="w-full" data-testid="button-add-goal">
                          <Plus className="h-4 w-4 mr-2" />
                          Add Goal
                        </Button>
                      </div>
                    </div>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <Target className="h-5 w-5 text-orange-500" />
                      Goals Preview
                    </CardTitle>
                    <CardDescription>
                      {scorecardName || "Untitled Scorecard"} ({goals.length} goals)
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    {goals.length === 0 ? (
                      <div className="flex flex-col items-center justify-center py-8 text-muted-foreground">
                        <Target className="h-8 w-8 mb-2" />
                        <p>No goals added yet</p>
                        <p className="text-sm">Add goals using the form on the left</p>
                      </div>
                    ) : (
                      <ScrollArea className="h-[300px]">
                        <div className="space-y-2">
                          {goals.map((goal) => (
                            <div
                              key={goal.id}
                              className="flex items-center justify-between p-3 border rounded-lg"
                              data-testid={`preview-goal-${goal.id}`}
                            >
                              <div>
                                <p className="font-medium">{goal.name}</p>
                                <p className="text-sm text-muted-foreground">
                                  Owner: {goal.owner} | Target: {goal.target}
                                </p>
                              </div>
                              <div className="flex gap-1">
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  onClick={() => handleRemoveGoal(goal.id)}
                                  data-testid={`button-remove-goal-${goal.id}`}
                                >
                                  <Trash2 className="h-4 w-4" />
                                </Button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </ScrollArea>
                    )}
                    {goals.length > 0 && (
                      <div className="mt-4 flex gap-2">
                        <Button className="flex-1" data-testid="button-create-scorecard">
                          <Download className="h-4 w-4 mr-2" />
                          Export Configuration
                        </Button>
                        <Button variant="outline" data-testid="button-copy-config">
                          <Copy className="h-4 w-4" />
                        </Button>
                      </div>
                    )}
                  </CardContent>
                </Card>
              </div>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Calendar className="h-5 w-5 text-orange-500" />
                    Timeline & Milestone Setup
                  </CardTitle>
                  <CardDescription>Configure goal timelines and milestones</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="grid gap-4 md:grid-cols-3">
                    <div className="space-y-2">
                      <label className="text-sm font-medium">Start Date</label>
                      <Input type="date" defaultValue="2026-01-01" data-testid="input-start-date" />
                    </div>
                    <div className="space-y-2">
                      <label className="text-sm font-medium">End Date</label>
                      <Input type="date" defaultValue="2026-12-31" data-testid="input-end-date" />
                    </div>
                    <div className="space-y-2">
                      <label className="text-sm font-medium">Milestone Frequency</label>
                      <Select defaultValue="monthly">
                        <SelectTrigger data-testid="select-milestone-frequency">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="weekly">Weekly</SelectItem>
                          <SelectItem value="monthly">Monthly</SelectItem>
                          <SelectItem value="quarterly">Quarterly</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  <div className="mt-6">
                    <h4 className="font-medium mb-3">Check-in Schedule Template</h4>
                    <div className="rounded-md border">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Day</TableHead>
                            <TableHead>Time</TableHead>
                            <TableHead>Reminder</TableHead>
                            <TableHead>Auto-Update</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          <TableRow>
                            <TableCell>Monday</TableCell>
                            <TableCell>9:00 AM</TableCell>
                            <TableCell>
                              <Badge variant="secondary">Email + Teams</Badge>
                            </TableCell>
                            <TableCell>
                              <Badge className="bg-green-500/10 text-green-600">Enabled</Badge>
                            </TableCell>
                          </TableRow>
                          <TableRow>
                            <TableCell>Friday</TableCell>
                            <TableCell>4:00 PM</TableCell>
                            <TableCell>
                              <Badge variant="secondary">Teams only</Badge>
                            </TableCell>
                            <TableCell>
                              <Badge variant="secondary">Disabled</Badge>
                            </TableCell>
                          </TableRow>
                        </TableBody>
                      </Table>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="integration" className="space-y-4">
              <div className="grid gap-4 md:grid-cols-2">
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <BarChart3 className="h-5 w-5 text-orange-500" />
                      Goals in Reports
                    </CardTitle>
                    <CardDescription>Embed goals in Power BI reports</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="flex items-start gap-3 p-3 rounded-lg bg-orange-500/10">
                      <Target className="h-5 w-5 text-orange-500 mt-0.5" />
                      <div>
                        <p className="font-medium">Goals Visual</p>
                        <p className="text-sm text-muted-foreground">
                          Add the Goals visual to any report page to display scorecard progress inline with other data.
                        </p>
                      </div>
                    </div>
                    <div className="flex items-start gap-3 p-3 rounded-lg bg-orange-500/10">
                      <Activity className="h-5 w-5 text-orange-500 mt-0.5" />
                      <div>
                        <p className="font-medium">KPI Cards</p>
                        <p className="text-sm text-muted-foreground">
                          Create KPI visuals connected to goal measures for real-time tracking.
                        </p>
                      </div>
                    </div>
                    <div className="flex items-start gap-3 p-3 rounded-lg bg-orange-500/10">
                      <Layers className="h-5 w-5 text-orange-500 mt-0.5" />
                      <div>
                        <p className="font-medium">Scorecard Page</p>
                        <p className="text-sm text-muted-foreground">
                          Embed entire scorecard views as report pages for executive dashboards.
                        </p>
                      </div>
                    </div>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <Zap className="h-5 w-5 text-orange-500" />
                      Power Automate Integration
                    </CardTitle>
                    <CardDescription>Automate goal updates and notifications</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="border rounded-lg p-4">
                      <h4 className="font-medium mb-2">Available Actions</h4>
                      <ul className="space-y-2 text-sm">
                        <li className="flex items-center gap-2">
                          <CheckCircle className="h-4 w-4 text-orange-500" />
                          Update goal current value
                        </li>
                        <li className="flex items-center gap-2">
                          <CheckCircle className="h-4 w-4 text-orange-500" />
                          Create check-in with notes
                        </li>
                        <li className="flex items-center gap-2">
                          <CheckCircle className="h-4 w-4 text-orange-500" />
                          Send notifications on status change
                        </li>
                        <li className="flex items-center gap-2">
                          <CheckCircle className="h-4 w-4 text-orange-500" />
                          Sync with external data sources
                        </li>
                      </ul>
                    </div>
                    <div className="border rounded-lg p-4 bg-muted/50">
                      <h4 className="font-medium mb-2">Example Flow</h4>
                      <div className="flex items-center gap-2 text-sm">
                        <Badge variant="outline">Scheduled</Badge>
                        <ArrowRight className="h-4 w-4" />
                        <Badge variant="outline">Query Database</Badge>
                        <ArrowRight className="h-4 w-4" />
                        <Badge className="bg-orange-500/10 text-orange-600">Update Goal</Badge>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <MessageSquare className="h-5 w-5 text-orange-500" />
                      Teams Integration
                    </CardTitle>
                    <CardDescription>Collaborate on goals in Microsoft Teams</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="space-y-3">
                      <div className="flex items-start gap-3 p-3 rounded-lg border">
                        <Share2 className="h-5 w-5 text-orange-500 mt-0.5" />
                        <div>
                          <p className="font-medium">Share to Teams</p>
                          <p className="text-sm text-muted-foreground">
                            Share scorecard directly to Teams channels for visibility.
                          </p>
                        </div>
                      </div>
                      <div className="flex items-start gap-3 p-3 rounded-lg border">
                        <RefreshCw className="h-5 w-5 text-orange-500 mt-0.5" />
                        <div>
                          <p className="font-medium">Check-in via Teams</p>
                          <p className="text-sm text-muted-foreground">
                            Update goal progress directly from Teams without opening Power BI.
                          </p>
                        </div>
                      </div>
                      <div className="flex items-start gap-3 p-3 rounded-lg border">
                        <AlertCircle className="h-5 w-5 text-orange-500 mt-0.5" />
                        <div>
                          <p className="font-medium">Status Alerts</p>
                          <p className="text-sm text-muted-foreground">
                            Get notified in Teams when goals change status.
                          </p>
                        </div>
                      </div>
                    </div>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <GitBranch className="h-5 w-5 text-orange-500" />
                      Cascading Goals
                    </CardTitle>
                    <CardDescription>Link goals across organizational hierarchy</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="border rounded-lg p-4">
                      <div className="space-y-3">
                        <div className="flex items-center gap-2 p-2 bg-orange-500/10 rounded">
                          <Award className="h-4 w-4 text-orange-500" />
                          <span className="font-medium">Company Revenue Goal</span>
                          <Badge variant="secondary">Parent</Badge>
                        </div>
                        <div className="ml-6 space-y-2">
                          <div className="flex items-center gap-2 p-2 bg-muted/50 rounded text-sm">
                            <GitBranch className="h-4 w-4 text-muted-foreground" />
                            Sales Division Target
                          </div>
                          <div className="ml-6 space-y-1">
                            <div className="flex items-center gap-2 p-2 text-sm text-muted-foreground">
                              <Target className="h-3 w-3" />
                              North Region
                            </div>
                            <div className="flex items-center gap-2 p-2 text-sm text-muted-foreground">
                              <Target className="h-3 w-3" />
                              South Region
                            </div>
                          </div>
                          <div className="flex items-center gap-2 p-2 bg-muted/50 rounded text-sm">
                            <GitBranch className="h-4 w-4 text-muted-foreground" />
                            Marketing Division Target
                          </div>
                        </div>
                      </div>
                    </div>
                    <p className="text-sm text-muted-foreground mt-3">
                      Child goal progress automatically rolls up to parent goals.
                    </p>
                  </CardContent>
                </Card>
              </div>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Code className="h-5 w-5 text-orange-500" />
                    API Access
                  </CardTitle>
                  <CardDescription>Programmatically manage goals via REST API</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="grid gap-4 md:grid-cols-2">
                    <div className="space-y-3">
                      <h4 className="font-medium">Available Endpoints</h4>
                      <div className="space-y-2">
                        <div className="flex items-center gap-2 p-2 bg-muted rounded">
                          <Badge className="bg-green-500/10 text-green-600 font-mono text-xs">GET</Badge>
                          <code className="text-sm">/scorecards</code>
                        </div>
                        <div className="flex items-center gap-2 p-2 bg-muted rounded">
                          <Badge className="bg-green-500/10 text-green-600 font-mono text-xs">GET</Badge>
                          <code className="text-sm">/scorecards/{"{id}"}/goals</code>
                        </div>
                        <div className="flex items-center gap-2 p-2 bg-muted rounded">
                          <Badge className="bg-blue-500/10 text-blue-600 font-mono text-xs">POST</Badge>
                          <code className="text-sm">/goals/{"{id}"}/checkins</code>
                        </div>
                        <div className="flex items-center gap-2 p-2 bg-muted rounded">
                          <Badge className="bg-yellow-500/10 text-yellow-600 font-mono text-xs">PATCH</Badge>
                          <code className="text-sm">/goals/{"{id}"}</code>
                        </div>
                      </div>
                    </div>
                    <div className="space-y-3">
                      <h4 className="font-medium">Sample Request</h4>
                      <div className="bg-muted rounded-lg p-4">
                        <pre className="text-xs overflow-x-auto">
{`POST /goals/{goalId}/checkins
{
  "timestamp": "2026-01-29T10:00:00Z",
  "value": 2450000,
  "notes": "Strong Q4 performance"
}`}
                        </pre>
                      </div>
                      <Button variant="outline" className="w-full" data-testid="button-view-api-docs">
                        <Code className="h-4 w-4 mr-2" />
                        View Full API Documentation
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </TabsContent>
          </Tabs>
        </>
      )}
    </div>
  );
}
