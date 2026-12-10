import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Users,
  TrendingUp,
  TrendingDown,
  BarChart3,
  FileText,
  Eye,
  Download,
  MousePointer,
  AlertTriangle,
  CheckCircle,
  Clock,
  Building2,
  Trophy,
  Target,
  Activity,
  Zap,
  RefreshCw,
  Calendar,
  UserCheck,
  PieChart,
  Layers,
} from "lucide-react";
import { useDemoMode } from "@/contexts/DemoModeContext";
import { DemoModeEmptyState } from "@/components/DemoModeEmptyState";
import type { AdoptionAnalytics } from "@shared/schema";

interface AdoptionSummary {
  activeUsers?: ActiveUsersData;
  reportUsage?: ReportUsageData[];
  featureAdoption?: FeatureAdoption[];
  departmentAdoption?: DepartmentAdoption[];
  topUsers?: TopUser[];
  lowAdoptionAlerts?: LowAdoptionAlert[];
  engagementTrends?: EngagementTrend[];
  overallAdoptionScore?: number;
}

interface ActiveUsersData {
  period: string;
  daily: number;
  weekly: number;
  monthly: number;
  totalLicensed: number;
}

interface ReportUsageData {
  reportName: string;
  views: number;
  interactions: number;
  exports: number;
  avgSessionTime: string;
  lastAccessed: string;
}

interface FeatureAdoption {
  feature: string;
  category: string;
  adoptionRate: number;
  usersCount: number;
  trend: "up" | "down" | "stable";
  trendValue: number;
}

interface DepartmentAdoption {
  department: string;
  adoptionScore: number;
  activeUsers: number;
  totalUsers: number;
  reportsAccessed: number;
  trend: "up" | "down" | "stable";
}

interface TopUser {
  rank: number;
  name: string;
  department: string;
  loginCount: number;
  reportsViewed: number;
  engagementScore: number;
  badge: "champion" | "power-user" | "active" | "new";
}

interface LowAdoptionAlert {
  id: string;
  type: "department" | "report" | "user-group" | "feature";
  title: string;
  description: string;
  severity: "critical" | "warning" | "info";
  metric: number;
  target: number;
  recommendation: string;
}

interface EngagementTrend {
  week: string;
  logins: number;
  reportViews: number;
  exports: number;
  avgSessionMinutes: number;
}

const demoActiveUsers: ActiveUsersData = {
  period: "January 2026",
  daily: 342,
  weekly: 856,
  monthly: 1247,
  totalLicensed: 1500,
};

const demoReportUsage: ReportUsageData[] = [
  { reportName: "Executive Sales Dashboard", views: 2847, interactions: 1523, exports: 234, avgSessionTime: "8m 32s", lastAccessed: "2 hours ago" },
  { reportName: "Financial Performance Overview", views: 2156, interactions: 987, exports: 456, avgSessionTime: "12m 15s", lastAccessed: "1 hour ago" },
  { reportName: "Patient Care Analytics", views: 1893, interactions: 1245, exports: 189, avgSessionTime: "15m 42s", lastAccessed: "30 mins ago" },
  { reportName: "Inventory Management", views: 1654, interactions: 876, exports: 123, avgSessionTime: "6m 18s", lastAccessed: "4 hours ago" },
  { reportName: "HR Workforce Analytics", views: 1432, interactions: 654, exports: 98, avgSessionTime: "9m 45s", lastAccessed: "3 hours ago" },
  { reportName: "Marketing Campaign ROI", views: 1287, interactions: 543, exports: 87, avgSessionTime: "7m 22s", lastAccessed: "5 hours ago" },
  { reportName: "Supply Chain Dashboard", views: 1156, interactions: 432, exports: 76, avgSessionTime: "5m 55s", lastAccessed: "6 hours ago" },
  { reportName: "Customer Satisfaction Metrics", views: 987, interactions: 321, exports: 54, avgSessionTime: "4m 38s", lastAccessed: "8 hours ago" },
];

