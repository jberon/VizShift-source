import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Progress } from "@/components/ui/progress";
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
import { ScrollArea } from "@/components/ui/scroll-area";
import { useToast } from "@/hooks/use-toast";
import { useDemoMode } from "@/contexts/DemoModeContext";
import {
  GitCompare,
  Play,
  Pause,
  Settings2,
  BarChart3,
  AlertTriangle,
  CheckCircle,
  XCircle,
  Clock,
  Download,
  Plus,
  Trash2,
  RefreshCw,
  Target,
  Users,
  FileText,
  ArrowRight,
  TrendingUp,
  TrendingDown,
  Minus,
  Shield,
  Calendar,
  User,
  ExternalLink,
} from "lucide-react";

interface ParallelRunScenario {
  id: string;
  name: string;
  description: string;
  sourceSystem: string;
  targetSystem: string;
  syncFrequency: string;
  duration: string;
  successCriteria: string;
  status: "active" | "paused" | "completed" | "pending";
  startDate: string;
  endDate: string;
  progress: number;
}

interface ComparisonResult {
  id: string;
  scenarioId: string;
  metricName: string;
  qlikValue: string;
  powerBiValue: string;
  variance: number;
  variancePercent: number;
  status: "match" | "within_threshold" | "exceeds_threshold";
  timestamp: string;
}

interface Discrepancy {
  id: string;
  scenarioId: string;
  metricName: string;
  description: string;
  rootCause: string;
  severity: "critical" | "high" | "medium" | "low";
  status: "open" | "investigating" | "resolved" | "wont_fix";
  assignee: string;
  createdAt: string;
  resolvedAt?: string;
}

interface ReadinessCriteria {
  id: string;
  category: string;
  criterion: string;
  isComplete: boolean;
  signedOffBy?: string;
  signedOffAt?: string;
  notes?: string;
}

interface Stakeholder {
  id: string;
  name: string;
  role: string;
  hasSigned: boolean;
  signedAt?: string;
  decision?: "approve" | "reject" | "conditional";
  comments?: string;
}

const demoScenarios: ParallelRunScenario[] = [
  {
    id: "scenario-1",
    name: "Sales Dashboard Migration",
    description: "Parallel validation of main sales dashboard metrics",
    sourceSystem: "Qlik Sense Enterprise",
    targetSystem: "Power BI Premium",
    syncFrequency: "hourly",
    duration: "2 weeks",
    successCriteria: "< 0.1% variance on all KPIs",
    status: "active",
    startDate: "2026-01-15",
    endDate: "2026-01-29",
    progress: 78,
  },
  {
    id: "scenario-2",
    name: "Financial Reports Suite",
    description: "P&L, Balance Sheet, and Cash Flow validation",
    sourceSystem: "QlikView",
    targetSystem: "Power BI Pro",
    syncFrequency: "daily",
    duration: "4 weeks",
    successCriteria: "Zero variance on financial totals",
    status: "active",
    startDate: "2026-01-08",
    endDate: "2026-02-05",
    progress: 52,
  },
  {
    id: "scenario-3",
    name: "Inventory Analytics",
    description: "Stock levels, reorder points, and turnover rates",
    sourceSystem: "Qlik Sense Cloud",
    targetSystem: "Power BI Premium",
    syncFrequency: "real-time",
    duration: "1 week",
    successCriteria: "< 0.5% variance, all alerts matching",
    status: "completed",
    startDate: "2026-01-01",
    endDate: "2026-01-07",
    progress: 100,
  },
  {
    id: "scenario-4",
    name: "HR Analytics Dashboard",
    description: "Headcount, attrition, and performance metrics",
    sourceSystem: "Qlik Sense Enterprise",
    targetSystem: "Power BI Pro",
    syncFrequency: "weekly",
    duration: "3 weeks",
    successCriteria: "< 0.05% variance on headcount",
    status: "pending",
    startDate: "2026-02-01",
    endDate: "2026-02-21",
    progress: 0,
  },
];

const demoComparisonResults: ComparisonResult[] = [
  {
    id: "comp-1",
    scenarioId: "scenario-1",
    metricName: "Total Revenue",
    qlikValue: "$12,456,789.45",
    powerBiValue: "$12,456,789.45",
    variance: 0,
    variancePercent: 0,
    status: "match",
    timestamp: "2026-01-28T10:30:00Z",
  },
  {
    id: "comp-2",
    scenarioId: "scenario-1",
    metricName: "Units Sold",
    qlikValue: "45,678",
    powerBiValue: "45,678",
    variance: 0,
    variancePercent: 0,
    status: "match",
    timestamp: "2026-01-28T10:30:00Z",
  },
  {
    id: "comp-3",
    scenarioId: "scenario-1",
    metricName: "Gross Margin %",
    qlikValue: "34.56%",
    powerBiValue: "34.54%",
    variance: 0.02,
    variancePercent: 0.06,
    status: "within_threshold",
    timestamp: "2026-01-28T10:30:00Z",
  },
  {
    id: "comp-4",
    scenarioId: "scenario-2",
    metricName: "Net Income",
    qlikValue: "$2,345,678.90",
    powerBiValue: "$2,312,456.78",
    variance: 33222.12,
    variancePercent: 1.42,
    status: "exceeds_threshold",
    timestamp: "2026-01-28T09:15:00Z",
  },
  {
    id: "comp-5",
    scenarioId: "scenario-1",
    metricName: "Customer Count",
    qlikValue: "12,345",
    powerBiValue: "12,345",
    variance: 0,
    variancePercent: 0,
    status: "match",
    timestamp: "2026-01-28T10:30:00Z",
  },
  {
    id: "comp-6",
    scenarioId: "scenario-2",
    metricName: "Operating Expenses",
    qlikValue: "$5,678,901.23",
    powerBiValue: "$5,678,901.23",
    variance: 0,
    variancePercent: 0,
    status: "match",
    timestamp: "2026-01-28T09:15:00Z",
  },
  {
    id: "comp-7",
    scenarioId: "scenario-1",
    metricName: "Average Order Value",
    qlikValue: "$272.89",
    powerBiValue: "$272.76",
    variance: 0.13,
    variancePercent: 0.05,
    status: "within_threshold",
    timestamp: "2026-01-28T10:30:00Z",
  },
];

