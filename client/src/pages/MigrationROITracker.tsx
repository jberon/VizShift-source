import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { 
  TrendingUp, 
  Download,
  DollarSign,
  Clock,
  Target,
  Users,
  Zap,
  CheckCircle,
  ArrowUp,
  ArrowDown,
  Calendar,
  BarChart3,
  PieChart
} from "lucide-react";
import { useDemoMode } from "@/contexts/DemoModeContext";
import { csvField } from "@shared/csv";

interface ROIMetric {
  id: string;
  name: string;
  category: "time" | "cost" | "productivity" | "quality";
  baselineValue: number;
  currentValue: number;
  targetValue: number;
  unit: string;
  trend: "up" | "down" | "stable";
  isPositiveWhenUp: boolean;
}

interface MilestoneMetric {
  id: string;
  name: string;
  date: string;
  dashboardsMigrated: number;
  usersTrained: number;
  hoursSaved: number;
  costSavings: number;
}

const demoROIMetrics: ROIMetric[] = [
  {
    id: "1",
    name: "Manual Report Generation Time",
    category: "time",
    baselineValue: 120,
    currentValue: 45,
    targetValue: 30,
    unit: "hours/month",
    trend: "down",
    isPositiveWhenUp: false
  },
  {
    id: "2",
    name: "Dashboard Load Time",
    category: "time",
    baselineValue: 15,
    currentValue: 4,
    targetValue: 3,
    unit: "seconds",
    trend: "down",
    isPositiveWhenUp: false
  },
  {
    id: "3",
    name: "License Cost per User",
    category: "cost",
    baselineValue: 125,
    currentValue: 20,
    targetValue: 20,
    unit: "$/user/month",
    trend: "down",
    isPositiveWhenUp: false
  },
  {
    id: "4",
    name: "Infrastructure Costs",
    category: "cost",
    baselineValue: 15000,
    currentValue: 3500,
    targetValue: 2000,
    unit: "$/month",
    trend: "down",
    isPositiveWhenUp: false
  },
  {
    id: "5",
    name: "Self-Service Report Creation",
    category: "productivity",
    baselineValue: 10,
    currentValue: 45,
    targetValue: 60,
    unit: "%",
    trend: "up",
    isPositiveWhenUp: true
  },
  {
    id: "6",
    name: "Data Refresh Frequency",
    category: "productivity",
    baselineValue: 1,
    currentValue: 8,
    targetValue: 24,
    unit: "times/day",
    trend: "up",
    isPositiveWhenUp: true
  },
  {
    id: "7",
    name: "Report Accuracy",
    category: "quality",
    baselineValue: 94,
    currentValue: 99.2,
    targetValue: 99.5,
    unit: "%",
    trend: "up",
    isPositiveWhenUp: true
  },
  {
    id: "8",
    name: "User Satisfaction Score",
    category: "quality",
    baselineValue: 3.2,
    currentValue: 4.4,
    targetValue: 4.5,
    unit: "/5",
    trend: "up",
    isPositiveWhenUp: true
  }
];

const demoMilestones: MilestoneMetric[] = [
  { id: "1", name: "Wave 1 Complete", date: "2024-01-15", dashboardsMigrated: 25, usersTrained: 120, hoursSaved: 450, costSavings: 45000 },
  { id: "2", name: "Wave 2 Complete", date: "2024-01-25", dashboardsMigrated: 55, usersTrained: 280, hoursSaved: 980, costSavings: 95000 },
  { id: "3", name: "Wave 3 In Progress", date: "2024-02-05", dashboardsMigrated: 78, usersTrained: 380, hoursSaved: 1450, costSavings: 142000 }
];

const categoryColors = {
  time: "bg-blue-500/10 text-blue-700 dark:text-blue-400",
  cost: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  productivity: "bg-purple-500/10 text-purple-700 dark:text-purple-400",
  quality: "bg-amber-500/10 text-amber-700 dark:text-amber-400"
};

const categoryIcons = {
  time: Clock,
  cost: DollarSign,
  productivity: Zap,
  quality: Target
};