const demoFeatureAdoption: FeatureAdoption[] = [
  { feature: "Interactive Filters", category: "Interactivity", adoptionRate: 92, usersCount: 1148, trend: "up", trendValue: 5 },
  { feature: "Drill-through Actions", category: "Navigation", adoptionRate: 78, usersCount: 973, trend: "up", trendValue: 12 },
  { feature: "Export to Excel", category: "Export", adoptionRate: 85, usersCount: 1061, trend: "stable", trendValue: 0 },
  { feature: "Bookmarks", category: "Personalization", adoptionRate: 45, usersCount: 561, trend: "up", trendValue: 8 },
  { feature: "Personal Bookmarks", category: "Personalization", adoptionRate: 38, usersCount: 474, trend: "up", trendValue: 15 },
  { feature: "Subscriptions", category: "Automation", adoptionRate: 52, usersCount: 649, trend: "up", trendValue: 18 },
  { feature: "Mobile App Access", category: "Mobile", adoptionRate: 34, usersCount: 424, trend: "up", trendValue: 22 },
  { feature: "Q&A Natural Language", category: "AI", adoptionRate: 23, usersCount: 287, trend: "up", trendValue: 35 },
  { feature: "Data Alerts", category: "Automation", adoptionRate: 28, usersCount: 349, trend: "down", trendValue: 3 },
  { feature: "Comments & Annotations", category: "Collaboration", adoptionRate: 41, usersCount: 512, trend: "stable", trendValue: 1 },
  { feature: "Share Reports", category: "Collaboration", adoptionRate: 67, usersCount: 836, trend: "up", trendValue: 7 },
  { feature: "Export to PDF", category: "Export", adoptionRate: 73, usersCount: 911, trend: "stable", trendValue: 2 },
];

const demoDepartmentAdoption: DepartmentAdoption[] = [
  { department: "Finance", adoptionScore: 94, activeUsers: 45, totalUsers: 48, reportsAccessed: 156, trend: "up" },
  { department: "Sales", adoptionScore: 88, activeUsers: 123, totalUsers: 145, reportsAccessed: 342, trend: "up" },
  { department: "Marketing", adoptionScore: 82, activeUsers: 67, totalUsers: 85, reportsAccessed: 198, trend: "stable" },
  { department: "Operations", adoptionScore: 76, activeUsers: 89, totalUsers: 120, reportsAccessed: 267, trend: "up" },
  { department: "Human Resources", adoptionScore: 71, activeUsers: 34, totalUsers: 48, reportsAccessed: 89, trend: "down" },
  { department: "IT", adoptionScore: 68, activeUsers: 56, totalUsers: 85, reportsAccessed: 145, trend: "stable" },
  { department: "Clinical", adoptionScore: 65, activeUsers: 234, totalUsers: 380, reportsAccessed: 456, trend: "up" },
  { department: "Research", adoptionScore: 58, activeUsers: 23, totalUsers: 42, reportsAccessed: 67, trend: "down" },
  { department: "Legal", adoptionScore: 52, activeUsers: 12, totalUsers: 24, reportsAccessed: 34, trend: "stable" },
  { department: "Facilities", adoptionScore: 45, activeUsers: 18, totalUsers: 42, reportsAccessed: 28, trend: "down" },
];

const demoTopUsers: TopUser[] = [
  { rank: 1, name: "Sarah Chen", department: "Finance", loginCount: 156, reportsViewed: 423, engagementScore: 98, badge: "champion" },
  { rank: 2, name: "Michael Rodriguez", department: "Sales", loginCount: 143, reportsViewed: 387, engagementScore: 95, badge: "champion" },
  { rank: 3, name: "Emily Watson", department: "Marketing", loginCount: 138, reportsViewed: 356, engagementScore: 92, badge: "champion" },
  { rank: 4, name: "David Kim", department: "Operations", loginCount: 129, reportsViewed: 312, engagementScore: 89, badge: "power-user" },
  { rank: 5, name: "Jennifer Lee", department: "Finance", loginCount: 124, reportsViewed: 298, engagementScore: 87, badge: "power-user" },
  { rank: 6, name: "Robert Taylor", department: "Clinical", loginCount: 118, reportsViewed: 276, engagementScore: 84, badge: "power-user" },
  { rank: 7, name: "Amanda White", department: "Sales", loginCount: 112, reportsViewed: 254, engagementScore: 81, badge: "power-user" },
  { rank: 8, name: "James Brown", department: "IT", loginCount: 105, reportsViewed: 234, engagementScore: 78, badge: "active" },
  { rank: 9, name: "Lisa Martinez", department: "HR", loginCount: 98, reportsViewed: 212, engagementScore: 75, badge: "active" },
  { rank: 10, name: "Chris Johnson", department: "Marketing", loginCount: 92, reportsViewed: 198, engagementScore: 72, badge: "active" },
];