const demoDiscrepancies: Discrepancy[] = [
  {
    id: "disc-1",
    scenarioId: "scenario-2",
    metricName: "Net Income",
    description: "Net Income shows 1.42% variance between Qlik and Power BI",
    rootCause: "Rounding difference in currency calculations",
    severity: "high",
    status: "investigating",
    assignee: "John Smith",
    createdAt: "2026-01-28T09:20:00Z",
  },
  {
    id: "disc-2",
    scenarioId: "scenario-1",
    metricName: "Regional Sales - APAC",
    description: "APAC region totals differ by 0.3%",
    rootCause: "Timezone handling for date boundaries",
    severity: "medium",
    status: "resolved",
    assignee: "Sarah Johnson",
    createdAt: "2026-01-25T14:30:00Z",
    resolvedAt: "2026-01-27T16:45:00Z",
  },
  {
    id: "disc-3",
    scenarioId: "scenario-2",
    metricName: "YTD Revenue",
    description: "Year-to-date calculation shows minor variance",
    rootCause: "Fiscal year start date configuration",
    severity: "low",
    status: "open",
    assignee: "Mike Chen",
    createdAt: "2026-01-27T11:00:00Z",
  },
  {
    id: "disc-4",
    scenarioId: "scenario-1",
    metricName: "Inventory Value",
    description: "Inventory valuation differs significantly",
    rootCause: "Different FIFO/LIFO calculation methods",
    severity: "critical",
    status: "investigating",
    assignee: "Emily Davis",
    createdAt: "2026-01-26T08:15:00Z",
  },
];

const demoReadinessCriteria: ReadinessCriteria[] = [
  {
    id: "crit-1",
    category: "Data Validation",
    criterion: "All KPI values match within defined tolerance",
    isComplete: true,
    signedOffBy: "John Smith",
    signedOffAt: "2026-01-27T14:00:00Z",
  },
  {
    id: "crit-2",
    category: "Data Validation",
    criterion: "Row counts match between systems",
    isComplete: true,
    signedOffBy: "Sarah Johnson",
    signedOffAt: "2026-01-27T15:30:00Z",
  },
  {
    id: "crit-3",
    category: "Data Validation",
    criterion: "Historical trend data verified",
    isComplete: false,
    notes: "Pending final verification",
  },
  {
    id: "crit-4",
    category: "Performance",
    criterion: "Query response times within SLA",
    isComplete: true,
    signedOffBy: "Mike Chen",
    signedOffAt: "2026-01-26T10:00:00Z",
  },
  {
    id: "crit-5",
    category: "Performance",
    criterion: "Dashboard load times acceptable",
    isComplete: true,
    signedOffBy: "Emily Davis",
    signedOffAt: "2026-01-27T09:00:00Z",
  },
  {
    id: "crit-6",
    category: "Security",
    criterion: "Row-level security validated",
    isComplete: false,
    notes: "Security team review scheduled",
  },
  {
    id: "crit-7",
    category: "Security",
    criterion: "User access permissions mapped",
    isComplete: true,
    signedOffBy: "Security Admin",
    signedOffAt: "2026-01-25T11:00:00Z",
  },
  {
    id: "crit-8",
    category: "User Acceptance",
    criterion: "Business users approved visualizations",
    isComplete: false,
    notes: "UAT session scheduled for 01/30",
  },
  {
    id: "crit-9",
    category: "User Acceptance",
    criterion: "Training materials completed",
    isComplete: true,
    signedOffBy: "Training Team",
    signedOffAt: "2026-01-26T16:00:00Z",
  },
  {
    id: "crit-10",
    category: "Technical",
    criterion: "Data refresh schedules configured",
    isComplete: true,
    signedOffBy: "Data Ops",
    signedOffAt: "2026-01-24T14:00:00Z",
  },
];

const demoStakeholders: Stakeholder[] = [
  {
    id: "stake-1",
    name: "Jane Wilson",
    role: "Business Owner",
    hasSigned: true,
    signedAt: "2026-01-27T16:00:00Z",
    decision: "approve",
    comments: "All business requirements met. Ready to proceed.",
  },
  {
    id: "stake-2",
    name: "Robert Taylor",
    role: "IT Director",
    hasSigned: true,
    signedAt: "2026-01-28T09:00:00Z",
    decision: "conditional",
    comments: "Approved pending resolution of security item.",
  },
  {
    id: "stake-3",
    name: "Amanda Brown",
    role: "Data Governance Lead",
    hasSigned: false,
    decision: undefined,
    comments: undefined,
  },
  {
    id: "stake-4",
    name: "David Lee",
    role: "Finance Director",
    hasSigned: true,
    signedAt: "2026-01-27T11:00:00Z",
    decision: "approve",
    comments: "Financial metrics validated.",
  },
  {
    id: "stake-5",
    name: "Lisa Martinez",
    role: "Security Officer",
    hasSigned: false,
    decision: undefined,
    comments: undefined,
  },
];