export default function MigrationROITracker() {
  const { isDemoMode } = useDemoMode();
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [timeRange, setTimeRange] = useState<string>("all");

  const metrics = isDemoMode ? demoROIMetrics : [];
  const milestones = isDemoMode ? demoMilestones : [];

  const filteredMetrics = metrics.filter((m) => 
    categoryFilter === "all" || m.category === categoryFilter
  );

  const totalHoursSaved = milestones.reduce((sum, m) => sum + m.hoursSaved, 0);
  const totalCostSavings = milestones.reduce((sum, m) => sum + m.costSavings, 0);
  const totalDashboards = milestones[milestones.length - 1]?.dashboardsMigrated || 0;
  const totalUsersTrained = milestones[milestones.length - 1]?.usersTrained || 0;

  const getProgress = (metric: ROIMetric) => {
    if (metric.isPositiveWhenUp) {
      const range = metric.targetValue - metric.baselineValue;
      const current = metric.currentValue - metric.baselineValue;
      return Math.min(100, Math.max(0, (current / range) * 100));
    } else {
      const range = metric.baselineValue - metric.targetValue;
      const current = metric.baselineValue - metric.currentValue;
      return Math.min(100, Math.max(0, (current / range) * 100));
    }
  };

  const getImprovement = (metric: ROIMetric) => {
    const change = ((metric.currentValue - metric.baselineValue) / metric.baselineValue) * 100;
    return Math.abs(change).toFixed(1);
  };

  const formatCurrency = (num: number) => {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(num);
  };

  const handleExport = () => {
    const headers = ["Metric", "Category", "Baseline", "Current", "Target", "Improvement", "Status"];
    const rows = metrics.map(m => [
      m.name,
      m.category,
      `${m.baselineValue} ${m.unit}`,
      `${m.currentValue} ${m.unit}`,
      `${m.targetValue} ${m.unit}`,
      `${getImprovement(m)}%`,
      getProgress(m) >= 100 ? "Target Met" : "In Progress"
    ]);
    const csvContent = [headers.join(","), ...rows.map(row => row.map(csvField).join(","))].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `roi-tracker-${new Date().toISOString().split("T")[0]}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-screen bg-background p-6 space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-4">
        <div>
          <h1 className="text-3xl font-bold flex items-center gap-3" data-testid="text-page-title">
            <TrendingUp className="h-8 w-8 text-primary" />
            Migration ROI Tracker
          </h1>
          <p className="text-muted-foreground mt-1">
            Real-time tracking of migration savings and productivity improvements
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Select value={timeRange} onValueChange={setTimeRange}>
            <SelectTrigger className="w-32" data-testid="select-time-range">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Time</SelectItem>
              <SelectItem value="month">This Month</SelectItem>
              <SelectItem value="quarter">This Quarter</SelectItem>
              <SelectItem value="year">This Year</SelectItem>
            </SelectContent>
          </Select>
          <Button variant="outline" onClick={handleExport} data-testid="button-export-roi">
            <Download className="h-4 w-4 mr-2" />
            Export Report
          </Button>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-4">
        <Card className="bg-emerald-500/5 border-emerald-500/30">
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-emerald-500/10 rounded-lg">
                <DollarSign className="h-6 w-6 text-emerald-600" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Total Cost Savings</p>
                <p className="text-2xl font-bold text-emerald-600">{formatCurrency(totalCostSavings)}</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card className="bg-blue-500/5 border-blue-500/30">
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-blue-500/10 rounded-lg">
                <Clock className="h-6 w-6 text-blue-600" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Hours Saved</p>
                <p className="text-2xl font-bold text-blue-600">{totalHoursSaved.toLocaleString()}</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card className="bg-purple-500/5 border-purple-500/30">
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-purple-500/10 rounded-lg">
                <BarChart3 className="h-6 w-6 text-purple-600" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Dashboards Migrated</p>
                <p className="text-2xl font-bold text-purple-600">{totalDashboards}</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card className="bg-amber-500/5 border-amber-500/30">
          <CardContent className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-amber-500/10 rounded-lg">
                <Users className="h-6 w-6 text-amber-600" />
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Users Trained</p>
                <p className="text-2xl font-bold text-amber-600">{totalUsersTrained}</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between flex-wrap gap-4">
              <CardTitle className="text-lg">ROI Metrics</CardTitle>
              <Select value={categoryFilter} onValueChange={setCategoryFilter}>
                <SelectTrigger className="w-36" data-testid="select-category">
                  <SelectValue placeholder="Category" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Categories</SelectItem>
                  <SelectItem value="time">Time</SelectItem>
                  <SelectItem value="cost">Cost</SelectItem>
                  <SelectItem value="productivity">Productivity</SelectItem>
                  <SelectItem value="quality">Quality</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </CardHeader>
          <CardContent>
            <div className="space-y-4">
              {filteredMetrics.map((metric) => {
                const CategoryIcon = categoryIcons[metric.category];
                const progress = getProgress(metric);
                const improvement = getImprovement(metric);
                const isPositive = (metric.trend === "up" && metric.isPositiveWhenUp) || 
                                   (metric.trend === "down" && !metric.isPositiveWhenUp);
                
                return (
                  <div 
                    key={metric.id} 
                    className="p-4 border rounded-lg"
                    data-testid={`metric-${metric.id}`}
                  >
                    <div className="flex items-start justify-between gap-4 mb-3">
                      <div className="flex items-center gap-3">
                        <div className={`p-2 rounded-lg ${categoryColors[metric.category]}`}>
                          <CategoryIcon className="h-4 w-4" />
                        </div>
                        <div>
                          <h3 className="font-medium">{metric.name}</h3>
                          <Badge variant="outline" className={categoryColors[metric.category]}>
                            {metric.category}
                          </Badge>
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="flex items-center gap-1">
                          {isPositive ? (
                            <ArrowUp className="h-4 w-4 text-emerald-600" />
                          ) : (
                            <ArrowDown className="h-4 w-4 text-red-600" />
                          )}
                          <span className={isPositive ? "text-emerald-600 font-medium" : "text-red-600 font-medium"}>
                            {improvement}%
                          </span>
                        </div>
                        {progress >= 100 && (
                          <Badge className="bg-emerald-500/10 text-emerald-700 mt-1">
                            <CheckCircle className="h-3 w-3 mr-1" />
                            Target Met
                          </Badge>
                        )}
                      </div>
                    </div>
                    
                    <div className="grid grid-cols-3 gap-4 text-sm mb-2">
                      <div>
                        <span className="text-muted-foreground">Baseline</span>
                        <p className="font-mono">{metric.baselineValue} {metric.unit}</p>
                      </div>
                      <div>
                        <span className="text-muted-foreground">Current</span>
                        <p className="font-mono font-medium">{metric.currentValue} {metric.unit}</p>
                      </div>
                      <div>
                        <span className="text-muted-foreground">Target</span>
                        <p className="font-mono">{metric.targetValue} {metric.unit}</p>
                      </div>
                    </div>
                    
                    <Progress value={progress} className="h-2" />
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-lg flex items-center gap-2">
              <Calendar className="h-5 w-5" />
              Migration Milestones
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-4">
              {milestones.map((milestone, index) => (
                <div 
                  key={milestone.id} 
                  className="relative pl-6 pb-4 border-l-2 border-primary/30 last:pb-0"
                  data-testid={`milestone-${milestone.id}`}
                >
                  <div className="absolute left-[-9px] top-0 w-4 h-4 rounded-full bg-primary" />
                  <div className="mb-1">
                    <span className="font-medium">{milestone.name}</span>
                    <Badge variant="outline" className="ml-2 text-xs">
                      {new Date(milestone.date).toLocaleDateString()}
                    </Badge>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-sm text-muted-foreground">
                    <div>
                      <span className="block text-xs">Dashboards</span>
                      <span className="font-medium text-foreground">{milestone.dashboardsMigrated}</span>
                    </div>
                    <div>
                      <span className="block text-xs">Users Trained</span>
                      <span className="font-medium text-foreground">{milestone.usersTrained}</span>
                    </div>
                    <div>
                      <span className="block text-xs">Hours Saved</span>
                      <span className="font-medium text-emerald-600">{milestone.hoursSaved}</span>
                    </div>
                    <div>
                      <span className="block text-xs">Cost Savings</span>
                      <span className="font-medium text-emerald-600">{formatCurrency(milestone.costSavings)}</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>

      <Card className="bg-gradient-to-r from-emerald-500/10 to-blue-500/10 border-0">
        <CardContent className="p-6">
          <div className="flex items-center justify-between flex-wrap gap-6">
            <div>
              <h3 className="text-xl font-bold mb-1">Projected Annual ROI</h3>
              <p className="text-muted-foreground">Based on current migration progress and metrics</p>
            </div>
            <div className="text-right">
              <p className="text-4xl font-bold text-emerald-600">{formatCurrency(totalCostSavings * 12 / 3)}</p>
              <p className="text-muted-foreground">estimated annual savings</p>
            </div>
            <div className="text-right">
              <p className="text-4xl font-bold text-blue-600">{Math.round(totalHoursSaved * 12 / 3).toLocaleString()}</p>
              <p className="text-muted-foreground">hours saved annually</p>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