const demoLowAdoptionAlerts: LowAdoptionAlert[] = [
  { id: "a1", type: "department", title: "Facilities Department Low Adoption", description: "Only 43% of users have logged in this month", severity: "critical", metric: 43, target: 70, recommendation: "Schedule department-specific training session and identify department champion" },
  { id: "a2", type: "feature", title: "Q&A Feature Underutilized", description: "Natural language query feature at 23% adoption", severity: "warning", metric: 23, target: 50, recommendation: "Create video tutorial and promote in weekly newsletter" },
  { id: "a3", type: "report", title: "Legal Compliance Dashboard Unused", description: "Critical compliance report viewed only 12 times this month", severity: "critical", metric: 12, target: 100, recommendation: "Verify report meets requirements and train legal team" },
  { id: "a4", type: "user-group", title: "New Hires Not Onboarded", description: "15 new users haven't accessed Power BI in 30 days", severity: "warning", metric: 15, target: 0, recommendation: "Send onboarding reminder and schedule quick-start sessions" },
  { id: "a5", type: "feature", title: "Mobile App Low Usage", description: "Mobile app adoption at only 34%", severity: "info", metric: 34, target: 60, recommendation: "Highlight mobile features in training and share mobile-optimized reports" },
  { id: "a6", type: "department", title: "Research Team Declining Usage", description: "Research department usage down 12% from last month", severity: "warning", metric: 58, target: 70, recommendation: "Conduct feedback session to understand barriers" },
];

const demoEngagementTrends: EngagementTrend[] = [
  { week: "Week 1", logins: 1823, reportViews: 4567, exports: 234, avgSessionMinutes: 8.2 },
  { week: "Week 2", logins: 1956, reportViews: 4892, exports: 267, avgSessionMinutes: 8.5 },
  { week: "Week 3", logins: 2134, reportViews: 5234, exports: 289, avgSessionMinutes: 9.1 },
  { week: "Week 4", logins: 2267, reportViews: 5678, exports: 312, avgSessionMinutes: 9.4 },
];

function getAdoptionScoreColor(score: number): string {
  if (score >= 80) return "text-green-600";
  if (score >= 60) return "text-yellow-600";
  if (score >= 40) return "text-orange-500";
  return "text-red-500";
}

function getAdoptionBadge(score: number) {
  if (score >= 80) return { variant: "default" as const, label: "Excellent" };
  if (score >= 60) return { variant: "secondary" as const, label: "Good" };
  if (score >= 40) return { variant: "outline" as const, label: "Fair" };
  return { variant: "destructive" as const, label: "Needs Attention" };
}

function getTrendIcon(trend: "up" | "down" | "stable") {
  switch (trend) {
    case "up": return <TrendingUp className="h-4 w-4 text-green-500" />;
    case "down": return <TrendingDown className="h-4 w-4 text-red-500" />;
    case "stable": return <Activity className="h-4 w-4 text-muted-foreground" />;
  }
}

function getUserBadge(badge: TopUser["badge"]) {
  switch (badge) {
    case "champion": return <Badge className="bg-amber-500 text-white">Champion</Badge>;
    case "power-user": return <Badge className="bg-blue-500 text-white">Power User</Badge>;
    case "active": return <Badge variant="secondary">Active</Badge>;
    case "new": return <Badge variant="outline">New</Badge>;
  }
}