const syncFrequencyOptions = [
  { value: "real-time", label: "Real-time" },
  { value: "hourly", label: "Hourly" },
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
];

const durationOptions = [
  { value: "1 week", label: "1 Week" },
  { value: "2 weeks", label: "2 Weeks" },
  { value: "3 weeks", label: "3 Weeks" },
  { value: "4 weeks", label: "4 Weeks" },
  { value: "6 weeks", label: "6 Weeks" },
  { value: "8 weeks", label: "8 Weeks" },
];

const rootCauseCategories = [
  "Rounding differences",
  "Timezone handling",
  "Date boundary issues",
  "Calculation methodology",
  "Data type mismatch",
  "Filter logic differences",
  "Aggregation differences",
  "Missing data",
  "Refresh timing",
  "Other",
];

const severityConfig = {
  critical: { color: "text-red-500", bg: "bg-red-500/10" },
  high: { color: "text-orange-500", bg: "bg-orange-500/10" },
  medium: { color: "text-yellow-500", bg: "bg-yellow-500/10" },
  low: { color: "text-blue-500", bg: "bg-blue-500/10" },
};

const statusConfig = {
  open: { label: "Open", variant: "destructive" as const },
  investigating: { label: "Investigating", variant: "secondary" as const },
  resolved: { label: "Resolved", variant: "default" as const },
  wont_fix: { label: "Won't Fix", variant: "outline" as const },
};

export default function ParallelRunOrchestrator() {
  const { toast } = useToast();
  const { isDemoMode } = useDemoMode();
  
  const [scenarios] = useState<ParallelRunScenario[]>(demoScenarios);
  const [comparisonResults] = useState<ComparisonResult[]>(demoComparisonResults);
  const [discrepancies, setDiscrepancies] = useState<Discrepancy[]>(demoDiscrepancies);
  const [readinessCriteria, setReadinessCriteria] = useState<ReadinessCriteria[]>(demoReadinessCriteria);
  const [stakeholders] = useState<Stakeholder[]>(demoStakeholders);
  
  const [newScenarioName, setNewScenarioName] = useState("");
  const [newScenarioSource, setNewScenarioSource] = useState("");
  const [newScenarioTarget, setNewScenarioTarget] = useState("");
  const [newScenarioFrequency, setNewScenarioFrequency] = useState("");
  const [newScenarioDuration, setNewScenarioDuration] = useState("");
  const [newScenarioCriteria, setNewScenarioCriteria] = useState("");

  const handleCreateScenario = () => {
    if (!newScenarioName || !newScenarioSource || !newScenarioTarget) {
      toast({ title: "Please fill in required fields", variant: "destructive" });
      return;
    }
    toast({ 
      title: "Parallel run scenario created", 
      description: `"${newScenarioName}" has been configured` 
    });
    setNewScenarioName("");
    setNewScenarioSource("");
    setNewScenarioTarget("");
    setNewScenarioFrequency("");
    setNewScenarioDuration("");
    setNewScenarioCriteria("");
  };

  const handleToggleCriterion = (criterionId: string) => {
    setReadinessCriteria(prev =>
      prev.map(c =>
        c.id === criterionId
          ? {
              ...c,
              isComplete: !c.isComplete,
              signedOffBy: !c.isComplete ? "Current User" : undefined,
              signedOffAt: !c.isComplete ? new Date().toISOString() : undefined,
            }
          : c
      )
    );
    toast({ title: "Criterion updated" });
  };

  const handleExportDiscrepancies = () => {
    const report = {
      exportedAt: new Date().toISOString(),
      totalDiscrepancies: discrepancies.length,
      bySeverity: {
        critical: discrepancies.filter(d => d.severity === "critical").length,
        high: discrepancies.filter(d => d.severity === "high").length,
        medium: discrepancies.filter(d => d.severity === "medium").length,
        low: discrepancies.filter(d => d.severity === "low").length,
      },
      byStatus: {
        open: discrepancies.filter(d => d.status === "open").length,
        investigating: discrepancies.filter(d => d.status === "investigating").length,
        resolved: discrepancies.filter(d => d.status === "resolved").length,
      },
      discrepancies,
    };
    
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `discrepancy-report-${new Date().toISOString().split("T")[0]}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    
    toast({ title: "Discrepancy report exported" });
  };

  const formatDate = (dateString?: string) => {
    if (!dateString) return "-";
    return new Date(dateString).toLocaleString();
  };

  const completedCriteria = readinessCriteria.filter(c => c.isComplete).length;
  const totalCriteria = readinessCriteria.length;
  const readinessPercentage = Math.round((completedCriteria / totalCriteria) * 100);

  const signedStakeholders = stakeholders.filter(s => s.hasSigned).length;
  const approvedStakeholders = stakeholders.filter(s => s.decision === "approve").length;

  const stats = {
    activeScenarios: scenarios.filter(s => s.status === "active").length,
    totalComparisons: comparisonResults.length,
    matchedMetrics: comparisonResults.filter(r => r.status === "match").length,
    withinThreshold: comparisonResults.filter(r => r.status === "within_threshold").length,
    exceedsThreshold: comparisonResults.filter(r => r.status === "exceeds_threshold").length,
    openDiscrepancies: discrepancies.filter(d => d.status === "open" || d.status === "investigating").length,
  };

  const getVarianceIcon = (status: string) => {
    switch (status) {
      case "match":
        return <CheckCircle className="h-4 w-4 text-green-500" />;
      case "within_threshold":
        return <Minus className="h-4 w-4 text-yellow-500" />;
      case "exceeds_threshold":
        return <AlertTriangle className="h-4 w-4 text-red-500" />;
      default:
        return null;
    }
  };

  const getTrendIndicator = (variancePercent: number) => {
    if (variancePercent === 0) return <Minus className="h-3 w-3 text-gray-400" />;
    if (variancePercent > 0) return <TrendingUp className="h-3 w-3 text-red-500" />;
    return <TrendingDown className="h-3 w-3 text-green-500" />;
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight flex items-center gap-2" data-testid="text-page-title">
            <GitCompare className="h-8 w-8 text-blue-500" />
            Parallel Run Orchestrator
          </h1>
          <p className="text-muted-foreground" data-testid="text-page-description">
            Orchestrate and validate parallel runs of Qlik and Power BI during migration
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            variant="outline"
            onClick={handleExportDiscrepancies}
            data-testid="button-export-report"
          >
            <Download className="mr-2 h-4 w-4" />
            Export Report
          </Button>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-3 lg:grid-cols-6">
        <Card className="bg-blue-500/10 border-blue-500/20" data-testid="card-stat-active">
          <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Active Runs</CardTitle>
            <Play className="h-4 w-4 text-blue-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-blue-500" data-testid="stat-active-runs">
              {stats.activeScenarios}
            </div>
          </CardContent>
        </Card>

        <Card data-testid="card-stat-comparisons">
          <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Comparisons</CardTitle>
            <BarChart3 className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="stat-total-comparisons">
              {stats.totalComparisons}
            </div>
          </CardContent>
        </Card>

        <Card data-testid="card-stat-matched">
          <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Matched</CardTitle>
            <CheckCircle className="h-4 w-4 text-green-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-green-500" data-testid="stat-matched-metrics">
              {stats.matchedMetrics}
            </div>
          </CardContent>
        </Card>

        <Card data-testid="card-stat-threshold">
          <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Within Threshold</CardTitle>
            <Target className="h-4 w-4 text-yellow-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-yellow-500" data-testid="stat-within-threshold">
              {stats.withinThreshold}
            </div>
          </CardContent>
        </Card>

        <Card data-testid="card-stat-exceeds">
          <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Exceeds Threshold</CardTitle>
            <AlertTriangle className="h-4 w-4 text-red-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-red-500" data-testid="stat-exceeds-threshold">
              {stats.exceedsThreshold}
            </div>
          </CardContent>
        </Card>

        <Card data-testid="card-stat-discrepancies">
          <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Open Issues</CardTitle>
            <XCircle className="h-4 w-4 text-orange-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-orange-500" data-testid="stat-open-discrepancies">
              {stats.openDiscrepancies}
            </div>
          </CardContent>
        </Card>
      </div>

      <Tabs defaultValue="setup" className="space-y-4">
        <TabsList data-testid="tabs-main">
          <TabsTrigger value="setup" data-testid="tab-setup">
            <Settings2 className="mr-2 h-4 w-4" />
            Parallel Run Setup
          </TabsTrigger>
          <TabsTrigger value="comparison" data-testid="tab-comparison">
            <BarChart3 className="mr-2 h-4 w-4" />
            Comparison Dashboard
          </TabsTrigger>
          <TabsTrigger value="discrepancies" data-testid="tab-discrepancies">
            <AlertTriangle className="mr-2 h-4 w-4" />
            Discrepancy Management
          </TabsTrigger>
          <TabsTrigger value="cutover" data-testid="tab-cutover">
            <Shield className="mr-2 h-4 w-4" />
            Cutover Readiness
          </TabsTrigger>
        </TabsList>

        <TabsContent value="setup" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Plus className="h-5 w-5" />
                Define Parallel Run Scenario
              </CardTitle>
              <CardDescription>
                Configure a new parallel run scenario for migration validation
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <label className="text-sm font-medium">Scenario Name *</label>
                  <Input
                    value={newScenarioName}
                    onChange={(e) => setNewScenarioName(e.target.value)}
                    placeholder="e.g., Sales Dashboard Migration"
                    data-testid="input-scenario-name"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium">Source System (Qlik) *</label>
                  <Select value={newScenarioSource} onValueChange={setNewScenarioSource}>
                    <SelectTrigger data-testid="select-source-system">
                      <SelectValue placeholder="Select source system" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="qlik-sense-enterprise">Qlik Sense Enterprise</SelectItem>
                      <SelectItem value="qlik-sense-cloud">Qlik Sense Cloud</SelectItem>
                      <SelectItem value="qlikview">QlikView</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <label className="text-sm font-medium">Target System (Power BI) *</label>
                  <Select value={newScenarioTarget} onValueChange={setNewScenarioTarget}>
                    <SelectTrigger data-testid="select-target-system">
                      <SelectValue placeholder="Select target system" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="power-bi-premium">Power BI Premium</SelectItem>
                      <SelectItem value="power-bi-pro">Power BI Pro</SelectItem>
                      <SelectItem value="power-bi-embedded">Power BI Embedded</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium">Sync Frequency</label>
                  <Select value={newScenarioFrequency} onValueChange={setNewScenarioFrequency}>
                    <SelectTrigger data-testid="select-sync-frequency">
                      <SelectValue placeholder="Select frequency" />
                    </SelectTrigger>
                    <SelectContent>
                      {syncFrequencyOptions.map((opt) => (
                        <SelectItem key={opt.value} value={opt.value}>
                          {opt.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <label className="text-sm font-medium">Duration</label>
                  <Select value={newScenarioDuration} onValueChange={setNewScenarioDuration}>
                    <SelectTrigger data-testid="select-duration">
                      <SelectValue placeholder="Select duration" />
                    </SelectTrigger>
                    <SelectContent>
                      {durationOptions.map((opt) => (
                        <SelectItem key={opt.value} value={opt.value}>
                          {opt.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium">Success Criteria</label>
                  <Input
                    value={newScenarioCriteria}
                    onChange={(e) => setNewScenarioCriteria(e.target.value)}
                    placeholder="e.g., < 0.1% variance on all KPIs"
                    data-testid="input-success-criteria"
                  />
                </div>
              </div>

              <Button onClick={handleCreateScenario} data-testid="button-create-scenario">
                <Plus className="mr-2 h-4 w-4" />
                Create Parallel Run Scenario
              </Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Active Parallel Run Scenarios</CardTitle>
              <CardDescription>
                Monitor and manage ongoing parallel run validations
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ScrollArea className="h-[400px]">
                <Table data-testid="table-scenarios">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Scenario</TableHead>
                      <TableHead>Source</TableHead>
                      <TableHead>Target</TableHead>
                      <TableHead>Frequency</TableHead>
                      <TableHead>Progress</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {scenarios.map((scenario) => (
                      <TableRow key={scenario.id} data-testid={`row-scenario-${scenario.id}`}>
                        <TableCell>
                          <div>
                            <div className="font-medium">{scenario.name}</div>
                            <div className="text-sm text-muted-foreground">{scenario.description}</div>
                          </div>
                        </TableCell>
                        <TableCell>{scenario.sourceSystem}</TableCell>
                        <TableCell>{scenario.targetSystem}</TableCell>
                        <TableCell>
                          <Badge variant="outline">{scenario.syncFrequency}</Badge>
                        </TableCell>
                        <TableCell>
                          <div className="w-24 space-y-1">
                            <Progress value={scenario.progress} className="h-2" />
                            <span className="text-xs text-muted-foreground">{scenario.progress}%</span>
                          </div>
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={
                              scenario.status === "active"
                                ? "default"
                                : scenario.status === "completed"
                                ? "secondary"
                                : "outline"
                            }
                            data-testid={`badge-status-${scenario.id}`}
                          >
                            {scenario.status === "active" && <Play className="mr-1 h-3 w-3" />}
                            {scenario.status === "paused" && <Pause className="mr-1 h-3 w-3" />}
                            {scenario.status === "completed" && <CheckCircle className="mr-1 h-3 w-3" />}
                            {scenario.status === "pending" && <Clock className="mr-1 h-3 w-3" />}
                            {scenario.status}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex justify-end gap-1">
                            {scenario.status === "active" && (
                              <Button
                                size="icon"
                                variant="ghost"
                                data-testid={`button-pause-${scenario.id}`}
                                onClick={() => toast({ title: "Scenario paused" })}
                              >
                                <Pause className="h-4 w-4" />
                              </Button>
                            )}
                            {scenario.status === "paused" && (
                              <Button
                                size="icon"
                                variant="ghost"
                                data-testid={`button-resume-${scenario.id}`}
                                onClick={() => toast({ title: "Scenario resumed" })}
                              >
                                <Play className="h-4 w-4" />
                              </Button>
                            )}
                            <Button
                              size="icon"
                              variant="ghost"
                              data-testid={`button-refresh-${scenario.id}`}
                              onClick={() => toast({ title: "Comparison refreshed" })}
                            >
                              <RefreshCw className="h-4 w-4" />
                            </Button>
                            <Button
                              size="icon"
                              variant="ghost"
                              data-testid={`button-delete-${scenario.id}`}
                              onClick={() => toast({ title: "Scenario deleted" })}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </ScrollArea>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="comparison" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <BarChart3 className="h-5 w-5 text-blue-500" />
                Side-by-Side Comparison Results
              </CardTitle>
              <CardDescription>
                Real-time comparison of metrics between Qlik and Power BI
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ScrollArea className="h-[400px]">
                <Table data-testid="table-comparison-results">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Metric</TableHead>
                      <TableHead>Qlik Value</TableHead>
                      <TableHead className="text-center">
                        <ArrowRight className="h-4 w-4 mx-auto" />
                      </TableHead>
                      <TableHead>Power BI Value</TableHead>
                      <TableHead>Variance</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Timestamp</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {comparisonResults.map((result) => (
                      <TableRow key={result.id} data-testid={`row-comparison-${result.id}`}>
                        <TableCell className="font-medium">{result.metricName}</TableCell>
                        <TableCell className="font-mono text-sm bg-orange-500/5">
                          {result.qlikValue}
                        </TableCell>
                        <TableCell className="text-center">
                          {getTrendIndicator(result.variancePercent)}
                        </TableCell>
                        <TableCell className="font-mono text-sm bg-blue-500/5">
                          {result.powerBiValue}
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-2">
                            {getVarianceIcon(result.status)}
                            <span className={
                              result.status === "exceeds_threshold"
                                ? "text-red-500 font-medium"
                                : result.status === "within_threshold"
                                ? "text-yellow-500"
                                : "text-green-500"
                            }>
                              {result.variancePercent === 0 ? "0%" : `${result.variancePercent.toFixed(2)}%`}
                            </span>
                          </div>
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={
                              result.status === "match"
                                ? "default"
                                : result.status === "within_threshold"
                                ? "secondary"
                                : "destructive"
                            }
                            data-testid={`badge-comparison-status-${result.id}`}
                          >
                            {result.status === "match" && "Exact Match"}
                            {result.status === "within_threshold" && "Within Threshold"}
                            {result.status === "exceeds_threshold" && "Exceeds Threshold"}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-sm text-muted-foreground">
                          {new Date(result.timestamp).toLocaleTimeString()}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </ScrollArea>
            </CardContent>
          </Card>

          <div className="grid gap-4 md:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <TrendingUp className="h-5 w-5" />
                  Variance Trend (Last 7 Days)
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-3" data-testid="chart-variance-trend">
                  <div className="flex items-center justify-between text-sm">
                    <span>Day 1</span>
                    <div className="flex-1 mx-4 bg-muted rounded-full h-2">
                      <div className="bg-red-500 h-2 rounded-full" style={{ width: "45%" }}></div>
                    </div>
                    <span className="text-muted-foreground">2.3% avg variance</span>
                  </div>
                  <div className="flex items-center justify-between text-sm">
                    <span>Day 2</span>
                    <div className="flex-1 mx-4 bg-muted rounded-full h-2">
                      <div className="bg-orange-500 h-2 rounded-full" style={{ width: "35%" }}></div>
                    </div>
                    <span className="text-muted-foreground">1.8% avg variance</span>
                  </div>
                  <div className="flex items-center justify-between text-sm">
                    <span>Day 3</span>
                    <div className="flex-1 mx-4 bg-muted rounded-full h-2">
                      <div className="bg-yellow-500 h-2 rounded-full" style={{ width: "25%" }}></div>
                    </div>
                    <span className="text-muted-foreground">1.2% avg variance</span>
                  </div>
                  <div className="flex items-center justify-between text-sm">
                    <span>Day 4</span>
                    <div className="flex-1 mx-4 bg-muted rounded-full h-2">
                      <div className="bg-yellow-500 h-2 rounded-full" style={{ width: "18%" }}></div>
                    </div>
                    <span className="text-muted-foreground">0.9% avg variance</span>
                  </div>
                  <div className="flex items-center justify-between text-sm">
                    <span>Day 5</span>
                    <div className="flex-1 mx-4 bg-muted rounded-full h-2">
                      <div className="bg-green-500 h-2 rounded-full" style={{ width: "10%" }}></div>
                    </div>
                    <span className="text-muted-foreground">0.5% avg variance</span>
                  </div>
                  <div className="flex items-center justify-between text-sm">
                    <span>Day 6</span>
                    <div className="flex-1 mx-4 bg-muted rounded-full h-2">
                      <div className="bg-green-500 h-2 rounded-full" style={{ width: "6%" }}></div>
                    </div>
                    <span className="text-muted-foreground">0.3% avg variance</span>
                  </div>
                  <div className="flex items-center justify-between text-sm">
                    <span>Day 7</span>
                    <div className="flex-1 mx-4 bg-muted rounded-full h-2">
                      <div className="bg-green-500 h-2 rounded-full" style={{ width: "3%" }}></div>
                    </div>
                    <span className="text-muted-foreground">0.15% avg variance</span>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <AlertTriangle className="h-5 w-5 text-yellow-500" />
                  Variance Threshold Alerts
                </CardTitle>
              </CardHeader>
              <CardContent>
                <ScrollArea className="h-[240px]">
                  <div className="space-y-3" data-testid="list-variance-alerts">
                    {comparisonResults
                      .filter(r => r.status === "exceeds_threshold" || r.status === "within_threshold")
                      .map((result) => (
                        <div
                          key={result.id}
                          className={`p-3 rounded-lg border ${
                            result.status === "exceeds_threshold"
                              ? "border-red-500/20 bg-red-500/5"
                              : "border-yellow-500/20 bg-yellow-500/5"
                          }`}
                          data-testid={`alert-${result.id}`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-medium">{result.metricName}</span>
                            <Badge
                              variant={result.status === "exceeds_threshold" ? "destructive" : "secondary"}
                            >
                              {result.variancePercent.toFixed(2)}% variance
                            </Badge>
                          </div>
                          <p className="text-sm text-muted-foreground mt-1">
                            Qlik: {result.qlikValue} vs Power BI: {result.powerBiValue}
                          </p>
                        </div>
                      ))}
                    {comparisonResults.filter(r => r.status !== "match").length === 0 && (
                      <div className="text-center py-8 text-muted-foreground">
                        No variance alerts - all metrics match
                      </div>
                    )}
                  </div>
                </ScrollArea>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="discrepancies" className="space-y-4">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-2 flex-wrap">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <FileText className="h-5 w-5" />
                  Discrepancy Log
                </CardTitle>
                <CardDescription>
                  Track and manage identified discrepancies between systems
                </CardDescription>
              </div>
              <Button variant="outline" onClick={handleExportDiscrepancies} data-testid="button-export-discrepancies">
                <Download className="mr-2 h-4 w-4" />
                Export Report
              </Button>
            </CardHeader>
            <CardContent>
              <ScrollArea className="h-[500px]">
                <Table data-testid="table-discrepancies">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Metric</TableHead>
                      <TableHead>Description</TableHead>
                      <TableHead>Root Cause</TableHead>
                      <TableHead>Severity</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Assignee</TableHead>
                      <TableHead>Created</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {discrepancies.map((disc) => (
                      <TableRow key={disc.id} data-testid={`row-discrepancy-${disc.id}`}>
                        <TableCell className="font-medium">{disc.metricName}</TableCell>
                        <TableCell className="max-w-[200px]">
                          <p className="text-sm truncate">{disc.description}</p>
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className="text-xs">
                            {disc.rootCause}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <Badge
                            className={`${severityConfig[disc.severity].bg} ${severityConfig[disc.severity].color} border-0`}
                            data-testid={`badge-severity-${disc.id}`}
                          >
                            {disc.severity}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={statusConfig[disc.status].variant}
                            data-testid={`badge-disc-status-${disc.id}`}
                          >
                            {statusConfig[disc.status].label}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-1">
                            <User className="h-3 w-3 text-muted-foreground" />
                            <span className="text-sm">{disc.assignee}</span>
                          </div>
                        </TableCell>
                        <TableCell className="text-sm text-muted-foreground">
                          {new Date(disc.createdAt).toLocaleDateString()}
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex justify-end gap-1">
                            <Button
                              size="icon"
                              variant="ghost"
                              data-testid={`button-view-${disc.id}`}
                              onClick={() => toast({ title: "Viewing discrepancy details" })}
                            >
                              <ExternalLink className="h-4 w-4" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </ScrollArea>
            </CardContent>
          </Card>

          <div className="grid gap-4 md:grid-cols-3">
            <Card>
              <CardHeader>
                <CardTitle className="text-sm">By Severity</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-2" data-testid="summary-by-severity">
                  <div className="flex items-center justify-between">
                    <span className="text-sm text-red-500">Critical</span>
                    <Badge variant="destructive">{discrepancies.filter(d => d.severity === "critical").length}</Badge>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-sm text-orange-500">High</span>
                    <Badge className="bg-orange-500">{discrepancies.filter(d => d.severity === "high").length}</Badge>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-sm text-yellow-500">Medium</span>
                    <Badge className="bg-yellow-500">{discrepancies.filter(d => d.severity === "medium").length}</Badge>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-sm text-blue-500">Low</span>
                    <Badge className="bg-blue-500">{discrepancies.filter(d => d.severity === "low").length}</Badge>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-sm">By Status</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-2" data-testid="summary-by-status">
                  <div className="flex items-center justify-between">
                    <span className="text-sm">Open</span>
                    <Badge variant="destructive">{discrepancies.filter(d => d.status === "open").length}</Badge>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-sm">Investigating</span>
                    <Badge variant="secondary">{discrepancies.filter(d => d.status === "investigating").length}</Badge>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-sm">Resolved</span>
                    <Badge variant="default">{discrepancies.filter(d => d.status === "resolved").length}</Badge>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-sm">Resolution Time</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-2" data-testid="summary-resolution-time">
                  <div className="flex items-center justify-between">
                    <span className="text-sm text-muted-foreground">Avg. Resolution</span>
                    <span className="font-medium">2.3 days</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-sm text-muted-foreground">Oldest Open</span>
                    <span className="font-medium">3 days</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-sm text-muted-foreground">Resolved Today</span>
                    <span className="font-medium">0</span>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="cutover" className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Target className="h-5 w-5 text-blue-500" />
                  Readiness Criteria Checklist
                </CardTitle>
                <CardDescription>
                  {completedCriteria} of {totalCriteria} criteria complete ({readinessPercentage}%)
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Progress value={readinessPercentage} className="h-2 mb-4" data-testid="progress-readiness" />
                <ScrollArea className="h-[400px]">
                  <div className="space-y-4">
                    {["Data Validation", "Performance", "Security", "User Acceptance", "Technical"].map((category) => (
                      <div key={category} className="space-y-2">
                        <h4 className="font-medium text-sm text-muted-foreground">{category}</h4>
                        {readinessCriteria
                          .filter(c => c.category === category)
                          .map((criterion) => (
                            <div
                              key={criterion.id}
                              className="flex items-start gap-3 p-2 rounded-lg hover-elevate"
                              data-testid={`criterion-${criterion.id}`}
                            >
                              <Checkbox
                                id={criterion.id}
                                checked={criterion.isComplete}
                                onCheckedChange={() => handleToggleCriterion(criterion.id)}
                                data-testid={`checkbox-${criterion.id}`}
                              />
                              <div className="flex-1">
                                <label
                                  htmlFor={criterion.id}
                                  className={`text-sm cursor-pointer ${
                                    criterion.isComplete ? "line-through text-muted-foreground" : ""
                                  }`}
                                >
                                  {criterion.criterion}
                                </label>
                                {criterion.signedOffBy && (
                                  <p className="text-xs text-muted-foreground mt-1">
                                    Signed off by {criterion.signedOffBy} on{" "}
                                    {new Date(criterion.signedOffAt!).toLocaleDateString()}
                                  </p>
                                )}
                                {criterion.notes && (
                                  <p className="text-xs text-yellow-600 mt-1">{criterion.notes}</p>
                                )}
                              </div>
                            </div>
                          ))}
                      </div>
                    ))}
                  </div>
                </ScrollArea>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Users className="h-5 w-5" />
                  Stakeholder Sign-Off
                </CardTitle>
                <CardDescription>
                  {signedStakeholders} of {stakeholders.length} stakeholders have signed
                </CardDescription>
              </CardHeader>
              <CardContent>
                <ScrollArea className="h-[400px]">
                  <div className="space-y-3" data-testid="list-stakeholders">
                    {stakeholders.map((stakeholder) => (
                      <div
                        key={stakeholder.id}
                        className={`p-3 rounded-lg border ${
                          stakeholder.hasSigned
                            ? stakeholder.decision === "approve"
                              ? "border-green-500/20 bg-green-500/5"
                              : stakeholder.decision === "conditional"
                              ? "border-yellow-500/20 bg-yellow-500/5"
                              : "border-red-500/20 bg-red-500/5"
                            : "border-muted"
                        }`}
                        data-testid={`stakeholder-${stakeholder.id}`}
                      >
                        <div className="flex items-center justify-between">
                          <div>
                            <p className="font-medium">{stakeholder.name}</p>
                            <p className="text-sm text-muted-foreground">{stakeholder.role}</p>
                          </div>
                          {stakeholder.hasSigned ? (
                            <Badge
                              variant={
                                stakeholder.decision === "approve"
                                  ? "default"
                                  : stakeholder.decision === "conditional"
                                  ? "secondary"
                                  : "destructive"
                              }
                            >
                              {stakeholder.decision === "approve" && <CheckCircle className="mr-1 h-3 w-3" />}
                              {stakeholder.decision === "conditional" && <AlertTriangle className="mr-1 h-3 w-3" />}
                              {stakeholder.decision === "reject" && <XCircle className="mr-1 h-3 w-3" />}
                              {stakeholder.decision}
                            </Badge>
                          ) : (
                            <Badge variant="outline">
                              <Clock className="mr-1 h-3 w-3" />
                              Pending
                            </Badge>
                          )}
                        </div>
                        {stakeholder.comments && (
                          <p className="text-sm mt-2 text-muted-foreground italic">
                            "{stakeholder.comments}"
                          </p>
                        )}
                        {stakeholder.signedAt && (
                          <p className="text-xs text-muted-foreground mt-1">
                            Signed: {new Date(stakeholder.signedAt).toLocaleString()}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                </ScrollArea>
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            <Card className="bg-blue-500/10 border-blue-500/20">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Shield className="h-5 w-5 text-blue-500" />
                  Go/No-Go Decision
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-4" data-testid="decision-summary">
                  <div className="flex items-center justify-between">
                    <span className="text-sm">Criteria Complete</span>
                    <span className="font-bold">{readinessPercentage}%</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-sm">Stakeholder Approval</span>
                    <span className="font-bold">{approvedStakeholders}/{stakeholders.length}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-sm">Open Critical Issues</span>
                    <span className="font-bold text-red-500">
                      {discrepancies.filter(d => d.severity === "critical" && d.status !== "resolved").length}
                    </span>
                  </div>
                  <div className="pt-4 border-t">
                    <div className="flex items-center justify-between text-lg">
                      <span className="font-medium">Recommendation</span>
                      {readinessPercentage >= 80 && 
                       approvedStakeholders >= Math.floor(stakeholders.length * 0.6) &&
                       discrepancies.filter(d => d.severity === "critical" && d.status !== "resolved").length === 0 ? (
                        <Badge className="bg-green-500 text-lg px-3 py-1">
                          <CheckCircle className="mr-2 h-4 w-4" />
                          GO
                        </Badge>
                      ) : (
                        <Badge variant="destructive" className="text-lg px-3 py-1">
                          <XCircle className="mr-2 h-4 w-4" />
                          NO-GO
                        </Badge>
                      )}
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <RefreshCw className="h-5 w-5" />
                  Rollback Plan
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-3" data-testid="rollback-plan">
                  <div className="flex items-center gap-2 text-sm">
                    <CheckCircle className="h-4 w-4 text-green-500" />
                    <span>Qlik environment preserved</span>
                  </div>
                  <div className="flex items-center gap-2 text-sm">
                    <CheckCircle className="h-4 w-4 text-green-500" />
                    <span>Data snapshots available</span>
                  </div>
                  <div className="flex items-center gap-2 text-sm">
                    <CheckCircle className="h-4 w-4 text-green-500" />
                    <span>Rollback procedures documented</span>
                  </div>
                  <div className="flex items-center gap-2 text-sm">
                    <CheckCircle className="h-4 w-4 text-green-500" />
                    <span>Recovery time: &lt; 2 hours</span>
                  </div>
                  <Button variant="outline" className="w-full mt-2" data-testid="button-view-rollback">
                    <FileText className="mr-2 h-4 w-4" />
                    View Full Rollback Plan
                  </Button>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Calendar className="h-5 w-5" />
                  Final Validation Summary
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-3" data-testid="validation-summary">
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-muted-foreground">Parallel Run Duration</span>
                    <span className="font-medium">14 days</span>
                  </div>
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-muted-foreground">Total Comparisons</span>
                    <span className="font-medium">{comparisonResults.length}</span>
                  </div>
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-muted-foreground">Match Rate</span>
                    <span className="font-medium text-green-500">
                      {Math.round((stats.matchedMetrics / stats.totalComparisons) * 100)}%
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-muted-foreground">Discrepancies Resolved</span>
                    <span className="font-medium">
                      {discrepancies.filter(d => d.status === "resolved").length}/{discrepancies.length}
                    </span>
                  </div>
                  <Button className="w-full mt-2 bg-blue-500 hover:bg-blue-600" data-testid="button-generate-report">
                    <Download className="mr-2 h-4 w-4" />
                    Generate Final Report
                  </Button>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