function getSeverityBadge(severity: "critical" | "warning" | "info") {
  switch (severity) {
    case "critical": return <Badge variant="destructive">Critical</Badge>;
    case "warning": return <Badge className="bg-yellow-500 text-white">Warning</Badge>;
    case "info": return <Badge variant="secondary">Info</Badge>;
  }
}

export default function AdoptionDashboard() {
  const { isDemoMode } = useDemoMode();
  const [timeRange, setTimeRange] = useState("month");
  const [selectedTab, setSelectedTab] = useState("overview");

  const { data: rawAdoption, isLoading: isLoadingAdoption } = useQuery<AdoptionAnalytics[]>({
    queryKey: ["/api/adoption-analytics"],
  });

  const { data: rawSummary, isLoading: isLoadingSummary } = useQuery<AdoptionSummary>({
    queryKey: ["/api/adoption-analytics/summary"],
  });

  const activeUsers = isDemoMode ? demoActiveUsers : (rawSummary?.activeUsers ?? { period: "", daily: 0, weekly: 0, monthly: 0, totalLicensed: 0 });
  const reportUsage = isDemoMode ? demoReportUsage : (rawSummary?.reportUsage ?? []);
  const featureAdoption = isDemoMode ? demoFeatureAdoption : (rawSummary?.featureAdoption ?? []);
  const departmentAdoption = isDemoMode ? demoDepartmentAdoption : (rawSummary?.departmentAdoption ?? []);
  const topUsers = isDemoMode ? demoTopUsers : (rawSummary?.topUsers ?? []);
  const lowAdoptionAlerts = isDemoMode ? demoLowAdoptionAlerts : (rawSummary?.lowAdoptionAlerts ?? []);
  const engagementTrends = isDemoMode ? demoEngagementTrends : (rawSummary?.engagementTrends ?? []);

  const overallAdoptionScore = isDemoMode ? 78 : (rawSummary?.overallAdoptionScore ?? 0);
  const loginRate = activeUsers.totalLicensed > 0 ? Math.round((activeUsers.monthly / activeUsers.totalLicensed) * 100) : 0;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h1 className="text-3xl font-bold tracking-tight flex items-center gap-2" data-testid="text-page-title">
            <UserCheck className="h-8 w-8 text-primary" />
            Adoption Insights
          </h1>
          <p className="text-muted-foreground" data-testid="text-page-description">
            Track user adoption metrics post-migration including login rates, report usage, and feature adoption
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Select value={timeRange} onValueChange={setTimeRange} data-testid="select-time-range">
            <SelectTrigger className="w-[140px]" data-testid="button-time-range" aria-label="Select time range">
              <Calendar className="h-4 w-4 mr-2" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="week" data-testid="option-week">This Week</SelectItem>
              <SelectItem value="month" data-testid="option-month">This Month</SelectItem>
              <SelectItem value="quarter" data-testid="option-quarter">This Quarter</SelectItem>
              <SelectItem value="year" data-testid="option-year">This Year</SelectItem>
            </SelectContent>
          </Select>
          <Button variant="outline" size="icon" data-testid="button-refresh">
            <RefreshCw className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {!isLoadingAdoption && !isLoadingSummary && !rawAdoption?.length && !rawSummary && (
        <DemoModeEmptyState 
          title="No Adoption Data Available"
          featureName="adoption tracking"
        />
      )}

      {(isDemoMode || rawAdoption?.length || rawSummary) && (
        <>
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
            <Card data-testid="card-overall-adoption">
              <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">Overall Adoption Score</CardTitle>
                <Target className="h-4 w-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className={`text-3xl font-bold ${getAdoptionScoreColor(overallAdoptionScore)}`} data-testid="text-adoption-score">
                  {overallAdoptionScore}%
                </div>
                <Progress value={overallAdoptionScore} className="mt-2" data-testid="progress-adoption-score" />
                <div className="flex items-center gap-2 mt-2">
                  <Badge {...getAdoptionBadge(overallAdoptionScore)} data-testid="badge-adoption-status">
                    {getAdoptionBadge(overallAdoptionScore).label}
                  </Badge>
                  <span className="text-xs text-green-600 flex items-center gap-1">
                    <TrendingUp className="h-3 w-3" /> +5% vs last month
                  </span>
                </div>
              </CardContent>
            </Card>

            <Card data-testid="card-active-users">
              <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">Active Users (Monthly)</CardTitle>
                <Users className="h-4 w-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-3xl font-bold" data-testid="text-monthly-users">
                  {activeUsers.monthly.toLocaleString()}
                </div>
                <p className="text-xs text-muted-foreground">
                  of {activeUsers.totalLicensed.toLocaleString()} licensed users
                </p>
                <Progress value={loginRate} className="mt-2" data-testid="progress-login-rate" />
                <p className="text-xs text-muted-foreground mt-1">{loginRate}% login rate</p>
              </CardContent>
            </Card>

            <Card data-testid="card-daily-active">
              <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">Daily Active Users</CardTitle>
                <Activity className="h-4 w-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-3xl font-bold" data-testid="text-daily-users">
                  {activeUsers.daily.toLocaleString()}
                </div>
                <p className="text-xs text-muted-foreground">
                  {Math.round((activeUsers.daily / activeUsers.monthly) * 100)}% of monthly active
                </p>
                <div className="flex items-center gap-1 mt-2 text-xs text-green-600">
                  <TrendingUp className="h-3 w-3" />
                  <span>+12% vs yesterday</span>
                </div>
              </CardContent>
            </Card>

            <Card data-testid="card-alerts">
              <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">Adoption Alerts</CardTitle>
                <AlertTriangle className="h-4 w-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-3xl font-bold" data-testid="text-alert-count">
                  {lowAdoptionAlerts.length}
                </div>
                <div className="flex items-center gap-2 mt-2 flex-wrap">
                  <Badge variant="destructive" className="text-xs" data-testid="badge-critical-alerts">
                    {lowAdoptionAlerts.filter(a => a.severity === "critical").length} Critical
                  </Badge>
                  <Badge className="bg-yellow-500 text-white text-xs" data-testid="badge-warning-alerts">
                    {lowAdoptionAlerts.filter(a => a.severity === "warning").length} Warning
                  </Badge>
                </div>
              </CardContent>
            </Card>
          </div>

          <Tabs value={selectedTab} onValueChange={setSelectedTab} className="space-y-4">
            <TabsList data-testid="tabs-adoption-views">
              <TabsTrigger value="overview" data-testid="tab-overview">
                <BarChart3 className="h-4 w-4 mr-2" />
                Overview
              </TabsTrigger>
              <TabsTrigger value="reports" data-testid="tab-reports">
                <FileText className="h-4 w-4 mr-2" />
                Report Usage
              </TabsTrigger>
              <TabsTrigger value="features" data-testid="tab-features">
                <Zap className="h-4 w-4 mr-2" />
                Feature Adoption
              </TabsTrigger>
              <TabsTrigger value="departments" data-testid="tab-departments">
                <Building2 className="h-4 w-4 mr-2" />
                Departments
              </TabsTrigger>
              <TabsTrigger value="leaderboard" data-testid="tab-leaderboard">
                <Trophy className="h-4 w-4 mr-2" />
                Leaderboard
              </TabsTrigger>
              <TabsTrigger value="alerts" data-testid="tab-alerts">
                <AlertTriangle className="h-4 w-4 mr-2" />
                Alerts
              </TabsTrigger>
            </TabsList>

            <TabsContent value="overview" className="space-y-4">
              <div className="grid gap-4 lg:grid-cols-2">
                <Card data-testid="card-engagement-trends">
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <TrendingUp className="h-5 w-5" />
                      Engagement Trends
                    </CardTitle>
                    <CardDescription>Weekly user engagement metrics</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="space-y-4">
                      {engagementTrends.map((trend, index) => (
                        <div key={trend.week} className="flex items-center justify-between" data-testid={`row-engagement-${index}`}>
                          <span className="font-medium">{trend.week}</span>
                          <div className="flex items-center gap-4 text-sm">
                            <div className="flex items-center gap-1">
                              <Users className="h-4 w-4 text-blue-500" />
                              <span>{trend.logins.toLocaleString()}</span>
                            </div>
                            <div className="flex items-center gap-1">
                              <Eye className="h-4 w-4 text-green-500" />
                              <span>{trend.reportViews.toLocaleString()}</span>
                            </div>
                            <div className="flex items-center gap-1">
                              <Download className="h-4 w-4 text-purple-500" />
                              <span>{trend.exports}</span>
                            </div>
                            <div className="flex items-center gap-1">
                              <Clock className="h-4 w-4 text-orange-500" />
                              <span>{trend.avgSessionMinutes}m</span>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </CardContent>
                </Card>

                <Card data-testid="card-user-activity-breakdown">
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <PieChart className="h-5 w-5" />
                      User Activity Breakdown
                    </CardTitle>
                    <CardDescription>Distribution of user activity types</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="space-y-4">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <Eye className="h-4 w-4 text-blue-500" />
                          <span>Report Views</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <Progress value={65} className="w-32" />
                          <span className="text-sm font-medium">65%</span>
                        </div>
                      </div>
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <MousePointer className="h-4 w-4 text-green-500" />
                          <span>Interactions</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <Progress value={45} className="w-32" />
                          <span className="text-sm font-medium">45%</span>
                        </div>
                      </div>
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <Download className="h-4 w-4 text-purple-500" />
                          <span>Exports</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <Progress value={25} className="w-32" />
                          <span className="text-sm font-medium">25%</span>
                        </div>
                      </div>
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <Layers className="h-4 w-4 text-orange-500" />
                          <span>Bookmarks</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <Progress value={18} className="w-32" />
                          <span className="text-sm font-medium">18%</span>
                        </div>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </div>

              <Card data-testid="card-quick-stats">
                <CardHeader>
                  <CardTitle>Quick Statistics</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="grid gap-4 md:grid-cols-4">
                    <div className="text-center p-4 bg-muted/50 rounded-lg">
                      <div className="text-2xl font-bold text-blue-600" data-testid="text-total-report-views">21,456</div>
                      <p className="text-sm text-muted-foreground">Total Report Views</p>
                    </div>
                    <div className="text-center p-4 bg-muted/50 rounded-lg">
                      <div className="text-2xl font-bold text-green-600" data-testid="text-avg-session">8.3 min</div>
                      <p className="text-sm text-muted-foreground">Avg Session Duration</p>
                    </div>
                    <div className="text-center p-4 bg-muted/50 rounded-lg">
                      <div className="text-2xl font-bold text-purple-600" data-testid="text-total-exports">1,102</div>
                      <p className="text-sm text-muted-foreground">Total Exports</p>
                    </div>
                    <div className="text-center p-4 bg-muted/50 rounded-lg">
                      <div className="text-2xl font-bold text-orange-600" data-testid="text-reports-accessed">48</div>
                      <p className="text-sm text-muted-foreground">Reports Accessed</p>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="reports" className="space-y-4">
              <Card data-testid="card-report-usage">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <FileText className="h-5 w-5" />
                    Report Usage Statistics
                  </CardTitle>
                  <CardDescription>Detailed view of report access and engagement</CardDescription>
                </CardHeader>
                <CardContent>
                  <ScrollArea className="h-[500px]">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Report Name</TableHead>
                          <TableHead className="text-right">Views</TableHead>
                          <TableHead className="text-right">Interactions</TableHead>
                          <TableHead className="text-right">Exports</TableHead>
                          <TableHead className="text-right">Avg Session</TableHead>
                          <TableHead>Last Accessed</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {reportUsage.map((report, index) => (
                          <TableRow key={report.reportName} data-testid={`row-report-${index}`}>
                            <TableCell className="font-medium">{report.reportName}</TableCell>
                            <TableCell className="text-right">
                              <div className="flex items-center justify-end gap-1">
                                <Eye className="h-4 w-4 text-muted-foreground" />
                                {report.views.toLocaleString()}
                              </div>
                            </TableCell>
                            <TableCell className="text-right">
                              <div className="flex items-center justify-end gap-1">
                                <MousePointer className="h-4 w-4 text-muted-foreground" />
                                {report.interactions.toLocaleString()}
                              </div>
                            </TableCell>
                            <TableCell className="text-right">
                              <div className="flex items-center justify-end gap-1">
                                <Download className="h-4 w-4 text-muted-foreground" />
                                {report.exports}
                              </div>
                            </TableCell>
                            <TableCell className="text-right">{report.avgSessionTime}</TableCell>
                            <TableCell>
                              <Badge variant="outline" className="text-xs">{report.lastAccessed}</Badge>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </ScrollArea>
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="features" className="space-y-4">
              <Card data-testid="card-feature-adoption">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Zap className="h-5 w-5" />
                    Power BI Feature Adoption
                  </CardTitle>
                  <CardDescription>Which Power BI features are being used by your organization</CardDescription>
                </CardHeader>
                <CardContent>
                  <ScrollArea className="h-[500px]">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Feature</TableHead>
                          <TableHead>Category</TableHead>
                          <TableHead>Adoption Rate</TableHead>
                          <TableHead className="text-right">Users</TableHead>
                          <TableHead>Trend</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {featureAdoption.map((feature, index) => (
                          <TableRow key={feature.feature} data-testid={`row-feature-${index}`}>
                            <TableCell className="font-medium">{feature.feature}</TableCell>
                            <TableCell>
                              <Badge variant="outline">{feature.category}</Badge>
                            </TableCell>
                            <TableCell>
                              <div className="flex items-center gap-2">
                                <Progress value={feature.adoptionRate} className="w-24" />
                                <span className={`font-medium ${getAdoptionScoreColor(feature.adoptionRate)}`}>
                                  {feature.adoptionRate}%
                                </span>
                              </div>
                            </TableCell>
                            <TableCell className="text-right">{feature.usersCount.toLocaleString()}</TableCell>
                            <TableCell>
                              <div className="flex items-center gap-1">
                                {getTrendIcon(feature.trend)}
                                {feature.trendValue > 0 && (
                                  <span className={`text-xs ${feature.trend === "up" ? "text-green-600" : feature.trend === "down" ? "text-red-600" : "text-muted-foreground"}`}>
                                    {feature.trend === "up" ? "+" : feature.trend === "down" ? "-" : ""}{feature.trendValue}%
                                  </span>
                                )}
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

            <TabsContent value="departments" className="space-y-4">
              <Card data-testid="card-department-adoption">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Building2 className="h-5 w-5" />
                    Department-wise Adoption Comparison
                  </CardTitle>
                  <CardDescription>Adoption metrics broken down by department</CardDescription>
                </CardHeader>
                <CardContent>
                  <ScrollArea className="h-[500px]">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Department</TableHead>
                          <TableHead>Adoption Score</TableHead>
                          <TableHead className="text-right">Active Users</TableHead>
                          <TableHead className="text-right">Total Users</TableHead>
                          <TableHead className="text-right">Reports Accessed</TableHead>
                          <TableHead>Trend</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {departmentAdoption.map((dept, index) => (
                          <TableRow key={dept.department} data-testid={`row-department-${index}`}>
                            <TableCell className="font-medium">{dept.department}</TableCell>
                            <TableCell>
                              <div className="flex items-center gap-2">
                                <Progress value={dept.adoptionScore} className="w-24" />
                                <span className={`font-medium ${getAdoptionScoreColor(dept.adoptionScore)}`}>
                                  {dept.adoptionScore}%
                                </span>
                              </div>
                            </TableCell>
                            <TableCell className="text-right">{dept.activeUsers}</TableCell>
                            <TableCell className="text-right">{dept.totalUsers}</TableCell>
                            <TableCell className="text-right">{dept.reportsAccessed}</TableCell>
                            <TableCell>
                              {getTrendIcon(dept.trend)}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </ScrollArea>
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="leaderboard" className="space-y-4">
              <Card data-testid="card-leaderboard">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Trophy className="h-5 w-5 text-amber-500" />
                    Top Users Leaderboard
                  </CardTitle>
                  <CardDescription>Most engaged Power BI users in your organization</CardDescription>
                </CardHeader>
                <CardContent>
                  <ScrollArea className="h-[500px]">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="w-12">Rank</TableHead>
                          <TableHead>User</TableHead>
                          <TableHead>Department</TableHead>
                          <TableHead className="text-right">Logins</TableHead>
                          <TableHead className="text-right">Reports Viewed</TableHead>
                          <TableHead className="text-right">Engagement Score</TableHead>
                          <TableHead>Badge</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {topUsers.map((user) => (
                          <TableRow key={user.rank} data-testid={`row-user-${user.rank}`}>
                            <TableCell>
                              <div className={`w-8 h-8 rounded-full flex items-center justify-center font-bold ${
                                user.rank === 1 ? "bg-amber-100 text-amber-700" :
                                user.rank === 2 ? "bg-slate-100 text-slate-700" :
                                user.rank === 3 ? "bg-orange-100 text-orange-700" :
                                "bg-muted text-muted-foreground"
                              }`}>
                                {user.rank}
                              </div>
                            </TableCell>
                            <TableCell className="font-medium">{user.name}</TableCell>
                            <TableCell>{user.department}</TableCell>
                            <TableCell className="text-right">{user.loginCount}</TableCell>
                            <TableCell className="text-right">{user.reportsViewed}</TableCell>
                            <TableCell className="text-right">
                              <span className={`font-bold ${getAdoptionScoreColor(user.engagementScore)}`}>
                                {user.engagementScore}
                              </span>
                            </TableCell>
                            <TableCell>{getUserBadge(user.badge)}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </ScrollArea>
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="alerts" className="space-y-4">
              <Card data-testid="card-adoption-alerts">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <AlertTriangle className="h-5 w-5 text-yellow-500" />
                    Low Adoption Alerts
                  </CardTitle>
                  <CardDescription>Areas requiring attention and follow-up actions</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="space-y-4">
                    {lowAdoptionAlerts.map((alert) => (
                      <Card key={alert.id} className={`border-l-4 ${
                        alert.severity === "critical" ? "border-l-red-500" :
                        alert.severity === "warning" ? "border-l-yellow-500" :
                        "border-l-blue-500"
                      }`} data-testid={`card-alert-${alert.id}`}>
                        <CardHeader className="pb-2">
                          <div className="flex items-center justify-between flex-wrap gap-2">
                            <CardTitle className="text-base flex items-center gap-2">
                              {alert.severity === "critical" ? (
                                <AlertTriangle className="h-5 w-5 text-red-500" />
                              ) : alert.severity === "warning" ? (
                                <AlertTriangle className="h-5 w-5 text-yellow-500" />
                              ) : (
                                <CheckCircle className="h-5 w-5 text-blue-500" />
                              )}
                              {alert.title}
                            </CardTitle>
                            <div className="flex items-center gap-2">
                              {getSeverityBadge(alert.severity)}
                              <Badge variant="outline">{alert.type}</Badge>
                            </div>
                          </div>
                          <CardDescription>{alert.description}</CardDescription>
                        </CardHeader>
                        <CardContent className="pt-0">
                          <div className="flex items-center gap-4 mb-3">
                            <div className="flex items-center gap-2">
                              <span className="text-sm text-muted-foreground">Current:</span>
                              <span className={`font-bold ${alert.metric < alert.target ? "text-red-600" : "text-green-600"}`}>
                                {alert.metric}{alert.type !== "user-group" ? "%" : " users"}
                              </span>
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="text-sm text-muted-foreground">Target:</span>
                              <span className="font-medium">
                                {alert.target}{alert.type !== "user-group" ? "%" : " users"}
                              </span>
                            </div>
                          </div>
                          <div className="bg-muted/50 p-3 rounded-lg">
                            <p className="text-sm">
                              <span className="font-medium">Recommendation:</span> {alert.recommendation}
                            </p>
                          </div>
                          <div className="flex gap-2 mt-3">
                            <Button size="sm" data-testid={`button-action-${alert.id}`}>
                              Take Action
                            </Button>
                            <Button size="sm" variant="outline" data-testid={`button-dismiss-${alert.id}`}>
                              Dismiss
                            </Button>
                          </div>
                        </CardContent>
                      </Card>
                    ))}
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
